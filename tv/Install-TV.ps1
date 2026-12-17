# Run only after pairing this PC with your own Android TV using the on-screen code.
param([Parameter(Mandatory=$true)][string]$Serial)
$ErrorActionPreference='Stop'
$apk = Join-Path $PSScriptRoot 'build\SnowDay-TV.apk'
if (!(Test-Path -LiteralPath $apk)) { throw "Run tv/build.ps1 first." }
$state = & adb -s $Serial get-state
if ($LASTEXITCODE -ne 0 -or $state -ne 'device') {throw 'Pair and connect this device first. See tv/README.md.'}
$features = & adb -s $Serial shell pm list features
if ($LASTEXITCODE -ne 0 -or !($features -match 'feature:android.software.leanback')) {throw 'Choose an Android TV device.'}
& adb -s $Serial install -r $apk
if ($LASTEXITCODE -ne 0) { throw "Installation failed. Check the TV for a prompt." }
& adb -s $Serial shell am start -n home.snowday.intel/.Main
if ($LASTEXITCODE -ne 0) {throw "Open SnowDay Intel from the TV Apps screen."}
