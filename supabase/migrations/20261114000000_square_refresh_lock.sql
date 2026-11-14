-- Serialise Square token refreshes per connection. Square rotates refresh tokens, so two requests that
-- refresh at the same moment can leave one of them holding a token Square has already replaced.
-- A request takes the lock with a conditional update (refresh_locked_until < now()); others wait and re-read.
-- '-infinity' (not null) means unlocked, so a single "less than now" check covers both cases.
alter table public.sq_tokens
  add column refresh_locked_until timestamptz not null default '-infinity';
