-- フェーズ7 の 7-5: public・private の全部の表の RLS を切る。権限の判定は Web のコード(src/lib/authz.ts など)が行う。
-- ポリシーは消さない(すぐ戻せるように)。戻すときは db/rollback/20261211000000_disable_rls.down.sql。
-- 切る前に RLS が有効だった表の一覧を ops.rls_tables_before_disable に残し、戻すときに使う。
-- あわせて、Web のロール ttech_web が、ロールを切り替えずに(7-6 の withDb で)読み書きできるよう、直接の権限を与える。
-- (今も service_role に切り替えれば同じことができるので、Web ができることは広がらない)

create table ops.rls_tables_before_disable (
  schemaname name not null,
  tablename name not null,
  primary key (schemaname, tablename)
);

insert into ops.rls_tables_before_disable (schemaname, tablename)
select schemaname, tablename from pg_tables where schemaname in ('public', 'private') and rowsecurity;

do $$ declare r record; begin
  for r in select schemaname, tablename from ops.rls_tables_before_disable loop
    execute format('alter table %I.%I disable row level security', r.schemaname, r.tablename);
  end loop;
end $$;

grant usage on schema public, private to ttech_web;
grant select, insert, update, delete on all tables in schema public to ttech_web;
grant usage, select on all sequences in schema public to ttech_web;
grant execute on all functions in schema public to ttech_web;
