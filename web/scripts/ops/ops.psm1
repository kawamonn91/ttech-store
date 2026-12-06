# 本番の運用操作(バックアップ・DB 接続・マイグレーション・デプロイ)をまとめたモジュール。
# 使い方: Import-Module C:\dev\appstore\web\scripts\ops\ops.psm1 -Force
# 手順は docs/supabase-removal/ops.md。値(鍵・接続先)は web/.env.prod.local から読み、表示しない。
$ErrorActionPreference = "Stop"
$script:WebRoot = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$script:RemoteDir = "/tmp/ttech-ops"
$script:BackupDir = "C:\dev\backups\ttech-store"
$script:TunnelPidFile = Join-Path $env:TEMP "ttech-db-tunnel.pid"

function Get-OpsSetting {
  param([Parameter(Mandatory)][string]$Name, [switch]$Optional)
  $value = [Environment]::GetEnvironmentVariable($Name)
  foreach ($file in @(".env.prod.local", ".env.local")) {
    if ($value) { break }
    $path = Join-Path $script:WebRoot $file
    if (Test-Path $path) {
      $line = Get-Content $path | Where-Object { $_ -match "^$Name=" } | Select-Object -First 1
      if ($line) { $value = $line.Substring($Name.Length + 1).Trim().Trim('"') }
    }
  }
  if (-not $value -and -not $Optional) { throw "$Name が設定されていません(web/.env.prod.local を確認してください)" }
  return $value
}

function Send-RemoteFile([string]$LocalPath, [string]$RemoteName) {
  $ssh = Get-OpsSetting "DEPLOY_SSH"
  ssh -o BatchMode=yes $ssh "mkdir -p $($script:RemoteDir)"
  if ($LASTEXITCODE -ne 0) { throw "サーバーに接続できません" }
  scp -q -o BatchMode=yes $LocalPath "$($ssh):$($script:RemoteDir)/$RemoteName"
  if ($LASTEXITCODE -ne 0) { throw "scp に失敗しました: $RemoteName" }
  return "$($script:RemoteDir)/$RemoteName"
}

function Invoke-RemoteScript {
  param([Parameter(Mandatory)][string]$Script, [string[]]$Arguments = @(), [string]$InputText)
  $ssh = Get-OpsSetting "DEPLOY_SSH"
  $remote = Send-RemoteFile (Join-Path $PSScriptRoot "remote\$Script") $Script
  $argText = ($Arguments | ForEach-Object { "'" + ($_ -replace "'", "'\''") + "'" }) -join " "
  if ($PSBoundParameters.ContainsKey("InputText")) {
    $out = $InputText | ssh -o BatchMode=yes $ssh "bash $remote $argText"
  } else {
    $out = ssh -o BatchMode=yes $ssh "bash $remote $argText"
  }
  if ($LASTEXITCODE -ne 0) { throw "サーバーでの $Script が失敗しました (exit $LASTEXITCODE)" }
  return $out
}

function Invoke-ProdQuery([Parameter(Mandatory)][string]$Sql) {
  Invoke-RemoteScript "psql-query.sh" @((Get-OpsSetting "PROD_DB_CONTAINER"), (Get-OpsSetting "PROD_DB_SUPERUSER")) -InputText $Sql
}

function Backup-ProdDb([Parameter(Mandatory)][string]$Label) {
  $out = Invoke-RemoteScript "backup-db.sh" @((Get-OpsSetting "PROD_DB_CONTAINER"), (Get-OpsSetting "PROD_DB_SUPERUSER"), $Label)
  $remotePath = ($out | Select-Object -Last 1).Trim()
  New-Item -ItemType Directory -Force $script:BackupDir | Out-Null
  scp -q -o BatchMode=yes "$((Get-OpsSetting 'DEPLOY_SSH')):$remotePath" $script:BackupDir
  if ($LASTEXITCODE -ne 0) { throw "バックアップを手元に持ってこられませんでした" }
  $localPath = Join-Path $script:BackupDir (Split-Path $remotePath -Leaf)
  if ((Get-Item $localPath).Length -lt 10000) { throw "バックアップが小さすぎます: $localPath" }
  Write-Host "バックアップ: $localPath"
  return $localPath
}

