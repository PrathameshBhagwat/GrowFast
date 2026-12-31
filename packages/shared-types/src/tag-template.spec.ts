import { describe, it } from 'node:test';
import assert from 'node:assert';
import {
  DEFAULT_TAG_DESIGN,
  CANONICAL_7FIELD_TAG_DESIGN,
  GROWFAST_REFERENCE_TAG_DESIGN,
  DEFAULT_TAG_PRINTER_SETTINGS,
  sanitizeTagDesign,
  parseTagDimensionToMm,
  resolveTagDimensionsMm,
  sanitizePrinterSettings,
  resolveServiceShortcut,
  resolvePerWeightServiceCode,
  resolveTagServiceCode,
  isWeightBasedOrderItem,
  DEFAULT_TAG_ORDER_PREFIX,
  formatTagOrderNumber,
  resolveTagBranchName,
  PER_PIECE_TAG_SERVICES,
  PER_WEIGHT_TAG_SERVICES,
  PER_WEIGHT_MODE_PREFIX,
  PER_WEIGHT_SERVICE_CODES,
  resolveGarmentCategory,
  formatPieceNumber,
  formatGarmentTagLine,
  formatTagDueDate,
  type TagDesignConfig,
} from './tag-template';

describe('Phase T4 & Business ID Rework: Tag Template & Layout Configuration Contracts', () => {
  it('DEFAULT_TAG_DESIGN contains canonical fields with orderNumber as primary anchor', () => {
    assert.strictEqual(DEFAULT_TAG_DESIGN.version, 1);
    assert.strictEqual(DEFAULT_TAG_DESIGN.fields.length, 7);

    const keys = DEFAULT_TAG_DESIGN.fields.map((f) => f.field);
    assert.deepStrictEqual(keys, [
      'storeHeader',
      'orderNumber',
      'customerName',
      'serviceAndPiece',
      'date',
      'garmentName',
      'tagId',
    ]);

    const orderNumberField = DEFAULT_TAG_DESIGN.fields.find((f) => f.field === 'orderNumber');
    assert.strictEqual(orderNumberField?.enabled, true);
    assert.strictEqual(orderNumberField?.fontSize, 15);
    assert.strictEqual(orderNumberField?.isMono, true);

    assert.strictEqual(DEFAULT_TAG_DESIGN.borderStyle, 'dashed');
    assert.strictEqual(DEFAULT_TAG_DESIGN.containerPaddingMm.top, 2.5);
    assert.strictEqual(DEFAULT_TAG_DESIGN.containerPaddingMm.right, 3.0);
    assert.strictEqual(DEFAULT_TAG_DESIGN.containerPaddingMm.bottom, 2.5);
    assert.strictEqual(DEFAULT_TAG_DESIGN.containerPaddingMm.left, 3.0);
  });

  it('sanitizeTagDesign clamps extreme font sizes into safe physical boundaries (6px - 18px)', () => {
    const extremeInput: any = {
      version: 2,
      name: 'Unsafe Template',
      fields: [
        { field: 'tagId', enabled: true, fontSize: 999, alignment: 'left' },
        { field: 'customerName', enabled: true, fontSize: 1, alignment: 'center' },
      ],
      containerPaddingMm: { top: 0, right: 99, bottom: -5, left: 10 },
      borderStyle: 'unknown_style',
    };

    const sanitized = sanitizeTagDesign(extremeInput);

    // tagId font size clamped to 18px max
    const tagIdField = sanitized.fields.find((f) => f.field === 'tagId');
    assert.strictEqual(tagIdField?.fontSize, 18);

    // customerName font size clamped to 6px min
    const customerField = sanitized.fields.find((f) => f.field === 'customerName');
    assert.strictEqual(customerField?.fontSize, 6);

    // Padding clamped to [1.5, 4.0] mm
    assert.strictEqual(sanitized.containerPaddingMm.top, 1.5);
    assert.strictEqual(sanitized.containerPaddingMm.right, 4.0);
    assert.strictEqual(sanitized.containerPaddingMm.bottom, 1.5);
    assert.strictEqual(sanitized.containerPaddingMm.left, 4.0);

    // Invalid border style defaulted to dashed
    assert.strictEqual(sanitized.borderStyle, 'dashed');
  });

  it('sanitizeTagDesign discards unknown arbitrary field keys', () => {
    const maliciousInput: any = {
      fields: [
        { field: 'tagId', enabled: true, fontSize: 14, alignment: 'left' },
        { field: 'sqlInjectionField', enabled: true, fontSize: 12, alignment: 'left' },
        { field: '<script>alert(1)</script>', enabled: true, fontSize: 12, alignment: 'left' },
      ],
    };

    const sanitized = sanitizeTagDesign(maliciousInput);
    assert.strictEqual(sanitized.fields.length, 7);
    assert.strictEqual(
      sanitized.fields.some((f) => (f as any).field === 'sqlInjectionField'),
      false,
    );
    assert.strictEqual(
      sanitized.fields.some((f) => (f as any).field === '<script>alert(1)</script>'),
      false,
    );
  });

  describe('Garment Category & Piece Numbering Improvements (12 Test Cases)', () => {
    it('Case 1: One shirt for Dry Clean -> DC | SHIRT | 1/1', () => {
      const shortcut = resolveServiceShortcut('Dry Clean');
      const category = resolveGarmentCategory('MEN', 'Shirt');
      const piece = formatPieceNumber(1, 1);
      const line = formatGarmentTagLine({
        serviceShortcut: shortcut,
        garmentCategory: category,
        pieceNumber: piece,
      });

      assert.strictEqual(shortcut, 'DC');
      assert.strictEqual(category, 'SHIRT');
      assert.strictEqual(piece, '1/1');
      assert.strictEqual(line, 'DC | SHIRT | 1/1');
    });

    it('Case 2: Five shirts for Dry Clean -> DC | SHIRT | 1/5 through 5/5', () => {
      const shortcut = resolveServiceShortcut('DRY_CLEAN');
      const category = resolveGarmentCategory('MEN', 'Shirts');
      const lines = [1, 2, 3, 4, 5].map((u) => {
        const piece = formatPieceNumber(u, 5);
        return formatGarmentTagLine({
          serviceShortcut: shortcut,
          garmentCategory: category,
          pieceNumber: piece,
        });
      });

      assert.deepStrictEqual(lines, [
        'DC | SHIRT | 1/5',
        'DC | SHIRT | 2/5',
        'DC | SHIRT | 3/5',
        'DC | SHIRT | 4/5',
        'DC | SHIRT | 5/5',
      ]);
    });

    it('Case 3: Three pants for Dry Clean -> DC | PANT | 1/3 through 3/3', () => {
      const shortcut = resolveServiceShortcut('DRY_CLEAN');
      const category = resolveGarmentCategory('MEN', 'Pants');
      const lines = [1, 2, 3].map((u) => {
        const piece = formatPieceNumber(u, 3);
        return formatGarmentTagLine({
          serviceShortcut: shortcut,
          garmentCategory: category,
          pieceNumber: piece,
        });
      });

      assert.deepStrictEqual(lines, ['DC | PANT | 1/3', 'DC | PANT | 2/3', 'DC | PANT | 3/3']);
    });

    it('Case 4: Shirts and pants in the same order -> each category gets independent numbering', () => {
      // Simulating order with 5 shirts and 3 pants
      const orderItems = [
        { garmentCategory: 'MEN', garmentName: 'Shirt', serviceType: 'DRY_CLEAN', quantity: 5 },
        { garmentCategory: 'MEN', garmentName: 'Pants', serviceType: 'DRY_CLEAN', quantity: 3 },
      ];

      // Group totals
      const totals = new Map<string, number>();
      for (const item of orderItems) {
        const cat = resolveGarmentCategory(item.garmentCategory, item.garmentName);
        const svc = resolveServiceShortcut(item.serviceType);
        const key = `${cat}::${svc}`;
        totals.set(key, (totals.get(key) || 0) + item.quantity);
      }

      assert.strictEqual(totals.get('SHIRT::DC'), 5);
      assert.strictEqual(totals.get('PANT::DC'), 3);

      const counters = new Map<string, number>();
      const generatedTags: string[] = [];

      for (const item of orderItems) {
        const cat = resolveGarmentCategory(item.garmentCategory, item.garmentName);
        const svc = resolveServiceShortcut(item.serviceType);
        const key = `${cat}::${svc}`;
        const total = totals.get(key)!;

        for (let i = 1; i <= item.quantity; i++) {
          const current = (counters.get(key) || 0) + 1;
          counters.set(key, current);
          const piece = formatPieceNumber(current, total);
          generatedTags.push(
            formatGarmentTagLine({
              serviceShortcut: svc,
              garmentCategory: cat,
              pieceNumber: piece,
            }),
          );
        }
      }

      assert.deepStrictEqual(generatedTags, [
        'DC | SHIRT | 1/5',
        'DC | SHIRT | 2/5',
        'DC | SHIRT | 3/5',
        'DC | SHIRT | 4/5',
        'DC | SHIRT | 5/5',
        'DC | PANT | 1/3',
        'DC | PANT | 2/3',
        'DC | PANT | 3/3',
      ]);
    });

    it('Case 5: The same category with different services -> correct service appears on each tag', () => {
      // 2 Shirts for Steam Iron, 3 Shirts for Dry Clean
      const items = [
        { garmentCategory: 'MEN', garmentName: 'Shirt', serviceType: 'STEAM_PRESS', quantity: 2 },
        { garmentCategory: 'MEN', garmentName: 'Shirt', serviceType: 'DRY_CLEAN', quantity: 3 },
      ];

      const totals = new Map<string, number>();
      for (const item of items) {
        const cat = resolveGarmentCategory(item.garmentCategory, item.garmentName);
        const svc = resolveServiceShortcut(item.serviceType);
        const key = `${cat}::${svc}`;
        totals.set(key, (totals.get(key) || 0) + item.quantity);
      }

      assert.strictEqual(totals.get('SHIRT::SI'), 2);
      assert.strictEqual(totals.get('SHIRT::DC'), 3);

      const counters = new Map<string, number>();
      const tags: string[] = [];
      for (const item of items) {
        const cat = resolveGarmentCategory(item.garmentCategory, item.garmentName);
        const svc = resolveServiceShortcut(item.serviceType);
        const key = `${cat}::${svc}`;
        const total = totals.get(key)!;

        for (let i = 1; i <= item.quantity; i++) {
          const current = (counters.get(key) || 0) + 1;
          counters.set(key, current);
          tags.push(
            formatGarmentTagLine({
              serviceShortcut: svc,
              garmentCategory: cat,
              pieceNumber: formatPieceNumber(current, total),
            }),
          );
        }
      }

      assert.deepStrictEqual(tags, [
        'SI | SHIRT | 1/2',
        'SI | SHIRT | 2/2',
        'DC | SHIRT | 1/3',
        'DC | SHIRT | 2/3',
        'DC | SHIRT | 3/3',
      ]);
    });

    it('Case 6: Long garment names are normalized and formatted properly', () => {
      const longName = 'Embroidered Heavy Designer Sherwani (Special)';
      const resolved = resolveGarmentCategory('MEN', longName);
      assert.strictEqual(resolved, 'EMBROIDERED HEAVY DESIGNER SHERWANI');

      const tagLine = formatGarmentTagLine({
        serviceShortcut: 'DC',
        garmentCategory: resolved,
        pieceNumber: '1/1',
      });
      assert.strictEqual(tagLine, 'DC | EMBROIDERED HEAVY DESIGNER SHERWANI | 1/1');
    });

    it('Case 7: Missing category falls back to item name, or GARMENT if both empty', () => {
      // Demographics fall back to item name
      assert.strictEqual(resolveGarmentCategory('WOMEN', 'Silk Saree'), 'SILK SAREE');
      assert.strictEqual(resolveGarmentCategory('HOUSEHOLD', 'Curtains'), 'CURTAIN');
      assert.strictEqual(resolveGarmentCategory(null, 'Jacket'), 'JACKET');
      assert.strictEqual(resolveGarmentCategory('', 'T-Shirts'), 'T-SHIRT');
      // If both missing
      assert.strictEqual(resolveGarmentCategory(null, null), 'GARMENT');
      assert.strictEqual(resolveGarmentCategory('', ''), 'GARMENT');
    });

    it('Case 8: Due date formatting strictly follows "03 Nov 26" format', () => {
      const formatted = formatTagDueDate('2026-11-03T18:00:00.000Z');
      assert.strictEqual(formatted, '03 Nov 26');
    });

    it('Case 9: CANONICAL_7FIELD_TAG_DESIGN contains all 7 required fields enabled by default', () => {
      assert.strictEqual(CANONICAL_7FIELD_TAG_DESIGN.fields.length, 7);
      const keys = CANONICAL_7FIELD_TAG_DESIGN.fields.map((f) => f.field);
      assert.deepStrictEqual(keys, [
        'shopName',
        'orderNumber',
        'customerName',
        'serviceShortcut',
        'garmentCategory',
        'pieceNumber',
        'dueDate',
      ]);
      assert.strictEqual(
        CANONICAL_7FIELD_TAG_DESIGN.fields.every((f) => f.enabled),
        true,
      );
    });

    it('Case 10: sanitizeTagDesign guarantees all 7 canonical fields are present and safe', () => {
      const sanitized = sanitizeTagDesign({
        version: 1,
        fields: [
          { field: 'shopName', enabled: true, fontSize: 10, alignment: 'center' },
          { field: 'orderNumber', enabled: true, fontSize: 14, alignment: 'center' },
        ],
      });

      assert.strictEqual(sanitized.fields.length, 7);
      const keys = sanitized.fields.map((f) => f.field);
      assert.ok(keys.includes('garmentCategory'));
      assert.ok(keys.includes('pieceNumber'));
      assert.ok(keys.includes('dueDate'));
      assert.ok(keys.includes('serviceShortcut'));
      assert.ok(keys.includes('customerName'));
    });

    it('Case 11: formatGarmentTagLine handles partial field disabling cleanly', () => {
      // Without service
      assert.strictEqual(
        formatGarmentTagLine({ garmentCategory: 'SHIRT', pieceNumber: '1/5' }),
        'SHIRT | 1/5',
      );
      // Without piece
      assert.strictEqual(
        formatGarmentTagLine({ serviceShortcut: 'DC', garmentCategory: 'SHIRT' }),
        'DC | SHIRT',
      );
      // Without category
      assert.strictEqual(
        formatGarmentTagLine({ serviceShortcut: 'DC', pieceNumber: '1/5' }),
        'DC | 1/5',
      );
      // Category only
      assert.strictEqual(formatGarmentTagLine({ garmentCategory: 'SHIRT' }), 'SHIRT');
    });

    it('Case 12: Jacketed orders with Steam Iron resolve to SI | JACKET | 1/2', () => {
      const shortcut = resolveServiceShortcut('Steam Iron');
      const cat = resolveGarmentCategory('MEN', 'Jackets');
      const piece = formatPieceNumber(1, 2);
      assert.strictEqual(
        formatGarmentTagLine({
          serviceShortcut: shortcut,
          garmentCategory: cat,
          pieceNumber: piece,
        }),
        'SI | JACKET | 1/2',
      );
    });
  });

  describe('Phase 5: Label Dimensions & TSC TE244 Printer Settings Validation', () => {
    it('parses physical dimensions in inches and millimeters accurately', () => {
      assert.strictEqual(parseTagDimensionToMm('1.5 in'), 40);
      assert.strictEqual(parseTagDimensionToMm('2.0 in'), 50);
      assert.strictEqual(parseTagDimensionToMm('40 mm'), 40);
      assert.strictEqual(parseTagDimensionToMm('50mm'), 50);
      assert.strictEqual(parseTagDimensionToMm('35 mm'), 35);
      assert.strictEqual(parseTagDimensionToMm('1000 mm'), 120);
      assert.strictEqual(parseTagDimensionToMm('2 mm'), 15);
    });

    it('sanitizes gap, darkness, speed, orientation, copies, and printer name safely', () => {
      const sanitized = sanitizePrinterSettings(
        {
          widthMm: 50,
          heightMm: 30,
          gapMm: -5,
          darkness: 99,
          speed: 0,
          orientation: '180',
          copies: 25,
          printerName: '  TSC TE244 USB  ',
        },
        { width: '1.5 in', height: '1.5 in', printer: 'TSC TE244', wetStrengthPaper: true },
      );

      assert.strictEqual(sanitized.widthMm, 50);
      assert.strictEqual(sanitized.heightMm, 30);
      assert.strictEqual(sanitized.gapMm, 0);
      assert.strictEqual(sanitized.darkness, 15);
      assert.strictEqual(sanitized.speed, 1);
      assert.strictEqual(sanitized.orientation, '180');
      assert.strictEqual(sanitized.copies, 10);
      assert.strictEqual(sanitized.printerName, 'TSC TE244 USB');
    });

    it('resolves calibrated defaults inside sanitizeTagDesign when printerSettings omitted', () => {
      const sanitized = sanitizeTagDesign({
        ...DEFAULT_TAG_DESIGN,
        width: '2.0 in',
        height: '1.5 in',
        wetStrengthPaper: true,
      });

      assert.strictEqual(sanitized.printerSettings?.widthMm, 50);
      assert.strictEqual(sanitized.printerSettings?.heightMm, 40);
      assert.strictEqual(sanitized.printerSettings?.gapMm, DEFAULT_TAG_PRINTER_SETTINGS.gapMm);
      assert.strictEqual(sanitized.printerSettings?.darkness, 10);
      assert.deepStrictEqual(resolveTagDimensionsMm(sanitized), { widthMm: 50, heightMm: 40 });
    });

    it('GROWFAST_REFERENCE_TAG_DESIGN reproduces borderless 6-row square tag without barcode/QR', () => {
      const keys = GROWFAST_REFERENCE_TAG_DESIGN.fields.map((f) => f.field);
      assert.deepStrictEqual(keys, [
        'shopName',
        'orderNumber',
        'customerName',
        'serviceShortcut',
        'garmentCategory',
        'pieceNumber',
        'itemTotal',
        'dueDate',
      ]);
      assert.strictEqual(GROWFAST_REFERENCE_TAG_DESIGN.borderStyle, 'none');
      assert.strictEqual(keys.includes('barcode'), false);
      assert.strictEqual(keys.includes('qrcode'), false);
      const orderField = GROWFAST_REFERENCE_TAG_DESIGN.fields.find(
        (f) => f.field === 'orderNumber',
      );
      const dueField = GROWFAST_REFERENCE_TAG_DESIGN.fields.find((f) => f.field === 'dueDate');
      const totalField = GROWFAST_REFERENCE_TAG_DESIGN.fields.find((f) => f.field === 'itemTotal');
      assert.ok(orderField && dueField && orderField.fontSize > dueField.fontSize);
      assert.strictEqual(totalField?.isBold, true);
      const sanitized = sanitizeTagDesign(GROWFAST_REFERENCE_TAG_DESIGN);
      assert.strictEqual(sanitized.borderStyle, 'none');
      assert.ok(sanitized.fields.some((f) => f.field === 'itemTotal' && f.enabled));
    });
  });

  describe('Per-Weight Laundry Tag Identification (W-SERVICE_CODE)', () => {
    it('maps all five required per-weight laundry services to exact W-SERVICE_CODE identifiers', () => {
      assert.strictEqual(PER_WEIGHT_MODE_PREFIX, 'W');
      assert.strictEqual(Object.keys(PER_WEIGHT_SERVICE_CODES).length >= 5, true);

      assert.strictEqual(
        resolveTagServiceCode({
          serviceType: 'STEAM_PRESS',
          serviceName: 'Steam Iron',
          weight: 2.5,
        }),
        'W-SI',
      );
      assert.strictEqual(
        resolveTagServiceCode({ serviceType: 'WASH', serviceName: 'Wash & Fold', weight: 3.0 }),
        'W-WF',
      );
      assert.strictEqual(
        resolveTagServiceCode({ serviceType: 'WASH', serviceName: 'Wash and Fold', weight: 3.0 }),
        'W-WF',
      );
      assert.strictEqual(
        resolveTagServiceCode({
          serviceType: 'WASH',
          serviceName: 'Laundry for White',
          weight: 2.0,
        }),
        'W-LW',
      );
      assert.strictEqual(
        resolveTagServiceCode({ serviceType: 'WASH', serviceName: 'Premium Laundry', weight: 4.5 }),
        'W-PL',
      );
      assert.strictEqual(
        resolveTagServiceCode({ serviceType: 'WASH', serviceName: 'Woolen Laundry', weight: 2.2 }),
        'W-WL',
      );
    });

    it('updates Wash & Fold default shortcut from W+F to WF', () => {
      assert.strictEqual(resolveServiceShortcut('Wash and Fold'), 'WF');
      assert.strictEqual(resolveServiceShortcut('Wash & Fold'), 'WF');
    });

    it('preserves per-piece tags unchanged without W- prefix', () => {
      assert.strictEqual(
        resolveTagServiceCode({ serviceType: 'DRY_CLEAN', serviceName: 'Dry Clean', weight: null }),
        'DC',
      );
      assert.strictEqual(
        resolveTagServiceCode({
          serviceType: 'STEAM_PRESS',
          serviceName: 'Steam Iron',
          weight: null,
        }),
        'SI',
      );
      assert.strictEqual(
        resolveTagServiceCode({ serviceType: 'WASH', serviceName: 'Wash and Fold', weight: null }),
        'WF',
      );
      assert.strictEqual(
        resolveTagServiceCode({
          serviceType: 'WASH',
          serviceName: 'Laundry for White',
          weight: null,
        }),
        'LW',
      );
      assert.strictEqual(
        resolveTagServiceCode({
          serviceType: 'WASH',
          serviceName: 'Premium Laundry',
          weight: null,
        }),
        'PL',
      );
      assert.strictEqual(
        resolveTagServiceCode({ serviceType: 'WASH', serviceName: 'Woolen Laundry', weight: null }),
        'WL',
      );
      assert.strictEqual(
        resolveTagServiceCode({
          serviceType: 'SHOE_CLEAN',
          serviceName: 'Shoe Cleaning',
          weight: null,
        }),
        'SC',
      );
      assert.strictEqual(resolveTagServiceCode({ serviceType: 'WASH', weight: null }), 'W');
      // Owner custom shortcut still applies cleanly to per-piece items
      assert.strictEqual(
        resolveTagServiceCode({
          serviceType: 'DRY_CLEAN',
          serviceName: 'Dry Clean',
          weight: null,
          customShortcuts: { 'Dry Clean': 'DRY', DRY_CLEAN: 'DRY' },
        }),
        'DRY',
      );
    });

    it('determines per-weight mode strictly from saved weight/flag, never from category or service name', () => {
      assert.strictEqual(isWeightBasedOrderItem({ weight: 2.5 }), true);
      assert.strictEqual(isWeightBasedOrderItem({ weight: '3.25' }), true);
      assert.strictEqual(isWeightBasedOrderItem({ weight: 0 }), false);
      assert.strictEqual(isWeightBasedOrderItem({ weight: -1 }), false);
      assert.strictEqual(isWeightBasedOrderItem({ weight: null }), false);
      assert.strictEqual(isWeightBasedOrderItem({ weight: '' }), false);
      assert.strictEqual(isWeightBasedOrderItem({ weight: NaN }), false);
      assert.strictEqual(isWeightBasedOrderItem({ weight: 3.0, isWeightBased: false }), false);
      assert.strictEqual(isWeightBasedOrderItem({ weight: null, isWeightBased: true }), true);
      // Category/service name alone must NEVER trigger W- mode
      assert.strictEqual(
        resolveTagServiceCode({
          serviceType: 'WEIGHT_BASED',
          serviceName: 'Starching',
          weight: null,
        }),
        'ST',
      );
    });

    it('handles missing or invalid per-weight service mappings safely without misleading codes', () => {
      assert.strictEqual(resolvePerWeightServiceCode('Unknown Service'), null);
      assert.strictEqual(resolvePerWeightServiceCode('Dry Clean'), null);
      assert.strictEqual(resolvePerWeightServiceCode(''), null);
      assert.strictEqual(resolvePerWeightServiceCode('WASH'), null);
      assert.strictEqual(resolvePerWeightServiceCode('WEIGHT_BASED'), null);

      // Missing serviceName with generic WASH / WEIGHT_BASED -> safe "W", NEVER "W-W" or "W-ST"
      assert.strictEqual(resolveTagServiceCode({ serviceType: 'WASH', weight: 3.0 }), 'W');
      assert.strictEqual(resolveTagServiceCode({ serviceType: 'WEIGHT_BASED', weight: 3.0 }), 'W');
      assert.strictEqual(resolveTagServiceCode({ weight: 3.0 }), 'W');

      // Invalid/unmapped serviceName must NOT fall back to serviceType or produce misleading code
      assert.strictEqual(
        resolveTagServiceCode({
          serviceType: 'STEAM_PRESS',
          serviceName: 'Dry Clean',
          weight: 2.5,
        }),
        'W',
      );
      assert.strictEqual(
        resolveTagServiceCode({
          serviceType: 'WASH',
          serviceName: 'Custom Mystery Service',
          weight: 2.5,
        }),
        'W',
      );
      // Absent serviceName with uniquely mapped STEAM_PRESS still safely resolves W-SI
      assert.strictEqual(
        resolveTagServiceCode({ serviceType: 'STEAM_PRESS', weight: 2.5 }),
        'W-SI',
      );
    });

    it('keeps custom per-piece shortcuts from overriding canonical per-weight W-SERVICE_CODE values', () => {
      assert.strictEqual(
        resolveTagServiceCode({
          serviceType: 'WASH',
          serviceName: 'Wash and Fold',
          weight: 3.0,
          customShortcuts: { 'Wash and Fold': 'W+F', WASH: 'XX' },
        }),
        'W-WF',
      );
    });

    it('separates PER_PIECE_TAG_SERVICES and PER_WEIGHT_TAG_SERVICES cleanly with Dry Cleaning isolated', () => {
      const pieceIds = PER_PIECE_TAG_SERVICES.map((s) => s.id);
      const weightNames = PER_WEIGHT_TAG_SERVICES.map((s) => s.name);

      assert.deepStrictEqual(pieceIds, [
        'DRY_CLEAN',
        'STEAM_PRESS',
        'SHOE_CLEAN',
        'WEIGHT_BASED',
        'WASH_IRON',
      ]);
      assert.deepStrictEqual(weightNames, [
        'Steam Iron',
        'Wash and Fold',
        'Laundry for White',
        'Premium Laundry',
        'Woolen Laundry',
      ]);
      assert.strictEqual(
        PER_WEIGHT_TAG_SERVICES.some((s) => s.name.toLowerCase().includes('dry clean')),
        false,
      );

      const resolvedWeightCodes = PER_WEIGHT_TAG_SERVICES.map((s) =>
        resolveTagServiceCode({
          serviceType: s.serviceType,
          serviceName: s.name,
          isWeightBased: true,
        }),
      );
      assert.deepStrictEqual(resolvedWeightCodes, ['W-SI', 'W-WF', 'W-LW', 'W-PL', 'W-WL']);
    });
  });

  describe('Garment Tag Order Number S-Prefix Formatting', () => {
    it('formats numeric ORD-* order IDs into shortened S-* garment tag numbers using configurable prefix', () => {
      assert.strictEqual(DEFAULT_TAG_ORDER_PREFIX, 'S');
      assert.strictEqual(formatTagOrderNumber('ORD-0006'), 'S-6');
      assert.strictEqual(formatTagOrderNumber('ORD-000012'), 'S-12');
      assert.strictEqual(formatTagOrderNumber('ORD-0125'), 'S-125');
      assert.strictEqual(formatTagOrderNumber('ORD-1000'), 'S-1000');
      assert.strictEqual(formatTagOrderNumber('ORD-0000'), 'S-0');
      assert.strictEqual(formatTagOrderNumber('  ord-0006  '), 'S-6');

      // Configurable alternate prefix without changing callers
      assert.strictEqual(formatTagOrderNumber('ORD-0006', 'GF'), 'GF-6');
      assert.strictEqual(formatTagOrderNumber('ORD-0012', 'A-'), 'A-12');
      assert.strictEqual(formatTagOrderNumber('ORD-0006', '   '), 'S-6');

      // Preserves non-standard/compound IDs and empty input cleanly
      assert.strictEqual(formatTagOrderNumber('GF-000101'), 'GF-000101');
      assert.strictEqual(formatTagOrderNumber('GF-ORD-000586'), 'GF-ORD-000586');
      assert.strictEqual(formatTagOrderNumber('ORD-T2-001'), 'ORD-T2-001');
      assert.strictEqual(formatTagOrderNumber('ORD-2026-0091'), 'ORD-2026-0091');
      assert.strictEqual(formatTagOrderNumber('S-6'), 'S-6');
      assert.strictEqual(formatTagOrderNumber(''), '');
      assert.strictEqual(formatTagOrderNumber(null), '');
    });
  });

  describe('Garment Tag Dynamic Branch Name Resolution', () => {
    it('maps authoritative storeIds to Charoli and Alephata and never hardcodes a default branch', () => {
      assert.strictEqual(resolveTagBranchName('store-kp-001', 'Charholi Branch'), 'Charoli');
      assert.strictEqual(resolveTagBranchName('store-kp-001', undefined), 'Charoli');
      assert.strictEqual(resolveTagBranchName('store-kp-002', 'Alephata Branch'), 'Alephata');
      assert.strictEqual(resolveTagBranchName('store-kp-002', null), 'Alephata');
      assert.strictEqual(resolveTagBranchName(undefined, 'Charholi Branch'), 'Charoli');
      assert.strictEqual(resolveTagBranchName(undefined, 'Alephata Branch'), 'Alephata');
      assert.strictEqual(resolveTagBranchName('store-future-003', 'Pune Main Branch'), '');
      assert.strictEqual(resolveTagBranchName(undefined, 'Super Laundry'), '');
      assert.strictEqual(resolveTagBranchName(undefined, undefined), '');
      assert.strictEqual(resolveTagBranchName(null, null), '');
    });
  });
});
