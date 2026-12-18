# Offline grammar regression. No speakers, microphone, network or action dispatch.
$ErrorActionPreference='Stop'
$source = Get-Content (Join-Path $PSScriptRoot '../local-agent/windows-speech.ps1') -Raw
$definition = $source.Substring(0,$source.IndexOf('    $engine.SetInputToDefaultAudioDevice()'))
$definition += @'
    $synth = [System.Speech.Synthesis.SpeechSynthesizer]::new()
    $failed=0
    foreach ($item in @('arc arise','arc stop','arc arise open chrome','arc confirm open chrome','arc dictate','open chrome','confirm open chrome')) {
        $commands.Enabled = !$item.StartsWith('arc ')
        $audio = [IO.MemoryStream]::new()
        $synth.SetOutputToWaveStream($audio)
        $synth.Speak($item)
        $synth.SetOutputToNull()
        $audio.Position=0
        $engine.SetInputToWaveStream($audio)
        $r = $engine.Recognize()
        $threshold=if ($item.Contains('confirm')) {0.85} elseif ($commands.Enabled){0.5} else {0.72}
        $ok=$r -and $r.Text -eq $item -and $r.Confidence -ge $threshold
        if (!$ok) {$failed++}
        Write-Output "$item matched=$ok confidence=$($r.Confidence)"
        $engine.SetInputToNull()
        $audio.Dispose()
    }
    $synth.Dispose()
    if($failed){throw "$failed synthetic mismatches"}
} finally {$engine.Dispose()}
'@
& ([scriptblock]::Create($definition))
