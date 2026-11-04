-- Point-of-sale connections (Square first) and an audit trail of prices Meridian writes back.
-- NOT YET APPLIED: the owner reviews and applies migrations.
--
-- Tokens are encrypted by the app server (AES-256-GCM, CONNECTOR_TOKEN_KEY) before they reach the database,
-- and the browser role cannot select the token columns at all (column grants below). Every write goes through
-- the server: with the service role, or as a payload signed with RESULTS_SIGNING_KEY and checked by
-- public.pos_signed_call (same vault secret and 10-minute window as public.store_signed_result).

create table public.pos_connections (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  provider text not null check (provider in ('square','clover','stripe','shopify')),
  external_merchant_id text,
  external_location_id text,
  access_token_enc text,
  refresh_token_enc text,
  token_expires_at timestamptz,
  scopes text[] not null default '{}',
  status text not null default 'active' check (status in ('active','revoked','error')),
  last_synced_at timestamptz,
  last_error text check (last_error is null or char_length(last_error) <= 500),
  -- When the owner ticked "Meridian may analyse this shop's sales to suggest prices for this shop only".
  -- Square's developer terms restrict using its data for AI systems, so OAuth never starts without it.
  consented_at timestamptz not null,
  consented_by uuid references auth.users(id),
  -- Serialises token refreshes: a request refreshes only after claiming this (compare-and-set below).
  refresh_locked_until timestamptz,
  created_at timestamptz not null default now(),
  unique (business_id, provider)
);

create table public.price_changes (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  connection_id uuid references public.pos_connections(id) on delete set null,
  external_variation_id text not null,
  product text not null,
  old_price numeric check (old_price is null or old_price > 0),
  new_price numeric not null check (new_price > 0),
  source text not null default 'digest' check (source in ('digest')),
  approved_by uuid not null references auth.users(id),
  status text not null default 'pending' check (status in ('pending','applied','failed')),
  error text check (error is null or char_length(error) <= 500),
  created_at timestamptz not null default now(),
  applied_at timestamptz
);
create index on public.price_changes (business_id, created_at desc);

alter table public.pos_connections enable row level security;
alter table public.price_changes enable row level security;

create policy pos_connections_select on public.pos_connections for select to authenticated
  using (public.is_business_member(business_id));
create policy price_changes_select on public.price_changes for select to authenticated
  using (public.is_business_member(business_id));

-- Column grants: the browser sees status, never tokens or account ids. business_id is readable so a page can
-- filter to the business it shows (it is already known to every member). No insert/update/delete for users.
revoke all on public.pos_connections from anon, authenticated;
grant select (id, business_id, provider, status, last_synced_at, last_error) on public.pos_connections to authenticated;
revoke all on public.price_changes from anon, authenticated;
grant select on public.price_changes to authenticated;
grant all on public.pos_connections, public.price_changes to service_role;

