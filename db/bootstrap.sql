-- 素の PostgreSQL に、これまで Supabase が用意していたものを作る。baseline のマイグレーションがこれらを使うため。
-- ロール anon・authenticated・service_role と auth スキーマは、最後のマイグレーション 20261212000000_drop_rls で消える(フェーズ7)。
-- 何度流してもよい。パスワードは、手元は web/tests/support/db-roles.sql、本番は移行のときに設定する
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin noinherit; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin noinherit; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin noinherit bypassrls; end if;
  if not exists (select 1 from pg_roles where rolname = 'ttech_web') then create role ttech_web login noinherit; end if;
  if not exists (select 1 from pg_roles where rolname = 'ttech_auth') then create role ttech_auth login; end if;
end $$;
grant anon, authenticated, service_role to ttech_web;

create schema if not exists auth;
grant usage on schema auth to anon, authenticated, service_role, ttech_auth;

-- Supabase の auth.uid()・auth.role()・auth.jwt() と同じ定義(request.jwt.claims を読むだけ)
create or replace function auth.uid() returns uuid language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claim.sub', true), ''), (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'))::uuid
$$;
create or replace function auth.role() returns text language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claim.role', true), ''), (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'))::text
$$;
create or replace function auth.jwt() returns jsonb language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claim', true), ''), nullif(current_setting('request.jwt.claims', true), ''))::jsonb
$$;

create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;
grant usage on schema public to anon, authenticated, service_role, ttech_auth;
