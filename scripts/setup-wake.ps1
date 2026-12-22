$ErrorActionPreference = 'Stop'
$wakeRoot = Join-Path $PSScriptRoot '../local-agent/python'
$venv = Join-Path $wakeRoot '.venv'
py -3.11 -m venv $venv
if ($LASTEXITCODE) { throw 'Install 64-bit Python 3.11 with the Windows Python launcher, then rerun scripts/setup-wake.ps1.' }
$python = Join-Path $venv 'Scripts/python.exe'
& $python -m pip install 'numpy<2' 'openwakeword==0.6.0' sounddevice onnxruntime
if ($LASTEXITCODE) { throw 'Wake dependencies failed to install. Check pip output and rerun setup.' }
& $python -c "from openwakeword.utils import download_models; download_models(model_names=['hey_jarvis'])"
if ($LASTEXITCODE) { throw 'Pretrained model download failed. Rerun setup with network access.' }
Write-Output 'Run npm run wake:doctor. For the fallback microphone test say Hey Jarvis.'
