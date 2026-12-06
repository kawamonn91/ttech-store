-- 20261206000000_better_auth_tables の戻し(ops.md の 6-1)
drop policy if exists profiles_select_auth on public.profiles;
drop table if exists public.mfa_totp, public.ba_verification, public.ba_account, public.ba_session, public.ba_user cascade;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'ttech_auth') then
    execute 'revoke all on schema public from ttech_auth';
    execute 'revoke all on public.profiles from ttech_auth';
    execute 'drop role ttech_auth';
  end if;
end $$;
delete from ops.applied_migrations where name = '20261206000000_better_auth_tables';