create or replace function public.is_business_owner(b uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select public.is_business_member(b) and exists (
    select 1 from public.business_members
    where business_id = b and user_id = auth.uid() and role = 'owner'
  );
$$;
revoke execute on function public.is_business_owner(uuid) from public, anon;
grant execute on function public.is_business_owner(uuid) to authenticated, service_role;

-- One entry point for the server's signed calls when it has no service role. The payload is JSON with
-- `op`, `business_id`, `signed_at` and the op's fields. Returns jsonb.
--   connection_upsert   owner only; stores encrypted tokens for (business, provider)
--   connection_update   member; changes tokens, status, last_synced_at or last_error of one connection
--   connection_claim_refresh member; claims the refresh lock for 60 seconds, returns {claimed: bool}
--   connection_secrets  member; returns the encrypted tokens of one connection (useless without the app key)
--   price_change_create owner only; writes a pending audit row
--   price_change_finish member; marks a pending row applied or failed
create or replace function public.pos_signed_call(p_payload text, p_signature text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_secret text;
  v jsonb;
  v_business uuid;
  v_op text;
  v_id uuid;
  v_row jsonb;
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
  v_op := v->>'op';
  if not public.is_business_member(v_business) then
    raise exception 'not a member of this business';
  end if;

  if v_op = 'connection_upsert' then
    if not public.is_business_owner(v_business) then
      raise exception 'only the owner can connect a till';
    end if;
    if nullif(v->>'consented_at', '') is null then
      raise exception 'consent is required';
    end if;
    insert into public.pos_connections as c (business_id, provider, external_merchant_id, external_location_id,
      access_token_enc, refresh_token_enc, token_expires_at, scopes, status, last_error, consented_at, consented_by)
    values (v_business, v->>'provider', v->>'external_merchant_id', v->>'external_location_id',
      v->>'access_token_enc', v->>'refresh_token_enc', nullif(v->>'token_expires_at', '')::timestamptz,
      coalesce(array(select jsonb_array_elements_text(v->'scopes')), '{}'), 'active', null,
      (v->>'consented_at')::timestamptz, auth.uid())
    on conflict (business_id, provider) do update set
      consented_at = excluded.consented_at,
      consented_by = excluded.consented_by,
      refresh_locked_until = null,
      external_merchant_id = excluded.external_merchant_id,
      external_location_id = excluded.external_location_id,
      access_token_enc = excluded.access_token_enc,
      refresh_token_enc = excluded.refresh_token_enc,
      token_expires_at = excluded.token_expires_at,
      scopes = excluded.scopes,
      status = 'active',
      last_error = null,
      -- a different Square account starts its history again
      last_synced_at = case when c.external_merchant_id is distinct from excluded.external_merchant_id then null else c.last_synced_at end
    returning id into v_id;
    return jsonb_build_object('id', v_id);

  elsif v_op = 'connection_update' then
    if v ? 'status' and v->>'status' = 'revoked' and not public.is_business_owner(v_business) then
      raise exception 'only the owner can disconnect a till';
    end if;
    update public.pos_connections set
      access_token_enc = case when v ? 'access_token_enc' then v->>'access_token_enc' else access_token_enc end,
      refresh_token_enc = case when v ? 'refresh_token_enc' then v->>'refresh_token_enc' else refresh_token_enc end,
      token_expires_at = case when v ? 'token_expires_at' then nullif(v->>'token_expires_at', '')::timestamptz else token_expires_at end,
      status = case when v ? 'status' then v->>'status' else status end,
      last_synced_at = case when v ? 'last_synced_at' then nullif(v->>'last_synced_at', '')::timestamptz else last_synced_at end,
      last_error = case when v ? 'last_error' then left(v->>'last_error', 500) else last_error end,
      refresh_locked_until = case when v ? 'refresh_locked_until' then nullif(v->>'refresh_locked_until', '')::timestamptz else refresh_locked_until end
    where id = (v->>'id')::uuid and business_id = v_business
    returning id into v_id;
    if v_id is null then
      raise exception 'connection not found';
    end if;
    return jsonb_build_object('id', v_id);

  elsif v_op = 'connection_claim_refresh' then
    update public.pos_connections set refresh_locked_until = now() + interval '60 seconds'
    where id = (v->>'id')::uuid and business_id = v_business
      and (refresh_locked_until is null or refresh_locked_until < now())
    returning id into v_id;
    return jsonb_build_object('claimed', v_id is not null);

  elsif v_op = 'connection_secrets' then
    select to_jsonb(c) into v_row from (
      select id, business_id, provider, external_merchant_id, external_location_id, access_token_enc,
        refresh_token_enc, token_expires_at, scopes, status, last_synced_at, last_error
      from public.pos_connections
      where business_id = v_business and provider = v->>'provider'
    ) c;
    return coalesce(v_row, 'null'::jsonb);

  elsif v_op = 'price_change_create' then
    if not public.is_business_owner(v_business) then
      raise exception 'only the owner can approve a price';
    end if;
    insert into public.price_changes (business_id, connection_id, external_variation_id, product, old_price, new_price, source, approved_by, status)
    values (v_business, nullif(v->>'connection_id', '')::uuid, v->>'external_variation_id', v->>'product',
      nullif(v->>'old_price', '')::numeric, (v->>'new_price')::numeric, 'digest', auth.uid(), 'pending')
    returning id into v_id;
    return jsonb_build_object('id', v_id);

  elsif v_op = 'price_change_finish' then
    update public.price_changes set
      status = v->>'status',
      error = left(v->>'error', 500),
      old_price = coalesce(nullif(v->>'old_price', '')::numeric, old_price),
      applied_at = case when v->>'status' = 'applied' then now() else applied_at end
    where id = (v->>'id')::uuid and business_id = v_business and status = 'pending'
      and v->>'status' in ('applied', 'failed')
    returning id into v_id;
    if v_id is null then
      raise exception 'price change not found';
    end if;
    return jsonb_build_object('id', v_id);
  end if;

  raise exception 'unknown op %', v_op;
end;
$$;

revoke execute on function public.pos_signed_call(text, text) from public, anon;
grant execute on function public.pos_signed_call(text, text) to authenticated;
