$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName System.Speech
$engine = [System.Speech.Recognition.SpeechRecognitionEngine]::new([Globalization.CultureInfo]::GetCultureInfo('en-US'))
function Send-VoiceEvent($kind, $value) {
    [Console]::WriteLine((@{kind=$kind;value=$value} | ConvertTo-Json -Compress))
}
try {
    $choices = [System.Speech.Recognition.Choices]::new([string[]]@(
        'arc arise','wake up arc','arc stop','arc dictate',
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
        'confirm open chrome','confirm open calculator','confirm open notepad'
    ))
    $commands = [System.Speech.Recognition.Grammar]::new([System.Speech.Recognition.GrammarBuilder]::new($apps))
    $dictation.Weight = 0.25
    $engine.LoadGrammar($commands)
    $commands.Enabled = $false
    $engine.LoadGrammar($wake)
    $engine.LoadGrammar($dictation)
    $dictation.Enabled = $false
    $engine.SetInputToDefaultAudioDevice()
    Send-VoiceEvent 'standby' ''
    while (Get-Process -Id $agentProcessId -ErrorAction SilentlyContinue) {
        if (Get-Process -Name LogonUI -ErrorAction SilentlyContinue) { break }
        $phrase = $engine.Recognize([TimeSpan]::FromSeconds(3))
        if (!$phrase -or $phrase.Confidence -lt 0.72) { continue }
        if ($phrase.Text -eq 'arc stop') {
            Send-VoiceEvent 'stop' ''
            continue
        }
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
        $freeText = $hindi -or $phrase.Text -eq 'arc dictate'
        $commands.Enabled = !$freeText -or $hindi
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
        } elseif ($hindi -and $command -and $command.Audio -and $command.Audio.Format.BitsPerSample -eq 16 -and $command.Audio.Format.ChannelCount -eq 1) {
            $buffer = [IO.MemoryStream]::new()
            try {
                $command.Audio.WriteToAudioStream($buffer)
                [Console]::WriteLine((@{kind='pcm';value=[Convert]::ToBase64String($buffer.ToArray());rate=$command.Audio.Format.SamplesPerSecond} | ConvertTo-Json -Compress))
            } finally { $buffer.Dispose() }
        } elseif (!$command -or $command.Confidence -lt 0.5 -or $command.Text -like 'confirm *') {
            if (!$command) { Send-VoiceEvent 'missed' 'no match' }
            else { Send-VoiceEvent 'missed' 'low confidence' }
        } elseif ($command.Grammar -eq $dictation -or $command.Grammar -eq $commands) {
            Send-VoiceEvent 'command' $command.Text
        } else {
            Send-VoiceEvent 'standby' ''
        }
    }
} finally {
    $engine.Dispose()
}
