-- 20261211000000_disable_rls の取り消し: 切る前に RLS が有効だった表の RLS を有効に戻し、ttech_web への直接の権限を外す
do $$ declare r record; begin
  for r in select schemaname, tablename from ops.rls_tables_before_disable loop
    execute format('alter table %I.%I enable row level security', r.schemaname, r.tablename);
  end loop;
end $$;

revoke execute on all functions in schema public from ttech_web;
revoke usage, select on all sequences in schema public from ttech_web;
revoke select, insert, update, delete on all tables in schema public from ttech_web;
revoke usage on schema public, private from ttech_web;

drop table ops.rls_tables_before_disable;
delete from ops.applied_migrations where name = '20261211000000_disable_rls';
