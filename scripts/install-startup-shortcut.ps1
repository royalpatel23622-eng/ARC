param(
  [switch]$Remove
)

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$startupDir = [Environment]::GetFolderPath('Startup')
$shortcutPath = Join-Path $startupDir 'ARC-Local-Beta.lnk'

if ($Remove) {
  if (Test-Path -LiteralPath $shortcutPath) {
    Remove-Item -LiteralPath $shortcutPath -Force
    Write-Host "Removed ARC startup shortcut: $shortcutPath" -ForegroundColor Green
  } else {
    Write-Host 'No ARC startup shortcut was installed.' -ForegroundColor Yellow
  }
  exit 0
}

Write-Host 'This opt-in script adds ARC to your Windows Startup folder.' -ForegroundColor Cyan
Write-Host "Shortcut path: $shortcutPath"
$answer = Read-Host 'Enable ARC auto-start on Windows sign-in? (type YES to confirm)'
if ($answer -cne 'YES') {
  Write-Host 'Cancelled. No startup shortcut was created.' -ForegroundColor Yellow
  exit 0
}

$shell = New-Object -ComObject WScript.Shell
$shortcut = $shell.CreateShortcut($shortcutPath)
$shortcut.TargetPath = 'powershell.exe'
$shortcut.Arguments = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$root\scripts\start-arc-beta.ps1`""
$shortcut.WorkingDirectory = $root
$shortcut.Description = 'ARC 2.0 Local Personal Beta (canonical ports 3000 & 47821)'
$shortcut.Save()

Write-Host "Installed opt-in startup shortcut: $shortcutPath" -ForegroundColor Green
Write-Host 'To remove later: powershell -ExecutionPolicy Bypass -File scripts\install-startup-shortcut.ps1 -Remove' -ForegroundColor DarkGray
