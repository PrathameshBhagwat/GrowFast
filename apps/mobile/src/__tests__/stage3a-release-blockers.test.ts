import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { apiClient, ApiError } from '../api/client';
import { saveAuthToken, removeAuthToken } from '../storage/secure-store';
import { applyCustomerSelection, clearCustomerSelection } from '../utils/customer-selection';
import { MembershipTier, type CustomerDTO } from '@growfast/shared-types';

const MOBILE_ROOT = path.resolve(__dirname, '../..');
const readSrc = (rel: string) => fs.readFileSync(path.join(MOBILE_ROOT, rel), 'utf8');

describe('Stage 3A — Mobile APK Release Blockers Regression Suite', () => {
  it('1. Login Quick Test Fill drawer is strictly gated behind __DEV__', () => {
    const loginSrc = readSrc('app/(auth)/login.tsx');
    const quickFillIdx = loginSrc.indexOf('Quick Test Fill');
    assert.ok(quickFillIdx > 0, 'Quick Test Fill block should exist for dev only');
    const precedingSlice = loginSrc.slice(Math.max(0, quickFillIdx - 450), quickFillIdx);
    assert.match(
      precedingSlice,
      /\{__DEV__\s*\?\s*\(/,
      'Quick Test Fill must be wrapped in {__DEV__ ? (...)}',
    );
    assert.ok(
      loginSrc.includes(') : null}') || loginSrc.includes(') : null'),
      'Quick Test Fill branch must render null in production builds',
    );
  });

  it('2. apiClient.orders.getCleanupEligibleOrders handles unwrapped, empty, raw-envelope, and error responses', async () => {
    const origFetch = globalThis.fetch;
    await saveAuthToken('test-jwt-token-stage3a');
    try {
      // Case A: Standard backend envelope { success: true, data: { ... } } (unwrapped by request())
      const eligiblePayload = {
        totalEligibleCount: 2,
        thresholdDays: 90,
        referenceDate: '2026-10-02T00:00:00.000Z',
        eligibleOrders: [{ id: 'ord-old-1' }, { id: 'ord-old-2' }],
      };
      globalThis.fetch = (async () =>
        new Response(JSON.stringify({ success: true, data: eligiblePayload }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })) as typeof fetch;

      const res = await apiClient.orders.getCleanupEligibleOrders();
      assert.equal(res.totalEligibleCount, 2);
      assert.equal(res.eligibleOrders.length, 2);

      // Case B: Empty eligible result
      const emptyPayload = {
        totalEligibleCount: 0,
        thresholdDays: 90,
        referenceDate: '2026-10-02T00:00:00.000Z',
        eligibleOrders: [],
      };
      globalThis.fetch = (async () =>
        new Response(JSON.stringify({ success: true, data: emptyPayload }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })) as typeof fetch;

      const emptyRes = await apiClient.orders.getCleanupEligibleOrders();
      assert.equal(emptyRes.totalEligibleCount, 0);
      assert.deepEqual(emptyRes.eligibleOrders, []);

      // Case C: Server error propagates cleanly as ApiError
      globalThis.fetch = (async () =>
        new Response(JSON.stringify({ message: 'Forbidden resource' }), {
          status: 403,
          headers: { 'Content-Type': 'application/json' },
        })) as typeof fetch;

      await assert.rejects(
        () => apiClient.orders.getCleanupEligibleOrders(),
        (err: unknown) => err instanceof ApiError && err.statusCode === 403,
      );
    } finally {
      globalThis.fetch = origFetch;
      await removeAuthToken();
    }
  });

  it('3. Offline customer flow preserves address, pincode, and explicit separate consents without inferring consent', () => {
    const customerStepSrc = readSrc('src/components/wizard/CustomerStep.tsx');
    const wizardSrc = readSrc('src/components/wizard/OrderWizardModal.tsx');
    const draftsSrc = readSrc('src/db/drafts.ts');
    const syncSrc = readSrc('src/services/sync-engine.ts');

    // CustomerStep passes extras offline and keeps exact online payload
    assert.match(
      customerStepSrc,
      /onChangeManualDetails\(newName\.trim\(\),\s*newPhone\.trim\(\),\s*\{[\s\S]*address:[\s\S]*pincode:[\s\S]*whatsappOptIn:\s*newWhatsappOptIn[\s\S]*whatsappMarketingOptIn:\s*newWhatsappMarketingOptIn/,
    );
    assert.match(customerStepSrc, /whatsappOptIn:\s*newWhatsappOptIn/);
    assert.match(customerStepSrc, /whatsappMarketingOptIn:\s*newWhatsappMarketingOptIn/);

    // OrderWizardModal persists offlineCustomer into saveDraft and restores it
    assert.match(wizardSrc, /offlineCustomer/);
    assert.match(
      wizardSrc,
      /setManualCustomerAddress\(draft\.offlineCustomer\?\.address \|\| ''\)/,
    );
    assert.match(
      wizardSrc,
      /setManualWhatsappMarketingOptIn\(draft\.offlineCustomer\?\.whatsappMarketingOptIn === true\)/,
    );

    // drafts.ts extracts _offlineCustomer cleanly so API order payload is unpolluted
    assert.match(draftsSrc, /_offlineCustomer/);
    assert.match(draftsSrc, /whatsappOptIn:\s*oc\.whatsappOptIn === true/);
    assert.match(draftsSrc, /whatsappMarketingOptIn:\s*oc\.whatsappMarketingOptIn === true/);

    // sync-engine.ts passes explicit preserved fields and strictly defaults false (never infers true)
    assert.match(syncSrc, /draft\.offlineCustomer/);
    assert.match(syncSrc, /whatsappOptIn:\s*oc\?\.whatsappOptIn === true/);
    assert.match(syncSrc, /whatsappMarketingOptIn:\s*oc\?\.whatsappMarketingOptIn === true/);
    assert.match(syncSrc, /address:\s*oc\.address\.trim\(\)/);
    assert.match(syncSrc, /pincode:\s*oc\.pincode\.trim\(\)/);
  });

  it('4. app.json defines versionCode, buildNumber, expo-image-picker plugin, and preserves com.infystent.growfast', () => {
    const appJson = JSON.parse(readSrc('app.json'));
    const expo = appJson.expo;
    assert.equal(expo.android.package, 'com.infystent.growfast');
    assert.equal(expo.ios.bundleIdentifier, 'com.infystent.growfast');
    assert.equal(typeof expo.android.versionCode, 'number');
    assert.ok(expo.android.versionCode >= 2, 'versionCode must be >= 2');
    assert.equal(typeof expo.ios.buildNumber, 'string');
    assert.ok(Number(expo.ios.buildNumber) >= 2, 'buildNumber must be >= 2');

    const imgPickerPlugin = expo.plugins.find(
      (p: any) => (Array.isArray(p) ? p[0] : p) === 'expo-image-picker',
    );
    assert.ok(Array.isArray(imgPickerPlugin), 'expo-image-picker plugin must be configured');
    assert.ok(imgPickerPlugin[1].cameraPermission, 'cameraPermission must be set');
    assert.ok(imgPickerPlugin[1].photosPermission, 'photosPermission must be set');
    assert.equal(
      imgPickerPlugin[1].microphonePermission,
      false,
      'microphonePermission must be explicitly disabled',
    );

    // Existing plugins preserved
    assert.ok(expo.plugins.includes('expo-router'));
    assert.ok(expo.plugins.includes('expo-secure-store'));
    assert.ok(expo.plugins.includes('expo-sqlite'));
  });

  it('6. Selecting another customer clears stale manual fields and prevents transactional or marketing consent transfer', () => {
    const customerA: CustomerDTO = {
      id: 'cust-a-consent',
      name: 'Opted In Customer',
      phone: '+919999900001',
      email: null,
      address: 'Address A',
      pincode: '411014',
      membership: MembershipTier.NONE,
      discountPercent: 0,
      preferences: null,
      registrationSource: 'MOBILE_APP',
      whatsappOptIn: true,
      whatsappMarketingOptIn: true,
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
    };

    const customerB: CustomerDTO = {
      id: 'cust-b-no-consent',
      name: 'No Consent Customer',
      phone: '+919999900002',
      email: null,
      address: 'Address B',
      pincode: '412410',
      membership: MembershipTier.NONE,
      discountPercent: 0,
      preferences: null,
      registrationSource: 'MOBILE_APP',
      whatsappOptIn: false,
      whatsappMarketingOptIn: false,
      createdAt: '2026-12-02T00:00:00.000Z',
      updatedAt: '2026-12-02T00:00:00.000Z',
    };

    const customerC: CustomerDTO = {
      ...customerB,
      id: 'cust-c-undefined-consent',
      name: 'Legacy Customer',
      phone: '+919999900003',
      whatsappOptIn: undefined,
      whatsappMarketingOptIn: undefined,
    };

    const afterA = applyCustomerSelection(customerA);
    assert.equal(afterA.selectedCustomer?.whatsappOptIn, true);
    assert.equal(afterA.selectedCustomer?.whatsappMarketingOptIn, true);
    assert.equal(afterA.manualCustomerName, '');
    assert.equal(afterA.manualCustomerPhone, '');
    assert.equal(afterA.manualCustomerAddress, '');
    assert.equal(afterA.manualCustomerPincode, '');
    assert.equal(afterA.manualWhatsappOptIn, false);
    assert.equal(afterA.manualWhatsappMarketingOptIn, false);

    // Switching A -> B resets all manual fields/consents and preserves B's own false consents
    const afterB = applyCustomerSelection(customerB);
    assert.equal(afterB.selectedCustomer?.id, customerB.id);
    assert.equal(afterB.selectedCustomer?.whatsappOptIn, false);
    assert.equal(afterB.selectedCustomer?.whatsappMarketingOptIn, false);
    assert.equal(afterB.manualCustomerName, '');
    assert.equal(afterB.manualCustomerPhone, '');
    assert.equal(afterB.manualCustomerAddress, '');
    assert.equal(afterB.manualCustomerPincode, '');
    assert.equal(afterB.manualWhatsappOptIn, false);
    assert.equal(afterB.manualWhatsappMarketingOptIn, false);

    // Switching A -> C (undefined consents) never inherits A's consents
    const afterC = applyCustomerSelection(customerC);
    assert.equal(afterC.selectedCustomer?.id, customerC.id);
    assert.equal(afterC.selectedCustomer?.whatsappOptIn, undefined);
    assert.equal(afterC.selectedCustomer?.whatsappMarketingOptIn, undefined);
    assert.equal(afterC.manualWhatsappOptIn, false);
    assert.equal(afterC.manualWhatsappMarketingOptIn, false);

    // OrderWizardModal resets all manual fields & consents in handleSelectWizardCustomer before setting selectedCustomer
    const wizardSrc = readSrc('src/components/wizard/OrderWizardModal.tsx');
    const selectMatch = wizardSrc.match(
      /const handleSelectWizardCustomer = useCallback\([\s\S]*?\}, \[\]\);/,
    );
    assert.ok(selectMatch, 'handleSelectWizardCustomer should exist');
    const selectBody = selectMatch[0];
    for (const setter of [
      'setManualCustomerName(applied.manualCustomerName)',
      'setManualCustomerPhone(applied.manualCustomerPhone)',
      'setManualCustomerAddress(applied.manualCustomerAddress)',
      'setManualCustomerPincode(applied.manualCustomerPincode)',
      'setManualWhatsappOptIn(applied.manualWhatsappOptIn)',
      'setManualWhatsappMarketingOptIn(applied.manualWhatsappMarketingOptIn)',
    ]) {
      const setterIdx = selectBody.indexOf(setter);
      const selectedIdx = selectBody.indexOf('setSelectedCustomer(applied.selectedCustomer)');
      assert.ok(setterIdx > -1, `Missing ${setter} in handleSelectWizardCustomer`);
      assert.ok(
        setterIdx < selectedIdx,
        `${setter} must run before setSelectedCustomer in handleSelectWizardCustomer`,
      );
    }
  });

  it('7. Clearing a selected customer resets all manual fields and consents to false', () => {
    const cleared = clearCustomerSelection();
    assert.deepEqual(cleared, {
      selectedCustomer: null,
      manualCustomerName: '',
      manualCustomerPhone: '',
      manualCustomerAddress: '',
      manualCustomerPincode: '',
      manualWhatsappOptIn: false,
      manualWhatsappMarketingOptIn: false,
    });

    const wizardSrc = readSrc('src/components/wizard/OrderWizardModal.tsx');
    const clearMatch = wizardSrc.match(
      /const handleClearWizardCustomer = useCallback\([\s\S]*?\}, \[\]\);/,
    );
    assert.ok(clearMatch, 'handleClearWizardCustomer should exist');
    const clearBody = clearMatch[0];
    assert.match(clearBody, /const cleared = clearCustomerSelection\(\)/);
    for (const setter of [
      'setSelectedCustomer(cleared.selectedCustomer)',
      'setManualCustomerName(cleared.manualCustomerName)',
      'setManualCustomerPhone(cleared.manualCustomerPhone)',
      'setManualCustomerAddress(cleared.manualCustomerAddress)',
      'setManualCustomerPincode(cleared.manualCustomerPincode)',
      'setManualWhatsappOptIn(cleared.manualWhatsappOptIn)',
      'setManualWhatsappMarketingOptIn(cleared.manualWhatsappMarketingOptIn)',
    ]) {
      assert.ok(clearBody.includes(setter), `Missing ${setter} in handleClearWizardCustomer`);
    }

    const resetMatch = wizardSrc.match(
      /const handleCreateAnotherOrder = \(\) => \{[\s\S]*?\n  \};/,
    );
    assert.ok(resetMatch, 'handleCreateAnotherOrder should exist');
    assert.match(resetMatch[0], /const cleared = clearCustomerSelection\(\)/);
    assert.match(resetMatch[0], /setManualCustomerAddress\(cleared\.manualCustomerAddress\)/);
    assert.match(resetMatch[0], /setManualCustomerPincode\(cleared\.manualCustomerPincode\)/);
    assert.match(resetMatch[0], /setManualWhatsappOptIn\(cleared\.manualWhatsappOptIn\)/);
    assert.match(
      resetMatch[0],
      /setManualWhatsappMarketingOptIn\(cleared\.manualWhatsappMarketingOptIn\)/,
    );
  });

  it('5. CustomerProfileModal fixes dark-mode contrast, ScrollView, null clearing, and 44px touch targets', () => {
    const modalSrc = readSrc('src/components/CustomerProfileModal.tsx');

    // High contrast dark text on checked #F0FDF4 rows
    assert.match(modalSrc, /color:\s*editWhatsappOptIn \? '#0F172A' : colors\.textPrimary/);
    assert.match(
      modalSrc,
      /color:\s*editWhatsappMarketingOptIn \? '#0F172A' : colors\.textPrimary/,
    );

    // ScrollView inside edit modal with maxHeight and keyboard handling
    assert.match(modalSrc, /maxHeight:\s*'88%'/);
    assert.match(modalSrc, /keyboardShouldPersistTaps="handled"/);
    assert.match(modalSrc, /textAlignVertical:\s*'top'/);

    // Null clearing instead of undefined
    assert.match(modalSrc, /address:\s*editAddress\.trim\(\) \|\| null/);
    assert.match(modalSrc, /pincode:\s*editPincode\.trim\(\) \|\| null/);

    // >= 44px touch targets on close, consent rows, cancel, save
    assert.match(modalSrc, /editCloseBtn:\s*\{[\s\S]*minWidth:\s*44[\s\S]*minHeight:\s*44/);
    assert.match(modalSrc, /editConsentRow:\s*\{[\s\S]*minHeight:\s*44/);
    assert.match(modalSrc, /editCancelBtn:\s*\{[\s\S]*height:\s*44/);
    assert.match(modalSrc, /editSaveBtn:\s*\{[\s\S]*height:\s*44/);
  });
});
