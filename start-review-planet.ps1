$ErrorActionPreference = "Stop"

$root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $root

$port = if ($env:PORT) { [int]$env:PORT } else { 4173 }
$url = "http://localhost:$port"
$log = Join-Path $root "server.log"
$err = Join-Path $root "server.err.log"

$listener = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue
if (-not $listener) {
  Start-Process -FilePath "node" `
    -ArgumentList "server.js" `
    -WorkingDirectory $root `
    -WindowStyle Hidden `
    -RedirectStandardOutput $log `
    -RedirectStandardError $err
  Start-Sleep -Milliseconds 900
}

Start-Process $url
Write-Host "复习星球已打开：$url"
Write-Host "笔记文件夹：$(Join-Path $root 'notes')"
