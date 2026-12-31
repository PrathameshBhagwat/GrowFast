import { Injectable, Logger } from '@nestjs/common';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { PrismaService } from '../prisma/prisma.service';
import {
  GARMENT_COLLECTION_NOTICE,
  STAIN_REMOVAL_NOTICE,
  OrderStatus,
  PaymentStatus,
} from '@growfast/shared-types';

export interface BillOrderData {
  orderNumber: string;
  orderDate: Date | string;
  effectiveDueDate?: Date | string | null;
  status?: string;
  pickupType?: string;
  isExpress?: boolean;
  expressDeliveryOption?: string | null;
  expressSurcharge?: number | null;
  expressChargeSnapshot?: number | null;
  expressSurchargePercentSnapshot?: number | null;
  customerName?: string;
  customerCode?: string | null;
  customerPhone?: string | null;
  createdByName?: string | null;
  deliveredAt?: Date | string | null;
  deliveredByName?: string | null;
  items: Array<{
    id?: string;
    garmentName: string;
    serviceType: string;
    quantity: number;
    weight?: number | null;
    unitPrice: number;
    lineTotal: number;
    itemStatus?: string;
    deliveredQuantity?: number;
    physicalGarments?: Array<{ isCancelled?: boolean; isDelivered?: boolean }>;
  }>;
  subtotal: number;
  discountAmount?: number;
  taxAmount?: number;
  totalAmount: number;
  amountPaid: number;
  refundAmount?: number;
  storeCreditAmount?: number;
  effectivePaid?: number;
  amountDue: number;
  paymentStatus: string;
  paymentMode?: string | null;
  payments?: Array<{
    id?: string;
    mode: string;
    amount: number;
    reference?: string | null;
    createdAt: Date | string;
  }>;
  adjustments?: Array<{
    id?: string;
    type: string;
    amount: number;
    reason: string;
    createdAt: Date | string;
  }>;
  storeName?: string;
  storeAddress?: string;
  storePhone?: string;
}

const DEFAULT_BRAND_TITLE = 'SUPER LAUNDRY';
const DEFAULT_BRAND_SUB = 'and DryClean Services';
const DEFAULT_STORE_FALLBACK = 'Super Laundry and DryClean';

const CHROMIUM_CANDIDATE_PATHS = [
  process.env.CHROMIUM_PATH,
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/usr/bin/google-chrome',
].filter((p): p is string => Boolean(p && p.trim()));

@Injectable()
export class BillPdfService {
  private readonly logger = new Logger(BillPdfService.name);
  private cachedLogoDataUri: string | null | undefined;

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Generate a PDF buffer for a given orderId and storeId.
   */
  async generateBillPdf(orderId: string, storeId?: string): Promise<Buffer> {
    const orderData = await this.fetchOrderData(orderId, storeId);
    if (!orderData) {
      throw new Error(`Order ${orderId} not found`);
    }
    return this.renderPdfFromOrderData(orderData);
  }

