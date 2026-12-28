import { describe, it } from 'node:test';
import assert from 'node:assert';
import {
  calculateOrderTotals,
  calculateFulfillmentBreakdown,
  calculatePendingRefundAmount,
  resolveOrderItemQuantities,
  buildActivePricingInputs,
  resolveExpressOptionConfig,
  hasAnyExpressTierConfigured,
} from './pricing';
import { ItemStatus, ExpressDeliveryOption } from './enums';

describe('Pricing Calculation - calculateOrderTotals', () => {
  it('calculates totals correctly for standard piece-based items', () => {
    const items = [
      { quantity: 2, unitPrice: 100 }, // subtotal: 200
    ];
    const totals = calculateOrderTotals(items);
    // Subtotal: 200, Tax: 0 (GST removed), Total: 200
    assert.strictEqual(totals.subtotal, 200);
    assert.strictEqual(totals.discountAmount, 0);
    assert.strictEqual(totals.expressSurcharge, 0);
    assert.strictEqual(totals.taxAmount, 0);
    assert.strictEqual(totals.totalAmount, 200);
  });

  describe('Weight-Based Items Pricing', () => {
    it('calculates 0.5 kg at ₹80/kg correctly', () => {
      const items = [{ quantity: 1, weight: 0.5, unitPrice: 80 }];
      const totals = calculateOrderTotals(items);
      // subtotal: 0.5 * 80 = 40
      // Tax: 0 (GST removed)
      // total: 40
      assert.strictEqual(totals.subtotal, 40);
      assert.strictEqual(totals.taxAmount, 0);
      assert.strictEqual(totals.totalAmount, 40);
    });

    it('calculates 1.25 kg at ₹80/kg correctly', () => {
      const items = [{ quantity: 1, weight: 1.25, unitPrice: 80 }];
      const totals = calculateOrderTotals(items);
      // subtotal: 1.25 * 80 = 100
      // Tax: 0 (GST removed)
      // total: 100
      assert.strictEqual(totals.subtotal, 100);
      assert.strictEqual(totals.taxAmount, 0);
      assert.strictEqual(totals.totalAmount, 100);
    });

    it('calculates 2.5 kg at ₹80/kg correctly', () => {
      const items = [{ quantity: 1, weight: 2.5, unitPrice: 80 }];
      const totals = calculateOrderTotals(items);
      // subtotal: 2.5 * 80 = 200
      // Tax: 0 (GST removed)
      // total: 200
      assert.strictEqual(totals.subtotal, 200);
      assert.strictEqual(totals.taxAmount, 0);
      assert.strictEqual(totals.totalAmount, 200);
    });

    it('calculates 5.75 kg at ₹80/kg correctly', () => {
      const items = [{ quantity: 1, weight: 5.75, unitPrice: 80 }];
      const totals = calculateOrderTotals(items);
      // subtotal: 5.75 * 80 = 460
      // Tax: 0 (GST removed)
      // total: 460
      assert.strictEqual(totals.subtotal, 460);
      assert.strictEqual(totals.taxAmount, 0);
      assert.strictEqual(totals.totalAmount, 460);
    });

    it('calculates 10 kg at ₹80/kg correctly', () => {
      const items = [{ quantity: 1, weight: 10, unitPrice: 80 }];
      const totals = calculateOrderTotals(items);
      // subtotal: 10 * 80 = 800
      // Tax: 0 (GST removed)
      // total: 800
      assert.strictEqual(totals.subtotal, 800);
      assert.strictEqual(totals.taxAmount, 0);
      assert.strictEqual(totals.totalAmount, 800);
    });

    it('handles mixed normal piece items + weight-based items', () => {
      const items = [
        { quantity: 2, unitPrice: 100 }, // Shirt x 2 = 200
        { quantity: 1, weight: 5, unitPrice: 80 }, // Wash & Iron 5kg @ 80 = 400
      ];
      const totals = calculateOrderTotals(items);
      // subtotal: 200 + 400 = 600
      // Tax: 0 (GST removed)
      // total: 600
      assert.strictEqual(totals.subtotal, 600);
      assert.strictEqual(totals.taxAmount, 0);
      assert.strictEqual(totals.totalAmount, 600);
    });

    it('handles multiple weight-based items in one order', () => {
      const items = [
        { quantity: 1, weight: 5, unitPrice: 80 }, // 5kg @ 80 = 400
        { quantity: 1, weight: 2, unitPrice: 120 }, // 2kg @ 120 = 240
      ];
      const totals = calculateOrderTotals(items);
      // subtotal: 400 + 240 = 640
      // Tax: 0 (GST removed)
      // total: 640
      assert.strictEqual(totals.subtotal, 640);
      assert.strictEqual(totals.taxAmount, 0);
      assert.strictEqual(totals.totalAmount, 640);
    });

    it('applies express surcharge to weight-based items correctly', () => {
      const items = [{ quantity: 1, weight: 5.5, unitPrice: 80 }]; // subtotal: 440
      const totals = calculateOrderTotals(items, {
        isExpress: true,
        expressSurchargePercent: 50,
      });
      // subtotal: 440
      // express: 220 (50% of 440)
      // taxable: 660
      // Tax: 0 (GST removed)
      // total: 660
      assert.strictEqual(totals.subtotal, 440);
      assert.strictEqual(totals.expressSurcharge, 220);
      assert.strictEqual(totals.taxAmount, 0);
      assert.strictEqual(totals.totalAmount, 660);
    });

    it('applies discount to weight-based items correctly', () => {
      const items = [{ quantity: 1, weight: 10, unitPrice: 100 }]; // subtotal: 1000
      const totals = calculateOrderTotals(items, {
        discountPercent: 10,
      });
      // subtotal: 1000
      // discount: 100
      // discounted subtotal: 900
      // Tax: 0 (GST removed)
      // total: 900
      assert.strictEqual(totals.subtotal, 1000);
      assert.strictEqual(totals.discountAmount, 100);
      assert.strictEqual(totals.taxAmount, 0);
      assert.strictEqual(totals.totalAmount, 900);
    });
  });

  describe('Express Delivery Pricing Multipliers (Canonical Rules)', () => {
    const items = [{ quantity: 2, unitPrice: 100 }]; // subtotal = 200
    it('Regular delivery results in 0 express charge even if isExpress flag is set', () => {
      const totals = calculateOrderTotals(items, {
        isExpress: true,
        expressDeliveryOption: 'REGULAR',
      });
      // Regular delivery has NO express charge (1.0× multiplier)
      assert.strictEqual(totals.subtotal, 200);
      assert.strictEqual(totals.expressSurcharge, 0);
      assert.strictEqual(totals.taxAmount, 0);
      assert.strictEqual(totals.totalAmount, 200);
    });

    it('Tomorrow/next-day evening express charge: ₹200 base × 1.5 multiplier = ₹300 total', () => {
      const totals = calculateOrderTotals(items, {
        isExpress: true,
        expressDeliveryOption: 'NEXT_DAY_EVENING',
      });
      // 1.5× base: surcharge = ₹100, total = ₹300
      assert.strictEqual(totals.subtotal, 200);
      assert.strictEqual(totals.expressSurcharge, 100);
      assert.strictEqual(totals.taxAmount, 0);
      assert.strictEqual(totals.totalAmount, 300);
    });

    it('Same-day express charge: ₹200 base × 2.0 multiplier = ₹400 total', () => {
      const totals = calculateOrderTotals(items, {
        isExpress: true,
        expressDeliveryOption: 'SAME_DAY',
      });
      // 2.0× base: surcharge = ₹200, total = ₹400
      assert.strictEqual(totals.subtotal, 200);
      assert.strictEqual(totals.expressSurcharge, 200);
      assert.strictEqual(totals.taxAmount, 0);
      assert.strictEqual(totals.totalAmount, 400);
    });

    it('Calculates ₹1,000 base amount correctly for all 3 delivery options', () => {
      const thousandItems = [{ quantity: 10, unitPrice: 100 }];

      // Regular: 1.0× => ₹1,000
      const regularTotals = calculateOrderTotals(thousandItems, {
        isExpress: false,
        expressDeliveryOption: 'REGULAR',
      });
      assert.strictEqual(regularTotals.subtotal, 1000);
      assert.strictEqual(regularTotals.expressSurcharge, 0);
      assert.strictEqual(regularTotals.totalAmount, 1000);

      // Tomorrow: 1.5× => ₹1,500 (+₹500 surcharge)
      const tomorrowTotals = calculateOrderTotals(thousandItems, {
        isExpress: true,
        expressDeliveryOption: 'NEXT_DAY_EVENING',
      });
      assert.strictEqual(tomorrowTotals.subtotal, 1000);
      assert.strictEqual(tomorrowTotals.expressSurcharge, 500);
      assert.strictEqual(tomorrowTotals.totalAmount, 1500);

      // Same Day: 2.0× => ₹2,000 (+₹1,000 surcharge)
      const sameDayTotals = calculateOrderTotals(thousandItems, {
        isExpress: true,
        expressDeliveryOption: 'SAME_DAY',
      });
      assert.strictEqual(sameDayTotals.subtotal, 1000);
      assert.strictEqual(sameDayTotals.expressSurcharge, 1000);
      assert.strictEqual(sameDayTotals.totalAmount, 2000);
    });

    it('Switching delivery options recalculates from base without compounding', () => {
      // 1. Same Day (2.0×) => 400
      const step1 = calculateOrderTotals(items, {
        isExpress: true,
        expressDeliveryOption: 'SAME_DAY',
      });
      assert.strictEqual(step1.totalAmount, 400);

      // 2. Switch to Tomorrow (1.5×) => 300
      const step2 = calculateOrderTotals(items, {
        isExpress: true,
        expressDeliveryOption: 'NEXT_DAY_EVENING',
      });
      assert.strictEqual(step2.totalAmount, 300);

      // 3. Switch to Regular (1.0×) => 200
      const step3 = calculateOrderTotals(items, {
        isExpress: false,
        expressDeliveryOption: 'REGULAR',
      });
      assert.strictEqual(step3.totalAmount, 200);

      // 4. Switch back to Same Day (2.0×) => 400
      const step4 = calculateOrderTotals(items, {
        isExpress: true,
        expressDeliveryOption: 'SAME_DAY',
      });
      assert.strictEqual(step4.totalAmount, 400);
    });

    it('Quantity change immediately updates express surcharge and total', () => {
      // 2 items @ ₹100 = ₹200 => Same Day = ₹400
      const twoItems = [{ quantity: 2, unitPrice: 100 }];
      const res2 = calculateOrderTotals(twoItems, {
        isExpress: true,
        expressDeliveryOption: 'SAME_DAY',
      });
      assert.strictEqual(res2.subtotal, 200);
      assert.strictEqual(res2.expressSurcharge, 200);
      assert.strictEqual(res2.totalAmount, 400);

      // Increase to 3 items @ ₹100 = ₹300 => Same Day = ₹600
      const threeItems = [{ quantity: 3, unitPrice: 100 }];
      const res3 = calculateOrderTotals(threeItems, {
        isExpress: true,
        expressDeliveryOption: 'SAME_DAY',
      });
      assert.strictEqual(res3.subtotal, 300);
      assert.strictEqual(res3.expressSurcharge, 300);
      assert.strictEqual(res3.totalAmount, 600);
    });

    it('Applies express multipliers on discounted subtotal when discount is present', () => {
      // Subtotal ₹1000, 10% discount => discountedSubtotal = ₹900
      const orderItems = [{ quantity: 10, unitPrice: 100 }];

      const tomorrowWithDiscount = calculateOrderTotals(orderItems, {
        discountPercent: 10,
        isExpress: true,
        expressDeliveryOption: 'NEXT_DAY_EVENING',
      });
      assert.strictEqual(tomorrowWithDiscount.subtotal, 1000);
      assert.strictEqual(tomorrowWithDiscount.discountAmount, 100);
      assert.strictEqual(tomorrowWithDiscount.expressSurcharge, 450); // 0.5 × 900
      assert.strictEqual(tomorrowWithDiscount.totalAmount, 1350); // 1.5 × 900

      const sameDayWithDiscount = calculateOrderTotals(orderItems, {
        discountPercent: 10,
        isExpress: true,
        expressDeliveryOption: 'SAME_DAY',
      });
      assert.strictEqual(sameDayWithDiscount.subtotal, 1000);
      assert.strictEqual(sameDayWithDiscount.discountAmount, 100);
      assert.strictEqual(sameDayWithDiscount.expressSurcharge, 900); // 1.0 × 900
      assert.strictEqual(sameDayWithDiscount.totalAmount, 1800); // 2.0 × 900
    });

    it('Enforces consistent 2-decimal currency rounding on fractional amounts', () => {
      // Subtotal 133
      // Tomorrow 1.5× => Surcharge = 66.50, Total = 199.50
      const oddItems = [{ quantity: 1, unitPrice: 133 }];
      const tomorrowTotals = calculateOrderTotals(oddItems, {
        isExpress: true,
        expressDeliveryOption: 'NEXT_DAY_EVENING',
      });
      assert.strictEqual(tomorrowTotals.subtotal, 133);
      assert.strictEqual(tomorrowTotals.expressSurcharge, 66.5);
      assert.strictEqual(tomorrowTotals.totalAmount, 199.5);

      // Same Day 2.0× => Surcharge = 133.00, Total = 266.00
      const sameDayTotals = calculateOrderTotals(oddItems, {
        isExpress: true,
        expressDeliveryOption: 'SAME_DAY',
      });
      assert.strictEqual(sameDayTotals.subtotal, 133);
      assert.strictEqual(sameDayTotals.expressSurcharge, 133);
      assert.strictEqual(sameDayTotals.totalAmount, 266);
    });
  });

  describe('Branch-Specific Percentage Express Configuration (Canonical Rules)', () => {
    const items = [
      { quantity: 2, unitPrice: 150 },
      { quantity: 1, unitPrice: 200 },
    ]; // subtotal = 500

    const charholiConfig = {
      sameDayExpressEnabled: true,
      sameDayExpressSurchargePercent: 100,
      nextDayExpressEnabled: true,
      nextDayExpressSurchargePercent: 50,
    };

    const alephataConfig = {
      sameDayExpressEnabled: true,
      sameDayExpressSurchargePercent: 75,
      nextDayExpressEnabled: false,
      nextDayExpressSurchargePercent: null,
    };

    it('calculates 50% (1.5x), 100% (2x), and branch-custom percentages (75%, 30%) from eligible subtotal', () => {
      // 100% on ₹500 -> +₹500 = ₹1,000
      const sameDayCharholi = calculateOrderTotals(items, {
        isExpress: true,
        expressDeliveryOption: ExpressDeliveryOption.SAME_DAY,
        expressConfig: charholiConfig,
      });
      assert.strictEqual(sameDayCharholi.subtotal, 500);
      assert.strictEqual(sameDayCharholi.expressSurcharge, 500);
      assert.strictEqual(sameDayCharholi.totalAmount, 1000);

      // 50% on ₹500 -> +₹250 = ₹750
      const nextDayCharholi = calculateOrderTotals(items, {
        isExpress: true,
        expressDeliveryOption: ExpressDeliveryOption.NEXT_DAY_EVENING,
        expressConfig: charholiConfig,
      });
      assert.strictEqual(nextDayCharholi.subtotal, 500);
      assert.strictEqual(nextDayCharholi.expressSurcharge, 250);
      assert.strictEqual(nextDayCharholi.totalAmount, 750);

      // 75% on ₹500 -> +₹375 = ₹875
      const sameDayAlephata = calculateOrderTotals(items, {
        isExpress: true,
        expressDeliveryOption: ExpressDeliveryOption.SAME_DAY,
        expressConfig: alephataConfig,
      });
      assert.strictEqual(sameDayAlephata.subtotal, 500);
      assert.strictEqual(sameDayAlephata.expressSurcharge, 375);
      assert.strictEqual(sameDayAlephata.totalAmount, 875);

      // 50% on ₹800 -> +₹400 = ₹1,200
      const eightHundred = calculateOrderTotals([{ quantity: 4, unitPrice: 200 }], {
        isExpress: true,
        expressDeliveryOption: ExpressDeliveryOption.NEXT_DAY_EVENING,
        expressConfig: charholiConfig,
      });
      assert.strictEqual(eightHundred.subtotal, 800);
      assert.strictEqual(eightHundred.expressSurcharge, 400);
      assert.strictEqual(eightHundred.totalAmount, 1200);
    });

    it('keeps REGULAR at 0 express surcharge even when branch tiers are enabled', () => {
      const regular = calculateOrderTotals(items, {
        isExpress: false,
        expressDeliveryOption: ExpressDeliveryOption.REGULAR,
        expressConfig: charholiConfig,
      });
      assert.strictEqual(regular.expressSurcharge, 0);
      assert.strictEqual(regular.totalAmount, 500);
    });

    it('allows explicitly configured 0% surcharge and handles zero subtotal cleanly', () => {
      const zeroPercentConfig = {
        sameDayExpressEnabled: true,
        sameDayExpressSurchargePercent: 0,
        nextDayExpressEnabled: false,
        nextDayExpressSurchargePercent: null,
      };
      const totals = calculateOrderTotals(items, {
        isExpress: true,
        expressDeliveryOption: ExpressDeliveryOption.SAME_DAY,
        expressConfig: zeroPercentConfig,
      });
      assert.strictEqual(totals.expressSurcharge, 0);
      assert.strictEqual(totals.totalAmount, 500);

      const zeroSubtotalTotals = calculateOrderTotals([{ quantity: 1, unitPrice: 0 }], {
        isExpress: true,
        expressDeliveryOption: ExpressDeliveryOption.SAME_DAY,
        expressConfig: charholiConfig,
      });
      assert.strictEqual(zeroSubtotalTotals.subtotal, 0);
      assert.strictEqual(zeroSubtotalTotals.expressSurcharge, 0);
      assert.strictEqual(zeroSubtotalTotals.totalAmount, 0);
    });

    it('rejects disabled tier, missing/null percentage, or negative percentage', () => {
      assert.throws(
        () =>
          calculateOrderTotals(items, {
            isExpress: true,
            expressDeliveryOption: ExpressDeliveryOption.NEXT_DAY_EVENING,
            expressConfig: alephataConfig,
          }),
        /disabled/i,
      );

      assert.throws(
        () =>
          calculateOrderTotals(items, {
            isExpress: true,
            expressDeliveryOption: ExpressDeliveryOption.SAME_DAY,
            expressConfig: {
              sameDayExpressEnabled: true,
              sameDayExpressSurchargePercent: null,
              nextDayExpressEnabled: false,
              nextDayExpressSurchargePercent: null,
            },
          }),
        /not configured/i,
      );

      assert.throws(
        () =>
          calculateOrderTotals(items, {
            isExpress: true,
            expressDeliveryOption: ExpressDeliveryOption.SAME_DAY,
            expressConfig: {
              sameDayExpressEnabled: true,
              sameDayExpressSurchargePercent: -10,
              nextDayExpressEnabled: false,
              nextDayExpressSurchargePercent: null,
            },
          }),
        /not configured/i,
      );

      assert.throws(
        () =>
          calculateOrderTotals(items, {
            isExpress: true,
            expressDeliveryOption: ExpressDeliveryOption.SAME_DAY,
            expressSurchargePercent: -5,
          }),
        /non-negative/i,
      );
    });

    it('applies discount cleanly before calculating percentage Express surcharge once (no double surcharge)', () => {
      const totals = calculateOrderTotals(items, {
        discountPercent: 10,
        isExpress: true,
        expressDeliveryOption: ExpressDeliveryOption.SAME_DAY,
        expressConfig: charholiConfig,
      });
      // subtotal 500, 10% discount = 50 -> eligible normal subtotal 450 -> 100% express = 450 -> total 900
      assert.strictEqual(totals.subtotal, 500);
      assert.strictEqual(totals.discountAmount, 50);
      assert.strictEqual(totals.expressSurcharge, 450);
      assert.strictEqual(totals.totalAmount, 900);
    });

    it('supports explicit expressSurchargePercent override (e.g. order snapshot) and waives surcharge on full cancel', () => {
      const customSnap = calculateOrderTotals([{ quantity: 2, unitPrice: 200 }], {
        isExpress: true,
        expressDeliveryOption: ExpressDeliveryOption.SAME_DAY,
        expressSurchargePercent: 30,
      });
      assert.strictEqual(customSnap.subtotal, 400);
      assert.strictEqual(customSnap.expressSurcharge, 120);
      assert.strictEqual(customSnap.totalAmount, 520);

      const fullCancelled = calculateOrderTotals([], {
        isExpress: true,
        expressDeliveryOption: ExpressDeliveryOption.SAME_DAY,
        expressConfig: charholiConfig,
      });
      assert.strictEqual(fullCancelled.expressSurcharge, 0);
      assert.strictEqual(fullCancelled.totalAmount, 0);
    });

    it('preserves explicit snapshotted flat expressCharge regardless of item count/subtotal', () => {
      const twoItems = [{ quantity: 2, unitPrice: 100 }];
      const oneItem = [{ quantity: 1, unitPrice: 100 }];
      const threeItems = [{ quantity: 3, unitPrice: 100 }];

      assert.strictEqual(
        calculateOrderTotals(twoItems, {
          isExpress: true,
          expressDeliveryOption: ExpressDeliveryOption.SAME_DAY,
          expressCharge: 120,
        }).expressSurcharge,
        120,
      );
      assert.strictEqual(
        calculateOrderTotals(oneItem, {
          isExpress: true,
          expressDeliveryOption: ExpressDeliveryOption.SAME_DAY,
          expressCharge: 120,
        }).expressSurcharge,
        120,
      );
      assert.strictEqual(
        calculateOrderTotals(threeItems, {
          isExpress: true,
          expressDeliveryOption: ExpressDeliveryOption.SAME_DAY,
          expressCharge: 120,
        }).totalAmount,
        420,
      );
    });

    it('rejects negative or invalid explicit expressCharge', () => {
      assert.throws(
        () =>
          calculateOrderTotals(items, {
            isExpress: true,
            expressDeliveryOption: ExpressDeliveryOption.SAME_DAY,
            expressCharge: -10,
          }),
        /non-negative/i,
      );
      assert.throws(
        () =>
          calculateOrderTotals(items, {
            isExpress: true,
            expressDeliveryOption: ExpressDeliveryOption.SAME_DAY,
            expressCharge: null,
          }),
        /non-negative/i,
      );
    });

    it('resolveExpressOptionConfig and hasAnyExpressTierConfigured evaluate tiers independently', () => {
      const resSame = resolveExpressOptionConfig(ExpressDeliveryOption.SAME_DAY, alephataConfig);
      const resNext = resolveExpressOptionConfig(
        ExpressDeliveryOption.NEXT_DAY_EVENING,
        alephataConfig,
      );
      assert.strictEqual(resSame.isConfigured, true);
      assert.strictEqual(resSame.configuredSurchargePercent, 75);
      assert.strictEqual(resNext.isConfigured, false);
      assert.strictEqual(hasAnyExpressTierConfigured(alephataConfig), true);
      assert.strictEqual(
        hasAnyExpressTierConfigured({
          sameDayExpressEnabled: false,
          sameDayExpressSurchargePercent: null,
          nextDayExpressEnabled: false,
          nextDayExpressSurchargePercent: null,
        }),
        false,
      );
    });
  });

  describe('Fulfillment Breakdown', () => {
    it('calculates fulfillment for weight items correctly', () => {
      const items = [
        { lineTotal: 440, itemStatus: ItemStatus.READY },
        { lineTotal: 200, itemStatus: ItemStatus.RECEIVED },
      ];
      const breakdown = calculateFulfillmentBreakdown(755.2, 0, items);
      assert.ok(breakdown.readyAmount > 0);
      assert.ok(breakdown.remainingAmount > 0);
    });

    it('excludes CANCELLED items from active fulfillment ratios while tracking partial & full cancelledAmount', () => {
      const items = [
        { lineTotal: 200, itemStatus: ItemStatus.READY },
        { lineTotal: 300, itemStatus: ItemStatus.CANCELLED, originalLineTotal: 300 },
        {
          lineTotal: 400,
          itemStatus: ItemStatus.PROCESSING,
          originalLineTotal: 600,
          cancelledQuantity: 1,
          unitPrice: 200,
        },
      ];
      // Active totalAmount = 200 + 400 = 600 (cancelled lines excluded cleanly)
      const breakdown = calculateFulfillmentBreakdown(600, 100, items);
      assert.strictEqual(breakdown.readyAmount, 200);
      assert.strictEqual(breakdown.remainingAmount, 400);
      assert.strictEqual(breakdown.cancelledAmount, 500);
      assert.strictEqual(breakdown.payableAmount, 100);
    });

    it('returns zero payable and active values when entire order is cancelled', () => {
      const breakdown = calculateFulfillmentBreakdown(0, 0, [
        { lineTotal: 500, itemStatus: ItemStatus.CANCELLED },
      ]);
      assert.strictEqual(breakdown.readyAmount, 0);
      assert.strictEqual(breakdown.remainingAmount, 0);
      assert.strictEqual(breakdown.collectedAmount, 0);
      assert.strictEqual(breakdown.cancelledAmount, 500);
      assert.strictEqual(breakdown.payableAmount, 0);
    });
  });

  describe('Phase 2: Cancellation Pricing & Historical Quantity Compatibility', () => {
    it('excludes cancelled items from active subtotal and preserves active lines cleanly', () => {
      const totals = calculateOrderTotals(
        [
          { quantity: 3, unitPrice: 100, itemStatus: ItemStatus.PROCESSING },
          { quantity: 2, unitPrice: 100, itemStatus: ItemStatus.CANCELLED },
          { quantity: 1, unitPrice: 150, isCancelled: true },
        ],
        { isExpress: false },
      );
      assert.strictEqual(totals.subtotal, 300);
      assert.strictEqual(totals.totalAmount, 300);
      assert.strictEqual(totals.taxAmount, 0);
    });

    it('waives express surcharge, discount, and tax when no active items remain (full cancellation)', () => {
      const totals = calculateOrderTotals(
        [{ quantity: 2, unitPrice: 200, itemStatus: ItemStatus.CANCELLED }],
        {
          isExpress: true,
          expressDeliveryOption: ExpressDeliveryOption.SAME_DAY,
          expressCharge: 120,
          discountAmount: 50,
        },
      );
      assert.strictEqual(totals.subtotal, 0);
      assert.strictEqual(totals.discountAmount, 0);
      assert.strictEqual(totals.expressSurcharge, 0);
      assert.strictEqual(totals.taxAmount, 0);
      assert.strictEqual(totals.totalAmount, 0);
    });

    it('retains historical flat expressCharge snapshot while at least one active item remains', () => {
      const totals = calculateOrderTotals(
        [
          { quantity: 1, unitPrice: 100, itemStatus: ItemStatus.RECEIVED },
          { quantity: 2, unitPrice: 200, itemStatus: ItemStatus.CANCELLED },
        ],
        {
          isExpress: true,
          expressDeliveryOption: ExpressDeliveryOption.SAME_DAY,
          expressCharge: 120,
        },
      );
      assert.strictEqual(totals.subtotal, 100);
      assert.strictEqual(totals.expressSurcharge, 120);
      assert.strictEqual(totals.totalAmount, 220);
    });

    it('caps existing fixed discountAmount at remaining active subtotal without inventing proration', () => {
      // Partial cancellation leaves ₹30 active subtotal against an existing ₹50 fixed discount -> capped at ₹30
      const capped = calculateOrderTotals([{ quantity: 1, unitPrice: 30 }], {
        discountAmount: 50,
        isExpress: false,
      });
      assert.strictEqual(capped.subtotal, 30);
      assert.strictEqual(capped.discountAmount, 30);
      assert.strictEqual(capped.totalAmount, 0);

      // Partial cancellation leaving ₹150 keeps full fixed discount ₹50 without prorating
      const retained = calculateOrderTotals([{ quantity: 3, unitPrice: 50 }], {
        discountAmount: 50,
        isExpress: true,
        expressDeliveryOption: ExpressDeliveryOption.NEXT_DAY_EVENING,
        expressCharge: 60,
      });
      assert.strictEqual(retained.subtotal, 150);
      assert.strictEqual(retained.discountAmount, 50);
      assert.strictEqual(retained.expressSurcharge, 60);
      assert.strictEqual(retained.totalAmount, 160);
    });

    it('preserves tax-inclusive zero-GST behavior and legacy express fallback compatibility', () => {
      const legacyPartial = calculateOrderTotals([{ quantity: 1, unitPrice: 200 }], {
        isExpress: true,
        expressDeliveryOption: ExpressDeliveryOption.SAME_DAY,
      });
      assert.strictEqual(legacyPartial.subtotal, 200);
      assert.strictEqual(legacyPartial.expressSurcharge, 200);
      assert.strictEqual(legacyPartial.taxAmount, 0);
      assert.strictEqual(legacyPartial.totalAmount, 400);

      const legacyFullCancelled = calculateOrderTotals([], {
        isExpress: true,
        expressDeliveryOption: ExpressDeliveryOption.SAME_DAY,
      });
      assert.strictEqual(legacyFullCancelled.totalAmount, 0);
    });

    it('calculates pending refund separately from processed refunds without mutating unpaid zero totals', () => {
      // Paid ₹800, revised total ₹350 -> ₹450 pending refund
      assert.strictEqual(calculatePendingRefundAmount(350, 800), 450);
      // Paid ₹800, ₹300 already refunded (effectivePaid = 500), revised total ₹350 -> ₹150 remaining pending
      assert.strictEqual(calculatePendingRefundAmount(350, 500), 150);
      // Paid ₹800, ₹450 already settled -> ₹0 pending
      assert.strictEqual(calculatePendingRefundAmount(350, 350), 0);
      // Unpaid cancelled order (revised total ₹0, effectivePaid ₹0) -> ₹0 pending refund
      assert.strictEqual(calculatePendingRefundAmount(0, 0), 0);
    });

    it('resolves nullable historical originalQuantity and legacy mixed-data items safely', () => {
      // 1. Legacy decremented item with physical garments (qty already decremented from 5 to 4)
      const decrementedPg = resolveOrderItemQuantities({
        quantity: 4,
        originalQuantity: null,
        cancelledQuantity: 1,
        originalLineTotal: null,
        unitPrice: 200,
        lineTotal: 800,
        deliveredQuantity: 2,
        itemStatus: ItemStatus.PROCESSING,
        physicalGarments: [
          { isCancelled: false, isDelivered: true },
          { isCancelled: false, isDelivered: true },
          { isCancelled: false, isDelivered: false },
          { isCancelled: false, isDelivered: false },
          { isCancelled: true, isDelivered: false },
        ],
      });
      assert.strictEqual(decrementedPg.originalQuantity, null);
      assert.strictEqual(decrementedPg.cancelledQuantity, 1);
      assert.strictEqual(decrementedPg.activeQuantity, 4);
      assert.strictEqual(decrementedPg.deliveredQuantity, 2);
      assert.strictEqual(decrementedPg.remainingCancellableQuantity, 2);

      // 2. Legacy 6 mixed-data pattern (quantity still 5, 4 active delivered + 1 cancelled PG)
      const mixedLegacy = resolveOrderItemQuantities({
        quantity: 5,
        originalQuantity: null,
        cancelledQuantity: 1,
        originalLineTotal: null,
        unitPrice: 200,
        lineTotal: 1000,
        deliveredQuantity: 4,
        itemStatus: ItemStatus.DELIVERED,
        physicalGarments: [
          { isCancelled: false, isDelivered: true },
          { isCancelled: false, isDelivered: true },
          { isCancelled: false, isDelivered: true },
          { isCancelled: false, isDelivered: true },
          { isCancelled: true, isDelivered: false },
        ],
      });
      assert.strictEqual(mixedLegacy.originalQuantity, null);
      assert.strictEqual(mixedLegacy.activeQuantity, 4);
      assert.strictEqual(mixedLegacy.cancelledQuantity, 1);
      assert.strictEqual(mixedLegacy.deliveredQuantity, 4);
      assert.strictEqual(mixedLegacy.remainingCancellableQuantity, 0);

      // 3. Zero-garment legacy item (partial delivery without PhysicalGarment rows)
      const zeroPg = resolveOrderItemQuantities({
        quantity: 5,
        originalQuantity: null,
        cancelledQuantity: 0,
        unitPrice: 100,
        lineTotal: 500,
        deliveredQuantity: 2,
        itemStatus: ItemStatus.PROCESSING,
      });
      assert.strictEqual(zeroPg.activeQuantity, 5);
      assert.strictEqual(zeroPg.remainingCancellableQuantity, 3);

      // 4. Weight-based item: whole-line cancellable (1) only when undelivered and not cancelled
      const weightActive = resolveOrderItemQuantities({
        quantity: 6,
        weight: 3.5,
        unitPrice: 80,
        lineTotal: 280,
        deliveredQuantity: 0,
        itemStatus: ItemStatus.RECEIVED,
      });
      assert.strictEqual(weightActive.isWeightBased, true);
      assert.strictEqual(weightActive.remainingCancellableQuantity, 1);

      const weightDelivered = resolveOrderItemQuantities({
        quantity: 6,
        weight: 3.5,
        unitPrice: 80,
        lineTotal: 280,
        deliveredQuantity: 6,
        itemStatus: ItemStatus.DELIVERED,
      });
      assert.strictEqual(weightDelivered.remainingCancellableQuantity, 0);

      // 5. buildActivePricingInputs handles mixed active, weight, and cancelled items accurately
      const inputs = buildActivePricingInputs([
        {
          quantity: 5,
          unitPrice: 200,
          lineTotal: 1000,
          deliveredQuantity: 0,
          itemStatus: ItemStatus.PROCESSING,
          physicalGarments: [
            { isCancelled: false, isDelivered: false },
            { isCancelled: false, isDelivered: false },
            { isCancelled: false, isDelivered: false },
            { isCancelled: true, isDelivered: false },
            { isCancelled: true, isDelivered: false },
          ],
        },
        {
          quantity: 4,
          weight: 2.5,
          unitPrice: 100,
          lineTotal: 250,
          itemStatus: ItemStatus.RECEIVED,
        },
        {
          quantity: 2,
          unitPrice: 300,
          lineTotal: 600,
          itemStatus: ItemStatus.CANCELLED,
        },
      ]);
      const builtTotals = calculateOrderTotals(inputs, { isExpress: false });
      assert.strictEqual(builtTotals.subtotal, 850); // (3 * 200) + (2.5 * 100)
    });
  });
});
