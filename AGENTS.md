# エージェント向けの指示

## フォルダ構成(パスを推測する前に見る)

- `web/` — Next.js(store.kawamonn.com)。ストア用スクリプトは `web/scripts/`(`publish-app.mjs`・`set-app-icon.mjs` など)
- `store-app/` — ストアアプリ。コードは `store-app/app/src/main/java/com/kawamonn/store/`、画面は `ui/`(`ui/account/`・`ui/auth/` など)。`native-apps/` の下ではない
- `native-apps/` — 配布アプリの Gradle マルチモジュール(一覧は `native-apps/settings.gradle.kts`)。各アプリのコードは `native-apps/<slug>/src/main/java/com/ttech/<slug からハイフンを除いた名前>/`(例: `drive-record` → `com/ttech/driverecord`)。例外: `ttech-admin` → `com/ttech/admin`、`track-common` → `com/ttech/track`
- `workers/scan/` — APK の検査、`db/` — DB(マイグレーション・pgTAP・手元の DB のコンテナ)、`docs/` — 手順書と計画書

## アプリを公開するとき

- `publish-app.mjs` の前に `versionCode` を上げる。同じ versionCode だと DB が 409(`(app_id, version_code)` の重複)を返して失敗する
- 公開は、PR の CI が通って main にマージしてから行う
- 署名済みの APK は CD で作る。main で `アプリ名/v版` のタグ（`weight-log/v2.0.2` など）を push すると GitHub Releases に置かれる。手順と鍵の登録は [docs/release.md](docs/release.md)
- 掲載文の更新は `update-listing.mjs`。スクリーンショットの撮り直しは `add-screenshot.mjs` の1枚目に `--reset` を付ける(前のものが消える)

## リファクタリング計画

- リファクタリング計画は [docs/refactoring-plan.md](docs/refactoring-plan.md) にある。
- **計画の実行(または計画の一部の実行)を頼まれたら、コードを変更する前に、計画書の「着手前に決めておくべき事項」のうち「決定」が空欄の項目を持ち主に確認し、了承を得ること。**
  決まった内容は、計画書の「決定」の列に日付つきで書き込んでから作業を始める。
- 作業を進めたら、計画書の冒頭の「状態」と、各項目の進み具合を更新する。

## Supabase 依存をなくす計画

- 計画は [docs/supabase-removal-plan.md](docs/supabase-removal-plan.md) にある。
- 実行の手順書は [docs/supabase-removal/README.md](docs/supabase-removal/README.md) から始まる。実行する前に README の「作業のルール」を読むこと。
- 実行を頼まれたときの扱いは、上のリファクタリング計画と同じ(「決定」が空欄の項目を先に確認し、日付つきで書き込んでから始める)。

## DB の変更

- マイグレーションは `db/migrations/<YYYYMMDDHHMMSS>_<内容>.sql`、戻しは `db/rollback/<同じ名前>.down.sql`。適用済みのファイルは書き換えない
- **DB に RLS は無い**(2026-12-06 にやめた)。Web は `withDb` で直接読み書きするので、新しい API では必ず先にログイン・管理者(`getAdminUser`)・開発者の確認をし、利用者ごとの絞り込みは `web/src/lib/authz.ts` と `where` で書く。API の試験(`tests/api/authz-expected.ts` の権限の表)に行を足す
- 手元では `cd web && npm run stack:start` → `npm run test:db`・`npm run test:api`。本番の適用は `Invoke-ProdMigration`(手順は [docs/db-migration.md](docs/db-migration.md))

## ブランチ・PR・自動マージ・Jira（`KC`）連携

- **main へ直接 push しない**。最新の `origin/main` から作業ブランチを切り、`.github/pull_request_template.md` の 5 見出し（`Jira` / `作業概要` / `影響範囲` / `確かめたこと` / `新たに発生する可能性のあるタスク`）で PR を作る（出す前に `PR_TITLE='…' PR_BODY="$(cat 本文.md)" python .github/scripts/pr-format.py` で確認）。
- **CI（`build`）と `pr-format` の両方が通ると、`auto-merge.yml` が自動で `main` にマージする**（下書き・fork は対象外）。
- チケットがある作業は `KC-番号` をブランチ名・PR 題名・コミットメッセージの先頭に書き、`## Jira` に `https://kawamonn91.atlassian.net/browse/KC-番号` を載せる（チケット無しなら「`- なし（理由）`」）。
- **改善リスト（`followups.yml`）**: 「新たに発生する可能性のあるタスク」の箇条書き（`なし` 以外）は、マージ後に Jira（`KC`）のエピック **`KC-9`（T-tech Store）** 配下へ「改善候補」として自動登録される。
- **公開リポジトリのため、内部情報（自宅サーバーの構成・IP・トンネル ID・`.env`・秘密鍵・個人情報）を絶対にコミットしない**。