  /**
   * Fetch complete authoritative order details needed for the bill from the database.
   * Mirrors the data consumed by apps/web/src/components/OrderReceipt.tsx without
   * recalculating any pricing, discount, tax, payment, balance, or total values.
   */
  async fetchOrderData(orderId: string, storeId?: string): Promise<BillOrderData | null> {
    const where: any = { id: orderId };
    if (storeId) where.storeId = storeId;

    const order = await this.prisma.order.findUnique({
      where,
      include: {
        customer: true,
        createdBy: true,
        deliveredBy: true,
        store: true,
        payments: {
          orderBy: { createdAt: 'desc' },
        },
        adjustments: {
          orderBy: { createdAt: 'desc' },
        },
        items: {
          include: {
            garmentCatalog: true,
            serviceType: true,
            physicalGarments: true,
          },
        },
      },
    });

    if (!order) return null;

    const paymentModes =
      order.payments && order.payments.length > 0
        ? Array.from(new Set(order.payments.map((p) => p.mode))).join(', ')
        : null;

    const completedAdjustments = ((order as any).adjustments || []).filter(
      (a: any) => !a.status || a.status === 'COMPLETED',
    );
    const refundAmount = Number(
      completedAdjustments
        .filter((a: any) => a.type === 'REFUND')
        .reduce((sum: number, a: any) => sum + Number(a.amount || 0), 0)
        .toFixed(2),
    );
    const storeCreditAmount = Number(
      completedAdjustments
        .filter((a: any) => a.type === 'STORE_CREDIT')
        .reduce((sum: number, a: any) => sum + Number(a.amount || 0), 0)
        .toFixed(2),
    );
    const effectivePaid = Number((order.amountPaid - refundAmount - storeCreditAmount).toFixed(2));

    return {
      orderNumber: order.orderNumber,
      orderDate: order.orderDate,
      effectiveDueDate: order.effectiveDueDate || order.systemDueDate,
      status: order.status,
      pickupType: order.pickupType,
      isExpress: order.isExpress,
      expressDeliveryOption: order.expressDeliveryOption,
      expressSurcharge: order.expressSurcharge,
      expressChargeSnapshot: (order as any).expressChargeSnapshot ?? null,
      expressSurchargePercentSnapshot: (order as any).expressSurchargePercentSnapshot ?? null,
      customerName: order.customer?.name || 'Customer',
      customerCode: order.customer?.customerCode || null,
      customerPhone: order.customer?.phone || null,
      createdByName: order.createdBy?.name || 'Staff',
      deliveredAt: order.deliveredAt || null,
      deliveredByName: order.deliveredBy?.name || null,
      items: order.items.map((i) => ({
        id: i.id,
        garmentName: i.garmentCatalog?.name || 'Garment',
        serviceType: i.serviceType?.name || 'Standard',
        quantity: i.quantity,
        weight: i.weight,
        unitPrice: i.unitPrice,
        lineTotal: i.lineTotal,
        itemStatus: i.itemStatus,
        deliveredQuantity: i.deliveredQuantity,
        physicalGarments: i.physicalGarments.map((pg) => ({
          isCancelled: pg.isCancelled,
          isDelivered: pg.isDelivered,
        })),
      })),
      subtotal: order.subtotal,
      discountAmount: order.discountAmount,
      taxAmount: order.taxAmount,
      totalAmount: order.totalAmount,
      amountPaid: order.amountPaid,
      refundAmount,
      storeCreditAmount,
      effectivePaid,
      amountDue: order.amountDue,
      paymentStatus: order.paymentStatus,
      paymentMode: paymentModes,
      payments: (order.payments || []).map((p) => ({
        id: p.id,
        mode: p.mode,
        amount: p.amount,
        reference: p.reference,
        createdAt: p.createdAt,
      })),
      adjustments: completedAdjustments.map((a: any) => ({
        id: a.id,
        type: a.type,
        amount: a.amount,
        reason: a.reason,
        createdAt: a.createdAt,
      })),
      storeName: order.store?.name || DEFAULT_STORE_FALLBACK,
      storeAddress: order.store?.address || '',
      storePhone: order.store?.phone || '',
    };
  }

  /**
   * Load the bundled Super Laundry PNG logo as an inline base64 data URI.
   * Works completely offline with zero public URL dependencies.
   */
  private getLogoDataUri(): string | null {
    if (this.cachedLogoDataUri !== undefined) {
      return this.cachedLogoDataUri;
    }

    const candidates = [
      path.join(__dirname, 'assets', 'super-laundry-logo.png'),
      path.join(process.cwd(), 'src', 'notification', 'assets', 'super-laundry-logo.png'),
      path.join(process.cwd(), 'dist', 'notification', 'assets', 'super-laundry-logo.png'),
    ];

    for (const candidate of candidates) {
      try {
        if (fs.existsSync(candidate)) {
          const buf = fs.readFileSync(candidate);
          this.cachedLogoDataUri = `data:image/png;base64,${buf.toString('base64')}`;
          return this.cachedLogoDataUri;
        }
      } catch {
        // Try next candidate
      }
    }

    this.cachedLogoDataUri = null;
    return null;
  }

