import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { ExpressDeliveryOption, PickupType } from '@growfast/shared-types';
import { MockSQLiteDatabase } from './mock-sqlite';
import { setDatabaseInstance, MIGRATIONS } from '../db/sqlite';
import { getDraft, queueDraftForSync, saveDraft } from '../db/drafts';
import { SyncEngine } from '../services/sync-engine';
import { apiClient, ApiError, buildBranchHeaders, setActiveBranchHeader } from '../api/client';
import { removeAuthToken, saveAuthToken } from '../storage/secure-store';

describe('Task 1 — Branch-Scoped Express Configuration & Sync Engine Isolation', () => {
  let mockDb: MockSQLiteDatabase;
  const origFetch = globalThis.fetch;
  const origCustomersSearch = apiClient.customers.search;
  const origCustomersCreate = apiClient.customers.create;
  const origOrdersCreate = apiClient.orders.create;
  const origOrdersGetByDraft = apiClient.orders.getByDraftId;

  beforeEach(async () => {
    mockDb = new MockSQLiteDatabase();
    setDatabaseInstance(mockDb as any);
    for (const m of MIGRATIONS) {
      await m.up(mockDb as any);
    }
    await saveAuthToken('test-valid-jwt-token');
    setActiveBranchHeader('store-kp-001');
  });

  afterEach(async () => {
    globalThis.fetch = origFetch;
    apiClient.customers.search = origCustomersSearch;
    apiClient.customers.create = origCustomersCreate;
    apiClient.orders.create = origOrdersCreate;
    apiClient.orders.getByDraftId = origOrdersGetByDraft;
    setActiveBranchHeader(null);
    await removeAuthToken();
  });

  it('builds explicit x-store-id headers overriding global active branch when provided', () => {
    setActiveBranchHeader('store-kp-001');
    assert.deepEqual(buildBranchHeaders('store-kp-002'), {
      'x-store-id': 'store-kp-002',
      'x-branch-id': 'store-kp-002',
    });

    assert.deepEqual(buildBranchHeaders('all'), {
      'x-store-id': 'store-kp-001',
      'x-branch-id': 'store-kp-001',
    });

    assert.deepEqual(buildBranchHeaders(), {
      'x-store-id': 'store-kp-001',
      'x-branch-id': 'store-kp-001',
    });
  });

  it('scopes store.getConfig, store.updateConfig, catalog.getPricing, and orders.create by explicit branchStoreId', async () => {
    const capturedCalls: { url: string; method: string; storeHeader?: string }[] = [];

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const hdrs = (init?.headers || {}) as Record<string, string>;
      capturedCalls.push({
        url: String(input),
        method: init?.method || 'GET',
        storeHeader: hdrs['x-store-id'],
      });

      return new Response(
        JSON.stringify({
          id: 'store-kp-002',
          name: 'Alephata Branch',
          expressSurchargePercent: 25,
          sameDayExpressEnabled: true,
          sameDayExpressSurchargePercent: 100,
          nextDayExpressEnabled: true,
          nextDayExpressSurchargePercent: 50,
          topUpServices: [],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as typeof fetch;

    setActiveBranchHeader('store-kp-001');

    const cfg = await apiClient.store.getConfig('store-kp-002');
    assert.equal(cfg.id, 'store-kp-002');
    assert.equal(cfg.expressSurchargePercent, 25);
    assert.equal(cfg.sameDayExpressSurchargePercent, 100);
    assert.equal(cfg.nextDayExpressSurchargePercent, 50);

    await apiClient.catalog.getPricing('store-kp-002');
    await apiClient.store.updateConfig(
      {
        sameDayExpressEnabled: true,
        sameDayExpressSurchargePercent: 100,
        nextDayExpressEnabled: true,
        nextDayExpressSurchargePercent: 50,
      },
      'store-kp-002',
    );
    await apiClient.orders.create(
      {
        customerId: 'cust-alephata-1',
        isExpress: true,
        expressDeliveryOption: ExpressDeliveryOption.NEXT_DAY_EVENING,
        pickupType: PickupType.STORE_PICKUP,
        items: [
          { garmentCatalogId: 'g-shirt', serviceTypeId: 'srv-wash', quantity: 1, unitPrice: 80 },
        ],
      },
      'store-kp-002',
    );

    assert.equal(capturedCalls.length, 4);
    assert.ok(capturedCalls.every((c) => c.storeHeader === 'store-kp-002'));
    assert.equal(capturedCalls[2]?.method, 'PATCH');
    assert.equal(capturedCalls[3]?.method, 'POST');
  });

  it('SyncEngine passes draft.storeId to server calls and fails cleanly on Express 400 rejection without recovery probe', async () => {
    const capturedBranchIds: (string | undefined)[] = [];
    let getByDraftCalls = 0;

    apiClient.customers.search = async (_q, _p, _ps, branchStoreId) => {
      capturedBranchIds.push(branchStoreId);
      return {
        success: true,
        data: [
          {
            id: 'cust-alephata-99',
            customerCode: 'CUS-000099',
            name: 'Alephata Walk-in',
            phone: '9988776655',
            email: null,
            address: null,
            pincode: null,
            membership: 'NONE' as any,
            discountPercent: 0,
            preferences: null,
            registrationSource: 'MOBILE_APP',
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          },
        ],
        total: 1,
        page: 1,
        pageSize: 5,
      };
    };

    apiClient.orders.getByDraftId = async () => {
      getByDraftCalls += 1;
      return null;
    };

    apiClient.orders.create = async (_payload, branchStoreId) => {
      capturedBranchIds.push(branchStoreId);
      throw new ApiError('Express service is not configured for this store', 400, {
        message: 'Express service is not configured for this store',
      });
    };

    // Global active branch is Charholi, while draft belongs to Alephata
    setActiveBranchHeader('store-kp-001');

    const draft = await saveDraft({
      storeId: 'store-kp-002',
      customerId: 'cust-offline-temp',
      customerName: 'Alephata Walk-in',
      customerPhone: '9988776655',
      pickupType: PickupType.STORE_PICKUP,
      isExpress: true,
      payload: {
        customerId: 'cust-offline-temp',
        isExpress: true,
        expressDeliveryOption: ExpressDeliveryOption.NEXT_DAY_EVENING,
        pickupType: PickupType.STORE_PICKUP,
        items: [{ garmentCatalogId: 'g-1', serviceTypeId: 'srv-1', quantity: 1, unitPrice: 100 }],
      },
    });
    await queueDraftForSync(draft.clientDraftId);

    const engine = new SyncEngine();
    const res = await engine.syncDraft(draft.clientDraftId);

    assert.equal(res.success, false);
    assert.equal(res.statusCode, 400);
    assert.match(res.error ?? '', /Express service is not configured/i);
    assert.deepEqual(capturedBranchIds, ['store-kp-002', 'store-kp-002']);
    assert.equal(getByDraftCalls, 0);

    // Validation rejection moves draft back to editable DRAFT state (not infinite retry loop)
    const updatedDraft = await getDraft(draft.clientDraftId);
    assert.equal(updatedDraft?.syncStatus, 'DRAFT');
  });
});
