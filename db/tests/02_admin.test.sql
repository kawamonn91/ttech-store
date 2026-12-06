-- pgTAP: 管理機能(20260925000000_admin.sql)の検証。素の PostgreSQL(db/compose.yml)の上で動く。
--   * 管理者専用アプリが最新リリースのビューに出ないこと
--   * BAN の判定(is_user_banned)・管理者向けのユーザー一覧・監査ログ
--   * 報告の登録(diary_report_entry_as)と、DB からの通知のしくみがもう無いこと
--   (BAN 中の人の読み書きの拒否は、フェーズ7 からログインの判定と Web のコードが受け持つ。API の試験で確かめる)
-- 実行: web で npm run test:db(フェーズ6 より前の、代用品を入れて動かす版の記録は db/archive/sql-tests/admin)
begin;
select plan(12);

-- ---------------------------------------------------------------- フィクスチャ(postgres 権限で投入)
insert into public.ba_user (id, name, email) values
  ('a1000000-0000-0000-0000-00000000000a', '', 'adm-alice@example.com'),
  ('b1000000-0000-0000-0000-00000000000b', '', 'adm-bob@example.com'),
  ('e1000000-0000-0000-0000-00000000000e', '', 'adm-admin@example.com');
update public.profiles set role = 'admin' where id = 'e1000000-0000-0000-0000-00000000000e';
update public.profiles set display_name = 'アリス' where id = 'a1000000-0000-0000-0000-00000000000a';

insert into public.developers (user_id, name, contact_email, status)
values ('e1000000-0000-0000-0000-00000000000e', 'T-tech', 'adm-admin@example.com', 'approved');

insert into public.apps (id, slug, package_name, developer_id, name, status, admin_only) values
  ('aa100000-0000-0000-0000-000000000001', 'adm-public-app', 'com.example.admpub', 'e1000000-0000-0000-0000-00000000000e', '公開アプリ', 'published', false),
  ('aa100000-0000-0000-0000-000000000002', 'adm-private-app', 'com.example.admprv', 'e1000000-0000-0000-0000-00000000000e', '管理アプリ', 'published', true);
insert into public.app_releases (app_id, version_name, version_code, apk_key, sha256, signing_cert_sha256, status) values
  ('aa100000-0000-0000-0000-000000000001', '1.0', 1, 'k1', repeat('a', 64), repeat('b', 64), 'published'),
  ('aa100000-0000-0000-0000-000000000002', '1.0', 1, 'k2', repeat('c', 64), repeat('d', 64), 'published');

insert into public.diary_entries (id, user_id, body, visibility) values
  ('11100000-0000-0000-0000-000000000001', 'a1000000-0000-0000-0000-00000000000a', 'Aliceの公開投稿', 'public'),
  ('11100000-0000-0000-0000-000000000002', 'b1000000-0000-0000-0000-00000000000b', 'Bobの公開投稿', 'public');

-- ---------------------------------------------------------------- 1. 管理者専用アプリは最新リリースのビューに出ない
select is((select count(*) from public.latest_releases where app_id in ('aa100000-0000-0000-0000-000000000001', 'aa100000-0000-0000-0000-000000000002')),
  1::bigint, '最新リリースのビューに管理者専用アプリは出ない');

-- ---------------------------------------------------------------- 2. BAN の判定
select is(public.is_user_banned('a1000000-0000-0000-0000-00000000000a'), false, 'BANされていない利用者は false');
update public.profiles set banned_at = now(), ban_reason = '迷惑行為' where id = 'a1000000-0000-0000-0000-00000000000a';
select is(public.is_user_banned('a1000000-0000-0000-0000-00000000000a'), true, 'BANされた利用者は true');
update public.profiles set banned_at = null, ban_reason = null where id = 'a1000000-0000-0000-0000-00000000000a';

-- ---------------------------------------------------------------- 3. 管理者向けのユーザー一覧・監査ログ
select is((select count(*) from public.admin_list_users('adm-')), 3::bigint, 'ユーザー一覧を取得できる(検索語で絞れる)');
select is((select diary_count from public.admin_list_users('adm-alice')), 1::bigint, '一覧に投稿数が入る');
select is((select count(*) from public.admin_list_users('%')), (select count(*) from public.admin_list_users('')), 'ワイルドカードは検索語として効かない');
insert into public.admin_audit_log (admin_id, action, target_type, target_id) values ('e1000000-0000-0000-0000-00000000000e', 'user.ban', 'user', 'x');
select is((select count(*) from public.admin_audit_log), 1::bigint, '監査ログを書ける');

-- ---------------------------------------------------------------- 4. 報告と通知(通知はフェーズ5 で Web の処理に移した)
select lives_ok(
  $$ select public.diary_report_entry_as('b1000000-0000-0000-0000-00000000000b', '11100000-0000-0000-0000-000000000001', 'spam', '通知のテスト') $$,
  '報告は登録できる'
);
select is((select count(*) from public.diary_reports where entry_id = '11100000-0000-0000-0000-000000000001'), 1::bigint, '報告が保存されている');
select is(
  (select count(*) from pg_trigger where tgname in ('diary_reports_notify', 'review_reports_notify', 'developers_notify') and not tgisinternal),
  0::bigint,
  '通知のトリガーはもう無い'
);
select is(to_regclass('private.notify_settings'), null, '通知先の設定の表はもう無い');
select is(to_regprocedure('private.notify_admin(text, text)'), null, 'pg_net で Web を呼ぶ関数はもう無い');

select * from finish();
rollback;
