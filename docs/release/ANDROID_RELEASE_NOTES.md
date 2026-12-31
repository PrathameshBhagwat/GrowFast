# Super Laundry and DryClean — Android Release Notes

## Stage 3B + 3C — `v1.0.0` (`versionCode: 3`)

- **Build Date:** 2026-12-31
- **Branch / Commit:** `release/stage-3b-3c-production-readiness` @ `a644f2d8cff496225b0655e04046aea458bf4de4`
- **Draft PR:** https://github.com/PrathameshBhagwat/GrowFast/pull/16
- **EAS Build ID:** `3640ff1b-784f-4170-a3c8-a9f6b4a3fca9`
- **EAS Build URL:** https://expo.dev/accounts/bhagwatprathamesh26/projects/growfast-mobile/builds/3640ff1b-784f-4170-a3c8-a9f6b4a3fca9
- **APK Download URL:** https://expo.dev/artifacts/eas/y02eKbvT4a7jPmuwaL0BECIMvykvZTvG-G6MEMdiqPE.apk _(expires `2027-01-14T18:26:04.675Z`)_
- **Local Artifact:** `releases/android/Super-Laundry-Stage3B-3C-v1.0.0-vc3.apk` _(untracked; not committed)_
- **Size:** `84,956,203` bytes (`81.02 MB`)
- **SHA-256:** `5673602A25D47546C60BCC193634BA75B2F49003CE78EC34ED52E5CBA649D48A`
- **Package ID:** `com.infystent.growfast`
- **iOS Build Number:** `3`
- **API URL:** `https://api.superdrycleaning.com/api`
- **Signing Cert SHA-256:** `51:0E:03:75:AA:54:46:FC:86:39:DF:C7:0E:B6:6D:B7:2F:E8:6C:33:50:AF:62:2C:2E:52:0A:01:5E:07:C4:E4` _(same production signing identity as `versionCode: 2`)_

### Changes vs Stage 3A (`versionCode: 2`)

- Order creation total preview now matches authoritative backend/web pricing (`discountPercent` no longer auto-applied client-side).
- Partial deliveries are no longer blocked by unpaid balance in `DeliveryCompletionModal`; full settlement remains enforced on final delivery.
- Failed delivery proof photo uploads no longer persist raw local `file://` device URIs to server storage.
- Cleaned up stale `(Phase B Foundation)` label in Settings (`Version: 1.0.0`).
- Preserves all Stage 3A fixes (`__DEV__`-gated Quick Test Fill, offline customer address/pincode & explicit separate WhatsApp consents, customer-switch reset, `RECORD_AUDIO` removed, camera/photo permissions retained, dark-mode contrast & 44px targets).

### Previous Release — Stage 3A (`v1.0.0`, `versionCode: 2`)

- **EAS Build ID:** `e05d7770-927d-47fe-9461-fb90e1537bbc`
- **SHA-256:** `FC3FE4940E130374D53A67E6C5FCBF2936FF3E28692465BA9578C12657DB2008`
- **Commit:** `66aeb3003a828161c4b9f59e66b29ec73097de59`
