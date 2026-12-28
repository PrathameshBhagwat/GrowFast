$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$distDir = Join-Path $root 'dist'
$stageDir = Join-Path $distDir 'stage'
$csc = 'C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe'
$nodeSrc = 'C:\Program Files\nodejs\node.exe'

if (!(Test-Path -LiteralPath $csc)) { throw "C# compiler not found at $csc" }
if (!(Test-Path -LiteralPath $nodeSrc)) { throw "Node.js binary not found at $nodeSrc" }

Write-Host '=== GrowFast Printer Setup v2.1.0 Build ==='
if (Test-Path -LiteralPath $stageDir) { Remove-Item -LiteralPath $stageDir -Recurse -Force }
New-Item -ItemType Directory -Path $stageDir -Force | Out-Null

# 1. Verify server & decoder syntax before bundling
& $nodeSrc --check (Join-Path $root 'server.mjs')
if ($LASTEXITCODE -ne 0) { throw 'server.mjs syntax check failed' }
& $nodeSrc --check (Join-Path $root 'driver-pages.mjs')
if ($LASTEXITCODE -ne 0) { throw 'driver-pages.mjs syntax check failed' }

# 2. Extract shared GrowFastDriver C# source verbatim from windows-driver.ps1
$driverPs = Get-Content (Join-Path $root 'windows-driver.ps1') -Raw -Encoding UTF8
$driverCs = (($driverPs -split "@'\r?\n")[1] -split "\r?\n'@") | Select-Object -First 1
$driverCsPath = Join-Path $stageDir 'GrowFastDriver.cs'
[IO.File]::WriteAllText($driverCsPath, $driverCs, [Text.UTF8Encoding]::new($false))

# 3. Compile GrowFastPrintingService.exe (.NET 4.8 Tray App + Driver Check)
$trayExe = Join-Path $stageDir 'GrowFastPrintingService.exe'
$trayCs = Join-Path $root 'tray\GrowFastPrintingService.cs'
& $csc /nologo /target:winexe /platform:x64 /optimize+ "/out:$trayExe" `
    /r:System.dll,System.Core.dll,System.Windows.Forms.dll,System.Drawing.dll,System.Management.dll `
    "$driverCsPath" "$trayCs"
if ($LASTEXITCODE -ne 0) { throw "Failed to compile GrowFastPrintingService.exe (exit $LASTEXITCODE)" }

# Clean temp GrowFastDriver.cs from payload stage before zipping
Remove-Item -LiteralPath $driverCsPath -Force

# 4. Copy runtime payload files into stage
Copy-Item -LiteralPath $nodeSrc -Destination (Join-Path $stageDir 'node.exe') -Force
Copy-Item -LiteralPath (Join-Path $root 'installer\NODE_LICENSE.txt') -Destination (Join-Path $stageDir 'NODE_LICENSE.txt') -Force
Copy-Item -LiteralPath (Join-Path $root 'server.mjs') -Destination (Join-Path $stageDir 'server.mjs') -Force
Copy-Item -LiteralPath (Join-Path $root 'driver-pages.mjs') -Destination (Join-Path $stageDir 'driver-pages.mjs') -Force
Copy-Item -LiteralPath (Join-Path $root 'windows-driver.ps1') -Destination (Join-Path $stageDir 'windows-driver.ps1') -Force

$nodeHash = (Get-FileHash -LiteralPath (Join-Path $stageDir 'node.exe') -Algorithm SHA256).Hash.ToLowerInvariant()
[IO.File]::WriteAllText((Join-Path $stageDir 'runtime.sha256'), "$nodeHash  node.exe`n", [Text.UTF8Encoding]::new($false))
[IO.File]::WriteAllText(
    (Join-Path $stageDir 'version.json'),
    "{`"version`":`"2.1.0`",`"builtAt`":`"$(Get-Date -Format o)`",`"signed`":false}`n",
    [Text.UTF8Encoding]::new($false)
)

# 5. Compress self-contained payload ZIP (Optimal)
$payloadZip = Join-Path $distDir 'payload.zip'
if (Test-Path -LiteralPath $payloadZip) { Remove-Item -LiteralPath $payloadZip -Force }
Add-Type -AssemblyName System.IO.Compression.FileSystem
[System.IO.Compression.ZipFile]::CreateFromDirectory($stageDir, $payloadZip, [System.IO.Compression.CompressionLevel]::Optimal, $false)

# 6. Compile single-file installer GrowFast-Printer-Setup.exe with embedded resource
$setupExe = Join-Path $distDir 'GrowFast-Printer-Setup.exe'
if (Test-Path -LiteralPath $setupExe) { Remove-Item -LiteralPath $setupExe -Force }
$setupCs = Join-Path $root 'installer\GrowFastSetup.cs'
& $csc /nologo /target:winexe /platform:x64 /optimize+ "/out:$setupExe" `
    "/resource:$payloadZip,GrowFast.payload.zip" `
    /r:System.dll,System.Core.dll,System.Windows.Forms.dll,System.Drawing.dll,System.Management.dll,System.Net.Http.dll,System.IO.Compression.dll,System.IO.Compression.FileSystem.dll `
    "$setupCs"
if ($LASTEXITCODE -ne 0) { throw "Failed to compile GrowFast-Printer-Setup.exe (exit $LASTEXITCODE)" }

# Clean intermediate stage & zip, keep clean dist artifact
Remove-Item -LiteralPath $stageDir -Recurse -Force
Remove-Item -LiteralPath $payloadZip -Force

# 7. Verify embedded payload integrity directly via --verify-payload
& $setupExe --verify-payload | Out-Host
if ($LASTEXITCODE -ne 0) { throw "Installer payload verification failed (exit $LASTEXITCODE)" }

$setupHash = (Get-FileHash -LiteralPath $setupExe -Algorithm SHA256).Hash.ToUpperInvariant()
$setupSize = (Get-Item -LiteralPath $setupExe).Length
[IO.File]::WriteAllText((Join-Path $distDir 'GrowFast-Printer-Setup.exe.sha256'), "$setupHash  GrowFast-Printer-Setup.exe`n", [Text.UTF8Encoding]::new($false))

Write-Host "Built:  $setupExe ($setupSize bytes)"
Write-Host "SHA256: $setupHash"
Write-Host "Signed: False (Unsigned build -- no code-signing certificate configured)"
