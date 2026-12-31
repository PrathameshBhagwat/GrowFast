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

  it('4. app.json configures high-resolution Android/iOS icons from approved emblem and bumps versionCode to 4', () => {
    const appJson = JSON.parse(readSrc('app.json'));
    const expo = appJson.expo;
    assert.equal(expo.android.package, 'com.infystent.growfast');
    assert.equal(expo.ios.bundleIdentifier, 'com.infystent.growfast');
    assert.equal(expo.android.versionCode, 4);
    assert.equal(expo.ios.buildNumber, '4');
    assert.equal(expo.icon, './assets/icon.png');
    assert.equal(
      expo.android.adaptiveIcon.foregroundImage,
      './assets/adaptive-icon-foreground.png',
    );
    assert.equal(
      expo.android.adaptiveIcon.backgroundImage,
      './assets/adaptive-icon-background.png',
    );
    assert.equal(
      expo.android.adaptiveIcon.monochromeImage,
      './assets/adaptive-icon-monochrome.png',
    );
    assert.equal(expo.splash.image, './assets/super-laundry-logo.png');

    for (const rel of [
      'assets/icon.png',
      'assets/adaptive-icon-foreground.png',
      'assets/adaptive-icon-background.png',
      'assets/adaptive-icon-monochrome.png',
    ]) {
      const full = path.join(MOBILE_ROOT, rel);
      assert.ok(fs.existsSync(full), `Missing icon asset: ${rel}`);
      assert.ok(fs.statSync(full).size > 5000, `Icon asset suspiciously small: ${rel}`);
    }
  });
});
