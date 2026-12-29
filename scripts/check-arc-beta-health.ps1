param(
  [switch]$Quiet
)

$ErrorActionPreference = 'Continue'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$dataDir = Join-Path $root '.arc-data'
$logDir = Join-Path $dataDir 'logs'
New-Item -ItemType Directory -Force -Path $logDir | Out-Null
$monitorLog = Join-Path $logDir 'beta-monitor.log'

$ts = (Get-Date).ToString('yyyy-MM-dd HH:mm:ss')

# Read non-secret numeric budget settings only
$reqLimit = 100
$tokLimit = 100000
$envFile = Join-Path $root '.env.local'
if (Test-Path -LiteralPath $envFile) {
  foreach ($line in (Get-Content -LiteralPath $envFile)) {
    if ($line -match '^\s*ARC_AI_DAILY_REQUEST_LIMIT=(\d+)') { $reqLimit = [int]$Matches[1] }
    if ($line -match '^\s*ARC_AI_DAILY_TOKEN_LIMIT=(\d+)') { $tokLimit = [int]$Matches[1] }
  }
}

# ARC web server check
$arcOk = $false; $arcMs = -1; $arcRam = 0; $arcVault = $false; $arcAi = $false; $arcSupa = $false
try {
  $sw = [System.Diagnostics.Stopwatch]::StartNew()
  $h = Invoke-RestMethod -Uri 'http://127.0.0.1:3000/api/health' -TimeoutSec 4
  $sw.Stop()
  $arcOk = [bool]$h.ok
  $arcMs = [int]$sw.ElapsedMilliseconds
  $arcVault = [bool]$h.integrationVaultReady
  $arcAi = [bool]$h.aiConfigured
  $arcSupa = [bool]$h.supabaseConfigured
  $c3000 = Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($c3000) {
    $p = Get-Process -Id $c3000.OwningProcess -ErrorAction SilentlyContinue
    if ($p) { $arcRam = [Math]::Round($p.WorkingSet64 / 1MB, 1) }
  }
} catch {}

# Local Agent check
$agentOk = $false; $agentMs = -1; $agentRam = 0; $agentStop = $false; $agentOrb = 'unknown'; $agentCap = 'unknown'
try {
  $sw = [System.Diagnostics.Stopwatch]::StartNew()
  $ah = Invoke-RestMethod -Uri 'http://127.0.0.1:47821/health?fast=1' -TimeoutSec 3
  $sw.Stop()
  $agentOk = [bool]$ah.ok
  $agentMs = [int]$sw.ElapsedMilliseconds
  $agentStop = [bool]$ah.emergencyStop
  $agentOrb = [string]$ah.orbState
  $agentCap = [string]$ah.activityCaptureState
  $c47821 = Get-NetTCPConnection -LocalPort 47821 -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($c47821) {
    $p = Get-Process -Id $c47821.OwningProcess -ErrorAction SilentlyContinue
    if ($p) { $agentRam = [Math]::Round($p.WorkingSet64 / 1MB, 1) }
  }
} catch {}

# AI usage summary (aggregate counts only — never logs prompts or keys)
$todayUtc = (Get-Date).ToUniversalTime().ToString('yyyy-MM-dd')
$aiReqsToday = 0; $aiTokToday = 0
$usageFile = Join-Path $dataDir 'ai-usage.json'
if (Test-Path -LiteralPath $usageFile) {
  try {
    $rows = Get-Content -LiteralPath $usageFile -Raw | ConvertFrom-Json
    foreach ($r in $rows) {
      if ([string]$r.timestamp -like "$todayUtc*") {
        $aiReqsToday += 1
        $aiTokToday += [int]($r.totalTokens)
      }
    }
  } catch {}
}

$stopMarker = Test-Path -LiteralPath (Join-Path $dataDir 'emergency-stop.active')
$errLogPath = Join-Path $logDir 'arc-server.err.log'
$errLogBytes = if (Test-Path -LiteralPath $errLogPath) { (Get-Item -LiteralPath $errLogPath).Length } else { 0 }

$line = "$ts | ARC=$($arcOk) ${arcMs}ms ${arcRam}MB (supa=$arcSupa vault=$arcVault ai=$arcAi) | AGENT=$($agentOk) ${agentMs}ms ${agentRam}MB (orb=$agentOrb cap=$agentCap stop=$agentStop marker=$stopMarker) | AI_TODAY=$aiReqsToday/$reqLimit req, $aiTokToday/$tokLimit tok | ERR_LOG=${errLogBytes}B"
Add-Content -LiteralPath $monitorLog -Value $line -Encoding UTF8

if (-not $Quiet) {
  Write-Host "Timestamp:         $ts"
  Write-Host "ARC Server (3000): $(if($arcOk){'UP'}else{'DOWN'}) | ${arcMs} ms | ${arcRam} MB RAM | supabase=$arcSupa vault=$arcVault ai=$arcAi"
  Write-Host "Local Agent (47821): $(if($agentOk){'UP'}else{'DOWN'}) | ${agentMs} ms | ${agentRam} MB RAM | orb=$agentOrb capture=$agentCap emergencyStop=$agentStop marker=$stopMarker"
  Write-Host "AI Budget (UTC):   $aiReqsToday / $reqLimit requests | $aiTokToday / $tokLimit tokens"
  Write-Host "Server Err Log:    $errLogBytes bytes ($errLogPath)"
  Write-Host "Monitor Log:       $monitorLog"
}
