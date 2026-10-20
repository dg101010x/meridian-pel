-- Richer sales rows, upload status updates by members, and signed server-side writes.

alter table public.sales_observations
  add column unit_cost numeric check (unit_cost is null or unit_cost >= 0),
  add column promo_flag boolean not null default false,
  add column discount_pct numeric check (discount_pct is null or (discount_pct >= 0 and discount_pct <= 1));

create policy uploads_update on public.data_uploads for update to authenticated
  using (public.is_business_member(business_id)) with check (public.is_business_member(business_id));
grant update (status, status_reason, report) on public.data_uploads to authenticated;

-- computed_results and ai_insights have no insert policy for users. The app server signs each row with a
-- key held in Vault (name 'results_signing_key'); this function verifies the HMAC, freshness and membership.
create or replace function public.store_signed_result(p_table text, p_payload text, p_signature text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_secret text;
  v jsonb;
  v_business uuid;
  v_id uuid;
begin
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'results_signing_key';
  if v_secret is null then
    raise exception 'signing key not configured';
  end if;
  if encode(extensions.hmac(p_payload, v_secret, 'sha256'), 'hex') <> p_signature then
    raise exception 'invalid signature';
  end if;
  v := p_payload::jsonb;
  if (v->>'signed_at')::timestamptz < now() - interval '10 minutes' then
    raise exception 'signature expired';
  end if;
  v_business := (v->>'business_id')::uuid;
  if not public.is_business_member(v_business) then
    raise exception 'not a member of this business';
  end if;

  if p_table = 'ai_insights' then
    insert into public.ai_insights (business_id, scope, body, model, grounding)
    values (v_business, v->>'scope', v->>'body', v->>'model', coalesce(v->'grounding', '{}'::jsonb))
    returning id into v_id;
  elsif p_table = 'computed_results' then
    insert into public.computed_results (business_id, upload_id, kind, payload)
    values (v_business, nullif(v->>'upload_id', '')::uuid, v->>'kind', v->'payload')
    returning id into v_id;
  else
    raise exception 'unknown table %', p_table;
  end if;
  return v_id;
end;
$$;

revoke execute on function public.store_signed_result(text, text, text) from public, anon;
grant execute on function public.store_signed_result(text, text, text) to authenticated;
