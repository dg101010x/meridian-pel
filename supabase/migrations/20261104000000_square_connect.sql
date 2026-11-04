-- Square-connected Meridian: a separate area. Nothing here touches the demo's tables.
-- Owners can READ their own rows. Every write (and every token read) goes through server routes using the
-- service-role key, so no insert/update/delete grant exists for signed-in users.

create table public.sq_connections (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  env text not null check (env in ('sandbox', 'production')),
  merchant_id text not null,
  location_id text,
  location_name text,
  currency text,
  status text not null default 'active' check (status in ('active', 'revoked', 'error')),
  writeback_confirmed_at timestamptz,
  last_sync_at timestamptz,
  sync_cursor text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (owner_id, env, merchant_id)
);

-- Encrypted tokens (AES-256-GCM, key in SQUARE_TOKEN_KEY). RLS on and no policy: invisible to every client.
create table public.sq_tokens (
  connection_id uuid primary key references public.sq_connections (id) on delete cascade,
  access_ct text not null,
  refresh_ct text,
  expires_at timestamptz,
  scopes text,
  updated_at timestamptz not null default now()
);

-- Product-day aggregates only: no raw orders, no customer data.
create table public.sq_sales_daily (
  connection_id uuid not null references public.sq_connections (id) on delete cascade,
  day date not null,
  product_key text not null,
  product_name text not null,
  units numeric not null,
  price numeric not null check (price > 0),
  discount_pct numeric,
  promo_flag boolean not null default false,
  primary key (connection_id, day, product_key)
);

create table public.sq_catalog (
  connection_id uuid not null references public.sq_connections (id) on delete cascade,
  variation_id text not null,
  item_id text not null,
  name text not null,
  price_cents bigint,
  currency text,
  version bigint,
  updated_at timestamptz not null default now(),
  primary key (connection_id, variation_id)
);

create table public.sq_costs (
  connection_id uuid not null references public.sq_connections (id) on delete cascade,
  variation_id text not null,
  unit_cost numeric not null check (unit_cost >= 0),
  min_margin_pct numeric not null default 0 check (min_margin_pct >= 0 and min_margin_pct < 1),
  updated_at timestamptz not null default now(),
  primary key (connection_id, variation_id)
);

create table public.sq_results (
  id uuid primary key default gen_random_uuid(),
  connection_id uuid not null references public.sq_connections (id) on delete cascade,
  computed_at timestamptz not null default now(),
  engine_version text,
  payload jsonb not null
);
create index sq_results_latest on public.sq_results (connection_id, computed_at desc);

create table public.sq_proposals (
  id uuid primary key default gen_random_uuid(),
  connection_id uuid not null references public.sq_connections (id) on delete cascade,
  variation_id text not null,
  product_name text not null,
  current_cents bigint not null,
  proposed_cents bigint not null check (proposed_cents > 0),
  status text not null default 'proposed' check (status in ('proposed', 'approved', 'applied', 'failed', 'reverted')),
  idempotency_key text not null unique default gen_random_uuid()::text,
  square_version_before bigint,
  square_version_after bigint,
  error text,
  created_by uuid references auth.users (id) on delete set null,
  approved_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  approved_at timestamptz,
  applied_at timestamptz,
  reverted_at timestamptz
);
create index sq_proposals_by_connection on public.sq_proposals (connection_id, created_at desc);

create table public.sq_events (
  id bigint generated always as identity primary key,
  connection_id uuid not null references public.sq_connections (id) on delete cascade,
  kind text not null,
  detail jsonb not null default '{}'::jsonb,
  at timestamptz not null default now()
);
create index sq_events_by_connection on public.sq_events (connection_id, at desc);

create trigger sq_connections_set_updated_at
  before update on public.sq_connections
  for each row execute function public.set_updated_at();

-- Row-level security: owners read their own; nothing else is granted.
alter table public.sq_connections enable row level security;
alter table public.sq_tokens enable row level security;
alter table public.sq_sales_daily enable row level security;
alter table public.sq_catalog enable row level security;
alter table public.sq_costs enable row level security;
alter table public.sq_results enable row level security;
alter table public.sq_proposals enable row level security;
alter table public.sq_events enable row level security;

revoke all on table public.sq_connections, public.sq_tokens, public.sq_sales_daily, public.sq_catalog,
  public.sq_costs, public.sq_results, public.sq_proposals, public.sq_events from anon, authenticated;

grant select on table public.sq_connections, public.sq_sales_daily, public.sq_catalog, public.sq_costs,
  public.sq_results, public.sq_proposals, public.sq_events to authenticated;

create policy sq_connections_select on public.sq_connections for select to authenticated
  using (owner_id = auth.uid() and public.is_allowed());

create policy sq_sales_daily_select on public.sq_sales_daily for select to authenticated
  using (public.is_allowed() and exists (select 1 from public.sq_connections c where c.id = connection_id and c.owner_id = auth.uid()));
create policy sq_catalog_select on public.sq_catalog for select to authenticated
  using (public.is_allowed() and exists (select 1 from public.sq_connections c where c.id = connection_id and c.owner_id = auth.uid()));
create policy sq_costs_select on public.sq_costs for select to authenticated
  using (public.is_allowed() and exists (select 1 from public.sq_connections c where c.id = connection_id and c.owner_id = auth.uid()));
create policy sq_results_select on public.sq_results for select to authenticated
  using (public.is_allowed() and exists (select 1 from public.sq_connections c where c.id = connection_id and c.owner_id = auth.uid()));
create policy sq_proposals_select on public.sq_proposals for select to authenticated
  using (public.is_allowed() and exists (select 1 from public.sq_connections c where c.id = connection_id and c.owner_id = auth.uid()));
create policy sq_events_select on public.sq_events for select to authenticated
  using (public.is_allowed() and exists (select 1 from public.sq_connections c where c.id = connection_id and c.owner_id = auth.uid()));
