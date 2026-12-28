# GrowFast Counter PC — TSC TE244 Print Bridge Setup Guide

This folder sets up **one-click silent garment tag printing** from `https://app.superdrycleaning.com` to your USB-connected **TSC TE244** label printer.

---

## 1. Before You Install (Prerequisites)

1. Plug the **TSC TE244** USB cable into the counter PC and turn the power switch ON.
2. Confirm **TSC TE244** appears under **Windows Settings → Bluetooth & devices → Printers & scanners** (using the official Seagull Scientific TSC Windows driver).
3. Load **40 × 40 mm** gap labels and thermal transfer ribbon inside the printer.
4. Install **Node.js v20 LTS (or newer)** from <https://nodejs.org> if not already installed.

---

## 2. Easy Installation

1. Double-click **`INSTALL.cmd`**.
2. Wait 5 seconds until all lines show **`[OK]`** and **Recommended printer: TSC TE244**.
   - Auto-start on Windows login is automatically enabled (no administrator password needed, no visible black console window).

---

## 3. First-Time Browser Permission (Chrome / Edge)

1. Open **<https://app.superdrycleaning.com>** and sign in.
2. Open any order → click **Preview** on a garment tag.
3. If Chrome or Edge asks:
   > _"Allow app.superdrycleaning.com to connect to devices on your local network?"_
   > Click **Allow** (remembered permanently for this PC), then click **Refresh** or **Check Printer**.
4. You should see green status: **`Print Bridge Connected • Printer Connected: TSC TE244 (Ready)`**.

---

## 4. Check Status or Troubleshoot

- Double-click **`CHECK_STATUS.cmd`** anytime to check:
  - Node.js & Auto-Start status
  - Whether the Print Bridge is running (`http://127.0.0.1:17440/health`)
  - Whether `TSC TE244` is **Online / Ready** or **Offline**
  - Recent diagnostic logs (`%LOCALAPPDATA%\GrowFast\PrintBridge\`)
- **If tags show "Printer Offline":**
  1. Make sure the TSC TE244 power switch is ON and the green LED is solid.
  2. Unplug and firmly re-plug the USB cable, then click **Check Printer** in GrowFast.
- **If Chrome shows "Print Bridge Unavailable":**
  1. Double-click **`CHECK_STATUS.cmd`**.
  2. If Chrome previously blocked Local Network Access, click the tune/lock icon to the left of `app.superdrycleaning.com` in the address bar → enable **Local network access** → reload the page.

---

## 5. Uninstall / Remove Auto-Start

Double-click **`UNINSTALL.cmd`** to stop the local bridge and remove Windows login auto-start.
