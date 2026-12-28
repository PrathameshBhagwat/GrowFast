# GrowFast Printer Bridge v2.1.0 — Release Notes & Operations Guide

## Release Summary

- **Release Version:** `2.1.0`
- **Installer Artifact:** `GrowFast-Printer-Setup.exe` (`31,905,280` bytes)
- **SHA-256 Checksum:** `9B529A9E64ADC9F6C42ED9E3A7ACFF95159ED938E6065439B80C9A6DB6EB3BBB`
- **Code Signing Status:** **Unsigned** (no code-signing certificate is configured in this environment; confirm the exact SHA-256 checksum before approving any Windows SmartScreen prompt).
- **Target Website Origin:** `https://app.superdrycleaning.com`
- **Local Bridge Endpoint:** `http://127.0.0.1:17440` (`GET /health`, `GET /printers`, `POST /print/tspl`)
- **Distribution Target:** `https://superdrycleaning.com/downloads/GrowFast-Printer-Setup.exe` (via `growfast-website` Cloudflare Pages `VITE_PRINTER_SETUP_URL`)

## What Changed in v2.1.0

1. **Self-Contained User-Level Windows Installer (`GrowFast-Printer-Setup.exe`):**
   - Bundles the Node.js runtime, verified runtime SHA-256 manifest, Windows System Tray host (`GrowFastPrintingService.exe`), and `2.1.0` Windows-driver bridge (`server.mjs`, `driver-pages.mjs`, `windows-driver.ps1`).
   - Requires zero Node.js, npm, or manual PowerShell setup. Installs to `%LOCALAPPDATA%\Programs\GrowFast\PrintBridge` with least user privileges (`asInvoker`) so the counter user's active Windows printer preferences apply automatically.
2. **System Tray Experience & Per-User Sign-In Startup:**
   - Registers automatic sign-in startup (`HKCU\Software\Microsoft\Windows\CurrentVersion\Run\GrowFastPrintingService`) and Start Menu shortcut with zero visible terminal windows.
   - Provides live Bridge status, Printer connection status, Refresh Printer Status, Start/Stop Bridge, Printer selection, Open Diagnostic Logs (`%LOCALAPPDATA%\GrowFast\PrintBridge`), About (`2.1.0`), and Exit controls.
3. **Automatic USB Printer Discovery:**
   - Supports any compatible TSC TE244 connected via valid Windows USB printer ports (`USB001`, `USB002`, `USB003`, `USB005`, etc.) without hardcoding `USB005`.
   - Automatically selects when exactly 1 compatible printer exists; prompts explicit confirmation and remembers per-workstation selection (`printer-selection.json`) when multiple printers exist; never silently switches printers.
4. **Strict Production Origin & Working Print Pipeline Preserved:**
   - Strictly accepts `https://app.superdrycleaning.com` and rejects localhost/dev/staging origins.
   - Preserves the single-document multi-page GDI pipeline (`320 × 320` 1-bpp pixels at `203 × 203` DPI, `dmScale=100`, Portrait, `1` copy) using the user's active `Quick Drycleaning` (`40 × 40 mm` Continuous) printer preferences without altering driver defaults or forcing GAP/ribbon/tear/cut commands.

## Installation Instructions (Counter Employee)

1. Download `GrowFast-Printer-Setup.exe` from the approved GrowFast link (`Download Printer Setup` button).
2. Double-click `GrowFast-Printer-Setup.exe`. If Windows SmartScreen warns because the installer is unsigned, verify the source (`superdrycleaning.com`) and SHA-256 above, then click **More info → Run anyway**.
3. Click **Install** (no Administrator password or PowerShell needed).
4. Setup verifies runtime integrity, starts `GrowFastPrintingService.exe` in the System Tray, detects your USB TSC TE244 printer, and finishes cleanly.
5. Open `https://app.superdrycleaning.com`, open any order, and click **Print Tags**. If Chrome/Edge asks to allow **Local network access** to `127.0.0.1:17440`, click **Allow**.

## Upgrade Instructions (From v2.0.0 or v2.1.0-rc.3)

- **From `v2.1.0-rc.3` (portable EXE):** Close the open `GrowFast Printing Service | TE244` window, then run `GrowFast-Printer-Setup.exe` and click **Install**. The updated `2.1.0` website also maintains migration compatibility with `v2.1.0-rc.3` during rollout.
- **From `v2.0.0` (legacy `Program Files` task bridge):** Uninstall or stop the legacy v2.0.0 bridge cleanly first (`Settings → Apps → GrowFast Print Bridge` or `C:\Program Files\GrowFast\PrintBridge\Uninstall-GrowFast-Bridge.ps1`), confirm the Windows queue is empty, then run `GrowFast-Printer-Setup.exe` `2.1.0`.
- **From an earlier `2.1.0` install:** Run `GrowFast-Printer-Setup.exe` directly — setup creates a `.previous` rollback backup, verifies runtime integrity, replaces files atomically, and confirms `127.0.0.1:17440/health`.

## Uninstallation Instructions

- Open **Windows Settings → Apps → Installed apps → GrowFast Print Bridge → Uninstall** (or run `"%LOCALAPPDATA%\Programs\GrowFast\PrintBridge\Uninstall.exe"`).
- Confirms zero pending print jobs, stops only the installed GrowFast tray/bridge process, removes Windows sign-in startup registry entry, Start Menu shortcut, Uninstall entry, and installed files cleanly.

## Rollback Instructions

1. **Desktop Bridge Rollback:** Uninstall `v2.1.0` (`Settings → Apps → GrowFast Print Bridge → Uninstall`) and launch the previous verified portable `GrowFast-Printing-Service-2.1.0-rc.3.exe` (supported concurrently by the v2.1.0 web client).
2. **Website Rollback:** Re-promote the previous Cloudflare Pages deployment (`growfast-app`) / revert the `apps/web` tag integration commit (`git revert` on release commit or rollback inside Cloudflare Pages deployments dashboard).
3. **Installer Download Rollback:** Re-point `VITE_PRINTER_SETUP_URL` or restore the prior downloadable artifact in `growfast-website/public/downloads/`.

## Browser Caching & Coordinated Rollout Notes

- `apps/web` has **no PWA service worker** (`serviceWorker` not registered), hashed Vite bundles (`assets/index-*.js`), and SPA fallback `_redirects` (`/* /index.html 200`).
- Deploy `apps/web` (`growfast-app` with `VITE_PRINTER_SETUP_URL=https://superdrycleaning.com/downloads/GrowFast-Printer-Setup.exe`) **either together with or after** publishing `GrowFast-Printer-Setup.exe` on `growfast-website`. Because `apps/web` v2.1.0 accepts **both** `2.1.0` and `2.1.0-rc.3`, existing counter PCs running `v2.1.0-rc.3` continue printing seamlessly until upgraded.
- Instruct counter staff to press `Ctrl+Shift+R` (hard reload) once after website deployment if an open tab still holds a pre-deployment `index.html`.
