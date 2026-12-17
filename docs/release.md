# CD（ストアアプリと管理アプリのリリース版）

> 配布アプリ（小さなアプリ・pocket-dev・あおいろ帳簿など）は 2026-12-15 にそれぞれのリポジトリへ移した。
> 小さなアプリは `kawamonn91/ttech-apps`（同じ仕組みの `release-app.yml`・`auto-release.yml` がある）、pocket-dev は `kawamonn91/pocket-dev`（`android/v*` のタグ）。
> それらの Release も、下の「自動公開」で raspi1 がストアへ公開する（`auto-publish-apps.sh` の `AUTO_PUBLISH_REPOS`）。

`.github/workflows/release-app.yml`（ジョブ `release`）が、署名済みのリリース版を作って GitHub Releases に置く。
T-tech Store への公開は、登録済みのアプリなら raspi1 が自動で行う（下の「自動公開」）。新しいアプリの初回だけ、手元から `web/scripts/publish-app.mjs` で行う。どちらも、本番の DB と R2 の鍵を GitHub に置かないため。
Web（store.kawamonn.com）は対象外で、`main` へのマージ後に本番サーバーへ自動反映される（手元の `web/scripts/deploy-web.ps1` も利用可）。

## 動き

`アプリ名/v版` のタグを push すると動く。アプリ名は `store-app` か `ttech-admin`（管理アプリ、`admin-app/`）。

| タグの例 | 作るもの |
| --- | --- |
| `store-app/v0.6.5` | ストアアプリ（`ttech-store-0.6.5.apk`） |
| `ttech-admin/v1.2.0` | 管理アプリ（`ttech-admin-1.2.0.apk`） |

1. タグの版が、そのアプリの `build.gradle.kts` の `versionName` と合っているか確かめる
2. GitHub Secrets の `SIGNING_<アプリ名>`（大文字にして `-` を `_` に。`store-app` → `SIGNING_STORE_APP`）から、鍵の束をアプリのフォルダに展開する
3. そのアプリの単体テストとリリース版のビルド
4. `apksigner` で署名を確かめる。証明書の SHA-256 が、ストアに出している版と同じか（ワークフローに書いてある値）も見る
5. APK と `SHA256SUMS` を GitHub Releases に置く（リリースの名前はタグと同じ）

手で動かす（`gh workflow run release-app.yml -f app=ttech-admin`）と、4 までを行ってリリースは作らない（CD の動作確認用）。

## GitHub Secrets

アプリごとに 1 つ。中身は、そのアプリのフォルダの次のファイルを tar.gz にまとめて base64 にしたもの。

- `keystore.properties` と、そこに書いた署名鍵（`*.jks`）
- store-app は `googleWebClientId` だけを書いた `local.properties`（Google ログイン）も

登録（し直し）は `bash tools/set-release-secrets.sh`（全部）か `bash tools/set-release-secrets.sh ttech-admin`（指定したものだけ）。
手元のファイルから読み、値をコマンドの引数に出さずに標準入力から `gh secret set` に渡す。

## 新しい版を出す

1. 作業ブランチで、そのアプリの `versionCode` を 1 つ上げ、`versionName` を変える（同じ versionCode だと公開で 409 になる）
2. PR を作り、CI が通って main にマージされるのを待つ
3. main でタグを付けて push し、`release-app` が終わるのを待つ

   ```bash
   git switch main && git pull --ff-only
   git tag ttech-admin/v1.2.0 && git push origin ttech-admin/v1.2.0
   gh run watch "$(gh run list --workflow release-app.yml --limit 1 --json databaseId -q '.[0].databaseId')"
   ```

4. Releases の APK を手元に取り、本番用の DB / R2 の環境変数（`DATABASE_URL`・`ADMIN_USER_ID`・`R2_*`）を読み込んだうえで `publish-app.mjs` で出す

   ```bash
   gh release download ttech-admin/v1.2.0 -R kawamonn91/ttech-store -p '*.apk' -D "$SP"
   cd web
   # 本番の環境変数を現在のシェルへ読み込んでから実行する
   node scripts/publish-app.mjs --apk "$SP/ttech-admin-1.2.0.apk" --notes "…" --publish
   ```

