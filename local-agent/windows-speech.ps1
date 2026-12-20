$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName System.Speech
$engine = [System.Speech.Recognition.SpeechRecognitionEngine]::new([Globalization.CultureInfo]::GetCultureInfo('en-US'))
function Send-VoiceEvent($kind, $value) {
    [Console]::WriteLine((@{kind=$kind;value=$value} | ConvertTo-Json -Compress))
}
try {
    $choices = [System.Speech.Recognition.Choices]::new([string[]]@(
        'arc arise','wake up arc','arc stop','arc dictate','arc confirm launch','arc confirm search',
        'arc arise open chrome','arc arise open calculator','arc arise open notepad',
        'arc confirm open chrome','arc confirm open calculator','arc confirm open notepad'
    ))
    $builder = [System.Speech.Recognition.GrammarBuilder]::new($choices)
    $builder.Culture = $engine.RecognizerInfo.Culture
    $wake = [System.Speech.Recognition.Grammar]::new($builder)
    $dictation = [System.Speech.Recognition.DictationGrammar]::new()
    $apps = [System.Speech.Recognition.Choices]::new([string[]]@(
        'open calculator', 'open windows calculator', 'open chrome', 'open google chrome',
        'open notepad', 'switch to chrome', 'describe my desktop', 'what is on my screen', 'stop',
        'confirm open chrome','confirm open calculator','confirm open notepad',
        'find the official documentation for ollama','find the official ollama documentation',
        'find the latest AI news','search the latest AI news','open spotify','launch antigravity',
        'open microsoft edge','search youtube for startup interviews','search github for AI agent repositories',
        'find my leadsense project files','open chrome and search for AI startups'
    ))
    $commands = [System.Speech.Recognition.Grammar]::new([System.Speech.Recognition.GrammarBuilder]::new($apps))
    $dictation.Weight = 0.25
    $engine.LoadGrammar($commands)
    $commands.Enabled = $false
    $engine.LoadGrammar($wake)
    $engine.LoadGrammar($dictation)
    $dictation.Enabled = $false
    # Dispatch short control phrases promptly, including over a spoken reply.
    $engine.EndSilenceTimeout = [TimeSpan]::FromMilliseconds(220)
    $engine.EndSilenceTimeoutAmbiguous = [TimeSpan]::FromMilliseconds(650)
    $engine.SetInputToDefaultAudioDevice()
    Send-VoiceEvent 'standby' ''
    while (Get-Process -Id $agentProcessId -ErrorAction SilentlyContinue) {
        if (Get-Process -Name LogonUI -ErrorAction SilentlyContinue) { break }
        $phrase = $engine.Recognize([TimeSpan]::FromSeconds(3))
        if (!$phrase) { continue }
        if ($phrase.Text -eq 'arc stop') {
            # Stopping playback is reversible and needs to work over speaker audio.
            if ($phrase.Confidence -ge 0.55) { Send-VoiceEvent 'stop' '' }
            continue
        }
        if ($phrase.Confidence -lt 0.72) { continue }
        if ($phrase.Text -like 'arc confirm *') {
            if ($phrase.Confidence -ge 0.85) { Send-VoiceEvent 'confirm' $phrase.Text.Substring(4) }
            else { Send-VoiceEvent 'missed' 'low confidence' }
            continue
        }
        if ($phrase.Text -like 'arc arise open *') {
            Send-VoiceEvent 'listening' ''
            Send-VoiceEvent 'command' $phrase.Text.Substring(10)
            continue
        }
        if ($cloud -or $hindi) {
            $engine.SetInputToNull()
            try {
                $python=Join-Path $env:LOCALAPPDATA 'ARC-Freefall/PFiles64/Freefall/brain/python/python.exe'
                $start = [Diagnostics.ProcessStartInfo]::new()
                $start.FileName = $python
                $start.Arguments = '-I -B "' + $env:ARC_CAPTURE_SCRIPT + '"'
                $start.UseShellExecute = $false
                $start.CreateNoWindow = $true
                $start.RedirectStandardOutput = $true
                $capture = [Diagnostics.Process]::Start($start)
                try {
                    while ($null -ne ($line = $capture.StandardOutput.ReadLine())) {
                        [Console]::WriteLine($line)
                        if ($line -match '"listening"') { [Console]::Beep(880, 100) }
                    }
                } finally { $capture.Dispose() }
            } finally { $engine.SetInputToDefaultAudioDevice() }
            continue
        }
        $freeText = $true
        $commands.Enabled = $true
        $dictation.Enabled = $freeText
        Send-VoiceEvent 'listening' ''
        [System.Media.SystemSounds]::Asterisk.Play()
        $command = $engine.Recognize([TimeSpan]::FromSeconds(10))
        if (Get-Process -Name LogonUI -ErrorAction SilentlyContinue) { break }
        $dictation.Enabled = $false
        $commands.Enabled = $false
        if ($command -and $command.Text -match '^(arc )?stop[.!]?$') {
            Send-VoiceEvent 'stop' ''
        } elseif ($command -and $command.Grammar -eq $commands -and $command.Text -like 'confirm *' -and $command.Confidence -ge 0.85) {
            Send-VoiceEvent 'confirm' $command.Text
        } elseif (!$command -or $command.Confidence -lt 0.5 -or $command.Text -like 'confirm *') {
            if (!$command) { Send-VoiceEvent 'missed' 'no match' }
            else { Send-VoiceEvent 'missed' 'low confidence' }
        } elseif ($command.Grammar -eq $dictation -or $command.Grammar -eq $commands) {
            Send-VoiceEvent 'command' $command.Text
        } else {
            Send-VoiceEvent 'standby' ''
        }
    }
} catch {
    Send-VoiceEvent 'fault' ($_.Exception.GetType().Name + ' at recognizer line ' + $_.InvocationInfo.ScriptLineNumber + ' ' + $_.FullyQualifiedErrorId.Split(',')[0])
} finally {
    $engine.Dispose()
}
