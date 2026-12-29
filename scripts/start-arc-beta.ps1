param(
  [switch]$OpenBrowser,
  [switch]$Rebuild,
  [switch]$Dev
)

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
Set-Location -LiteralPath $root

$dataDir = Join-Path $root '.arc-data'
$logDir = Join-Path $dataDir 'logs'
$pidFile = Join-Path $dataDir 'beta-pids.json'
New-Item -ItemType Directory -Force -Path $logDir | Out-Null

$WEB_PORT = 3000
$AGENT_PORT = 47821
$envFile = Join-Path $root '.env.local'
$expectedToken = ''
if (Test-Path -LiteralPath $envFile) {
  foreach ($line in (Get-Content -LiteralPath $envFile)) {
    if ($line -match '^\s*ARC_LOCAL_AGENT_PORT=(\d+)') { $AGENT_PORT = [int]$Matches[1] }
    if ($line -match '^\s*ARC_LOCAL_AGENT_TOKEN=(.+)$') {
      $rawVal = $Matches[1].Trim()
      $expectedToken = $rawVal.Trim('"').Trim("'")
    }
  }
}

$expectedFingerprint = $null
if ($expectedToken) {
  $sha = [System.Security.Cryptography.SHA256]::Create()
  $bytes = [System.Text.Encoding]::UTF8.GetBytes($expectedToken)
  $hash = $sha.ComputeHash($bytes)
  $expectedFingerprint = ([System.BitConverter]::ToString($hash) -replace '-', '').ToLowerInvariant().Substring(0, 12)
}

function Get-ListeningPid([int]$Port) {
  $c = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($c) { return [int]$c.OwningProcess }
  return $null
}

function Get-PortOwnerInfo([int]$Port) {
  $procId = Get-ListeningPid $Port
  if (-not $procId) { return $null }
  $p = Get-Process -Id $procId -ErrorAction SilentlyContinue
  $name = if ($p) { $p.ProcessName } else { 'unknown' }
  return "PID $procId ($name)"
}

function Test-ArcWebHealthy {
  try {
    $h = Invoke-RestMethod -Uri "http://127.0.0.1:$WEB_PORT/api/health" -TimeoutSec 4
    return ($h.ok -eq $true -and $null -ne $h.supabaseConfigured)
  } catch {
    return $false
  }
}

function Test-ArcAgentHealthy {
  try {
    $ah = Invoke-RestMethod -Uri "http://127.0.0.1:$AGENT_PORT/health?fast=1" -TimeoutSec 3
    if ($ah.ok -eq $true -and $ah.pairingFingerprint) {
      return @{
        ok = $true
        fingerprintMatches = (-not $expectedFingerprint -or $ah.pairingFingerprint -eq $expectedFingerprint)
        captureState = [string]$ah.activityCaptureState
      }
    }
  } catch {}
  return @{ ok = $false; fingerprintMatches = $false; captureState = 'unknown' }
}

Write-Host '=== ARC 2.0 Unified Launcher (Canonical Ports 3000 / 47821) ===' -ForegroundColor Cyan

if (-not (Test-Path -LiteralPath $envFile)) {
  throw 'Missing .env.local in project root. Aborting without starting services.'
}

# Detect stale builds clearly
$buildIdPath = Join-Path $root '.next/BUILD_ID'
$agentDistPath = Join-Path $root 'local-agent/dist/index.js'

if ($Rebuild) {
  $existingArc = Get-ListeningPid $WEB_PORT
  if ($existingArc -and (Test-ArcWebHealthy)) {
    Write-Host "[1/4] Stopping running ARC web server ($existingArc) before rebuild..." -ForegroundColor Yellow
    Stop-Process -Id $existingArc -Force -ErrorAction SilentlyContinue
    Start-Sleep -Milliseconds 600
  }
  Write-Host '[1/4] Rebuilding ARC web app and Windows Local Agent...' -ForegroundColor Yellow
  $routeCache = Join-Path $root '.next/server/route-cache'
  if (Test-Path -LiteralPath $routeCache) {
    Get-ChildItem -LiteralPath $routeCache -Recurse -Force -File -ErrorAction SilentlyContinue | ForEach-Object { $_.IsReadOnly = $false }
    Remove-Item -LiteralPath $routeCache -Recurse -Force -ErrorAction SilentlyContinue
  }
  & npm.cmd run build
  if ($LASTEXITCODE -ne 0) { throw 'next build failed.' }
  & npm.cmd --prefix local-agent run build
  if ($LASTEXITCODE -ne 0) { throw 'local-agent build failed.' }
} else {
  if (-not $Dev -and -not (Test-Path -LiteralPath $buildIdPath)) {
    Write-Host '[1/4] Production build missing — running npm run build...' -ForegroundColor Yellow
    & npm.cmd run build
    if ($LASTEXITCODE -ne 0) { throw 'next build failed.' }
  } elseif (-not $Dev -and (Test-Path -LiteralPath $buildIdPath)) {
    $buildTime = (Get-Item -LiteralPath $buildIdPath).LastWriteTimeUtc
    $newerSrc = Get-ChildItem -Path (Join-Path $root 'src') -Recurse -File -ErrorAction SilentlyContinue |
      Where-Object { $_.LastWriteTimeUtc -gt $buildTime.AddSeconds(2) } |
      Select-Object -First 1
    if ($newerSrc) {
      Write-Host "[1/4] Notice: src/ changed since last build ($($newerSrc.Name)). Re-run with -Rebuild when convenient." -ForegroundColor DarkYellow
    }
  }
  if (-not (Test-Path -LiteralPath $agentDistPath)) {
    Write-Host '[1/4] Local agent build missing — building local-agent...' -ForegroundColor Yellow
    & npm.cmd --prefix local-agent run build
    if ($LASTEXITCODE -ne 0) { throw 'local-agent build failed.' }
  }
}

