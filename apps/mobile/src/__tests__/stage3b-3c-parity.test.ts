import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const MOBILE_ROOT = path.resolve(__dirname, '../..');
const readSrc = (rel: string) => fs.readFileSync(path.join(MOBILE_ROOT, rel), 'utf8');

describe('Stage 3B + 3C — Mobile Parity & Production Hardening', () => {
  it('1. OrderWizardModal does not auto-apply customer.discountPercent (matches backend/web totals)', () => {
    const src = readSrc('src/components/wizard/OrderWizardModal.tsx');
    assert.match(src, /const discountPercent = 0;/);
    assert.equal(src.includes('const discountPercent = selectedCustomer?.discountPercent'), false);
  });

  it('2. DeliveryCompletionModal gates unpaid balance on final delivery only and never persists raw file:// URI', () => {
    const src = readSrc('src/components/DeliveryCompletionModal.tsx');
    assert.match(src, /if \(!isPartialDelivery && amountDue > 0\)/);
    assert.equal(src.includes('uploadedPhotoUrl = uploadRes?.url || proofPhotoUri'), false);
    assert.equal(src.includes('uploadedPhotoUrl = proofPhotoUri;'), false);
  });

  it('3. Settings screen displays clean production version without Phase B Foundation label', () => {
    const src = readSrc('app/(tabs)/settings.tsx');
    assert.match(src, /Version: 1\.0\.0/);
    assert.equal(src.includes('Phase B Foundation'), false);
  });
});