## アプリを足したとき

配布アプリはこのリポジトリには足さない。小さなアプリは `kawamonn91/ttech-apps` の AGENTS.md の手順で足す。
どのリポジトリでも、最初の版は上の「新しい版を出す」の 4 のように手元の `publish-app.mjs` で公開する。`publish-app.mjs` に `--name`・`--short-desc`・`--description`・`--category` を付け、続けて `add-screenshot.mjs` で画像を足す。2 回目の版からは自動公開になる

### 初回の登録を自動にしない理由（2026-12-12 に検討。KC-29）

初回も自動にすることはできるが、今は手で行うままにする。

- 掲載名・説明・分類・スクリーンショット・公開の範囲（`--admin-only`）は、人が決めて目で確かめるもので、自動にしても書く手間は減らない
- 署名鍵の登録（2・3）は、初回にどのみち手で行う。鍵の取り違えに気づける最後の機会でもある
- パッケージ名と slug は公開後に変えにくい。誤ってマージしたものが、そのまま公開されるのを防ぐ
- 新しいアプリは 2026 年 10 月以降で 2 回だけで、減らせるのは 1 回あたり 1 コマンドほど

月に 2〜3 本ほど足すようになったら、掲載文を各アプリのフォルダのファイル（例: `store-listing.json`）に置き、下書きでの登録までを自動にして、公開だけ管理画面で押す形を検討する。

## 自動公開（2026-12-08〜）

持ち主（`kawamonn91`）の PR で、アプリの `versionCode` を上げてマージすると、ストアまで自動で公開される。手で行うのは、版を上げて PR を出すことだけ。

- 手元からの公開・自動公開（どちらも `publish-app.mjs`）でも、Web からのアップロードと同じ自動審査（`web/src/lib/policy.ts` の `evaluatePolicy`）を行い、結果（`policy_verdict`・`policy_findings`）をリリースに記録する（2026-12-17〜）。運営のアプリなので要確認でも公開は続け、明らかな不正（デバッグ署名・ZIP の異常など）なら却下する。要確認の理由は公開の出力とメールに出る

1. マージ後に `auto-release.yml` が動き、PR で `versionCode` が上がったアプリを探す（自動マージのときは `auto-merge.yml` が呼ぶ。手でマージしたときは main への push で動き、マージコミットから PR を探す）。持ち主以外の PR・新しいアプリ（初回の登録）・タグがすでにある版は対象外
2. `release-app.yml` を呼び、タグ `アプリ名/v版` で Release を作る。そのとき CD で APK を検査し、結果と更新内容（PR 本文の「## 作業概要」の箇条書き。無ければ題名）を `auto-publish.json` として Release に置く
3. raspi1 の `web/scripts/ops/auto-publish-apps.sh`（crontab から 3 分おき）が、`auto-publish.json` の付いた新しい Release を見つけ、APK の SHA-256 を照らし合わせてから `publish-app.mjs --inspection … --publish` で公開する。結果はメールで届く。ログは raspi1 の `/home/pi/hdd/pi-home/ops/auto-publish-apps.log`

- 本番の鍵は raspi1 から出ない（GitHub には置かない）。raspi1 は aapt2 を動かせないため、APK の検査は CD の結果を使い、ウイルススキャンだけ raspi1 で行う
- 公開用の追加の値（`ADMIN_USER_ID`・`VT_API_KEY`）は raspi1 の `/home/pi/.config/ttech-store/publish.env`（600）。DB と R2 は Web と同じ `/home/pi/.config/ttech-store/env`
- 止める: raspi1 で `touch /home/pi/hdd/pi-home/ops/state/auto-publish-apps.off`。版を上げても公開したくない PR は、Draft にして手でマージするか、マージ後に作られた Release を公開前に消す
- 失敗したときのやり直し: raspi1 の `/home/pi/hdd/pi-home/ops/state/auto-publish-apps.done` からタグの行を消す（次の実行で試し直す）
- 手でタグを push する従来の手順（上の「新しい版を出す」）も使える。その Release には `auto-publish.json` が無いので、自動では公開されない
