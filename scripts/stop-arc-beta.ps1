$ErrorActionPreference = 'Continue'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$pidFile = Join-Path $root '.arc-data/beta-pids.json'

Write-Host '=== Stopping ARC 2.0 Local Personal Beta ===' -ForegroundColor Cyan

$targets = @()
if (Test-Path -LiteralPath $pidFile) {
  try {
    $meta = Get-Content -LiteralPath $pidFile -Raw | ConvertFrom-Json
    if ($meta.arcPid) { $targets += [int]$meta.arcPid }
    if ($meta.agentPid) { $targets += [int]$meta.agentPid }
  } catch {}
}

foreach ($port in @(3000, 47821)) {
  $c = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($c) {
    $p = Get-CimInstance Win32_Process -Filter "ProcessId=$($c.OwningProcess)" -ErrorAction SilentlyContinue
    if ($p -and $p.CommandLine -match 'ARC|local-agent') {
      $targets += [int]$c.OwningProcess
    }
  }
}

$unique = $targets | Sort-Object -Unique
if ($unique.Count -eq 0) {
  Write-Host 'No ARC beta processes found listening on ports 3000 or 47821.' -ForegroundColor Yellow
} else {
  foreach ($procId in $unique) {
    $proc = Get-Process -Id $procId -ErrorAction SilentlyContinue
    if ($proc) {
      Stop-Process -Id $procId -Force -ErrorAction SilentlyContinue
      Write-Host "Stopped PID $procId ($($proc.ProcessName))." -ForegroundColor Green
    }
  }
}

if (Test-Path -LiteralPath $pidFile) {
  Remove-Item -LiteralPath $pidFile -Force -ErrorAction SilentlyContinue
}
Write-Host 'Done. Note: any active Emergency Stop marker (.arc-data/emergency-stop.active) is preserved.' -ForegroundColor DarkGray
