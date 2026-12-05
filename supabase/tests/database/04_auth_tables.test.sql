-- pgTAP: Better Auth の表と TOTP の表(フェーズ4)が、PostgREST のロール(anon・authenticated)から読めないこと。
-- パスワードのハッシュとセッションのトークンが入るので、権限そのものが無いこと(42501)を確かめる。
begin;
select plan(19);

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

-- ---------------------------------------------------------------- 書き換えた関数(マイグレーション B)
reset role;
insert into public.ba_user (id, name, email) values
  ('a4000000-0000-0000-0000-00000000000a', '', 'auth-admin@example.com'),
  ('a4000000-0000-0000-0000-00000000000b', '', 'auth-google@example.com');
update public.profiles set role = 'admin' where id = 'a4000000-0000-0000-0000-00000000000a';
insert into public.ba_account (id, "accountId", "providerId", "userId") values
  (gen_random_uuid(), '1234567890', 'google', 'a4000000-0000-0000-0000-00000000000b');

select is((select display_name from public.profiles where id = 'a4000000-0000-0000-0000-00000000000a'), 'auth-admin', '新しいユーザーのプロフィールは、名前が空ならメールの @ の前');

select set_config('request.jwt.claims', '{"role":"authenticated","sub":"a4000000-0000-0000-0000-00000000000a","aal":"aal1"}', true);
select ok(public.is_admin(), 'TOTP 未登録の管理者は aal1 でも管理者');

insert into public.mfa_totp (user_id, secret_ciphertext, verified_at) values ('a4000000-0000-0000-0000-00000000000a', 'x', now());
select ok(not public.is_admin(), 'TOTP を登録済みの管理者は aal1 では管理者でない');
select set_config('request.jwt.claims', '{"role":"authenticated","sub":"a4000000-0000-0000-0000-00000000000a","aal":"aal2"}', true);
select ok(public.is_admin(), 'TOTP を登録済みの管理者は aal2 なら管理者');

select is((select provider from public.admin_list_users('auth-google')), 'google', 'ユーザー一覧: Google の紐づけがあれば google');
select is((select provider from public.admin_list_users('auth-admin')), 'email', 'ユーザー一覧: なければ email');

select * from finish();
rollback;
