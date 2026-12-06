# データベースのマイグレーションの手順

DB(素の PostgreSQL 15)のスキーマを変えるときの決まりと、本番に適用する方法。
本番のサーバーの場所・接続先は公開しない(値は `web/.env.prod.local` にあり、運用の関数が読む)。

---

## 1. 原則

> **【重要原則】セキュリティ・権限の修正のマイグレーションは、本番に適用し、確かめてからコードを push / デプロイする。**

- 公開リポジトリなので、先に push すると、塞ぐ前の穴の場所を公開することになる。
- コードが新しいスキーマや関数を前提にしている場合、未適用のままコードを反映すると、権限チェックの不整合や予期しないエラーになる。

---

## 2. ファイルの置き場

- 新しいマイグレーションは `db/migrations/<YYYYMMDDHHMMSS>_<内容>.sql`。**適用済みのファイルは書き換えない。**
- 元に戻す SQL を `db/rollback/<同じ名前>.down.sql` に必ず一緒に作る。最後の行は `delete from ops.applied_migrations where name = '<同じ名前(拡張子なし)>';`。
- 適用済みのものは表 `ops.applied_migrations` に名前が記録される。
- 新しい表の権限(`grant`)は、マイグレーションの中で明示する(既定の権限は付けていない)。
- 2026-12 より前(Supabase の頃)のマイグレーションは `db/archive/supabase-migrations/` に記録として残し、`db/migrations/*_baseline.sql` にまとめてある(適用しない)。

## 3. 手元で確かめる

```powershell
Set-Location C:\dev\appstore\web
npm run stack:start   # db/compose.yml の DB を起動して作り直す(bootstrap → 全マイグレーション → seed)
npm run test:db       # pgTAP(db/tests/)
npm run test:api      # Web の API の試験
npm run db:types      # スキーマを変えたら Kysely の型を作り直す
```
`down.sql` → もう一度適用、が通ることも確かめる。

## 4. 本番に適用する

運用の関数([supabase-removal/ops.md](supabase-removal/ops.md))を使う。必ず先にバックアップを取る。
```powershell
Import-Module C:\dev\appstore\web\scripts\ops\ops.psm1 -Force
Backup-ProdDb "<ラベル>"
Invoke-ProdMigration C:\dev\appstore\db\migrations\<名前>.sql   # 適用済みなら何もしない。適用したら ops.applied_migrations に記録
```
戻すときは `Invoke-ProdSqlFile C:\dev\appstore\db\rollback\<名前>.down.sql`。

## 5. 適用を確かめる SQL

```sql
-- 適用済みのマイグレーション
select name, applied_at from ops.applied_migrations order by name desc limit 10;

-- RLS とポリシーが残っていないか(フェーズ7 で RLS をやめた。権限は Web のコード src/lib/authz.ts で判定する。どちらも 0 になる)
select count(*) filter (where rowsecurity) from pg_tables where schemaname = 'public';
select count(*) from pg_policies where schemaname = 'public';
```
