-- 運用: どのマイグレーションを本番に適用したかを記録する表(docs/supabase-removal/ops.md)
create schema if not exists ops;
revoke all on schema ops from public;

create table if not exists ops.applied_migrations (
  name text primary key,
  applied_at timestamptz not null default now()
);

insert into ops.applied_migrations (name) values
  ('20260920000000_init'),
  ('20260922000000_diary'),
  ('20260924000000_diary_safety'),
  ('20260925000000_admin'),
  ('20260926000000_developer_platform'),
  ('20261022000000_security_hardening'),
  ('20261027000000_ops_schema'),
  -- 2026-12-05 に本番へ手で適用済み(セキュリティ監査の修正)
  ('20261205000000_audit_security_fixes')
on conflict (name) do nothing;