$arcOutLog = Join-Path $logDir 'arc-server.out.log'
$arcErrLog = Join-Path $logDir 'arc-server.err.log'
$agentOutLog = Join-Path $logDir 'local-agent.out.log'
$agentErrLog = Join-Path $logDir 'local-agent.err.log'

# 1. Start or verify ARC web server on canonical port 3000
$arcPid = Get-ListeningPid $WEB_PORT
if ($arcPid) {
  if (Test-ArcWebHealthy) {
    Write-Host "[2/4] Reusing healthy ARC web server (PID $arcPid on http://127.0.0.1:$WEB_PORT)." -ForegroundColor Green
  } else {
    $owner = Get-PortOwnerInfo $WEB_PORT
    throw "Port $WEB_PORT is occupied by an unrelated or unresponsive app: $owner. ARC will NOT switch to port 3001 or kill unrelated processes. Stop that process (or run scripts\stop-arc-beta.ps1 if it is a stuck ARC server) and retry."
  }
} else {
  $npmScript = if ($Dev) { 'dev' } else { 'start' }
  Write-Host "[2/4] Starting ARC web server ($npmScript) on http://127.0.0.1:$WEB_PORT..." -ForegroundColor Yellow
  $arcProc = Start-Process -FilePath 'npm.cmd' `
    -ArgumentList 'run', $npmScript `
    -WorkingDirectory $root `
    -RedirectStandardOutput $arcOutLog `
    -RedirectStandardError $arcErrLog `
    -WindowStyle Hidden `
    -PassThru

  $arcReady = $false
  for ($i = 0; $i -lt 50; $i++) {
    Start-Sleep -Milliseconds 500
    if (Test-ArcWebHealthy) { $arcReady = $true; break }
  }
  if (-not $arcReady) {
    throw "ARC web server did not become healthy on port $WEB_PORT. Check $arcErrLog"
  }
  $arcPid = Get-ListeningPid $WEB_PORT
  if (-not $arcPid) { $arcPid = $arcProc.Id }
  Write-Host "[2/4] ARC web server healthy (PID $arcPid)." -ForegroundColor Green
}

# 2. Start or verify Windows Local Agent on canonical port 47821
$agentPid = Get-ListeningPid $AGENT_PORT
if ($agentPid) {
  $probe = Test-ArcAgentHealthy
  if ($probe.ok -and $probe.fingerprintMatches) {
    Write-Host "[3/4] Reusing healthy Windows Local Agent (PID $agentPid on http://127.0.0.1:$AGENT_PORT, capture=$($probe.captureState))." -ForegroundColor Green
  } elseif ($probe.ok -and -not $probe.fingerprintMatches) {
    throw "Port $AGENT_PORT holds an ARC Local Agent with a different pairing token fingerprint. Stop it with scripts\stop-arc-beta.ps1 and relaunch."
  } else {
    $owner = Get-PortOwnerInfo $AGENT_PORT
    throw "Port $AGENT_PORT is occupied by an unrelated or unresponsive app: $owner. ARC will NOT terminate unrelated processes automatically."
  }
} else {
  Write-Host "[3/4] Starting Windows Local Agent on http://127.0.0.1:$AGENT_PORT..." -ForegroundColor Yellow
  $agentProc = Start-Process -FilePath 'node.exe' `
    -ArgumentList 'local-agent/dist/index.js' `
    -WorkingDirectory $root `
    -RedirectStandardOutput $agentOutLog `
    -RedirectStandardError $agentErrLog `
    -WindowStyle Hidden `
    -PassThru

  $agentReady = $false
  for ($i = 0; $i -lt 30; $i++) {
    Start-Sleep -Milliseconds 400
    $probe = Test-ArcAgentHealthy
    if ($probe.ok) { $agentReady = $true; break }
  }
  if (-not $agentReady) {
    throw "Windows Local Agent did not become healthy on port $AGENT_PORT. Check $agentErrLog"
  }
  $agentPid = Get-ListeningPid $AGENT_PORT
  if (-not $agentPid) { $agentPid = $agentProc.Id }
  Write-Host "[3/4] Windows Local Agent healthy (PID $agentPid)." -ForegroundColor Green
}

# Persist PID metadata (gitignored)
@{
  startedAt = (Get-Date).ToString('o')
  webPort = $WEB_PORT
  agentPort = $AGENT_PORT
  arcPid = $arcPid
  agentPid = $agentPid
} | ConvertTo-Json | Set-Content -LiteralPath $pidFile -Encoding UTF8

Write-Host '[4/4] Running quick health verification...' -ForegroundColor Cyan
& (Join-Path $PSScriptRoot 'check-arc-beta-health.ps1')

Write-Host ''
Write-Host "Ready: http://127.0.0.1:$WEB_PORT  (Activity tracking stays OFF until you opt in.)" -ForegroundColor Green
Write-Host 'Stop:  powershell -ExecutionPolicy Bypass -File scripts\stop-arc-beta.ps1' -ForegroundColor DarkGray

if ($OpenBrowser) {
  Start-Process "http://127.0.0.1:$WEB_PORT"
}
