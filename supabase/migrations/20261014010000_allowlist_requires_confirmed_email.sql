-- Defense in depth: the allowlist matches the account's stored email AND requires it to be confirmed.
-- Today email confirmation is on, so an unconfirmed account can never sign in. This keeps the gate
-- closed even if confirmations were ever switched off, when anyone could register someone else's address.
create or replace function public.is_allowed()
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1
    from auth.users u
    join public.allowed_emails a on a.email = lower(btrim(u.email))
    where u.id = auth.uid()
      and u.email_confirmed_at is not null
  );
$$;
