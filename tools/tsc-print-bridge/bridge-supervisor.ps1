$ErrorActionPreference = 'Stop'

$bridgeDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$serverJs = Join-Path $bridgeDir 'server.mjs'
$logDir = Join-Path $env:LOCALAPPDATA 'GrowFast\PrintBridge'
$logFile = Join-Path $logDir 'supervisor.log'
New-Item -ItemType Directory -Path $logDir -Force | Out-Null

function Write-SupervisorLog {
    param([string]$Message)
    try {
        if ((Test-Path $logFile) -and ((Get-Item $logFile).Length -gt 524288)) {
            Move-Item -Path $logFile -Destination "$logFile.1" -Force
        }
        $line = "[{0}] {1}" -f (Get-Date -Format 'o'), $Message
        Add-Content -Path $logFile -Value $line -Encoding UTF8
    } catch {}
}

$createdNew = $false
$mutex = New-Object System.Threading.Mutex($true, 'Local\GrowFastPrintBridgeSupervisor', [ref]$createdNew)
if (-not $createdNew) {
    Write-SupervisorLog 'Supervisor mutex already held; exiting duplicate launcher cleanly.'
    exit 0
}

try {
    $nodeCmd = Get-Command node -ErrorAction SilentlyContinue
    if (-not $nodeCmd) {
        Write-SupervisorLog 'ERROR: Node.js not found in PATH.'
        exit 1
    }

    if (-not (Test-Path $serverJs)) {
        Write-SupervisorLog "ERROR: server.mjs missing at $serverJs"
        exit 1
    }

    # Check if an instance is already listening on 127.0.0.1:17440
    try {
        $existing = Invoke-RestMethod -Uri 'http://127.0.0.1:17440/health' -TimeoutSec 2 -ErrorAction Stop
        if ($existing.ok) {
            Write-SupervisorLog 'Bridge already responding on 127.0.0.1:17440; exiting duplicate supervisor cleanly.'
            exit 0
        }
    } catch {}

    $maxRetries = 5
    $backoffSec = @(2, 4, 8, 16, 30)
    $attempt = 0

    while ($true) {
        $startTime = Get-Date
        Write-SupervisorLog ("Starting GrowFast Local Print Bridge (attempt {0})..." -f ($attempt + 1))

        $psi = New-Object System.Diagnostics.ProcessStartInfo
        $psi.FileName = $nodeCmd.Source
        $psi.Arguments = "`"$serverJs`""
        $psi.WorkingDirectory = $bridgeDir
        $psi.UseShellExecute = $false
        $psi.CreateNoWindow = $true
        $psi.WindowStyle = [System.Diagnostics.ProcessWindowStyle]::Hidden

        $proc = [System.Diagnostics.Process]::Start($psi)
        $proc.WaitForExit()
        $exitCode = $proc.ExitCode
        $uptimeSec = ((Get-Date) - $startTime).TotalSeconds

        if ($exitCode -eq 0) {
            Write-SupervisorLog "Bridge exited cleanly (code 0 after $([int]$uptimeSec)s); supervisor stopping."
            break
        }

        if ($uptimeSec -ge 60) {
            $attempt = 0
        } else {
            $attempt++
        }

        if ($attempt -gt $maxRetries) {
            Write-SupervisorLog "ERROR: Bridge crashed $attempt times quickly; reached max retries ($maxRetries). Stopping."
            exit 1
        }

        $delay = $backoffSec[[Math]::Min($attempt - 1, $backoffSec.Length - 1)]
        Write-SupervisorLog "WARNING: Bridge exited with code $exitCode after $([int]$uptimeSec)s; restarting in ${delay}s."
        Start-Sleep -Seconds $delay
    }
} finally {
    try { $mutex.ReleaseMutex() } catch {}
    $mutex.Dispose()
}