  /**
   * Render an HTML A4 bill matching the exact structure, sections, branding, and
   * typography of apps/web/src/components/OrderReceipt.tsx (standard A4 layout).
   */
  generateBillHtml(order: BillOrderData): string {
    const formatCurrency = (val: number | undefined) => `₹${(val || 0).toFixed(2)}`;

    const formatDate = (isoString?: Date | string | null) => {
      if (!isoString) return '—';
      try {
        const d = typeof isoString === 'string' ? new Date(isoString) : isoString;
        return d.toLocaleString('en-IN', {
          day: '2-digit',
          month: 'short',
          year: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
        });
      } catch {
        return String(isoString);
      }
    };

    const formatExpressPriority = () => {
      if (order.expressDeliveryOption === 'SAME_DAY') {
        if (order.expressSurchargePercentSnapshot != null) {
          return `SAME-DAY EXPRESS (+${order.expressSurchargePercentSnapshot}%)`;
        }
        return order.expressChargeSnapshot != null ? 'SAME-DAY EXPRESS' : 'SAME-DAY EXPRESS (2×)';
      }
      if (order.expressDeliveryOption === 'NEXT_DAY_EVENING') {
        if (order.expressSurchargePercentSnapshot != null) {
          return `NEXT-DAY EXPRESS (+${order.expressSurchargePercentSnapshot}%)`;
        }
        return order.expressChargeSnapshot != null ? 'NEXT-DAY EXPRESS' : 'NEXT-DAY EXPRESS (1.5×)';
      }
      return 'EXPRESS DELIVERY';
    };

    const formatExpressLabel = () => {
      if (order.expressDeliveryOption === 'SAME_DAY') {
        if (order.expressSurchargePercentSnapshot != null) {
          return `(Same-Day +${order.expressSurchargePercentSnapshot}%)`;
        }
        return order.expressChargeSnapshot != null ? '(Same-Day)' : '(Same-Day 2×)';
      }
      if (order.expressDeliveryOption === 'NEXT_DAY_EVENING') {
        if (order.expressSurchargePercentSnapshot != null) {
          return `(Next-Day +${order.expressSurchargePercentSnapshot}%)`;
        }
        return order.expressChargeSnapshot != null ? '(Next-Day)' : '(Tomorrow 1.5×)';
      }
      return '';
    };

    // Match OrderReceipt.tsx active vs delivered piece computation
    let totalActivePieces = 0;
    let totalDeliveredPieces = 0;
    for (const item of order.items) {
      if (item.itemStatus === 'CANCELLED') continue;
      if (item.physicalGarments && item.physicalGarments.length > 0) {
        const activeGarments = item.physicalGarments.filter((g) => !g.isCancelled);
        totalActivePieces += activeGarments.length;
        totalDeliveredPieces += activeGarments.filter((g) => g.isDelivered).length;
      } else {
        totalActivePieces += item.quantity;
        totalDeliveredPieces += item.deliveredQuantity || 0;
      }
    }

    const remainingPieces = Math.max(0, totalActivePieces - totalDeliveredPieces);
    const isCompletelyDelivered =
      order.status === OrderStatus.DELIVERED ||
      (totalActivePieces > 0 && remainingPieces === 0 && order.amountDue === 0);
    const isPartialHandover = totalDeliveredPieces > 0 && !isCompletelyDelivered;

    const refundAmount = order.refundAmount || 0;
    const storeCreditAmount = order.storeCreditAmount || 0;
    const effectivePaid =
      order.effectivePaid !== undefined
        ? order.effectivePaid
        : order.amountPaid - refundAmount - storeCreditAmount;

    const logoDataUri = this.getLogoDataUri();
    const logoHtml = logoDataUri
      ? `<img src="${logoDataUri}" alt="Super Laundry and DryClean" class="brand-logo" />`
      : '';

    const itemsHtml = order.items
      .map((item) => {
        const isCancelled = item.itemStatus === 'CANCELLED';
        const cancelledCount = item.physicalGarments?.filter((g) => g.isCancelled).length || 0;
        const deliveredQty = item.deliveredQuantity || 0;
        const weightRow =
          item.weight != null && item.weight > 0
            ? `<div style="font-size: 11px; color: #4338ca; font-weight: 500;">Weight: ${item.weight} kg @ ₹${item.unitPrice}/kg</div>`
            : '';

        let statusTags = '';
        if (isCancelled) {
          statusTags = `<span style="font-size: 10px; font-weight: 700; color: #dc2626; text-transform: uppercase;">(Cancelled)</span>`;
        } else {
          const tags: string[] = [];
          if (deliveredQty > 0) {
            tags.push(
              `<span style="font-size: 10px; font-weight: 500; color: #15803d;">(${deliveredQty} of ${item.quantity} delivered)</span>`,
            );
          }
          if (cancelledCount > 0) {
            tags.push(
              `<span style="font-size: 10px; font-weight: 500; color: #dc2626;">(${cancelledCount} cancelled)</span>`,
            );
          }
          if (tags.length > 0) {
            statusTags = `<div style="margin-top: 2px; display: flex; gap: 6px; flex-wrap: wrap;">${tags.join('')}</div>`;
          }
        }

        return `
          <tr style="${isCancelled ? 'opacity: 0.5; text-decoration: line-through;' : ''}">
            <td style="padding: 8px 6px; border-bottom: 1px solid #f1f5f9;">
              <div style="font-weight: 600; color: #111827;">${this.escapeHtml(item.garmentName)}</div>
              <div style="font-size: 11px; color: #6b7280;">${this.escapeHtml(item.serviceType)}</div>
              ${weightRow}
              ${statusTags}
            </td>
            <td style="padding: 8px 6px; text-align: center; border-bottom: 1px solid #f1f5f9; font-weight: 500; color: #1f2937;">
              ${item.weight != null && item.weight > 0 ? `${item.weight} kg` : item.quantity}
            </td>
            <td style="padding: 8px 6px; text-align: right; border-bottom: 1px solid #f1f5f9; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; color: #4b5563;">
              ${formatCurrency(item.unitPrice)}${item.weight != null && item.weight > 0 ? '/kg' : ''}
            </td>
            <td style="padding: 8px 6px; text-align: right; border-bottom: 1px solid #f1f5f9; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-weight: 600; color: #111827;">
              ${formatCurrency(item.lineTotal)}
            </td>
          </tr>
        `;
      })
      .join('');

    const expressRow =
      (order.expressSurcharge ?? 0) > 0
        ? `
        <div class="fin-row" style="color: #c2410c; font-weight: 500;">
          <span>Express Surcharge ${formatExpressLabel()}</span>
          <span class="mono">+${formatCurrency(order.expressSurcharge ?? 0)}</span>
        </div>`
        : '';

    const discountRow =
      (order.discountAmount ?? 0) > 0
        ? `
        <div class="fin-row" style="color: #15803d; font-weight: 500;">
          <span>Discount</span>
          <span class="mono">-${formatCurrency(order.discountAmount)}</span>
        </div>`
        : '';

    const taxRow =
      (order.taxAmount ?? 0) > 0
        ? `
        <div class="fin-row" style="color: #4b5563;">
          <span>Tax (GST)</span>
          <span class="mono">+${formatCurrency(order.taxAmount)}</span>
        </div>`
        : '';

    const paymentsHtml =
      order.payments && order.payments.length > 0
        ? `
        <div class="section-block">
          <div class="section-label">Payment Transactions</div>
          ${order.payments
            .map(
              (pay) => `
            <div class="tx-row">
              <span><strong>${this.escapeHtml(pay.mode)}</strong>${pay.reference ? ` (${this.escapeHtml(pay.reference)})` : ''} • ${formatDate(pay.createdAt)}</span>
              <span class="mono" style="font-weight: 700; color: #15803d;">${formatCurrency(pay.amount)}</span>
            </div>`,
            )
            .join('')}
        </div>`
        : '';

    const adjustmentsHtml =
      order.adjustments && order.adjustments.length > 0
        ? `
        <div class="section-block">
          <div class="section-label">Adjustments &amp; Refunds</div>
          ${order.adjustments
            .map(
              (adj) => `
            <div class="tx-row">
              <span><strong>${this.escapeHtml(adj.type)}</strong> • ${this.escapeHtml(adj.reason)} (${formatDate(adj.createdAt)})</span>
              <span class="mono" style="font-weight: 700; color: #dc2626;">-${formatCurrency(adj.amount)}</span>
            </div>`,
            )
            .join('')}
        </div>`
        : '';

    const handoverHtml = isCompletelyDelivered
      ? `
        <div class="handover-box handover-done">
          <div style="font-weight: 700; font-size: 12px;">✓ ORDER COMPLETELY DELIVERED</div>
          ${order.deliveredAt ? `<div style="font-size: 11px;">Delivered on: ${formatDate(order.deliveredAt)}</div>` : ''}
          ${order.deliveredByName ? `<div style="font-size: 11px;">Delivered by: ${this.escapeHtml(order.deliveredByName)}</div>` : ''}
        </div>`
      : isPartialHandover
        ? `
        <div class="handover-box handover-partial">
          <div style="font-weight: 700; font-size: 12px;">PARTIAL HANDOVER IN PROGRESS</div>
          <div style="font-size: 11px;">${totalDeliveredPieces} of ${totalActivePieces} pieces collected.</div>
          <div style="font-size: 11px; font-weight: 500;">${remainingPieces} piece(s) remaining for collection.</div>
          <div style="font-size: 10px; font-style: italic; color: #2563eb;">Please retain this receipt for remaining pieces collection.</div>
        </div>`
        : `
        <div style="font-size: 12px; color: #4b5563;">
          <div>Status: <strong style="color: #1f2937;">${this.escapeHtml(order.status || 'RECEIVED')}</strong></div>
          <div style="font-size: 11px; color: #6b7280; margin-top: 2px;">Total Pieces: ${totalActivePieces} | Target Delivery: ${formatDate(order.effectiveDueDate)}</div>
        </div>`;

    const statusBadgeColor =
      order.paymentStatus === PaymentStatus.PAID
        ? 'background: #dcfce7; color: #166534;'
        : order.paymentStatus === PaymentStatus.PARTIAL
          ? 'background: #fef9c3; color: #854d0e;'
          : order.paymentStatus === PaymentStatus.REFUNDED
            ? 'background: #f3e8ff; color: #6b21a8;'
            : 'background: #fee2e2; color: #991b1b;';

    const printedOn = new Date().toLocaleString('en-IN');

    return `
      <!DOCTYPE html>
      <html>
      <head>
        <meta charset="utf-8">
        <title>Invoice #${this.escapeHtml(order.orderNumber)}</title>
        <style>
          @page {
            size: A4;
            margin: 12mm 15mm;
          }
          * {
            box-sizing: border-box;
          }
          body {
            font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
            color: #111827;
            background: #ffffff;
            font-size: 13px;
            line-height: 1.4;
            margin: 0;
            padding: 0;
          }
          .mono {
            font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
          }
          .receipt-card {
            max-width: 672px;
            margin: 0 auto;
            padding: 28px 32px;
            background: #ffffff;
            border: 1px solid #e5e7eb;
            border-radius: 8px;
          }
          .header {
            text-align: center;
            border-bottom: 1px solid #d1d5db;
            padding-bottom: 16px;
          }
          .brand-logo {
            width: 56px;
            height: 56px;
            object-fit: contain;
            margin: 0 auto 6px auto;
            display: block;
          }
          .brand-title {
            font-size: 26px;
            font-weight: 900;
            letter-spacing: 1.5px;
            text-transform: uppercase;
            color: #111827;
            margin: 0 0 2px 0;
          }
          .brand-sub {
            font-size: 13px;
            color: #4b5563;
            font-weight: 500;
            margin: 0;
          }
          .store-name {
            font-size: 14px;
            font-weight: 600;
            color: #1f2937;
            margin-top: 6px;
          }
          .store-contact {
            font-size: 12px;
            color: #6b7280;
          }
          .meta-grid {
            display: flex;
            justify-content: space-between;
            gap: 24px;
            border-bottom: 1px solid #e5e7eb;
            padding: 16px 0;
          }
          .meta-col {
            width: 50%;
          }
          .meta-row {
            display: flex;
            justify-content: space-between;
            align-items: baseline;
            gap: 8px;
            margin-bottom: 5px;
            font-size: 12px;
          }
          .meta-label {
            color: #6b7280;
          }
          .meta-val {
            font-weight: 500;
            color: #111827;
            text-align: right;
          }
          .items-section {
            padding: 16px 0;
            border-bottom: 1px solid #e5e7eb;
          }
          .section-label {
            font-size: 11px;
            font-weight: 700;
            text-transform: uppercase;
            letter-spacing: 0.5px;
            color: #374151;
            margin-bottom: 8px;
          }
          table {
            width: 100%;
            border-collapse: collapse;
            table-layout: fixed;
          }
          th {
            text-align: left;
            padding: 6px;
            border-bottom: 1px solid #e5e7eb;
            font-size: 11px;
            text-transform: uppercase;
            color: #6b7280;
            font-weight: 600;
          }
          .financial-summary {
            display: flex;
            justify-content: flex-end;
            padding: 16px 0;
            border-bottom: 1px solid #e5e7eb;
          }
          .financial-box {
            width: 300px;
          }
          .fin-row {
            display: flex;
            justify-content: space-between;
            margin-bottom: 5px;
            font-size: 12px;
            color: #4b5563;
          }
          .total-row {
            display: flex;
            justify-content: space-between;
            border-top: 1px solid #e5e7eb;
            padding-top: 8px;
            margin-top: 8px;
            font-size: 14px;
            font-weight: 700;
            color: #111827;
          }
          .due-row {
            display: flex;
            justify-content: space-between;
            border-top: 1px solid #e5e7eb;
            padding-top: 6px;
            margin-top: 6px;
            font-size: 14px;
            font-weight: 900;
            color: ${order.amountDue > 0 ? '#dc2626' : '#15803d'};
          }
          .badge {
            display: inline-block;
            padding: 2px 8px;
            border-radius: 4px;
            font-size: 11px;
            font-weight: 700;
            text-transform: uppercase;
          }
          .section-block {
            padding: 12px 0;
            border-bottom: 1px solid #e5e7eb;
            font-size: 12px;
          }
          .tx-row {
            display: flex;
            justify-content: space-between;
            gap: 12px;
            margin-bottom: 4px;
            color: #374151;
          }
          .handover-box {
            border-radius: 6px;
            padding: 10px 12px;
          }
          .handover-done {
            background: #f0fdf4;
            border: 1px solid #bbf7d0;
            color: #14532d;
          }
          .handover-partial {
            background: #eff6ff;
            border: 1px solid #bfdbfe;
            color: #1e3a8a;
          }
          .notices {
            background: #f9fafb;
            border: 1px solid #e5e7eb;
            border-radius: 6px;
            padding: 12px 14px;
            margin-top: 16px;
            font-size: 11px;
            color: #374151;
            line-height: 1.45;
          }
          .footer {
            text-align: center;
            margin-top: 16px;
            padding-top: 12px;
            font-size: 12px;
            color: #6b7280;
          }
        </style>
      </head>
      <body>
        <div class="receipt-card">
          <div class="header">
            ${logoHtml}
            <h1 class="brand-title">${DEFAULT_BRAND_TITLE}</h1>
            <p class="brand-sub">${DEFAULT_BRAND_SUB}</p>
            ${order.storeName ? `<div class="store-name">${this.escapeHtml(order.storeName)}</div>` : ''}
            ${order.storeAddress ? `<div class="store-contact">${this.escapeHtml(order.storeAddress)}</div>` : ''}
            ${order.storePhone ? `<div class="store-contact">Ph: ${this.escapeHtml(order.storePhone)}</div>` : ''}
          </div>

          <div class="meta-grid">
            <div class="meta-col">
              <div class="meta-row">
                <span class="meta-label" style="text-transform: uppercase; font-weight: 500;">Order Number</span>
                <span class="meta-val mono" style="font-size: 16px; font-weight: 700;">#${this.escapeHtml(order.orderNumber)}</span>
              </div>
              <div class="meta-row">
                <span class="meta-label">Date &amp; Time:</span>
                <span class="meta-val">${formatDate(order.orderDate)}</span>
              </div>
              <div class="meta-row">
                <span class="meta-label">Due Date:</span>
                <span class="meta-val">${formatDate(order.effectiveDueDate)}</span>
              </div>
              <div class="meta-row">
                <span class="meta-label">Pickup Type:</span>
                <span class="meta-val">${order.pickupType === 'STORE_PICKUP' ? 'Store Counter' : 'Home Delivery'}</span>
              </div>
              ${
                order.isExpress
                  ? `<div class="meta-row" style="color: #dc2626; font-weight: 700;">
                      <span>Priority:</span>
                      <span style="text-align: right;">${formatExpressPriority()}</span>
                    </div>`
                  : ''
              }
            </div>

            <div class="meta-col">
              <div class="meta-row">
                <span class="meta-label">Customer:</span>
                <span class="meta-val" style="font-weight: 600;">${this.escapeHtml(order.customerName || 'Customer')}</span>
              </div>
              ${
                order.customerCode
                  ? `<div class="meta-row">
                      <span class="meta-label">Customer ID:</span>
                      <span class="meta-val mono">${this.escapeHtml(order.customerCode)}</span>
                    </div>`
                  : ''
              }
              ${
                order.customerPhone
                  ? `<div class="meta-row">
                      <span class="meta-label">Phone:</span>
                      <span class="meta-val">${this.escapeHtml(order.customerPhone)}</span>
                    </div>`
                  : ''
              }
              <div class="meta-row">
                <span class="meta-label">Created By:</span>
                <span class="meta-val">${this.escapeHtml(order.createdByName || 'Staff')}</span>
              </div>
              ${
                order.deliveredByName
                  ? `<div class="meta-row">
                      <span class="meta-label">Delivered By:</span>
                      <span class="meta-val">${this.escapeHtml(order.deliveredByName)}</span>
                    </div>`
                  : ''
              }
            </div>
          </div>

          <div class="items-section">
            <div class="section-label">
              Order Items (${totalActivePieces} ${totalActivePieces === 1 ? 'Piece' : 'Pieces'})
            </div>
            <table>
              <thead>
                <tr>
                  <th style="width: 50%;">Item / Service</th>
                  <th style="width: 12%; text-align: center;">Qty</th>
                  <th style="width: 18%; text-align: right;">Rate</th>
                  <th style="width: 20%; text-align: right;">Total</th>
                </tr>
              </thead>
              <tbody>
                ${itemsHtml}
              </tbody>
            </table>
          </div>

          <div class="financial-summary">
            <div class="financial-box">
              <div class="fin-row">
                <span>Subtotal</span>
                <span class="mono">${formatCurrency(order.subtotal)}</span>
              </div>
              ${discountRow}
              ${expressRow}
              ${taxRow}
              <div class="total-row">
                <span>Total Amount</span>
                <span class="mono">${formatCurrency(order.totalAmount)}</span>
              </div>
              <div class="fin-row" style="margin-top: 4px;">
                <span>Amount Paid</span>
                <span class="mono">${formatCurrency(order.amountPaid)}</span>
              </div>
              ${
                refundAmount > 0
                  ? `<div class="fin-row" style="color: #dc2626; font-weight: 500;"><span>Refunded</span><span class="mono">-${formatCurrency(refundAmount)}</span></div>`
                  : ''
              }
              ${
                storeCreditAmount > 0
                  ? `<div class="fin-row" style="color: #7c3aed; font-weight: 500;"><span>Store Credit Issued</span><span class="mono">-${formatCurrency(storeCreditAmount)}</span></div>`
                  : ''
              }
              ${
                refundAmount > 0 || storeCreditAmount > 0
                  ? `<div class="fin-row" style="font-weight: 600; color: #1f2937;"><span>Effective Paid</span><span class="mono">${formatCurrency(effectivePaid)}</span></div>`
                  : ''
              }
              <div class="due-row">
                <span>Balance Due</span>
                <span class="mono">${formatCurrency(order.amountDue)}</span>
              </div>
              <div style="display: flex; justify-content: space-between; align-items: center; margin-top: 8px; font-size: 12px;">
                <span style="color: #6b7280; font-weight: 500;">Payment Status:</span>
                <span class="badge" style="${statusBadgeColor}">${this.escapeHtml(order.paymentStatus)}</span>
              </div>
            </div>
          </div>

          ${paymentsHtml}
          ${adjustmentsHtml}

          <div class="section-block">
            <div class="section-label">Handover Status</div>
            ${handoverHtml}
          </div>

          <div class="notices">
            <div style="margin-bottom: 6px;">
              <strong>Garment collection notice:</strong> ${this.escapeHtml(GARMENT_COLLECTION_NOTICE)}
            </div>
            <div>
              <strong>Stain removal notice:</strong> ${this.escapeHtml(STAIN_REMOVAL_NOTICE)}
            </div>
          </div>

          <div class="footer">
            <div style="font-weight: 700; color: #1f293b; margin-bottom: 3px;">Thank you for choosing Super Laundry and DryClean!</div>
            <div style="font-size: 11px;">Please present this receipt at the counter when collecting your garments.</div>
            <div class="mono" style="font-size: 10px; color: #9ca3af; margin-top: 4px;">Printed on ${this.escapeHtml(printedOn)}</div>
          </div>
        </div>
      </body>
      </html>
    `;
  }

