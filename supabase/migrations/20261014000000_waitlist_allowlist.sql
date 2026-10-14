-- Invite-only access. Everyone can sign in; only allowlisted emails can create a business.
-- Everyone else is recorded on the waitlist and shown the waitlist page.

create table public.allowed_emails (
  email text primary key check (email = lower(btrim(email)))
);

create table public.waitlist (
  email text primary key check (email = lower(btrim(email))),
  created_at timestamptz not null default now()
);

-- No policies on either table: only the functions below (and the service role) can touch them.
alter table public.allowed_emails enable row level security;
alter table public.waitlist enable row level security;
revoke all on public.allowed_emails, public.waitlist from anon, authenticated;

insert into public.allowed_emails (email) values ('dhairyagurnani@gmail.com');

-- The email comes from the signed token, not from anything the client can edit.
create or replace function public.is_allowed()
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.allowed_emails
    where email = lower(btrim(coalesce(auth.jwt() ->> 'email', '')))
  );
$$;

create or replace function public.join_waitlist()
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  who text := lower(btrim(coalesce(auth.jwt() ->> 'email', '')));
begin
  if who = '' or public.is_allowed() then
    return;
  end if;
  insert into public.waitlist (email) values (who) on conflict do nothing;
end;
$$;

revoke execute on function public.is_allowed() from public, anon;
revoke execute on function public.join_waitlist() from public, anon;
grant execute on function public.is_allowed() to authenticated, service_role;
grant execute on function public.join_waitlist() to authenticated, service_role;

-- The gate: creating a business (and so everything under it) needs the allowlist.
drop policy businesses_insert on public.businesses;
create policy businesses_insert on public.businesses for insert to authenticated
  with check (owner_id = auth.uid() and public.is_allowed());

-- Every read and write under a business goes through is_business_member, so tying it to the
-- allowlist also locks the data of anyone who is later removed from the list.
create or replace function public.is_business_member(b uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select public.is_allowed() and exists (
    select 1 from public.business_members
    where business_id = b and user_id = auth.uid()
  );
$$;
