-- pgTAP: 開発者プラットフォーム(20260926000000_developer_platform.sql)の検証。
--   * 開発者名が(大文字小文字を区別せず)重複できないこと
--   * 掲載内容の長さの上限
--   * ブロックの関数(diary_block_user_as)が友達関係を消すこと
--   (開発者が直接書き換えられないことなどの権限は、フェーズ7 から Web のコードが受け持つ。API の試験で確かめる)
-- 実行: web で npm run test:db
begin;
select plan(7);

-- ---------------------------------------------------------------- フィクスチャ
insert into public.ba_user (id, name, email) values
  ('d1000000-0000-0000-0000-00000000000d', '', 'dev-carol@example.com'),
  ('d2000000-0000-0000-0000-00000000000d', '', 'dev-dave@example.com');

insert into public.developers (user_id, name, contact_email, status)
values ('d1000000-0000-0000-0000-00000000000d', 'Carol Apps', 'dev-carol@example.com', 'approved');

insert into public.apps (id, slug, package_name, developer_id, name, status) values
  ('dd100000-0000-0000-0000-000000000001', 'carol-app', 'com.example.carol', 'd1000000-0000-0000-0000-00000000000d', 'キャロルのアプリ', 'draft');
insert into public.app_releases (id, app_id, apk_key, status) values
  ('dd200000-0000-0000-0000-000000000001', 'dd100000-0000-0000-0000-000000000001', 'k-carol', 'uploaded');

-- ---------------------------------------------------------------- 1. 既定値
select is((select review_mode from public.developers where user_id = 'd1000000-0000-0000-0000-00000000000d'), 'auto', '新しい開発者の審査は既定で自動(review_mode = auto)');
select is((select auto_approved from public.app_releases where id = 'dd200000-0000-0000-0000-000000000001'), false, 'リリースの auto_approved は既定で false');
select is((select policy_findings from public.app_releases where id = 'dd200000-0000-0000-0000-000000000001'), '[]'::jsonb, 'policy_findings は既定で空の配列');

-- ---------------------------------------------------------------- 2. 開発者名の重複
select throws_ok(
  $$ insert into public.developers (user_id, name, contact_email, status) values ('d2000000-0000-0000-0000-00000000000d', 'CAROL apps', 'dev-dave@example.com', 'approved') $$,
  '23505', null, '開発者名は大文字小文字を区別せず重複できない'
);

-- ---------------------------------------------------------------- 3. DB の制約
select throws_ok(
  $$ update public.apps set description = repeat('あ', 5000) where id = 'dd100000-0000-0000-0000-000000000001' $$,
  '23514', null, '説明が長すぎる更新は、DBが拒否する'
);

-- ---------------------------------------------------------------- 4. ブロック
insert into public.diary_friendships (requester_id, addressee_id, status) values
  ('d1000000-0000-0000-0000-00000000000d', 'd2000000-0000-0000-0000-00000000000d', 'accepted');
select public.diary_block_user_as('d2000000-0000-0000-0000-00000000000d', 'd1000000-0000-0000-0000-00000000000d');
select is((select count(*) from public.diary_blocks where blocker_id = 'd2000000-0000-0000-0000-00000000000d'), 1::bigint, 'ブロックが記録される');
select is((select count(*) from public.diary_friendships where 'd2000000-0000-0000-0000-00000000000d' in (requester_id, addressee_id)), 0::bigint, 'ブロックすると友達関係が消える');

select * from finish();
rollback;
