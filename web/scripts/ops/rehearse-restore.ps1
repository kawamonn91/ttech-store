# フェーズ6 の 5-2: 本番のバックアップを、手元の素の PostgreSQL(db/compose.yml)に写して、表ごとの行数を本番と比べる。
# 使い方: Import-Module (このフォルダの ops.psm1) -Force; $backup = Backup-ProdDb "phase6-rehearsal"
#         & .\scripts\ops\rehearse-restore.ps1 -BackupPath $backup
# 終わったら、本番の個人情報が入っているので npm run stack:stop で手元の DB を消す。
param([Parameter(Mandatory)][string]$BackupPath)
$ErrorActionPreference = "Stop"
$webRoot = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$compose = Join-Path (Split-Path -Parent $webRoot) "db\compose.yml"
if (-not (Test-Path $BackupPath)) { throw "バックアップがありません: $BackupPath" }

Push-Location $webRoot
try {
  # 1. 手元の DB を作り直す(本番のデータと重なるので seed は入れない)
  docker compose -f $compose down -v | Out-Null
  docker compose -f $compose up -d --build --wait
  if ($LASTEXITCODE -ne 0) { throw "手元の DB を起動できませんでした" }
  node scripts/db-reset.mjs --no-seed
  if ($LASTEXITCODE -ne 0) { throw "手元の DB を作り直せませんでした" }

  # 2. データだけを写す
  docker compose -f $compose cp $BackupPath db:/tmp/backup.dump
  if ($LASTEXITCODE -ne 0) { throw "バックアップをコンテナに写せませんでした" }
  docker compose -f $compose exec -T db pg_restore -U postgres -d postgres --data-only --disable-triggers --exit-on-error -n public -n private -n ops /tmp/backup.dump
  # 3. 終了コードが 0 であること
  if ($LASTEXITCODE -ne 0) { throw "pg_restore が失敗しました (exit $LASTEXITCODE)" }
  docker compose -f $compose exec -T db rm -f /tmp/backup.dump | Out-Null

  # 4. 表ごとの行数を本番と比べる
  $q = "select string_agg(t || '=' || n, ',' order by t) from (select table_schema || '.' || table_name as t, (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from %I.%I', table_schema, table_name), false, true, '')))[1]::text as n from information_schema.tables where table_schema in ('public','private','ops') and table_type = 'BASE TABLE') s"
  $local = (docker compose -f $compose exec -T db psql -U postgres -d postgres -tAc $q | Select-Object -Last 1).Trim()
  $prod = (Invoke-RemoteScript "table-counts.sh" @((Get-OpsSetting "PROD_DB_CONTAINER"), (Get-OpsSetting "PROD_DB_SUPERUSER")) | Select-Object -Last 1).Trim()
  # 手元には baseline の適用の記録が1行多い(本番には切り替えのときに足す)ので、ops.applied_migrations は比べない
  $strip = { param($s) ($s -split ",") | Where-Object { $_ -notmatch "^ops\.applied_migrations=" } }
  $l = & $strip $local; $p = & $strip $prod
  $diff = Compare-Object $p $l
  if ($diff) {
    $diff | ForEach-Object { Write-Host "$($_.SideIndicator) $($_.InputObject)" }
    throw "表ごとの行数が本番と違います(<= は本番、=> は手元)"
  }
  Write-Host "表ごとの行数が本番と同じです($(@($l).Count) 個の表)"
} finally {
  Pop-Location
}
