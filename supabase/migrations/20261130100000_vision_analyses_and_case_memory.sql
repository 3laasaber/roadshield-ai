-- Anthropic vision pilot: analyses, append-only human reviews (case memory), per-org token budget.
-- ADDITIVE ONLY. NOT applied to any live project. NOT executed by the author (no database in the
-- authoring session) — rely on CI "Web + database" and review before merge.
--
-- Retrieval-assisted memory: human-verified reviews are READ to give context to later analyses.
-- This is not model retraining. Original model output is never overwritten; corrections are new rows.

create table public.vision_analyses (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id) on delete cascade,
  created_by uuid not null default auth.uid() references auth.users (id),
  client_id uuid not null,
  image_path text not null check (length(image_path) between 1 and 500),   -- private storage path, never a public URL
  image_sha256 text not null check (image_sha256 ~ '^[0-9a-f]{64}$'),
  location_consent boolean not null default false,
  lat numeric(9, 6) check (lat between -90 and 90),
  lon numeric(9, 6) check (lon between -180 and 180),
  analysis_version text not null check (length(analysis_version) between 1 and 40),
  model text check (model is null or length(model) <= 120),
  status text not null check (status in ('ok', 'manual_fallback')),
  reason text check (reason is null or length(reason) <= 80),
  output jsonb,                                  -- ORIGINAL model output, immutable
  usage jsonb not null default '{}'::jsonb,
  provenance text not null default 'client_reported_unsigned',  -- the service does not sign vision output yet
  created_at timestamptz not null default now(),
  constraint vision_location_needs_consent check (location_consent or (lat is null and lon is null)),
  constraint vision_ok_has_output check ((status = 'ok') = (output is not null)),
  unique (org_id, client_id)
);
create index vision_analyses_org_idx on public.vision_analyses (org_id, created_at desc);
create index vision_analyses_dedupe_idx on public.vision_analyses (org_id, image_sha256, analysis_version);

create table public.vision_reviews (
  id uuid primary key default gen_random_uuid(),
  analysis_id uuid not null references public.vision_analyses (id) on delete cascade,
  org_id uuid not null references public.organizations (id) on delete cascade,
  reviewer_id uuid not null default auth.uid() references auth.users (id),
  verdict text not null check (verdict in ('confirmed', 'corrected', 'rejected')),
  damage_type text check (damage_type in ('pothole', 'crack', 'alligator_crack', 'surface_damage', 'none_visible', 'unclear')),
  severity text check (severity in ('low', 'moderate', 'high', 'unclear')),
  reviewer_note text check (reviewer_note is null or length(reviewer_note) <= 500),
  repair_evidence_path text check (repair_evidence_path is null or length(repair_evidence_path) <= 500), -- private "after" photo
  approved_for_memory boolean not null default false,
  created_at timestamptz not null default now(),
  constraint vision_review_corrected_has_label check (verdict <> 'corrected' or damage_type is not null)
);
create index vision_reviews_memory_idx on public.vision_reviews (org_id, damage_type, created_at desc) where approved_for_memory;

create table public.vision_budgets (
  org_id uuid primary key references public.organizations (id) on delete cascade,
  token_cap bigint not null default 0 check (token_cap >= 0),          -- 0 = disabled (fail closed)
  tokens_used bigint not null default 0 check (tokens_used >= 0),
  tokens_reserved bigint not null default 0 check (tokens_reserved >= 0),
  updated_at timestamptz not null default now()
);

alter table public.vision_analyses enable row level security;
alter table public.vision_reviews enable row level security;
alter table public.vision_budgets enable row level security;
revoke all on public.vision_analyses, public.vision_reviews, public.vision_budgets from public, anon, authenticated;
grant select on public.vision_analyses, public.vision_reviews to authenticated;
grant select on public.vision_budgets to authenticated;

create policy vision_analyses_select on public.vision_analyses for select to authenticated
  using (public.is_org_member(org_id));
create policy vision_reviews_select on public.vision_reviews for select to authenticated
  using (public.is_org_member(org_id));
create policy vision_budgets_select on public.vision_budgets for select to authenticated
  using (public.is_org_staff(org_id));

