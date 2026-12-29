param(
  [switch]$OpenBrowser,
  [switch]$Rebuild
)

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
Set-Location -LiteralPath $root

$dataDir = Join-Path $root '.arc-data'
$logDir = Join-Path $dataDir 'logs'
$pidFile = Join-Path $dataDir 'beta-pids.json'
New-Item -ItemType Directory -Force -Path $logDir | Out-Null

function Get-ListeningPid([int]$Port) {
  $c = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($c) { return [int]$c.OwningProcess }
  return $null
}

Write-Host '=== ARC 2.0 Local Personal Beta Launcher ===' -ForegroundColor Cyan

if (-not (Test-Path -LiteralPath (Join-Path $root '.env.local'))) {
  throw 'Missing .env.local in project root. Aborting without starting services.'
}

if ($Rebuild) {
  Write-Host '[1/4] Rebuilding ARC web app and Windows Local Agent...' -ForegroundColor Yellow
  & npm.cmd run build
  if ($LASTEXITCODE -ne 0) { throw 'next build failed.' }
  & npm.cmd --prefix local-agent run build
  if ($LASTEXITCODE -ne 0) { throw 'local-agent build failed.' }
} else {
  if (-not (Test-Path -LiteralPath (Join-Path $root '.next/BUILD_ID'))) {
    Write-Host '[1/4] Production build missing — running npm run build...' -ForegroundColor Yellow
    & npm.cmd run build
    if ($LASTEXITCODE -ne 0) { throw 'next build failed.' }
  }
  if (-not (Test-Path -LiteralPath (Join-Path $root 'local-agent/dist/index.js'))) {
    Write-Host '[1/4] Local agent build missing — building local-agent...' -ForegroundColor Yellow
    & npm.cmd --prefix local-agent run build
    if ($LASTEXITCODE -ne 0) { throw 'local-agent build failed.' }
  }
}

$arcOutLog = Join-Path $logDir 'arc-server.out.log'
$arcErrLog = Join-Path $logDir 'arc-server.err.log'
$agentOutLog = Join-Path $logDir 'local-agent.out.log'
$agentErrLog = Join-Path $logDir 'local-agent.err.log'

# 1. Start ARC web server (port 3000) if not already listening
$arcPid = Get-ListeningPid 3000
if ($arcPid) {
  Write-Host "[2/4] ARC web server already running (PID $arcPid on http://127.0.0.1:3000)." -ForegroundColor Green
} else {
  Write-Host '[2/4] Starting ARC web server on http://127.0.0.1:3000...' -ForegroundColor Yellow
  $arcProc = Start-Process -FilePath 'npm.cmd' `
    -ArgumentList 'run', 'start' `
    -WorkingDirectory $root `
    -RedirectStandardOutput $arcOutLog `
    -RedirectStandardError $arcErrLog `
    -WindowStyle Hidden `
    -PassThru

  $arcReady = $false
  for ($i = 0; $i -lt 40; $i++) {
    Start-Sleep -Milliseconds 500
    try {
      $h = Invoke-RestMethod -Uri 'http://127.0.0.1:3000/api/health' -TimeoutSec 2
      if ($h.ok -eq $true) { $arcReady = $true; break }
    } catch {}
  }
  if (-not $arcReady) {
    throw "ARC web server did not become healthy on port 3000. Check $arcErrLog"
  }
  $arcPid = Get-ListeningPid 3000
  if (-not $arcPid) { $arcPid = $arcProc.Id }
  Write-Host "[2/4] ARC web server healthy (PID $arcPid)." -ForegroundColor Green
}

# 2. Start Windows Local Agent (port 47821) if not already listening
$agentPid = Get-ListeningPid 47821
if ($agentPid) {
  Write-Host "[3/4] Windows Local Agent already running (PID $agentPid on http://127.0.0.1:47821)." -ForegroundColor Green
} else {
  Write-Host '[3/4] Starting Windows Local Agent on http://127.0.0.1:47821...' -ForegroundColor Yellow
  $agentProc = Start-Process -FilePath 'node.exe' `
    -ArgumentList 'local-agent/dist/index.js' `
    -WorkingDirectory $root `
    -RedirectStandardOutput $agentOutLog `
    -RedirectStandardError $agentErrLog `
    -WindowStyle Hidden `
    -PassThru

  $agentReady = $false
  for ($i = 0; $i -lt 25; $i++) {
    Start-Sleep -Milliseconds 400
    try {
      $ah = Invoke-RestMethod -Uri 'http://127.0.0.1:47821/health' -TimeoutSec 2
      if ($ah.ok -eq $true) { $agentReady = $true; break }
    } catch {}
  }
  if (-not $agentReady) {
    throw "Windows Local Agent did not become healthy on port 47821. Check $agentErrLog"
  }
  $agentPid = Get-ListeningPid 47821
  if (-not $agentPid) { $agentPid = $agentProc.Id }
  Write-Host "[3/4] Windows Local Agent healthy (PID $agentPid)." -ForegroundColor Green
}

# Persist PID metadata (gitignored)
@{
  startedAt = (Get-Date).ToString('o')
  arcPid = $arcPid
  agentPid = $agentPid
} | ConvertTo-Json | Set-Content -LiteralPath $pidFile -Encoding UTF8

Write-Host '[4/4] Running quick health verification...' -ForegroundColor Cyan
& (Join-Path $PSScriptRoot 'check-arc-beta-health.ps1')

Write-Host ''
Write-Host 'Ready: http://127.0.0.1:3000  (Activity tracking stays OFF until you opt in.)' -ForegroundColor Green
Write-Host 'Stop:  powershell -ExecutionPolicy Bypass -File scripts\stop-arc-beta.ps1' -ForegroundColor DarkGray

if ($OpenBrowser) {
  Start-Process 'http://127.0.0.1:3000'
}
