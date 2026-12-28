import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mapErrorToNotification } from '../utils/error-mapper';
import {
  buildNotificationItem,
  computeNotificationFingerprint,
  selectActiveOutletId,
  shouldDeduplicateNotification,
} from '../contexts/NotificationContext';

describe('Mobile Error Mapper & Notification System', () => {
  describe('mapErrorToNotification()', () => {
    it('maps unconfigured Express store rejection into clear actionable warning', () => {
      const mapped = mapErrorToNotification({
        statusCode: 400,
        message: 'Express service is not configured for this store',
      });

      assert.equal(mapped.type, 'warning');
      assert.equal(mapped.code, 'EXPRESS_NOT_CONFIGURED');
      assert.equal(mapped.retryable, false);
      assert.match(mapped.title, /Express Not Configured/i);
      assert.match(mapped.message, /Standard Delivery/i);
      assert.match(mapped.message, /Store Settings/i);
    });

    it('maps network timeout failures as retryable warnings with Retry action label', () => {
      const mapped = mapErrorToNotification({
        code: 'TIMEOUT',
        message: 'Request timed out after 10000ms',
      });

      assert.equal(mapped.type, 'warning');
      assert.equal(mapped.retryable, true);
      assert.equal(mapped.actionLabel, 'Retry');
    });

    it('maps 401 PIN failures cleanly without exposing technical stack', () => {
      const mapped = mapErrorToNotification({
        statusCode: 401,
        message: 'Invalid PIN credentials',
      });

      assert.equal(mapped.type, 'error');
      assert.equal(mapped.code, 'INVALID_PIN');
      assert.equal(mapped.retryable, false);
      assert.match(mapped.message, /4-digit PIN/i);
    });

    it('maps 403 forbidden errors and 409 conflicts safely', () => {
      const forbidden = mapErrorToNotification({
        statusCode: 403,
        message: 'Forbidden branch access',
      });
      const conflict = mapErrorToNotification({
        statusCode: 409,
        message: 'Order already settled',
      });

      assert.equal(forbidden.code, 'FORBIDDEN');
      assert.equal(forbidden.retryable, false);
      assert.equal(conflict.type, 'warning');
      assert.equal(conflict.code, 'CONFLICT');
    });

    it('maps 503 server error as retryable error', () => {
      const serverErr = mapErrorToNotification({
        statusCode: 503,
        message: 'Service Unavailable',
      });

      assert.equal(serverErr.type, 'error');
      assert.equal(serverErr.retryable, true);
      assert.equal(serverErr.actionLabel, 'Retry');
    });
  });

  describe('Notification deduplication & modal outlet priority', () => {
    it('deduplicates repeated identical notifications within 2000ms window', () => {
      const now = 1_700_000_000_000;
      const fp = computeNotificationFingerprint('warning', 'Phone Required', 'Enter 10 digits');
      const active = buildNotificationItem(
        'notif-1',
        'warning',
        'Phone Required',
        'Enter 10 digits',
        undefined,
        now,
      );

      assert.equal(shouldDeduplicateNotification(active, fp, now + 500), true);
      assert.equal(shouldDeduplicateNotification(active, fp, now + 2100), false);

      const differentFp = computeNotificationFingerprint(
        'error',
        'Phone Required',
        'Different msg',
      );
      assert.equal(shouldDeduplicateNotification(active, differentFp, now + 300), false);
    });

    it('selects topmost mounted NotificationOutlet so modals overlay cleanly', () => {
      const rootOutlet = Symbol('root');
      const wizardOutlet = Symbol('wizard-modal');
      const itemDetailOutlet = Symbol('item-detail-modal');

      assert.equal(selectActiveOutletId([]), null);
      assert.equal(selectActiveOutletId([rootOutlet]), rootOutlet);
      assert.equal(selectActiveOutletId([rootOutlet, wizardOutlet]), wizardOutlet);
      assert.equal(
        selectActiveOutletId([rootOutlet, wizardOutlet, itemDetailOutlet]),
        itemDetailOutlet,
      );
    });
  });
});
