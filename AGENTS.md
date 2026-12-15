# T-tech Store — エージェント向けの指示

公開リポジトリ。`CLAUDE.md`・`GEMINI.md` はこのファイルを読み込む。

## フォルダ構成

- `web/` — Next.js（store.kawamonn.com）。ストア用スクリプトは `web/scripts/`（`publish-app.mjs`・`set-app-icon.mjs` 等）
- `store-app/` — ストアアプリ（`store-app/app/src/main/java/com/kawamonn/store/`、`ui/`）
- `admin-app/` — 管理アプリ（com.ttech.admin、管理者専用で配布）
- **配布アプリのソースはここに置かない**（ストアは APK の審査と配布だけ）。小さなアプリは `kawamonn91/ttech-apps`、サーバーを持つ・非公開のアプリは各自のリポジトリ（日記・pocket-dev・aoiro など）。それらの Release（`auto-publish.json` 付き）は raspi1 の `auto-publish-apps.sh` が公開する
- `workers/scan/` — APK 検査、`db/` — マイグレーション・pgTAP・compose、`docs/` — 手順書と計画書

## 設計・運用ルール

- **DB と認可**: DB に RLS は無い（Web の `withDb` が直接読み書きする）。新 API では必ずログイン・管理者（`getAdminUser`）・開発者の確認と `web/src/lib/authz.ts`＋`where` の絞り込みを書き、`tests/api/authz-expected.ts` に行を足す（漏れは `routes-inventory.test.ts` が CI で検知）
- **マイグレーション**: `db/migrations/<YYYYMMDDHHMMSS>_<内容>.sql` と `db/rollback/<同名>.down.sql` をペアで追加（既存ファイル編集禁止・ペア有無は CI で検査）。本番適用は `Invoke-ProdMigration`（[docs/db-migration.md](docs/db-migration.md)）
- **アプリ公開**: PR の CI 通過・`main` マージ後に行う。`publish-app.mjs` 前に `versionCode` を上げる（重複 409）。署名済み APK は `アプリ名/v版` タグ push で CD 生成（[docs/release.md](docs/release.md)）。掲載文は `update-listing.mjs`、スクショ撮り直しは 1枚目に `--reset`
- **リファクタリング計画**（[docs/refactoring-plan.md](docs/refactoring-plan.md)）: 実行前に「着手前に決めておくべき事項」の空欄を持ち主に確認し日付付きで記入してから着手。進捗も更新する

## ブランチ・PR・自動マージ・Jira（`KC`）

- **main へ直接 push しない**。最新 `origin/main` から作業ブランチを切り、`.github/pull_request_template.md` 形式で PR を作成（事前に `pr-format.py` で検証）
- `build` と `pr-format` 両方通過で `auto-merge.yml` が自動マージ（止めたい時は Draft）
- チケットがある作業は `KC-番号` をブランチ名・PR 題名・コミット先頭と `## Jira` に記載（無しなら `- なし（理由）`）。フォローアップ項目はマージ後にエピック **`KC-9`** 配下へ自動登録される
- 公開リポジトリのため秘密・内部情報のコミット厳禁（SHA 固定・実行権限・文字数上限含め CI `repo-guard.py` で検証）
