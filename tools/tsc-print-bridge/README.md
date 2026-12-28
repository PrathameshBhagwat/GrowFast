# GrowFast TSC TE244 Local Print Bridge

Lightweight, zero-dependency local Windows print bridge for direct TSPL-EZ thermal label printing from the GrowFast web app (`https://app.superdrycleaning.com` or `http://localhost:5173`) without browser print dialogs.

## Prerequisites

1. Connect the **TSC TE244** label printer via USB and power it on.
2. Install the official **TSC Windows Driver** (e.g., `TSC_2023.3.exe`) so the printer appears in Windows Printers & Scanners as `TSC TE244`.
3. Ensure Node.js `>= 20` is installed on the counter workstation.

## Running the Bridge

From the repository root:

```bash
npm run start:print-bridge
```

Or double-click `tools\tsc-print-bridge\start-bridge.cmd`.

The bridge listens strictly on loopback `http://127.0.0.1:17440` and sends RAW TSPL-EZ commands directly to the Windows print spooler via `winspool.drv`.
