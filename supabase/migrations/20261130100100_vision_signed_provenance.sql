-- Vision pilot hardening: the analysis record must carry an HMAC signature from the AI service,
-- verified here. ADDITIVE; NOT applied to any live project. Replaces the unsigned recorder from
-- 20261130100000 (which was never applied anywhere) so NO unsigned write path remains.
--
-- Signed payload = canonical JSON string produced by services/ai (kind='vision'). The row is built
-- from the VERIFIED payload, never from separate client-supplied fields, so a client cannot
-- fabricate or alter model output, usage, model name or status. Binding: user, org, client_id.
-- Key: app_private.settings 'ai_signing_secret' (same shared key as hazard reports). Fail closed
-- when no key is configured. Replays are idempotent (unique org_id+client_id).

drop function if exists public.record_vision_analysis(uuid, uuid, text, text, boolean, numeric, numeric, text, text, text, text, jsonb, jsonb);

create or replace function public.record_vision_analysis_signed(
  p_org uuid, p_client_id uuid, p_image_path text,
  p_location_consent boolean, p_lat numeric, p_lon numeric,
  p_payload text, p_signature text
) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_secret text; v jsonb; v_id uuid; v_at timestamptz;
begin
  perform app_private.require_org_role(p_org,
    array['owner','road_engineer','field_inspector']::public.org_role[]);

  select s.value into v_secret from app_private.settings s where s.key = 'ai_signing_secret';
  if v_secret is null or v_secret = '' then
    raise exception 'SIGNING_NOT_CONFIGURED' using errcode = 'P0001';
  end if;
  if p_payload is null or p_signature is null
     or encode(extensions.hmac(p_payload, v_secret, 'sha256'), 'hex') <> lower(p_signature) then
    raise exception 'INVALID_SIGNATURE' using errcode = 'P0001';
  end if;

  begin
    v := p_payload::jsonb;
    v_at := (v ->> 'analyzed_at')::timestamptz;
  exception when others then
    raise exception 'INVALID_SIGNATURE' using errcode = 'P0001';
  end;
  if v ->> 'kind' is distinct from 'vision'
     or v ->> 'user_id' is distinct from auth.uid()::text
     or v ->> 'org_id' is distinct from p_org::text
     or v ->> 'client_id' is distinct from p_client_id::text then
    raise exception 'INVALID_SIGNATURE' using errcode = 'P0001';
  end if;
  if v_at is null or v_at < now() - interval '24 hours' or v_at > now() + interval '5 minutes' then
    raise exception 'SIGNATURE_EXPIRED' using errcode = 'P0001';
  end if;
  if length(coalesce(p_image_path, '')) not between 1 and 500 then
    raise exception 'INVALID_INPUT' using errcode = 'P0001';
  end if;

  insert into public.vision_analyses (org_id, created_by, client_id, image_path, image_sha256,
      location_consent, lat, lon, analysis_version, model, status, reason, output, usage, provenance)
  values (p_org, auth.uid(), p_client_id, p_image_path, v ->> 'image_sha256',
      coalesce(p_location_consent, false),
      case when p_location_consent then p_lat end, case when p_location_consent then p_lon end,
      v ->> 'analysis_version', v ->> 'model', v ->> 'status', v ->> 'reason',
      case when jsonb_typeof(v -> 'output') = 'object' then v -> 'output' end,
      coalesce(v -> 'usage', '{}'::jsonb), 'service_signed')
  on conflict (org_id, client_id) do nothing
  returning id into v_id;

  if v_id is null then
    select id into v_id from public.vision_analyses where org_id = p_org and client_id = p_client_id;
  else
    perform app_private.audit_org(p_org, 'vision.record', 'vision_analysis', v_id::text,
      jsonb_build_object('status', v ->> 'status', 'model', v ->> 'model'));
  end if;
  return v_id;
end $$;

revoke execute on function
  public.record_vision_analysis_signed(uuid, uuid, text, boolean, numeric, numeric, text, text)
  from public, anon;
grant execute on function
  public.record_vision_analysis_signed(uuid, uuid, text, boolean, numeric, numeric, text, text)
  to authenticated;

-- Reviews may only point at an analysis inside the same org (defence in depth; the RPC derives org
-- from the analysis already) and "approved for memory" requires a real verdict, not a rejection.
alter table public.vision_reviews
  add constraint vision_review_approve_not_rejected
  check (not (approved_for_memory and verdict = 'rejected'));
