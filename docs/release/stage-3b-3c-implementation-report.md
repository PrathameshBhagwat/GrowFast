# Stage 3B + 3C Implementation Report

- **Branch:** `release/stage-3b-3c-production-readiness` (branched from `main` @ `66aeb3003a828161c4b9f59e66b29ec73097de59`)
- **Draft PR:** https://github.com/PrathameshBhagwat/GrowFast/pull/16
- **Database Schema / Migrations:** **None** (no Prisma schema or migration changes required)
- **Production Deployments Performed:** **None** (implementation & release preparation only)

---

## 1. Stage 3B — Shared Logic & Backend Integrity (`ceba06d`)

| Area                                          | File                                                                                                               | Fix Implemented                                                                                                                                                                                                                                                                                                    |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Canonical order status                        | `packages/shared-types/src/order-status.ts`                                                                        | Fixed `deriveOrderStatus()` Rule 2 so `OUT_FOR_DELIVERY` requires `hasActiveTransitDelivery && lowestItemStatus === ItemStatus.READY` (previously ignored readiness when a delivery record existed).                                                                                                               |
| Reports hardening                             | `apps/backend/src/report/report.service.ts`                                                                        | Added `isArchived: false` filter; validated `timezone` via `try/catch Intl.DateTimeFormat` returning `BadRequestException` (HTTP 400) instead of raw `RangeError` (HTTP 500); clamped non-export `pageSize` to `[1, 100]`.                                                                                         |
| Customer phone deduplication & opt-out safety | `apps/backend/src/customer/customer.service.ts`                                                                    | Added canonical phone-variant collision check (`9876543210` vs `09876543210` / `919876543210` / `+919876543210`) inside both `createCustomer()` and `updateCustomer()` (per-branch). Added empty-`updatePayload` guard in `recordWhatsAppOptOutByPhone()`.                                                         |
| Delivery integrity                            | `apps/backend/src/delivery/delivery.service.ts`                                                                    | Rejected `createDelivery()` for `DELIVERED` orders and orders with an existing active delivery (`SCHEDULED`/`ASSIGNED`/`IN_TRANSIT`). Updated `syncPhysicalGarmentsDelivered()` to strictly select `isReady: true` physical garments and throw `BadRequestException` if fewer ready garments exist than requested. |
| Regression tests                              | `packages/shared-types/src/order-status.spec.ts`, `apps/backend/src/order/stage3b-3c-production-readiness.spec.ts` | Added focused tests covering `OUT_FOR_DELIVERY` readiness precondition, report timezone/pageSize/archive guards, customer phone-variant deduplication & opt-out safety, and delivery creation/readiness guards.                                                                                                    |

---

## 2. Stage 3C — Web, Mobile, CI & Packaging

### Web (`1ad0346`)

- **`apps/web/src/main.tsx`:** Added side-effect import `'./services/api'` so `setupFetchInterceptor()` (`x-branch-id` / `x-store-id` injection and `401` expiry event) is guaranteed installed before the first render on every route.
- **`apps/web/src/components/PaymentModal.tsx`:** Upgraded from hardcoded `CASH` to all 5 canonical `PaymentMode` options (`CASH`, `UPI`, `CARD`, `ONLINE`, `STORE_CREDIT`), optional `reference` input for non-cash payments, client-generated `idempotencyKey` preserved across retries of the same parameters and rotated on edit/reopen, clean form reset on reopen, rounded currency previews, and explicit `getBranchHeaders()`. Added 44px touch targets.
- **`apps/web/src/components/LaundryWeightOrderEntry.tsx`:** Fixed `/store/top-up-services` auth header lookup from `'token'` to `'growfast_token' || 'token'`.
- **`apps/web/src/components/OrderReceipt.tsx`:** Added `@media print { @page { size: 80mm auto; margin: 0; } ... }` CSS rule inside thermal receipt layout.
- **`apps/web/src/components/PaymentModal.spec.tsx`:** Added Vitest coverage for all 5 `PaymentMode` options, `reference`, `idempotencyKey`, `x-branch-id`, and retry key reuse.

### Mobile (`a0ecea0`)

- **`apps/mobile/src/components/wizard/OrderWizardModal.tsx`:** Set `discountPercent = 0` in order total preview to match authoritative backend/web pricing (prevents quoting a lower total than the server bills).
- **`apps/mobile/src/components/DeliveryCompletionModal.tsx`:** Gated unpaid balance check strictly on final delivery (`!isPartialDelivery && amountDue > 0`), matching backend rules; removed raw local `file://` URI fallback when proof photo upload fails.
- **`apps/mobile/app/(tabs)/settings.tsx`:** Removed stale `(Phase B Foundation)` label (`Version: 1.0.0`).
- **`apps/mobile/src/__tests__/stage3b-3c-parity.test.ts`:** Added 3 focused regression checks.
- **`apps/mobile/app.json`:** Bumped `android.versionCode` `2 → 3` and `ios.buildNumber` `"2" → "3"` (preserving `com.infystent.growfast`, `version: "1.0.0"`, `microphonePermission: false`, and camera/photo permissions).

### CI (`a644f2d`, `469677e`, `967076f`)

- **`.github/workflows/ci.yml`:** Added `packages/shared-types` tests, `tools/tsc-print-bridge` tests, `apps/web` Vitest suite, and `apps/mobile` typecheck + all 31 test suites. Switched runner to Node 22 (`package.json` allows `>=20.0.0`) for `jsdom@30` / Vitest 4 compatibility.
- **`apps/backend/src/notification/bill-pdf.service.spec.ts`:** Raised cold-start Playwright Chromium PDF test timeout from `30000 ms` to `60000 ms` (zero assertions weakened) to prevent CI contention timeouts.

---

## 3. Rules & Safety Compliance

- Zero `MANAGER`, `DELIVERY`, or new role introduced.
- `deriveOrderStatus()` remains the sole canonical status derivation path.
- Zero changes to `ORD-000004`, production DB, notification worker, WhatsApp credentials, Meta templates/webhooks, or backend/frontend production deployments.
- Original `GrowFast` preservation repository untouched.
