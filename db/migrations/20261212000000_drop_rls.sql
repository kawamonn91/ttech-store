-- フェーズ7 の 7-6: RLS の名残を消す。権限の判定は Web のコード(web/src/lib/authz.ts・ログインと管理者の確認)だけで行う。
-- 1. 全部のポリシー(RLS は 20261211000000_disable_rls で切ってある)
-- 2. auth.uid() などを使う関数(Web は 7-2 で足した *_as の版を呼んでいる)
-- 3. auth スキーマ(uid・role・jwt)
-- 4. Supabase の頃のロール anon・authenticated・service_role(Web は ttech_web、ログインは ttech_auth で直接つなぐ)
-- 5. ops.rls_tables_before_disable
-- db/bootstrap.sql はこれらを作ったままにする(baseline がこれらのロールと関数を使うため)。新しい環境でも、このマイグレーションで消える。

do $$ declare r record; begin
  for r in select schemaname, tablename, policyname from pg_policies where schemaname in ('public', 'private') loop
    execute format('drop policy %I on %I.%I', r.policyname, r.schemaname, r.tablename);
  end loop;
end $$;

drop function public.diary_report_entry(uuid, text, text);
drop function public.diary_find_by_friend_code(text);
drop function public.diary_delete_my_account();
drop function public.diary_block_user(uuid);
drop function public.diary_are_friends(uuid, uuid);
drop function public.diary_blocked_between(uuid, uuid);
drop function public.is_admin();
drop function public.is_approved_developer();
drop function public.is_banned();

drop function auth.uid();
drop function auth.role();
drop function auth.jwt();
drop schema auth;

revoke anon, authenticated, service_role from ttech_web;
drop owned by anon, authenticated, service_role;
drop role anon;
drop role authenticated;
drop role service_role;

drop table ops.rls_tables_before_disable;
