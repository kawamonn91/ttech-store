#!/bin/bash
# T-tech Store のアプリの自動公開（docs/release.md の「自動公開」）。raspi1 の crontab から数分おきに動く。
#
# - auto-release.yml が作った GitHub Release（auto-publish.json が付いたもの）を見つけ、APK の SHA-256 を照らし合わせてから、
#   web/scripts/publish-app.mjs で公開する（APK の検査は CD の結果を使う。raspi1 は aapt2 を動かせないため）
# - プル型: GitHub に raspi1 や本番の鍵を置かない。公開の Release は誰でも読めるので、GitHub の鍵も要らない
# - 同じタグは 1 回だけ試す（失敗したらメールで知らせ、繰り返さない。やり直すときは .done からタグの行を消す）
# - 止めたいときは $STATE_DIR/auto-publish-apps.off を作る
#
# 設定: 本番の環境変数は /home/pi/.config/ttech-store/env（Web と同じ）、公開用の追加の値（ADMIN_USER_ID・VT_API_KEY）は
#       /home/pi/.config/ttech-store/publish.env（どちらも SD 側で 600。リポジトリには置かない）
set -Euo pipefail

export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin

# Release を見るリポジトリ（公開リポジトリだけ。ストア本体と、配布アプリのリポジトリ）
REPOS="${AUTO_PUBLISH_REPOS:-kawamonn91/ttech-store kawamonn91/ttech-apps kawamonn91/pocket-dev}"
APP_DIR="${TTECH_STORE_DIR:-/home/pi/hdd/apps/ttech-store}"
ENV_FILE="${TTECH_STORE_ENV:-/home/pi/.config/ttech-store/env}"
PUBLISH_ENV="${TTECH_PUBLISH_ENV:-/home/pi/.config/ttech-store/publish.env}"
OPS_DIR="${OPS_DIR:-/home/pi/hdd/pi-home/ops}"
STATE_DIR="$OPS_DIR/state"
DONE_FILE="$STATE_DIR/auto-publish-apps.done"
OFF_FILE="$STATE_DIR/auto-publish-apps.off"
LOCK_FILE="$STATE_DIR/auto-publish-apps.lock"
WORK_DIR="$STATE_DIR/auto-publish-work"
LOG_FILE="$OPS_DIR/auto-publish-apps.log"
MAILER="${MAILER:-/home/pi/hdd/ssh/kawamonn-storage/monitoring/mailer.js}"

mkdir -p "$STATE_DIR"
[ -e "$OFF_FILE" ] && exit 0
exec 9>> "$LOCK_FILE"
flock -n 9 || exit 0
touch "$DONE_FILE"

log() { echo "[$(date '+%F %T')] $1" >> "$LOG_FILE"; }

notify() {
  if [ -f "$MAILER" ]; then node "$MAILER" "$1" "$2" >> "$LOG_FILE" 2>&1 || true; fi
}

trim_log() {
  if [ -f "$LOG_FILE" ]; then tail -n 3000 "$LOG_FILE" > "$LOG_FILE.tmp" && mv -f "$LOG_FILE.tmp" "$LOG_FILE"; fi
}

# 1 つの Release を公開する。$1 は Release の JSON
publish_one() {
  local rel="$1" tag dir url apk out
  tag="$(jq -r '.tag_name' <<< "$rel")"
  dir="$WORK_DIR/$(tr '/' '_' <<< "$tag")"
  rm -rf "$dir" && mkdir -p "$dir"

  url="$(jq -r '.assets[] | select(.name == "auto-publish.json") | .browser_download_url' <<< "$rel")"
  curl -fsSL --max-time 60 -o "$dir/auto-publish.json" "$url" || { echo "auto-publish.json を取得できません"; return 1; }
  apk="$(jq -r '.apk' "$dir/auto-publish.json")"
  case "$apk" in */*|"" ) echo "auto-publish.json の apk の名前がおかしい: $apk"; return 1 ;; esac
  for name in "$apk" SHA256SUMS; do
    url="$(jq -r --arg n "$name" '.assets[] | select(.name == $n) | .browser_download_url' <<< "$rel")"
    [ -n "$url" ] || { echo "Release に $name がありません"; return 1; }
    curl -fsSL --max-time 600 -o "$dir/$name" "$url" || { echo "$name を取得できません"; return 1; }
  done
  (cd "$dir" && grep -F " $apk" SHA256SUMS | sha256sum -c --status -) || { echo "APK の SHA-256 が SHA256SUMS と合いません"; return 1; }

  jq '.inspection' "$dir/auto-publish.json" > "$dir/inspection.json"
  jq -r '.notes // ""' "$dir/auto-publish.json" > "$dir/notes.txt"

  # 公開用の追加の値を、ファイルから環境変数にだけ読み込む（コマンドの引数には出さない）
  if [ -f "$PUBLISH_ENV" ]; then
    while IFS='=' read -r k v; do
      case "$k" in ADMIN_USER_ID|VT_API_KEY) export "$k=$v" ;; esac
    done < "$PUBLISH_ENV"
  fi

  out="$(cd "$APP_DIR/web" && TTECH_ENV_FILE="$ENV_FILE" timeout 20m node scripts/publish-app.mjs \
    --apk "$dir/$apk" --inspection "$dir/inspection.json" --notes-file "$dir/notes.txt" --publish 2>&1)"
  local rc=$?
  echo "$out" | grep -v -E "DEP0190|trace-deprecation"
  rm -rf "$dir"
  return $rc
}

for REPO in $REPOS; do
  releases="$(curl -fsS --max-time 30 -H 'Accept: application/vnd.github+json' "https://api.github.com/repos/$REPO/releases?per_page=30")" || continue

  # 古い順に、まだ試していない自動公開の Release を処理する。
  # 済みの記録は、ストア本体（以前からのもの）はタグだけ、ほかのリポジトリは「リポジトリ:タグ」
  while IFS= read -r rel; do
    tag="$(jq -r '.tag_name' <<< "$rel")"
    if [ "$REPO" = kawamonn91/ttech-store ]; then key="$tag"; else key="$REPO:$tag"; fi
    grep -qxF "$key" "$DONE_FILE" && continue
    echo "$key" >> "$DONE_FILE"
    trim_log
    log "$key: 公開を始めます"
    if result="$(publish_one "$rel" 2>&1)"; then
      log "$key: 公開しました"; echo "$result" >> "$LOG_FILE"
      notify "[T-tech Store] $key を自動公開しました" "$result"
    else
      log "$key: 公開に失敗しました"; echo "$result" >> "$LOG_FILE"
      notify "[T-tech Store] $key の自動公開に失敗しました" "$result

やり直すときは raspi1 の $DONE_FILE から「$key」の行を消す（数分後に再実行される）。手で出すなら docs/release.md の手順。"
    fi
  done < <(jq -c '[.[] | select(.draft == false and any(.assets[]; .name == "auto-publish.json"))] | reverse | .[]' <<< "$releases")
done
