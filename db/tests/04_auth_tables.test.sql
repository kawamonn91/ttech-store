-- pgTAP: Better Auth の表と TOTP の表(フェーズ4)の権限と、ログインまわりの関数。
-- パスワードのハッシュとセッションのトークンが入るので、Web(ttech_web)とログイン(ttech_auth)のロール以外には権限が無いことを確かめる。
-- フェーズ7 で、Supabase の頃のロール(anon・authenticated・service_role)と auth スキーマは消した。
begin;
select plan(10);

select ok(not has_table_privilege('public', t, 'select'), 'だれでも(PUBLIC)は ' || t || ' を読めない')
from unnest(array['public.ba_user', 'public.ba_session', 'public.ba_account', 'public.ba_verification', 'public.mfa_totp']) as t;

select is((select count(*) from pg_roles where rolname in ('anon', 'authenticated', 'service_role')), 0::bigint, 'Supabase の頃のロールはもう無い');
select is(to_regnamespace('auth'), null, 'auth スキーマ(auth.uid() など)はもう無い');

-- ---------------------------------------------------------------- 書き換えた関数(マイグレーション B)
insert into public.ba_user (id, name, email) values
  ('a4000000-0000-0000-0000-00000000000a', '', 'auth-admin@example.com'),
  ('a4000000-0000-0000-0000-00000000000b', '', 'auth-google@example.com');
update public.profiles set role = 'admin' where id = 'a4000000-0000-0000-0000-00000000000a';
insert into public.ba_account (id, "accountId", "providerId", "userId") values
  (gen_random_uuid(), '1234567890', 'google', 'a4000000-0000-0000-0000-00000000000b');

select is((select display_name from public.profiles where id = 'a4000000-0000-0000-0000-00000000000a'), 'auth-admin', '新しいユーザーのプロフィールは、名前が空ならメールの @ の前');
select is((select provider from public.admin_list_users('auth-google')), 'google', 'ユーザー一覧: Google の紐づけがあれば google');
select is((select provider from public.admin_list_users('auth-admin')), 'email', 'ユーザー一覧: なければ email');

select * from finish();
rollback;
