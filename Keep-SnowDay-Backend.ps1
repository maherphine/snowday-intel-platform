$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot

$logDirectory = Join-Path $PSScriptRoot 'data'
New-Item -ItemType Directory -Force -Path $logDirectory | Out-Null
$healthUrl = 'http://127.0.0.1:8091/api/health'
$watchLog = Join-Path $logDirectory 'backend-watchdog.log'
$nodePath = (Get-Command node -ErrorAction Stop).Source
$managedServer = $null
$managedStartedAt = $null
$failedHealthChecks = 0
$restartCount = 0

function Test-SnowDayBackend {
  try {
    $health = Invoke-RestMethod -Uri $healthUrl -TimeoutSec 5
    return $health.app -eq 'SnowDay Intel v2' -and $health.storage.writable -ne $false
  } catch {
    return $false
  }
}

function Write-WatchLog([string]$message) {
  if ((Test-Path -LiteralPath $watchLog) -and (Get-Item -LiteralPath $watchLog).Length -gt 2MB) {
    $archive = Join-Path $logDirectory ('backend-watchdog.' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '.log')
    Move-Item -LiteralPath $watchLog -Destination $archive -Force
  }
  Add-Content -LiteralPath $watchLog -Value "$(Get-Date -Format o) $message"
}

function Clear-StaleSnowDayLockOwner {
  $lockPath = Join-Path $logDirectory 'backend.lock'
  if (-not (Test-Path -LiteralPath $lockPath)) { return }
  try {
    $lockText = Get-Content -LiteralPath $lockPath -Raw
    $lock = $lockText | ConvertFrom-Json
    $ownerPid = 0
    if (-not [int]::TryParse([string]$lock.pid, [ref]$ownerPid) -or $ownerPid -lt 1 -or -not $lock.startedAt) { return }
    $timestampMatch = [regex]::Match($lockText, '"startedAt"\s*:\s*"([^"]+)"')
    if (-not $timestampMatch.Success) { return }
    $owner = Get-Process -Id $ownerPid -ErrorAction SilentlyContinue
    if (-not $owner -or $owner.Path -ne $nodePath) { return }
    $lockStartedAt = [DateTimeOffset]::Parse($timestampMatch.Groups[1].Value).UtcDateTime
    if ([Math]::Abs(($owner.StartTime.ToUniversalTime() - $lockStartedAt).TotalSeconds) -gt 15) { return }
    if (((Get-Date).ToUniversalTime() - $lockStartedAt).TotalSeconds -lt 60) { return }

    Write-WatchLog "Stopping unresponsive Node PID $($owner.Id) that owns the SnowDay data lock."
    Stop-Process -Id $owner.Id -Force -ErrorAction Stop
  } catch {
    Write-WatchLog "Could not recover the lock owner safely: $($_.Exception.Message)"
  }
}

while ($true) {
  if (Test-SnowDayBackend) {
    $failedHealthChecks = 0
    if ($managedStartedAt -and ((Get-Date) - $managedStartedAt).TotalMinutes -ge 5) {
      $restartCount = 0
    }
    Start-Sleep -Seconds 20
    continue
  }

  if ($managedServer) {
    $managedServer.Refresh()
    if ($managedServer.HasExited) {
      Write-WatchLog "Backend process exited with code $($managedServer.ExitCode); restarting."
      $managedServer = $null
      $managedStartedAt = $null
      $failedHealthChecks = 0
      $restartCount = [Math]::Min(6, $restartCount + 1)
      $delay = [Math]::Min(60, [Math]::Pow(2, $restartCount))
      Write-WatchLog "Applying ${delay}s restart backoff after crash."
      Start-Sleep -Seconds $delay
    } else {
      $failedHealthChecks++
      if ($failedHealthChecks -lt 3) {
        Start-Sleep -Seconds 10
        continue
      }
      Write-WatchLog 'Backend process failed three health checks; restarting it.'
      Stop-Process -Id $managedServer.Id -Force -ErrorAction SilentlyContinue
      $managedServer = $null
      $managedStartedAt = $null
      $failedHealthChecks = 0
      $restartCount = [Math]::Min(6, $restartCount + 1)
      $delay = [Math]::Min(60, [Math]::Pow(2, $restartCount))
      Write-WatchLog "Applying ${delay}s restart backoff after health failure."
      Start-Sleep -Seconds $delay
    }
  }

  if (-not $managedServer) {
    Clear-StaleSnowDayLockOwner
    Write-WatchLog 'Starting backend process.'
    $logStamp = Get-Date -Format 'yyyyMMdd-HHmmss'
    $stdoutLog = Join-Path $logDirectory "backend.$logStamp.stdout.log"
    $stderrLog = Join-Path $logDirectory "backend.$logStamp.stderr.log"
    $managedServer = Start-Process `
      -FilePath $nodePath `
      -ArgumentList @('server.mjs') `
      -WorkingDirectory $PSScriptRoot `
      -WindowStyle Hidden `
      -PassThru `
      -RedirectStandardOutput $stdoutLog `
      -RedirectStandardError $stderrLog
    $managedStartedAt = Get-Date
    Start-Sleep -Seconds 10
  }
}
