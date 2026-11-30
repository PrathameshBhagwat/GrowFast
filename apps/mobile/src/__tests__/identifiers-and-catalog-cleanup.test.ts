import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  formatCustomerCode,
  formatCustomerDisplayId,
  formatStaffRoleSubtitle,
  isInternalRecordId,
  normalizeCustomerSearchQuery,
} from '../utils/identifiers';
import {
  excludeQuickPicksFromCategoryList,
  filterFrequentlyUsedForCategory,
} from '../services/catalog-rules';
import {
  CATEGORY_FREQUENTLY_USED,
  GarmentCatalogDTO,
  GarmentCategory,
} from '@growfast/shared-types';

describe('Task 4 & Task 3 — Canonical Identifiers & Catalog Quick-Picks Cleanup', () => {
  describe('Customer & Staff Identifier Formatting', () => {
    it('returns canonical CUS-XXXXXX code and never leaks raw CUIDs/UUIDs/temp IDs', () => {
      assert.equal(
        formatCustomerCode({
          id: 'cm1234567890abcdefghijklmn',
          customerCode: 'cus-000042',
        }),
        'CUS-000042',
      );

      assert.equal(
        formatCustomerCode({
          id: 'cm1234567890abcdefghijklmn',
          customerCode: null,
        }),
        null,
      );

      assert.equal(
        formatCustomerDisplayId(
          { id: '550e8400-e29b-41d4-a716-446655440000', customerCode: undefined },
          'New Customer',
        ),
        'New Customer',
      );

      assert.equal(isInternalRecordId('cm1234567890abcdefghijklmn'), true);
      assert.equal(isInternalRecordId('cust-001'), true);
      assert.equal(isInternalRecordId('CUS-000001'), false);
    });

    it('normalizes #CUS- prefixed customer search queries', () => {
      assert.equal(normalizeCustomerSearchQuery('  #CUS-000012 '), 'CUS-000012');
      assert.equal(normalizeCustomerSearchQuery('9876543210'), '9876543210');
      assert.equal(normalizeCustomerSearchQuery('Rahul'), 'Rahul');
    });

    it('formats readable staff role subtitles without exposing employee DB PKs', () => {
      const ownerSubtitle = formatStaffRoleSubtitle({
        role: 'OWNER',
        branchName: 'Alephata Branch',
      });
      const counterSubtitle = formatStaffRoleSubtitle({ role: 'COUNTER' });

      assert.equal(ownerSubtitle, 'Owner • Alephata Branch');
      assert.equal(counterSubtitle, 'Counter Staff Account');
      assert.doesNotMatch(ownerSubtitle, /emp-/i);
    });
  });

  describe('Catalog Frequently Used Filtering & Deduplication', () => {
    const sampleFavorites: GarmentCatalogDTO[] = [
      { id: 'g-shirt', name: 'Shirt', category: GarmentCategory.MEN, isActive: true },
      { id: 'g-shirt', name: 'Shirt Duplicate', category: GarmentCategory.MEN, isActive: true },
      { id: 'g-trouser', name: 'Trouser', category: GarmentCategory.MEN, isActive: true },
      { id: 'g-saree', name: 'Saree', category: GarmentCategory.WOMEN, isActive: true },
    ];

    const menCategoryList: GarmentCatalogDTO[] = [
      { id: 'g-shirt', name: 'Shirt', category: GarmentCategory.MEN, isActive: true },
      { id: 'g-trouser', name: 'Trouser', category: GarmentCategory.MEN, isActive: true },
      { id: 'g-kurta', name: 'Kurta', category: GarmentCategory.MEN, isActive: true },
    ];

    it('hides oversized quick-picks bar when All Items or Frequently Used tab is selected', () => {
      assert.deepEqual(filterFrequentlyUsedForCategory(sampleFavorites, 'ALL', ''), []);
      assert.deepEqual(
        filterFrequentlyUsedForCategory(sampleFavorites, CATEGORY_FREQUENTLY_USED, ''),
        [],
      );
      assert.deepEqual(
        filterFrequentlyUsedForCategory(sampleFavorites, GarmentCategory.WEIGHT_BASED, ''),
        [],
      );
    });

    it('shows only unique matching category favorites inside specific category tabs', () => {
      const menPicks = filterFrequentlyUsedForCategory(sampleFavorites, GarmentCategory.MEN, '');
      assert.deepEqual(
        menPicks.map((g) => g.id),
        ['g-shirt', 'g-trouser'],
      );

      const womenPicks = filterFrequentlyUsedForCategory(
        sampleFavorites,
        GarmentCategory.WOMEN,
        '',
      );
      assert.deepEqual(
        womenPicks.map((g) => g.id),
        ['g-saree'],
      );

      // Text search suppresses Quick Picks so full search results remain unified
      assert.deepEqual(
        filterFrequentlyUsedForCategory(sampleFavorites, GarmentCategory.MEN, 'shirt'),
        [],
      );
    });

    it('excludes Quick Picks items from main category list to prevent duplicates', () => {
      const menPicks = filterFrequentlyUsedForCategory(sampleFavorites, GarmentCategory.MEN, '');
      const remaining = excludeQuickPicksFromCategoryList(menCategoryList, menPicks);

      assert.deepEqual(
        remaining.map((g) => g.id),
        ['g-kurta'],
      );
    });
  });
});