function Invoke-ProdSqlFile([Parameter(Mandatory)][string]$Path) {
  $remote = Send-RemoteFile (Resolve-Path $Path) ("sql-" + (Split-Path $Path -Leaf))
  Invoke-RemoteScript "psql-file.sh" @((Get-OpsSetting "PROD_DB_CONTAINER"), (Get-OpsSetting "PROD_DB_SUPERUSER"), $remote)
}

function Invoke-ProdMigration([Parameter(Mandatory)][string]$Path) {
  $name = [IO.Path]::GetFileNameWithoutExtension($Path)
  $applied = (Invoke-ProdQuery "select exists (select 1 from ops.applied_migrations where name = '$name')" | Select-Object -Last 1).Trim()
  if ($applied -eq "t") { Write-Host "適用済みのため何もしません: $name"; return }
  $tmp = Join-Path $env:TEMP "$name.sql"
  $body = [IO.File]::ReadAllText((Resolve-Path $Path), [Text.Encoding]::UTF8)
  $record = "`n`ninsert into ops.applied_migrations (name) values ('$name');`n"
  [IO.File]::WriteAllText($tmp, $body + $record, (New-Object System.Text.UTF8Encoding $false))
  Invoke-ProdSqlFile $tmp
  Write-Host "適用しました: $name"
}

function Set-ServerEnv([Parameter(Mandatory)][string]$Name, [Parameter(Mandatory)][string]$Value) {
  Invoke-RemoteScript "set-env.sh" @((Get-OpsSetting "DEPLOY_ENV_FILE"), $Name) -InputText $Value
}

function Set-WebProcess([ValidateSet("stop", "start")][string]$Action) {
  Invoke-RemoteScript "web-ctl.sh" @($Action)
}

function Invoke-WebDeploy {
  & (Join-Path $script:WebRoot "scripts\deploy-web.ps1")
}

# 本番の DB のポート(サーバーの 127.0.0.1 で待っているもの)。手元のトンネルも同じ番号で開く
function Get-ProdDbPort {
  $port = Get-OpsSetting "PROD_DB_PORT" -Optional
  if ($port) { return [int]$port } else { return 54329 }
}

function Test-TunnelPort {
  $client = New-Object Net.Sockets.TcpClient
  try { $client.Connect("127.0.0.1", (Get-ProdDbPort)); return $true } catch { return $false } finally { $client.Dispose() }
}

function Start-DbTunnel {
  if (Test-TunnelPort) { Write-Host "トンネルは起動済みです"; return }
  $ssh = Get-OpsSetting "DEPLOY_SSH"
  $port = Get-ProdDbPort
  $p = Start-Process ssh -ArgumentList @("-N", "-o", "BatchMode=yes", "-o", "ExitOnForwardFailure=yes", "-L", "$($port):127.0.0.1:$($port)", $ssh) -WindowStyle Hidden -PassThru
  Set-Content $script:TunnelPidFile $p.Id
  for ($i = 0; $i -lt 30; $i++) {
    Start-Sleep -Milliseconds 500
    if (Test-TunnelPort) { Write-Host "トンネルを開きました(127.0.0.1:$port)"; return }
  }
  throw "トンネルを開けませんでした"
}

function Stop-DbTunnel {
  if (Test-Path $script:TunnelPidFile) {
    Stop-Process -Id (Get-Content $script:TunnelPidFile) -ErrorAction SilentlyContinue
    Remove-Item $script:TunnelPidFile
  }
}

Export-ModuleMember -Function Get-OpsSetting, Invoke-RemoteScript, Invoke-ProdQuery, Backup-ProdDb, Invoke-ProdSqlFile, Invoke-ProdMigration, Set-ServerEnv, Set-WebProcess, Invoke-WebDeploy, Start-DbTunnel, Stop-DbTunnel
