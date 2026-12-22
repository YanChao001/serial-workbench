$ErrorActionPreference = 'Stop'
$picker = Join-Path $env:RUNNER_TEMP 'serial-workbench-terminal-picker.exe'
Write-Output 'Compiling the native file dialog helper'
Add-Type -AssemblyName 'UIAutomationClient','UIAutomationTypes','WindowsBase'
$references = @(
  'System.Web.Extensions.dll'
  'System.Drawing.dll'
  'System.Windows.Forms.dll'
  [System.Windows.Point].Assembly.Location
  [System.Windows.Automation.AutomationElement].Assembly.Location
  [System.Windows.Automation.ControlType].Assembly.Location
)
Add-Type -LiteralPath 'e2e/windows-terminal-picker.cs' -ReferencedAssemblies $references -OutputAssembly $picker -OutputType ConsoleApplication
& $picker --check
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
"SWB_E2E_WINDOWS_PICKER_BIN=$picker" | Out-File -FilePath $env:GITHUB_ENV -Encoding utf8 -Append
"SWB_E2E_GLOBAL_SEND_HELPER=$picker" | Out-File -FilePath $env:GITHUB_ENV -Encoding utf8 -Append
