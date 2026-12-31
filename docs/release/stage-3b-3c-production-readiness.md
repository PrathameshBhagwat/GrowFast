# Stage 3B + 3C Production Readiness & Rollback Plan

- **Date:** 2026-12-31
- **Release Branch:** `release/stage-3b-3c-production-readiness`
- **Draft PR:** https://github.com/PrathameshBhagwat/GrowFast/pull/16
- **Current Production Baseline (untouched during this phase):**
  - Backend: Railway `growfast-backend-prod` (`b8e2e068-9e43-4a24-8d49-97414f6bdf41`, commit `d23953f`)
  - Web: Cloudflare Pages `growfast-app` (`629caacb-4dad-4b81-a5c7-521cade7f84b`, commit `d23953f`)
  - Mobile: Stage 3A APK (`e05d7770-927d-47fe-9461-fb90e1537bbc`, `versionCode: 2`)

---

## 1. Pre-Deployment Checklist (Requires Explicit Owner Approval)

1. Confirm Draft PR #16 CI is **100% green** on Node 22.
2. Mark PR #16 ready for review and merge into `main`.
3. Confirm **zero** Prisma migrations are pending (`prisma/schema.prisma` unchanged).
4. Confirm existing Railway production env vars remain intact (never alter `WHATSAPP_PROVIDER=meta` or `NOTIFICATION_WORKER_ENABLED=true` inadvertently).
5. Confirm existing Cloudflare Pages production build env vars (`VITE_API_URL=https://api.superdrycleaning.com/api` and `VITE_PRINTER_SETUP_URL`).
6. Complete manual acceptance tests (Section 3 below) on staging or controlled internal test accounts before broad shop rollout.

---

## 2. Production Deployment Steps (When Approved)

1. **Backend (Railway `growfast-backend-prod`):**
   - Deploy merged `main` commit (no migration step needed).
   - Verify `GET https://api.superdrycleaning.com/api/health` → HTTP `200`.
   - Smoke-test read-only: Daily Orders Report with invalid `timezone` returns HTTP `400`, normal IST date range returns HTTP `200` (including `ORD-000004` without HTTP `500`), `pageSize=9999` clamps to `100`.
2. **Web (Cloudflare Pages `growfast-app`):**
   - Build from merged `main` with `VITE_API_URL=https://api.superdrycleaning.com/api` and existing `VITE_PRINTER_SETUP_URL`.
   - Deploy via Wrangler / Cloudflare Pages.
   - Verify `https://app.superdrycleaning.com` loads cleanly, `PaymentModal` shows all 5 payment modes, and branch switching attaches `x-branch-id`.
3. **Android APK (`com.infystent.growfast` v1.0.0 `versionCode: 3`):**
   - Share `Super-Laundry-Stage3B-3C-v1.0.0-vc3.apk` (verify SHA-256 `5673602A25D47546C60BCC193634BA75B2F49003CE78EC34ED52E5CBA649D48A`) for internal shop acceptance testing first.
   - Installs in-place over `versionCode: 2` (same signing certificate `51:0E:03:75:...C4:E4`).

---

## 3. Remaining Manual Acceptance Tests

- [ ] Web `PaymentModal`: collect a test payment via `UPI` / `CARD` / `ONLINE` / `STORE_CREDIT` with reference ID on staging, verify retry safety & balance update.
- [ ] Web `OrderReceipt`: test actual `80mm` thermal roll printer margins.
- [ ] Web Owner branch switching (`store-kp-001` ↔ `store-kp-002`): confirm orders, payments, reports, deliveries, and customers stay strictly branch-scoped.
- [ ] Mobile APK (`vc3`): verify in-place upgrade over `vc2`, login without `Quick Test Fill`, order wizard total matches server bill (no auto-discount mismatch), partial handover works with balance due while final handover enforces full settlement, failed proof photo upload does not persist `file://` URI, `Settings` shows `Version: 1.0.0`, and `RECORD_AUDIO` permission is not requested.
- [ ] Verify Alephata (`store-kp-002`) has a persisted `TagTemplate` row in production (owner DB action if still relying on fallback).
- [ ] Owner decision on historical anomaly `ORD-000004` (`₹120` paid on cancelled `₹0` order, 0 adjustments).

---

## 4. Rollback Plan

- **Backend rollback:** Redeploy previous healthy Railway deployment `b8e2e068-9e43-4a24-8d49-97414f6bdf41` (commit `d23953f`). No database migration rollback needed.
- **Web rollback:** Roll back Cloudflare Pages `growfast-app` to deployment `629caacb-4dad-4b81-a5c7-521cade7f84b` (commit `d23953f`).
- **Mobile rollback:** Re-distribute Stage 3A APK (`e05d7770-927d-47fe-9461-fb90e1537bbc`, `versionCode: 2`, SHA-256 `FC3FE4940E130374D53A67E6C5FCBF2936FF3E28692465BA9578C12657DB2008`). _(Note: Android prevents downgrading `vc3 → vc2` without uninstalling first; keep backup copies of both APKs.)_

---

## 5. Known Limitations / Future Roadmap

- Pre-existing `expo-doctor` `15/17` warnings (`node_modules/react-native@0.84.1` nesting `metro@0.83.8` while `apps/mobile` runs `react-native@0.76.9` / `metro@0.81.5`).
- Legacy `MANAGER` / `DELIVERY` enum/string references remain in pre-Stage-1 code (no new role introduced).
- Larger roadmap features deferred to future releases: mobile receipt/PDF/WhatsApp sharing, Web delivery creation/driver assignment UI, refresh-token auth, void/reversal UI for payments/adjustments, and `Float` → `Decimal` currency column migration.