-- Reviews are append-only: block UPDATE/DELETE from everyone except the cascading delete of an analysis.
create or replace function app_private.vision_reviews_immutable()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    raise exception 'IMMUTABLE' using errcode = 'P0001';
  end if;
  return old;
end $$;
create trigger vision_reviews_no_update before update on public.vision_reviews
  for each row execute function app_private.vision_reviews_immutable();

-- Original model output / identity columns of an analysis are immutable.
create or replace function app_private.vision_analyses_immutable()
returns trigger language plpgsql set search_path = '' as $$
begin
  raise exception 'IMMUTABLE' using errcode = 'P0001';
end $$;
create trigger vision_analyses_no_update before update on public.vision_analyses
  for each row execute function app_private.vision_analyses_immutable();

-- Idempotent record of one analysis (client_id replays return the original row id).
create or replace function public.record_vision_analysis(
  p_org uuid, p_client_id uuid, p_image_path text, p_image_sha256 text,
  p_location_consent boolean, p_lat numeric, p_lon numeric,
  p_analysis_version text, p_model text, p_status text, p_reason text, p_output jsonb, p_usage jsonb
) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare v_id uuid;
begin
  perform app_private.require_org_role(p_org,
    array['owner','road_engineer','field_inspector']::public.org_role[]);
  insert into public.vision_analyses (org_id, created_by, client_id, image_path, image_sha256, location_consent,
      lat, lon, analysis_version, model, status, reason, output, usage)
  values (p_org, auth.uid(), p_client_id, p_image_path, p_image_sha256, coalesce(p_location_consent, false),
      case when p_location_consent then p_lat end, case when p_location_consent then p_lon end,
      p_analysis_version, p_model, p_status, p_reason, p_output, coalesce(p_usage, '{}'::jsonb))
  on conflict (org_id, client_id) do nothing
  returning id into v_id;
  if v_id is null then
    select id into v_id from public.vision_analyses where org_id = p_org and client_id = p_client_id;
  else
    perform app_private.audit_org(p_org, 'vision.record', 'vision_analysis', v_id::text,
      jsonb_build_object('status', p_status, 'model', p_model));
  end if;
  return v_id;
end $$;

-- Human review (append-only). Only engineers/owners may approve an example for retrieval memory.
create or replace function public.review_vision_analysis(
  p_analysis uuid, p_verdict text, p_damage_type text, p_severity text, p_note text,
  p_repair_evidence_path text, p_approve_for_memory boolean
) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare v_org uuid; v_id uuid;
begin
  select org_id into v_org from public.vision_analyses where id = p_analysis;
  if v_org is null then
    raise exception 'NOT_FOUND' using errcode = 'P0001';
  end if;
  perform app_private.require_org_role(v_org, array['owner','road_engineer']::public.org_role[]);
  insert into public.vision_reviews (analysis_id, org_id, reviewer_id, verdict, damage_type, severity,
      reviewer_note, repair_evidence_path, approved_for_memory)
  values (p_analysis, v_org, auth.uid(), p_verdict, p_damage_type, p_severity, p_note,
      p_repair_evidence_path, coalesce(p_approve_for_memory, false))
  returning id into v_id;
  perform app_private.audit_org(v_org, 'vision.review', 'vision_analysis', p_analysis::text,
    jsonb_build_object('verdict', p_verdict, 'approved_for_memory', coalesce(p_approve_for_memory, false)));
  return v_id;
end $$;

-- Retrieval: SECURITY INVOKER, so RLS limits it to the caller's own organisations.
-- Returns only an allow-listed few text fields of human-APPROVED reviews. Treated as untrusted data downstream.
create or replace function public.vision_similar_cases(p_org uuid, p_damage_type text default null, p_limit int default 5)
returns table (damage_type text, severity text, reviewer_note text)
language sql stable security invoker set search_path = ''
as $$
  select r.damage_type, r.severity, r.reviewer_note
  from public.vision_reviews r
  where r.org_id = p_org and r.approved_for_memory and r.damage_type is not null
    and (p_damage_type is null or r.damage_type = p_damage_type)
  order by r.created_at desc
  limit least(greatest(coalesce(p_limit, 5), 1), 10)
$$;

