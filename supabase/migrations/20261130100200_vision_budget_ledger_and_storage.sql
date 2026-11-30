-- Vision pilot hardening, part 3. ADDITIVE; NOT applied to any live project.
--
-- 1. Budget ledger. The earlier settle_vision_budget(org, reserved, actual) trusted caller-supplied
--    numbers: any staff member could call it directly with actual=0 and erase reservations or
--    under-report spend. Replaced by per-reservation rows, settled only with an HMAC from the AI
--    service (same ai_signing_secret as analyses). Unsettled reservations are never released for
--    free: expire_vision_reservations charges them in full (over-counting is the safe direction).
-- 2. Image / repair-evidence paths must live in the organisation's own private folder
--    (<org>/<uid>/...), and org members can read exactly the objects referenced by their
--    organisation's analyses and reviews.

-- ------------------------------------------------------------------------------- 1. ledger
create table public.vision_budget_reservations (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id) on delete cascade,
  reserved_by uuid not null default auth.uid() references auth.users (id),
  tokens bigint not null check (tokens > 0 and tokens <= 200000),
  created_at timestamptz not null default now(),
  settled_at timestamptz,
  actual_tokens bigint check (actual_tokens is null or actual_tokens >= 0),
  settle_kind text check (settle_kind in ('service_signed', 'expired_charged_in_full')),
  constraint vision_reservation_settled_consistent
    check ((settled_at is null) = (actual_tokens is null) and (settled_at is null) = (settle_kind is null))
);
create index vision_budget_reservations_open_idx
  on public.vision_budget_reservations (org_id, created_at) where settled_at is null;

alter table public.vision_budget_reservations enable row level security;
revoke all on public.vision_budget_reservations from public, anon, authenticated;
grant select on public.vision_budget_reservations to authenticated;
create policy vision_budget_reservations_select on public.vision_budget_reservations
  for select to authenticated using (public.is_org_staff(org_id));

drop function if exists public.reserve_vision_budget(uuid, bigint);
drop function if exists public.settle_vision_budget(uuid, bigint, bigint);

-- Returns the reservation id, or NULL when refused (no cap row, cap 0, or cap reached).
create or replace function public.reserve_vision_budget(p_org uuid, p_tokens bigint)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare v_rows int; v_id uuid;
begin
  perform app_private.require_org_role(p_org,
    array['owner','road_engineer','field_inspector']::public.org_role[]);
  if p_tokens is null or p_tokens <= 0 or p_tokens > 200000 then
    raise exception 'INVALID_INPUT' using errcode = 'P0001';
  end if;
  update public.vision_budgets
     set tokens_reserved = tokens_reserved + p_tokens, updated_at = now()
   where org_id = p_org and token_cap > 0 and tokens_used + tokens_reserved + p_tokens <= token_cap;
  get diagnostics v_rows = row_count;
  if v_rows <> 1 then
    return null;
  end if;
  insert into public.vision_budget_reservations (org_id, reserved_by, tokens)
  values (p_org, auth.uid(), p_tokens) returning id into v_id;
  return v_id;
end $$;