  private resolveChromiumExecutable(): string | undefined {
    for (const candidate of CHROMIUM_CANDIDATE_PATHS) {
      if (fs.existsSync(candidate)) {
        return candidate;
      }
    }
    return undefined;
  }

  /**
   * Render the styled HTML bill to a PDF buffer using Playwright Chromium.
   *
   * When WHATSAPP_PROVIDER === 'meta', never silently fall back to the simplified
   * plain-text receipt so customers never receive a mismatched invoice.
   */
  async renderPdfFromOrderData(orderData: BillOrderData): Promise<Buffer> {
    const html = this.generateBillHtml(orderData);
    let browser: any;

    try {
      // Dynamic import of direct backend dependency (no browser download required when CHROMIUM_PATH is set)
      const { chromium } = await import('playwright-core');
      const executablePath = this.resolveChromiumExecutable();
      browser = await chromium.launch({
        ...(executablePath ? { executablePath } : {}),
        args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
      });
      const page = await browser.newPage();
      await page.setContent(html, { waitUntil: 'load' });
      const pdfBuffer = await page.pdf({
        format: 'A4',
        margin: { top: '10mm', right: '10mm', bottom: '10mm', left: '10mm' },
        printBackground: true,
      });
      return Buffer.from(pdfBuffer);
    } catch (err: any) {
      const requireStyledPdf = (process.env.WHATSAPP_PROVIDER || '').trim() === 'meta';
      if (requireStyledPdf) {
        this.logger.error(
          `Styled PDF generation failed while WHATSAPP_PROVIDER=meta (${err.message}). Refusing to send mismatched fallback receipt.`,
        );
        throw new Error(
          `Invoice PDF rendering unavailable (Chromium required for OrderReceipt parity): ${err.message}`,
        );
      }

      this.logger.warn(
        `Playwright PDF generation unavailable (${err.message}). Using compliant fallback PDF generator.`,
      );
      return this.generateFallbackPdf(orderData);
    } finally {
      if (browser) {
        await browser.close().catch(() => {});
      }
    }
  }

