# Run in PowerShell 7 from the ARC root.
$ErrorActionPreference='Stop'
$data = if ($env:ARC_DATA_DIR) { $env:ARC_DATA_DIR } else { '.arc-data' }
$root = (New-Item -ItemType Directory -Path (Join-Path $data 'voice') -Force).FullName
@("tts-models/kokoro-int8-multi-lang-v1_0","asr-models/sherpa-onnx-whisper-base") | ForEach-Object -Parallel {
 $item=$_; $root=$using:root; $name=Split-Path -Leaf $item; $file=Join-Path $root "$name.tar.bz2"
 $size=if ($name.StartsWith('kokoro')){132353410}else{207557382}
 $url="https://github.com/k2-fsa/sherpa-onnx/releases/download/$item.tar.bz2"
 if(Test-Path -LiteralPath (Join-Path $root $name)){Write-Output "Keeping installed $name";return}
 if(!(Test-Path -LiteralPath $file) -or (Get-Item $file).Length -lt $size){
 curl.exe -fsSL --max-time 1800 --retry 1 -C - $url -o $file
 if ($LASTEXITCODE -or (Get-Item $file).Length -ne $size){throw 'Incomplete model download'}
 }
 $hash=(Get-FileHash $file).Hash
 if($name.StartsWith("kokoro") -and $hash -ne '72c347230107ef8a31098ec4d468a605244beef5f1ed00db97efa13518800653'){throw 'Model hash mismatch'}
 if($name.StartsWith("sherpa") -and $hash -ne '911b2083efd7c0dca2ac3b358b75222660dc09fb716d64fbfc417ba6c99ff3de'){throw 'Model hash mismatch'}
 $list=tar.exe -tf $file
 if($LASTEXITCODE -or ($list | Where-Object { !$_.StartsWith("$name/") -or $_.Contains('..') })){throw 'Unexpected archive'}
 tar.exe -xf $file -C $root
 if ($LASTEXITCODE){throw 'Extraction failed'}
 Write-Output "$name $hash";Get-ChildItem (Join-Path $root $name) -Name
}
