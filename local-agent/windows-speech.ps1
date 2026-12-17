$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName System.Speech
$engine = [System.Speech.Recognition.SpeechRecognitionEngine]::new([Globalization.CultureInfo]::GetCultureInfo('en-US'))
function Send-VoiceEvent($kind, $value) {
    [Console]::WriteLine((@{kind=$kind;value=$value} | ConvertTo-Json -Compress))
}
try {
    $choices = [System.Speech.Recognition.Choices]::new([string[]]@('arc arise','wake up arc','arc stop'))
    $builder = [System.Speech.Recognition.GrammarBuilder]::new($choices)
    $builder.Culture = $engine.RecognizerInfo.Culture
    $wake = [System.Speech.Recognition.Grammar]::new($builder)
    $dictation = [System.Speech.Recognition.DictationGrammar]::new()
    $apps = [System.Speech.Recognition.Choices]::new([string[]]@(
        'open calculator', 'open windows calculator', 'open chrome', 'open google chrome',
        'open notepad', 'switch to chrome', 'describe my desktop', 'what is on my screen', 'stop'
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
        Send-VoiceEvent 'listening' ''
        $commands.Enabled = $true
        $dictation.Enabled = $true
        $command = $engine.Recognize([TimeSpan]::FromSeconds(8))
        if (Get-Process -Name LogonUI -ErrorAction SilentlyContinue) { break }
        $dictation.Enabled = $false
        $commands.Enabled = $false
        if (!$command -or $command.Confidence -lt 0.5) {
            Send-VoiceEvent 'missed' ''
        } elseif ($command.Text -match '^(arc )?stop[.!]?$') {
            Send-VoiceEvent 'stop' ''
        } elseif ($command.Grammar -eq $dictation -or $command.Grammar -eq $commands) {
            Send-VoiceEvent 'command' $command.Text
        } else {
            Send-VoiceEvent 'standby' ''
        }
    }
} finally {
    $engine.Dispose()
}
