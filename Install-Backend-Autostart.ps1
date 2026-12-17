$ErrorActionPreference = 'Stop'
$taskName = 'SnowDay Intel Backend'
$watchdog = Join-Path $PSScriptRoot 'Keep-SnowDay-Backend.ps1'
$powerShell = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
$user = "$env:USERDOMAIN\$env:USERNAME"
$arguments = '-NoLogo -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "' + $watchdog + '"'

$action = New-ScheduledTaskAction `
  -Execute $powerShell `
  -Argument $arguments `
  -WorkingDirectory $PSScriptRoot
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $user
$wakeTrigger = New-ScheduledTaskTrigger -Daily -At '3:00AM'
$principal = New-ScheduledTaskPrincipal `
  -UserId $user `
  -LogonType Interactive `
  -RunLevel Limited
$settings = New-ScheduledTaskSettingsSet `
  -StartWhenAvailable `
  -WakeToRun `
  -AllowStartIfOnBatteries `
  -DontStopIfGoingOnBatteries `
  -MultipleInstances IgnoreNew `
  -ExecutionTimeLimit ([TimeSpan]::Zero) `
  -RestartCount 3 `
  -RestartInterval (New-TimeSpan -Minutes 1)

Register-ScheduledTask `
  -TaskName $taskName `
  -Action $action `
  -Trigger @($trigger, $wakeTrigger) `
  -Principal $principal `
  -Settings $settings `
  -Description 'Keeps the local SnowDay Intel backend running, checks its health, and starts it at logon or at 3 AM if the PC can wake.' `
  -Force | Out-Null
Start-ScheduledTask -TaskName $taskName
Write-Output "Installed and started the '$taskName' logon task for $user."
