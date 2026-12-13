-- TEST ONLY. Minimal stand-in for what Supabase provides, so the migrations can run on a plain Postgres 15/16.
-- Includes the one Supabase behaviour that matters for permissions: default privileges that grant EXECUTE on every new
-- function in "public" to anon, authenticated and service_role (this is what the real platform does).
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin noinherit; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin noinherit; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin noinherit bypassrls; end if;
end $$;
grant anon, authenticated, service_role to current_user;
create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;
create schema if not exists auth;
create table auth.users (id uuid primary key, is_anonymous boolean default false);
-- same shape as Supabase's auth.uid(): an unset or EMPTY claims setting (what a pooled connection returns after a transaction) means "nobody"
create function auth.uid() returns uuid language sql stable as $$
  select (coalesce(nullif(current_setting('request.jwt.claim.sub', true), ''), (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')))::uuid $$;
grant usage on schema public, extensions to anon, authenticated, service_role;
-- Supabase default privileges (public schema): everything new is executable by the API roles.
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
