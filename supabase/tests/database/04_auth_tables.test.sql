-- pgTAP: Better Auth の表と TOTP の表(フェーズ4)が、PostgREST のロール(anon・authenticated)から読めないこと。
-- パスワードのハッシュとセッションのトークンが入るので、権限そのものが無いこと(42501)を確かめる。
begin;
select plan(13);

select ok(not has_table_privilege('anon', t, 'select'), 'anon は ' || t || ' を読めない')
from unnest(array['public.ba_user', 'public.ba_session', 'public.ba_account', 'public.ba_verification', 'public.mfa_totp']) as t;

select ok(not has_table_privilege('authenticated', t, 'select'), 'authenticated は ' || t || ' を読めない')
from unnest(array['public.ba_user', 'public.ba_session', 'public.ba_account', 'public.ba_verification', 'public.mfa_totp']) as t;

select is(
  (select count(*) from pg_tables where schemaname = 'public' and tablename in ('ba_user', 'ba_session', 'ba_account', 'ba_verification', 'mfa_totp') and rowsecurity),
  5::bigint,
  '5つの表はすべて RLS が有効'
);

select set_config('request.jwt.claims', '{"role":"authenticated","sub":"00000000-0000-0000-0000-0000000000e1"}', true);
set local role authenticated;
select throws_ok($$ select password from public.ba_account $$, '42501', null, 'ログイン中でもパスワードのハッシュは読めない');
select throws_ok($$ select token from public.ba_session $$, '42501', null, 'ログイン中でもセッションのトークンは読めない');

select * from finish();
rollback;