-- Settles one reservation with the service's HMAC over 'vision-settle|<reservation>|<actual>'.
create or replace function public.settle_vision_budget_signed(p_reservation uuid, p_actual bigint, p_signature text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare v_secret text; r public.vision_budget_reservations;
begin
  select s.value into v_secret from app_private.settings s where s.key = 'ai_signing_secret';
  if v_secret is null or v_secret = '' then
    raise exception 'SIGNING_NOT_CONFIGURED' using errcode = 'P0001';
  end if;
  if p_reservation is null or p_actual is null or p_actual < 0 or p_signature is null
     or encode(extensions.hmac('vision-settle|' || p_reservation::text || '|' || p_actual::text, v_secret, 'sha256'), 'hex')
        <> lower(p_signature) then
    raise exception 'INVALID_SIGNATURE' using errcode = 'P0001';
  end if;
  select * into r from public.vision_budget_reservations where id = p_reservation for update;
  if r.id is null or r.reserved_by is distinct from auth.uid() then
    raise exception 'NOT_FOUND' using errcode = 'P0001';
  end if;
  if r.settled_at is not null then
    raise exception 'ALREADY_SETTLED' using errcode = 'P0001';
  end if;
  perform app_private.require_org_role(r.org_id,
    array['owner','road_engineer','field_inspector']::public.org_role[]);
  update public.vision_budget_reservations
     set settled_at = now(), actual_tokens = p_actual, settle_kind = 'service_signed'
   where id = r.id;
  update public.vision_budgets
     set tokens_reserved = greatest(tokens_reserved - r.tokens, 0),
         tokens_used = tokens_used + p_actual, updated_at = now()
   where org_id = r.org_id;
end $$;

-- Charges every reservation older than p_minutes (min 15) in full and releases its hold.
-- Safe for any staff member to run: it can only increase recorded spend.
create or replace function public.expire_vision_reservations(p_org uuid, p_minutes int default 60)
returns int
language plpgsql security definer set search_path = ''
as $$
declare v_n int; v_tokens bigint;
begin
  perform app_private.require_org_role(p_org,
    array['owner','road_engineer','field_inspector']::public.org_role[]);
  with expired as (
    update public.vision_budget_reservations
       set settled_at = now(), actual_tokens = tokens, settle_kind = 'expired_charged_in_full'
     where org_id = p_org and settled_at is null
       and created_at < now() - make_interval(mins => greatest(coalesce(p_minutes, 60), 15))
    returning tokens
  )
  select count(*), coalesce(sum(tokens), 0) into v_n, v_tokens from expired;
  if v_n > 0 then
    update public.vision_budgets
       set tokens_reserved = greatest(tokens_reserved - v_tokens, 0),
           tokens_used = tokens_used + v_tokens, updated_at = now()
     where org_id = p_org;
    perform app_private.audit_org(p_org, 'vision.reservations_expired', 'vision_budget', p_org::text,
      jsonb_build_object('count', v_n, 'tokens', v_tokens));
  end if;
  return v_n;
end $$;

revoke execute on function
  public.reserve_vision_budget(uuid, bigint),
  public.settle_vision_budget_signed(uuid, bigint, text),
  public.expire_vision_reservations(uuid, int)
  from public, anon;
grant execute on function
  public.reserve_vision_budget(uuid, bigint),
  public.settle_vision_budget_signed(uuid, bigint, text),
  public.expire_vision_reservations(uuid, int)
  to authenticated;

-- -------------------------------------------------------------- 2. private storage paths
alter table public.vision_analyses
  add constraint vision_image_in_org_folder
  check (split_part(image_path, '/', 1) = org_id::text and split_part(image_path, '/', 2) = created_by::text
         and image_path !~ '\.\.');
alter table public.vision_reviews
  add constraint vision_repair_evidence_in_org_folder
  check (repair_evidence_path is null
         or (split_part(repair_evidence_path, '/', 1) = org_id::text and repair_evidence_path !~ '\.\.'));

-- Members read exactly the objects their organisation's vision records reference (RLS on the
-- vision tables applies inside the EXISTS, so another org's rows are invisible here).
create policy "org documents: read vision evidence" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'org-documents'
    and (
      exists (select 1 from public.vision_analyses a where a.image_path = name)
      or exists (select 1 from public.vision_reviews r where r.repair_evidence_path = name)
    )
  );

-- Deletion of vision objects (there was no delete policy on org-documents). Only objects that NO
-- vision record references can be removed: the uploader cleans up after a failed analysis, and an
-- organisation owner removes evidence after deleting the record (retention / erasure requests).
create policy "org documents: remove unreferenced vision objects" on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'org-documents'
    and regexp_replace(name, '^.*/', '') like 'vision-%'
    and (
      (storage.foldername(name))[2] = (select auth.uid())::text
      or public.has_org_role(((storage.foldername(name))[1])::uuid, array['owner']::public.org_role[])
    )
    and not exists (select 1 from public.vision_analyses a where a.image_path = name)
    and not exists (select 1 from public.vision_reviews r where r.repair_evidence_path = name)
  );

-- A DELETE must also pass a SELECT policy. Owners may see every vision object in their own
-- organisation's folder (including ones whose record was just deleted) so they can erase them.
create policy "org documents: owner reads own org vision objects" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'org-documents'
    and regexp_replace(name, '^.*/', '') like 'vision-%'
    and public.has_org_role(((storage.foldername(name))[1])::uuid, array['owner']::public.org_role[])
  );
