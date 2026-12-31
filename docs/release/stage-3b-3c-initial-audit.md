# Stage 3B + 3C Initial Repository Audit

- **Date:** 2026-12-31
- **Branch Audited:** `main` @ `66aeb3003a828161c4b9f59e66b29ec73097de59` (branched to `release/stage-3b-3c-production-readiness`)
- **Mode:** Read-only code and git-history inspection (no production DB writes, no deployments, no WhatsApp/SMS sends, no `ORD-000004` edits)

---

## 1. Completed Milestones Verified in Git History

| Milestone             | Merge Commit                               | Verified Scope                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| --------------------- | ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Stage 1 (PR #13)**  | `d66f457adb7ccf494c9e73d68b4f3425f16722a2` | C1 (`ReportService` cancellation fields for `ORD-000004`), C2 (`DeliveryController` `activeStoreId`), C3 (`OrderService` price-override & catalog-upsert guards), C4 (`recordPickup` `legacyItems` guard), C5 (`updateOrderItem` delivery gate), H9 (store isolation checks).                                                                                                                                                                                                                                                                                                                                                     |
| **Stage 2 (PR #14)**  | `d23953f2d0893717265a5b67f28bbf62b2bafdca` | H1/H2/H15 (removed fake-success/mock fallbacks in `CustomerCreateModal`, `CustomerEditModal`, `CustomerProfilePage`, `DeliveryPage`), H5 (`findAllOrders` `adjustments: true`), H6 (mobile `payment-manager.ts` `ApiError(0)` recovery), H7 (`recordPickup` `Serializable` + `idempotencyKey`), H8 (`BillPdfService` `COMPLETED` adjustments), H10/H11/H12 (weight add-on `unitPrice`, strict mode mixing, deterministic branch lookup), H16–H18 (`dashboard.service.ts` `isArchived: false` & `todayStart` overdue), Alephata `TagTemplate` seed (`prisma/seed.ts`).                                                             |
| **Stage 3A (PR #15)** | `66aeb3003a828161c4b9f59e66b29ec73097de59` | Login `Quick Test Fill` gated behind `__DEV__`; `getCleanupEligibleOrders()` double-unwrap fixed; offline customer address/pincode & explicit separate WhatsApp consents preserved in SQLite drafts & sync; manual fields/consents reset on switch/clear/order-reset; `expo-image-picker` `microphonePermission: false` (`tools:node="remove"` on `RECORD_AUDIO`); `CustomerProfileModal` dark-mode contrast, `ScrollView`, `null` clearing, 44px targets; `versionCode: 2` / `buildNumber: "2"`; APK built (`e05d7770-927d-47fe-9461-fb90e1537bbc`, SHA-256 `FC3FE4940E130374D53A67E6C5FCBF2936FF3E28692465BA9578C12657DB2008`). |

_(Note: The prompt cited `d66f457adb7ccf494c9e73d68b4f3425f16722a`; full verified SHA in git is `d66f457adb7ccf494c9e73d68b4f3425f16722a2`.)_

---

## 2. Verified Already-Complete Capabilities

- **Canonical status derivation:** `deriveOrderStatus()` is used across backend order/delivery writes (no manual status assignment bypassing it).
- **WhatsApp Cloud API & consent safety:** Separate `whatsappOptIn` / `whatsappMarketingOptIn`, unchecked defaults, phone-change reset, inbound webhook `rawBody` HMAC-SHA256 verification, constant-time verify token, `STOP` revocation history, PDF invoice parity (`BillPdfService`), and SMS provider isolation.
- **Database schema:** 29 Prisma migrations; no schema change required for Stage 3B/3C fixes.
- **Print Bridge v2.1.0:** Verified TSC TE244 203 DPI raster printing, `S-N` & `W-SI`/`W-WF`/`W-LW`/`W-PL`/`W-WL` identifiers.

---

## 3. Confirmed Remaining Gaps & Bugs (Stage 3B + 3C Scope)

### Backend & Shared Types

1. **`packages/shared-types/src/order-status.ts` (H14):** `deriveOrderStatus()` checks `if (hasActiveTransitDelivery)` without checking `lowestItemStatus === ItemStatus.READY` (contradicting its own comment/contract). Unready items with a delivery record could prematurely derive `OUT_FOR_DELIVERY`.
2. **`apps/backend/src/report/report.service.ts` (H20):**
   - `parseDateRange()` does not validate `timezone` (invalid TZ throws raw `RangeError` → HTTP 500 instead of HTTP 400).
   - Non-export `pageSize` is unbounded.
   - Missing `isArchived: false` filter in `where` clause (archived orders can inflate reports).
   - Need to verify cancelled orders / `STORE_CREDIT` treatment in summary calculations.
3. **`apps/backend/src/customer/customer.service.ts` (H3):**
   - Phone validation in `createCustomer` / `updateCustomer` only strips `[\s\-()]`, allowing `9876543210` and `+919876543210` to bypass `@@unique([storeId, phone])` and create duplicate customers within the same store.
   - `recordWhatsAppOptOutByPhone()` should guard against issuing an empty `prisma.customer.update()`.
4. **`apps/backend/src/delivery/delivery.service.ts` (H14):** Verify `createDelivery()` / `completeDelivery()` readiness and duplicate-active-delivery guards.

### Web Application

5. **Missing `x-branch-id` / `x-store-id` headers on raw `fetch()` calls (H4):** Only `api.ts`, `dashboard.api.ts`, and a subset of pages attach active branch headers. Missing on:
   - `apps/web/src/services/delivery.api.ts` (6 calls)
   - `apps/web/src/services/report.api.ts` (3 calls)
   - `apps/web/src/services/photo.api.ts` (2 calls)
   - `apps/web/src/services/tag-design.api.ts` (1 call)
   - `apps/web/src/components/PaymentModal.tsx`
   - `apps/web/src/components/FinancialAdjustmentModal.tsx`
   - `apps/web/src/components/OrderPickupModal.tsx`
   - `apps/web/src/components/OrderItemEditModal.tsx`
   - `apps/web/src/components/DueDateEditModal.tsx`
   - `apps/web/src/components/CustomerEditModal.tsx`
   - `apps/web/src/components/CustomerOrderHistory.tsx`
   - `apps/web/src/components/CustomerSelector.tsx`
   - `apps/web/src/pages/CustomerProfilePage.tsx`
   - `apps/web/src/pages/OrderDetailPage.tsx` (6 calls)
   - `apps/web/src/components/LaundryWeightOrderEntry.tsx` (2 calls)
6. **Web `PaymentModal.tsx` parity:** Hardcodes `mode: PaymentMode.CASH`; lacks payment mode selector (`CASH`, `UPI`, `CARD`, `BANK_TRANSFER`, `STORE_CREDIT`), optional reference ID, and client-generated `idempotencyKey`.
7. **Web `LaundryWeightOrderEntry.tsx`:** Line 390 reads `localStorage.getItem('token')` instead of `'growfast_token'`.
8. **Web `OrderReceipt.tsx`:** Missing `@page { size: 80mm auto; margin: 0; }` thermal print CSS rule.

### Mobile Application

9. **`apps/mobile/src/components/wizard/OrderWizardModal.tsx` (H13):** Applies `selectedCustomer.discountPercent` to wizard total preview while backend/web never apply `customer.discountPercent` → total mismatch at checkout.
10. **`apps/mobile/src/components/DeliveryCompletionModal.tsx`:**
    - Blocks partial handovers when `amountDue > 0` (backend only gates _final_ delivery).
    - Falls back to submitting a raw local `file://` URI as `proofPhotoUrl` when upload fails.
11. **`apps/mobile/src/services/catalog-rules.ts`:** Reuses `id: 'svc-wash-iron'` for both `"Steam Iron"` (weight) and `"Starching"` (piece).
12. **`apps/mobile/app/(tabs)/settings.tsx`:** Displays stale `"Version: 1.0.0 (Phase B Foundation)"`.

### CI & Test Coverage Gaps

13. **`.github/workflows/ci.yml`:** Does not run `packages/shared-types` tests, `apps/web` Vitest tests, `apps/mobile` typecheck + tests, or `tools/tsc-print-bridge` tests.

### Historical / Out-of-Scope Notes (Not Modified)

- Legacy `MANAGER` / `DELIVERY` strings exist in several controllers/components from pre-Stage-1 code; no new `MANAGER`/`DELIVERY` role is introduced.
- Live historical order `ORD-000004` is never modified, refunded, deleted, or excluded by ID.
- `store-kp-002` (Alephata) `TagTemplate` DB row check/creation requires owner-approved production DB action (code seed fix already landed in Stage 2).
- Mobile receipt/PDF/WhatsApp sharing, refresh-token auth, and Web delivery-assignment UI are larger new features noted as roadmap items rather than silently injected into this hardening release.
