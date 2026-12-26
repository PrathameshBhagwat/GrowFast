$ErrorActionPreference = 'Stop'

$taskName = 'GrowFastPrintBridge'
$startupDir = [Environment]::GetFolderPath('Startup')
$shortcutPath = Join-Path $startupDir 'GrowFastPrintBridge.lnk'

Write-Host '=== GrowFast TSC TE244 Print Bridge Uninstaller ===' -ForegroundColor Cyan

$task = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
if ($task) {
    Stop-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
    Unregister-ScheduledTask -TaskName $taskName -Confirm:$false
    Write-Host "[OK] Removed Task Scheduler auto-start task: $taskName" -ForegroundColor Green
} else {
    Write-Host '[INFO] Scheduled task not present.' -ForegroundColor Gray
}

if (Test-Path $shortcutPath) {
    Remove-Item -Path $shortcutPath -Force
    Write-Host "[OK] Removed Startup folder shortcut: $shortcutPath" -ForegroundColor Green
} else {
    Write-Host '[INFO] Startup folder shortcut not present.' -ForegroundColor Gray
}

# Stop running bridge supervisor and node server.mjs processes safely (only matching exact paths)
$procs = Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object {
    ($_.Name -match '^node(\.exe)?$' -and $_.CommandLine -match 'tsc-print-bridge.*server\.mjs|GrowFast-PrintBridge-Setup.*server\.mjs') -or
    ($_.Name -match '^powershell(\.exe)?$' -and $_.CommandLine -match 'bridge-supervisor\.ps1')
}

$stopped = 0
foreach ($p in $procs) {
    try {
        Stop-Process -Id $p.ProcessId -Force -ErrorAction Stop
        $stopped++
        Write-Host "[OK] Stopped process PID $($p.ProcessId) ($($p.Name))" -ForegroundColor Green
    } catch {
        Write-Warning "Could not stop PID $($p.ProcessId): $($_.Exception.Message)"
    }
}

if ($stopped -eq 0) {
    Write-Host '[INFO] No running GrowFast Print Bridge processes found.' -ForegroundColor Gray
}

try {
    $null = Invoke-RestMethod -Uri 'http://127.0.0.1:17440/health' -TimeoutSec 2 -ErrorAction Stop
    Write-Warning 'Port 17440 is still responding (possibly started manually in a terminal).'
} catch {
    Write-Host '[OK] Verified http://127.0.0.1:17440 is stopped.' -ForegroundColor Green
}