  /**
   * Compliant minimal fallback PDF generator for non-Meta dev/test environments only.
   */
  private generateFallbackPdf(order: BillOrderData): Buffer {
    const escapePdf = (text: string) =>
      text.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');

    const lines: string[] = [
      'SUPER LAUNDRY AND DRYCLEAN',
      `Store: ${order.storeName || DEFAULT_STORE_FALLBACK}`,
      `Order Number: #${order.orderNumber}`,
      `Customer: ${order.customerName || 'Customer'} (Ph: ${order.customerPhone || 'N/A'})`,
      `Date: ${new Date(order.orderDate).toLocaleDateString('en-IN')}`,
      `Due Date: ${order.effectiveDueDate ? new Date(order.effectiveDueDate).toLocaleDateString('en-IN') : 'N/A'}`,
      '------------------------------------------------------------',
      'ITEMS:',
    ];

    for (const item of order.items) {
      lines.push(
        `• ${item.quantity}x ${item.garmentName} (${item.serviceType}) - Rs. ${item.lineTotal.toFixed(2)}`,
      );
    }

    lines.push('------------------------------------------------------------');
    lines.push(`Subtotal: Rs. ${order.subtotal.toFixed(2)}`);
    if ((order.discountAmount ?? 0) > 0) {
      lines.push(`Discount: -Rs. ${(order.discountAmount ?? 0).toFixed(2)}`);
    }
    if ((order.expressSurcharge ?? 0) > 0) {
      lines.push(`Express Surcharge: +Rs. ${(order.expressSurcharge ?? 0).toFixed(2)}`);
    }
    if ((order.taxAmount ?? 0) > 0) {
      lines.push(`GST: +Rs. ${(order.taxAmount ?? 0).toFixed(2)}`);
    }
    lines.push(`TOTAL AMOUNT: Rs. ${order.totalAmount.toFixed(2)}`);
    lines.push(`AMOUNT PAID: Rs. ${order.amountPaid.toFixed(2)}`);
    lines.push(`BALANCE DUE: Rs. ${order.amountDue.toFixed(2)}`);
    lines.push(`Payment Status: ${order.paymentStatus}`);
    lines.push('------------------------------------------------------------');
    lines.push('Thank you for choosing Super Laundry and DryClean!');

    let stream = 'BT /F1 10 Tf 50 780 Td 14 TL\n';
    for (const line of lines) {
      stream += `(${escapePdf(line)}) '\n`;
    }
    stream += 'ET';

    const streamLength = Buffer.byteLength(stream);

    const pdfContent = `%PDF-1.4
1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj
2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj
3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj
4 0 obj << /Length ${streamLength} >>
stream
${stream}
endstream
endobj
5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj
xref
0 6
0000000000 65535 f 
0000000009 00000 n 
0000000058 00000 n 
0000000115 00000 n 
0000000244 00000 n 
0000000305 00000 n 
trailer << /Size 6 /Root 1 0 R >>
startxref
385
%%EOF`;

    return Buffer.from(pdfContent, 'utf-8');
  }

  private escapeHtml(str: string): string {
    return (str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }
}
