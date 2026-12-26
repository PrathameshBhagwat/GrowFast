$ErrorActionPreference = 'Stop'

$bridgeDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$serverJs = Join-Path $bridgeDir 'server.mjs'
$supervisorPs1 = Join-Path $bridgeDir 'bridge-supervisor.ps1'
$vbsLauncher = Join-Path $bridgeDir 'start-bridge-hidden.vbs'
$taskName = 'GrowFastPrintBridge'
$startupDir = [Environment]::GetFolderPath('Startup')
$shortcutPath = Join-Path $startupDir 'GrowFastPrintBridge.lnk'

Write-Host '=== GrowFast TSC TE244 Local Print Bridge Installer ===' -ForegroundColor Cyan

# 1. Validate Node.js >= 20
$nodeCmd = Get-Command node -ErrorAction SilentlyContinue
if (-not $nodeCmd) {
    Write-Error 'Node.js is not installed or not in PATH. Install Node.js LTS (v20 or newer) from https://nodejs.org and re-run.'
}
$nodeVerRaw = (& node --version).Trim().TrimStart('v')
$majorVer = [int]($nodeVerRaw.Split('.')[0])
if ($majorVer -lt 20) {
    Write-Error "Node.js v$nodeVerRaw detected. Version 20 or newer is required."
}
Write-Host "[OK] Node.js v$nodeVerRaw found at $($nodeCmd.Source)" -ForegroundColor Green

# 2. Validate bridge runtime scripts
if (-not (Test-Path $serverJs) -or -not (Test-Path $supervisorPs1)) {
    Write-Error "Required bridge files missing under $bridgeDir"
}
& node --check $serverJs
if ($LASTEXITCODE -ne 0) {
    Write-Error "Bridge syntax verification failed for $serverJs"
}
Write-Host '[OK] Bridge runtime files validated' -ForegroundColor Green

# 3. Verify Windows TSC TE244 printer detection
$tscPrinters = Get-CimInstance -ClassName Win32_Printer -ErrorAction SilentlyContinue |
    Where-Object { ($_.Name + ' ' + $_.DriverName) -match 'TSC|TE244|TSPL' }
if ($tscPrinters) {
    foreach ($p in $tscPrinters) {
        $onlineText = if ($p.WorkOffline) { 'OFFLINE' } else { 'Ready' }
        Write-Host "[OK] Detected printer: $($p.Name) | Port: $($p.PortName) | State: $onlineText" -ForegroundColor Green
    }
} else {
    Write-Warning 'No TSC TE244 printer detected yet. Connect USB and ensure the official TSC Windows driver is installed.'
}

# 4. Configure Windows Login Auto-Start via native Task Scheduler (zero UAC, unlimited runtime, no VBScript)
$usedTaskScheduler = $false
try {
    $psExe = Join-Path $PSHOME 'powershell.exe'
    $action = New-ScheduledTaskAction `
        -Execute $psExe `
        -Argument "-NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$supervisorPs1`"" `
        -WorkingDirectory $bridgeDir
    $trigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
    $principal = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType Interactive -RunLevel Limited
    $settings = New-ScheduledTaskSettingsSet `
        -AllowStartIfOnBatteries `
        -DontStopIfGoingOnBatteries `
        -ExecutionTimeLimit ([TimeSpan]::Zero) `
        -MultipleInstances IgnoreNew `
        -RestartCount 3 `
        -RestartInterval (New-TimeSpan -Minutes 1)

    Register-ScheduledTask `
        -TaskName $taskName `
        -Action $action `
        -Trigger $trigger `
        -Principal $principal `
        -Settings $settings `
        -Description 'GrowFast TSC TE244 Local Print Bridge (Auto-Start on Login)' `
        -Force | Out-Null

    $usedTaskScheduler = $true
    if (Test-Path $shortcutPath) {
        Remove-Item -Path $shortcutPath -Force -ErrorAction SilentlyContinue
    }
    Write-Host "[OK] Configured Windows Task Scheduler auto-start: $taskName (AtLogOn, normal user privileges)" -ForegroundColor Green
} catch {
    Write-Warning "Task Scheduler registration unavailable ($($_.Exception.Message)); falling back to Startup folder shortcut."
    $wsh = New-Object -ComObject WScript.Shell
    $shortcut = $wsh.CreateShortcut($shortcutPath)
    $shortcut.TargetPath = "$env:SystemRoot\System32\wscript.exe"
    $shortcut.Arguments = "//B //NoLogo `"$vbsLauncher`""
    $shortcut.WorkingDirectory = $bridgeDir
    $shortcut.Description = 'GrowFast TSC TE244 Local Print Bridge (Auto-Start)'
    $shortcut.WindowStyle = 7
    $shortcut.Save()
    Write-Host "[OK] Configured Windows Startup folder fallback: $shortcutPath" -ForegroundColor Green
}

# 5. Start bridge cleanly if not already running (single-instance safe)
$alreadyUp = $false
try {
    $h = Invoke-RestMethod -Uri 'http://127.0.0.1:17440/health' -TimeoutSec 2 -ErrorAction Stop
    if ($h.ok) {
        $alreadyUp = $true
        Write-Host "[OK] Bridge is already running on http://127.0.0.1:17440 (dryRun=$($h.dryRun))" -ForegroundColor Green
    }
} catch {}

if (-not $alreadyUp) {
    Write-Host '[..] Starting hidden GrowFast Print Bridge service...' -ForegroundColor Yellow
    if ($usedTaskScheduler) {
        Start-ScheduledTask -TaskName $taskName
    } else {
        Start-Process -FilePath "$env:SystemRoot\System32\wscript.exe" -ArgumentList "//B //NoLogo `"$vbsLauncher`"" -WindowStyle Hidden
    }

    $ready = $false
    for ($i = 0; $i -lt 24; $i++) {
        Start-Sleep -Milliseconds 500
        try {
            $h = Invoke-RestMethod -Uri 'http://127.0.0.1:17440/health' -TimeoutSec 2 -ErrorAction Stop
            if ($h.ok) {
                $ready = $true
                break
            }
        } catch {}
    }
    if (-not $ready) {
        Write-Error "Bridge failed to respond on http://127.0.0.1:17440/health. Check $env:LOCALAPPDATA\GrowFast\PrintBridge\supervisor.log"
    }
    Write-Host '[OK] Print Bridge started cleanly on http://127.0.0.1:17440 (live printing mode)' -ForegroundColor Green
}

# 6. Verify /printers endpoint live
try {
    $pr = Invoke-RestMethod -Uri 'http://127.0.0.1:17440/printers' -TimeoutSec 8 -ErrorAction Stop
    Write-Host "[OK] Bridge recommended printer: $($pr.recommendedPrinter)" -ForegroundColor Green
} catch {
    Write-Warning "Bridge /printers check failed: $($_.Exception.Message)"
}

Write-Host ''
Write-Host 'Next step in Google Chrome / Microsoft Edge:' -ForegroundColor Cyan
Write-Host '  Open https://app.superdrycleaning.com and open any Order -> Tag Preview.'
Write-Host '  If browser prompts to Allow Local Network Access for app.superdrycleaning.com, click Allow once.'
