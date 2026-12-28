$ErrorActionPreference = 'SilentlyContinue'

$taskName = 'GrowFastPrintBridge'
$startupDir = [Environment]::GetFolderPath('Startup')
$shortcutPath = Join-Path $startupDir 'GrowFastPrintBridge.lnk'
$logDir = Join-Path $env:LOCALAPPDATA 'GrowFast\PrintBridge'

Write-Host '=== GrowFast TSC TE244 Print Bridge Diagnostics ===' -ForegroundColor Cyan

$nodeCmd = Get-Command node
if ($nodeCmd) {
    Write-Host "Node.js: $((& node --version).Trim()) ($($nodeCmd.Source))"
} else {
    Write-Host 'Node.js: MISSING' -ForegroundColor Red
}

$task = Get-ScheduledTask -TaskName $taskName
if ($task) {
    Write-Host "Auto-Start (Task Scheduler '$taskName'): $($task.State)" -ForegroundColor Green
} else {
    Write-Host "Auto-Start (Task Scheduler '$taskName'): NOT INSTALLED" -ForegroundColor Yellow
}

if (Test-Path $shortcutPath) {
    $wsh = New-Object -ComObject WScript.Shell
    $sc = $wsh.CreateShortcut($shortcutPath)
    Write-Host "Auto-Start (Startup Shortcut): ENABLED -> $($sc.TargetPath) $($sc.Arguments)" -ForegroundColor Green
} else {
    Write-Host 'Auto-Start (Startup Shortcut): NOT PRESENT' -ForegroundColor Gray
}

$bridgeProcs = Get-CimInstance Win32_Process | Where-Object {
    ($_.Name -match '^node(\.exe)?$' -and $_.CommandLine -match 'tsc-print-bridge.*server\.mjs|GrowFast-PrintBridge-Setup.*server\.mjs') -or
    ($_.Name -match '^powershell(\.exe)?$' -and $_.CommandLine -match 'bridge-supervisor\.ps1')
}
Write-Host "Running Bridge Processes: $(@($bridgeProcs).Count)"
foreach ($p in $bridgeProcs) {
    Write-Host "  - PID $($p.ProcessId): $($p.Name)"
}

try {
    $health = Invoke-RestMethod -Uri 'http://127.0.0.1:17440/health' -TimeoutSec 2 -ErrorAction Stop
    Write-Host "Bridge /health: ONLINE (service=$($health.service), version=$($health.version), dryRun=$($health.dryRun))" -ForegroundColor Green
    $printers = Invoke-RestMethod -Uri 'http://127.0.0.1:17440/printers' -TimeoutSec 8 -ErrorAction Stop
    Write-Host "Recommended Printer: $($printers.recommendedPrinter)" -ForegroundColor Green
    foreach ($p in $printers.printers) {
        if ($p.isTsc -or $p.name -eq $printers.recommendedPrinter) {
            Write-Host "  - Printer: $($p.name) | Port=$($p.portName) | Online=$($p.isOnline) | Ready=$($p.isReady) | Status=$($p.statusMessage)"
        }
    }
} catch {
    Write-Host 'Bridge /health: OFFLINE / NOT RESPONDING on 127.0.0.1:17440' -ForegroundColor Red
}

$supLog = Join-Path $logDir 'supervisor.log'
$bridgeLog = Join-Path $logDir 'bridge.log'
if (Test-Path $supLog) {
    Write-Host "`nRecent supervisor.log:"
    Get-Content $supLog -Tail 5 | ForEach-Object { Write-Host "  $_" }
}
if (Test-Path $bridgeLog) {
    Write-Host "`nRecent bridge.log:"
    Get-Content $bridgeLog -Tail 5 | ForEach-Object { Write-Host "  $_" }
}
