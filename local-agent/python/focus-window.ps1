# Started by window_action.py. Wait for job membership before interacting.
$ErrorActionPreference = 'Stop'
if ([Console]::ReadLine() -ne 'ready') { exit 2 }
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
$element = [System.Windows.Automation.AutomationElement]
$root = $element::FromHandle([intptr]$targetHandle)
if ($root.Current.ProcessId -ne $targetPid) { exit 3 }
$filter = [System.Windows.Automation.PropertyCondition]::new($element::IsKeyboardFocusableProperty, $true)
$nodes = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, $filter)
foreach ($item in $nodes) {
    $info = $item.Current
    if (!$info.IsEnabled -or $info.IsOffscreen) { continue }
    if ($targetApp -eq 'Notepad' -and $info.ClassName -notin @('RichEditD2DPT','Edit')) { continue }
    if ($targetApp -eq 'Google Chrome' -and $info.ControlType.ProgrammaticName -notin @('ControlType.Document','ControlType.Edit','ControlType.TabItem')) { continue }
    if ($targetApp -eq 'Calculator' -and $info.ControlType.ProgrammaticName -ne 'ControlType.Text') { continue }
    try {
        $item.SetFocus()
        exit 0
    } catch [System.InvalidOperationException] { continue }
}
exit 4
