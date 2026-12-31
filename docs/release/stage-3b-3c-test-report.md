# Stage 3B + 3C Test Report

- **Date:** 2026-12-31
- **Branch:** `release/stage-3b-3c-production-readiness`
- **Draft PR:** https://github.com/PrathameshBhagwat/GrowFast/pull/16

---

## 1. Local Automated Validation Summary

| Workspace / Check        | Command                              | Result   | Details                                                                           |
| ------------------------ | ------------------------------------ | -------- | --------------------------------------------------------------------------------- |
| Enum sync                | `npm run validate:enums`             | **PASS** | 20/20 shared enums in sync                                                        |
| `@growfast/shared-types` | `typecheck` + `build` + `test`       | **PASS** | 149/149 tests passed (29 suites)                                                  |
| `@growfast/ui`           | `typecheck`                          | **PASS** | Exit 0                                                                            |
| `tools/tsc-print-bridge` | `npm run test:print-bridge`          | **PASS** | 7/7 tests passed                                                                  |
| `@growfast/backend`      | `typecheck` + `build` + `test`       | **PASS** | 50/50 suites, **984/984** tests passed                                            |
| `@growfast/web`          | `typecheck` + `build` + `vitest run` | **PASS** | 34/34 suites (435/435) + `PaymentModal.spec.tsx` (2/2) = **437/437** tests passed |
| `@growfast/mobile`       | `typecheck` + `npx tsx --test`       | **PASS** | 31/31 suites, **455 pass, 0 fail, 31 skipped**                                    |
| Workspace lint           | `npm run lint`                       | **PASS** | 0 errors (9 pre-existing backend unused-var warnings)                             |
| Formatting / whitespace  | `prettier` + `git diff --check`      | **PASS** | All modified files formatted; no trailing whitespace                              |

_(31 skipped tests in mobile are live-backend E2E specs gated when localhost:3000 is offline.)_

---

## 2. GitHub Actions CI History (Draft PR #16)

| Run ID        | Commit    | Result        | Notes                                                                                                                                                                                                                                                    |
| ------------- | --------- | ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `53016635959` | `a644f2d` | `failure`     | 983/984 backend tests passed; `bill-pdf.service.spec.ts` hit 30s Chromium cold-start timeout on CI. Fixed in `469677e` (60s timeout).                                                                                                                    |
| `53017550830` | `469677e` | `failure`     | All `backend` (50/50), `shared-types`, `print-bridge`, `ui`, and `web` build passed; `Test frontend` hit `webidl.util.markAsUncloneable is not a function` (`jsdom@30` requires Node 22; CI was on Node 20). Fixed in `967076f` (Node 22).               |
| `53018489280` | `967076f` | **`success`** | **All 25/25 steps passed** on Node 22 (`format:check`, Prisma generate, enum sync, `shared-types` typecheck/build/tests, `print-bridge` tests, `ui` typecheck, `backend` typecheck/build/tests, `web` typecheck/build/Vitest, `mobile` typecheck/tests). |

---

## 3. Binary Verification — Stage 3B+3C Production Android APK

- **EAS Build ID:** `3640ff1b-784f-4170-a3c8-a9f6b4a3fca9` (`FINISHED`)
- **Artifact:** `releases/android/Super-Laundry-Stage3B-3C-v1.0.0-vc3.apk` (untracked, not committed)
- **Size:** `84,956,203` bytes (`81.02 MB`)
- **SHA-256:** `5673602A25D47546C60BCC193634BA75B2F49003CE78EC34ED52E5CBA649D48A`
- **Package / Version / versionCode:** `com.infystent.growfast` / `1.0.0` / `3`
- **Signing Cert SHA-256:** `51:0E:03:75:AA:54:46:FC:86:39:DF:C7:0E:B6:6D:B7:2F:E8:6C:33:50:AF:62:2C:2E:52:0A:01:5E:07:C4:E4` (matches Stage 3A APK & previous prod AAB)
- **Hermes bundle (`2,593,580` bytes):** `https://api.superdrycleaning.com/api` = 1; staging/railway = 0; `Quick Test Fill` = 0; `Phase B Foundation` = 0; `Amit Shah` / `MOCK_CUSTOMERS` = 0; secret names = 0.
- **Permissions (binary AXML):** `RECORD_AUDIO` = **ABSENT**; `CAMERA`, `READ_EXTERNAL_STORAGE`, `WRITE_EXTERNAL_STORAGE` = **PRESENT**.
- **Tooling limitation:** `aapt` / `aapt2` / `apksigner` (`build-tools`) are not installed on this Windows host; full `apksigner verify` was not run locally.

---

## 4. Physical Device / Live Write Testing Gaps

No physical Android device was attached via `adb`, and no production write workflows were executed during this phase:

- On-device smoke test of Stage 3B+3C APK (`versionCode: 3`) — **PENDING**
- End-to-end live staging QA of Web `PaymentModal` (UPI/Card/Online/Store Credit + retry) & thermal 80mm receipt print — **PENDING**
- End-to-end live staging QA of Mobile partial handover with unpaid balance & failed proof photo upload — **PENDING**
- End-to-end live staging QA of `DeliveryService` duplicate-delivery rejection & unready-garment handover rejection — **PENDING**
