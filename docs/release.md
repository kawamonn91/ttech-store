# CD（ストアアプリと native-apps のリリース版）

`.github/workflows/release-app.yml`（ジョブ `release`）が、署名済みのリリース版を作って GitHub Releases に置く。
T-tech Store への公開は、ここで作った APK を手元から `web/scripts/publish-app.mjs` で行う（本番の Supabase と R2 の鍵を GitHub に置かないため）。
Web（store.kawamonn.com）は対象外で、`main` へのマージ後に本番サーバーへ自動反映される（手元の `web/scripts/deploy-web.ps1` も利用可）。

## 動き

`アプリ名/v版` のタグを push すると動く。アプリ名は `store-app`、または `native-apps/settings.gradle.kts` に include したモジュール名。

| タグの例 | 作るもの |
| --- | --- |
| `store-app/v0.6.5` | ストアアプリ（`ttech-store-0.6.5.apk`） |
| `weight-log/v2.0.2` | native-apps の weight-log（`weight-log-2.0.2.apk`） |

1. タグの版が、そのアプリの `build.gradle.kts` の `versionName` と合っているか確かめる
2. GitHub Secrets の `SIGNING_<アプリ名>`（大文字にして `-` を `_` に。`store-app` → `SIGNING_STORE_APP`）から、鍵の束をアプリのフォルダに展開する
3. そのアプリの単体テストとリリース版のビルド
4. `apksigner` で署名を確かめる。証明書の SHA-256 が、ストアに出している版と同じか（ワークフローに書いてある値）も見る
5. APK と `SHA256SUMS` を GitHub Releases に置く（リリースの名前はタグと同じ）

手で動かす（`gh workflow run release-app.yml -f app=weight-log`）と、4 までを行ってリリースは作らない（CD の動作確認用）。

## GitHub Secrets

アプリごとに 1 つ。中身は、そのアプリのフォルダの次のファイルを tar.gz にまとめて base64 にしたもの。

- `keystore.properties` と、そこに書いた署名鍵（`*.jks`）
- pocket-dev は `google-oauth.properties`（Drive のログイン）も
- store-app は `googleWebClientId` だけを書いた `local.properties`（Google ログイン）も

登録（し直し）は `bash tools/set-release-secrets.sh`（全部）か `bash tools/set-release-secrets.sh weight-log`（指定したものだけ）。
手元のファイルから読み、値をコマンドの引数に出さずに標準入力から `gh secret set` に渡す。

## 新しい版を出す

1. 作業ブランチで、そのアプリの `versionCode` を 1 つ上げ、`versionName` を変える（同じ versionCode だと公開で 409 になる）
2. PR を作り、CI が通って main にマージされるのを待つ
3. main でタグを付けて push し、`release-app` が終わるのを待つ

   ```bash
   git switch main && git pull --ff-only
   git tag weight-log/v2.0.2 && git push origin weight-log/v2.0.2
   gh run watch "$(gh run list --workflow release-app.yml --limit 1 --json databaseId -q '.[0].databaseId')"
   ```

4. Releases の APK を手元に取り、本番用の Supabase / R2 の環境変数（`NEXT_PUBLIC_SUPABASE_URL`・`SUPABASE_SERVICE_ROLE_KEY`・`R2_*`）を読み込んだうえで `publish-app.mjs` で出す

   ```bash
   gh release download weight-log/v2.0.2 -R kawamonn91/ttech-store -p '*.apk' -D "$SP"
   cd web
   # 本番の環境変数を現在のシェルへ読み込んでから実行する
   node scripts/publish-app.mjs --apk "$SP/weight-log-2.0.2.apk" --notes "…" --publish
   ```

## アプリを足したとき

1. `native-apps/settings.gradle.kts` に include する
2. 鍵の証明書の SHA-256 を `release-app.yml` の `case` に足す（`keytool -list -v -keystore <鍵> -alias <別名> -storepass:env 変数名` の `SHA256:` を、`:` を除いて小文字にしたもの）
3. `bash tools/set-release-secrets.sh <アプリ名>` で鍵を登録する

## 自動公開（2026-12-08〜）

持ち主（`kawamonn91`）の PR で、アプリの `versionCode` を上げてマージすると、ストアまで自動で公開される。手で行うのは、版を上げて PR を出すことだけ。

1. マージ後に `auto-release.yml` が動き、PR で `versionCode` が上がったアプリを探す（自動マージのときは `auto-merge.yml` が呼ぶ。手でマージしたときは main への push で動き、マージコミットから PR を探す）。持ち主以外の PR・新しいアプリ（初回の登録）・タグがすでにある版は対象外
2. `release-app.yml` を呼び、タグ `アプリ名/v版` で Release を作る。そのとき CD で APK を検査し、結果と更新内容（PR 本文の「## 作業概要」の箇条書き。無ければ題名）を `auto-publish.json` として Release に置く
3. raspi1 の `web/scripts/ops/auto-publish-apps.sh`（crontab から 3 分おき）が、`auto-publish.json` の付いた新しい Release を見つけ、APK の SHA-256 を照らし合わせてから `publish-app.mjs --inspection … --publish` で公開する。結果はメールで届く。ログは raspi1 の `/home/pi/hdd/pi-home/ops/auto-publish-apps.log`

- 本番の鍵は raspi1 から出ない（GitHub には置かない）。raspi1 は aapt2 を動かせないため、APK の検査は CD の結果を使い、ウイルススキャンだけ raspi1 で行う
- 公開用の追加の値（`ADMIN_USER_ID`・`VT_API_KEY`）は raspi1 の `/home/pi/.config/ttech-store/publish.env`（600）。DB と R2 は Web と同じ `/home/pi/.config/ttech-store/env`
- 止める: raspi1 で `touch /home/pi/hdd/pi-home/ops/state/auto-publish-apps.off`。版を上げても公開したくない PR は、Draft にして手でマージするか、マージ後に作られた Release を公開前に消す
- 失敗したときのやり直し: raspi1 の `/home/pi/hdd/pi-home/ops/state/auto-publish-apps.done` からタグの行を消す（次の実行で試し直す）
- 手でタグを push する従来の手順（上の「新しい版を出す」）も使える。その Release には `auto-publish.json` が無いので、自動では公開されない
