-- 20261212000000_drop_rls は、SQL では戻さない(全部のポリシー・関数・ロールを作り直すのは現実的でないため)。
-- 戻すときは、適用の直前のバックアップ(Backup-ProdDb "phase7-step6")から戻す。手順は docs/supabase-removal/ops.md の 6-4。
-- 手元では npm run stack:start で作り直す。
select 1;