-- Export of the approved dataset (paths + labels only; images stay in private storage).
create or replace function public.export_vision_approved_dataset(p_org uuid)
returns table (analysis_id uuid, image_path text, image_sha256 text, damage_type text, severity text,
               reviewer_note text, repair_evidence_path text, model text, analysis_version text, reviewed_at timestamptz)
language plpgsql security definer set search_path = ''
as $$
begin
  perform app_private.require_org_role(p_org, array['owner','road_engineer']::public.org_role[]);
  perform app_private.audit_org(p_org, 'vision.export', 'vision_dataset', p_org::text, '{}'::jsonb);
  return query
    select a.id, a.image_path, a.image_sha256, r.damage_type, r.severity, r.reviewer_note,
           r.repair_evidence_path, a.model, a.analysis_version, r.created_at
    from public.vision_reviews r join public.vision_analyses a on a.id = r.analysis_id
    where r.org_id = p_org and r.approved_for_memory
    order by r.created_at;
end $$;

-- Retention / deletion (owner only). Cascades reviews; storage objects must be removed separately.
create or replace function public.delete_vision_analysis(p_analysis uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare v_org uuid;
begin
  select org_id into v_org from public.vision_analyses where id = p_analysis;
  if v_org is null then
    raise exception 'NOT_FOUND' using errcode = 'P0001';
  end if;
  perform app_private.require_org_role(v_org, array['owner']::public.org_role[]);
  delete from public.vision_analyses where id = p_analysis;
  perform app_private.audit_org(v_org, 'vision.delete', 'vision_analysis', p_analysis::text, '{}'::jsonb);
end $$;

-- Budget: owner sets the cap (0 disables). reserve/settle are single-statement atomic updates.
create or replace function public.set_vision_budget(p_org uuid, p_token_cap bigint)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform app_private.require_org_role(p_org, array['owner']::public.org_role[]);
  if p_token_cap is null or p_token_cap < 0 then
    raise exception 'INVALID_INPUT' using errcode = 'P0001';
  end if;
  insert into public.vision_budgets (org_id, token_cap) values (p_org, p_token_cap)
  on conflict (org_id) do update set token_cap = excluded.token_cap, updated_at = now();
  perform app_private.audit_org(p_org, 'vision.budget_set', 'vision_budget', p_org::text,
    jsonb_build_object('token_cap', p_token_cap));
end $$;

create or replace function public.reserve_vision_budget(p_org uuid, p_tokens bigint)
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare v_rows int;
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
  return v_rows = 1;   -- false = refused (disabled or cap reached): caller must use manual mode
end $$;

create or replace function public.settle_vision_budget(p_org uuid, p_reserved bigint, p_actual bigint)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform app_private.require_org_role(p_org,
    array['owner','road_engineer','field_inspector']::public.org_role[]);
  if p_reserved is null or p_reserved < 0 or p_actual is null or p_actual < 0 then
    raise exception 'INVALID_INPUT' using errcode = 'P0001';
  end if;
  update public.vision_budgets
     set tokens_reserved = greatest(tokens_reserved - p_reserved, 0),
         tokens_used = tokens_used + p_actual, updated_at = now()
   where org_id = p_org;
end $$;

-- Grants: no anonymous or implicit PUBLIC execute on anything added here.
revoke execute on function
  public.record_vision_analysis(uuid, uuid, text, text, boolean, numeric, numeric, text, text, text, text, jsonb, jsonb),
  public.review_vision_analysis(uuid, text, text, text, text, text, boolean),
  public.vision_similar_cases(uuid, text, int),
  public.export_vision_approved_dataset(uuid),
  public.delete_vision_analysis(uuid),
  public.set_vision_budget(uuid, bigint),
  public.reserve_vision_budget(uuid, bigint),
  public.settle_vision_budget(uuid, bigint, bigint)
  from public, anon;
grant execute on function
  public.record_vision_analysis(uuid, uuid, text, text, boolean, numeric, numeric, text, text, text, text, jsonb, jsonb),
  public.review_vision_analysis(uuid, text, text, text, text, text, boolean),
  public.vision_similar_cases(uuid, text, int),
  public.export_vision_approved_dataset(uuid),
  public.delete_vision_analysis(uuid),
  public.set_vision_budget(uuid, bigint),
  public.reserve_vision_budget(uuid, bigint),
  public.settle_vision_budget(uuid, bigint, bigint)
  to authenticated;
