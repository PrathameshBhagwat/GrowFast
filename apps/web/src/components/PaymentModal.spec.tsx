import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import {
  PaymentMode,
  PaymentStatus,
  OrderStatus,
  type OrderDetailDTO,
} from '@growfast/shared-types';
import { PaymentModal } from './PaymentModal';
import { ACTIVE_BRANCH_KEY } from '../services/api';

function makeOrder(): OrderDetailDTO {
  return {
    id: 'ord-pay-1',
    orderNumber: 'ORD-000101',
    storeId: 'store-kp-002',
    customerId: 'cust-1',
    customerName: 'Test Customer',
    customerPhone: '+919999900001',
    createdById: 'emp-1',
    orderDate: '2026-12-31T08:00:00.000Z',
    systemDueDate: '2027-01-02T18:00:00.000Z',
    effectiveDueDate: '2027-01-02T18:00:00.000Z',
    isExpress: false,
    status: OrderStatus.READY,
    paymentStatus: PaymentStatus.PENDING,
    subtotal: 500,
    discountAmount: 0,
    taxAmount: 0,
    totalAmount: 500,
    amountPaid: 0,
    amountDue: 500,
    effectivePaid: 0,
    refundAmount: 0,
    storeCreditAmount: 0,
    notes: null,
    items: [],
    payments: [],
    deliveryRecords: [],
    photos: [],
  } as unknown as OrderDetailDTO;
}

describe('PaymentModal (Stage 3B + 3C)', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    localStorage.setItem('growfast_token', 'test-jwt-token');
    localStorage.setItem(ACTIVE_BRANCH_KEY, 'store-kp-002');
  });

  afterEach(() => {
    global.fetch = originalFetch;
    localStorage.clear();
  });

  it('renders all 5 canonical PaymentMode options and sends mode, reference, idempotencyKey, and x-branch-id', async () => {
    let capturedBody: any = null;
    let capturedHeaders: any = null;

    global.fetch = vi.fn().mockImplementation(async (_url, init) => {
      capturedHeaders = init?.headers;
      capturedBody = JSON.parse(String(init?.body || '{}'));
      return new Response(JSON.stringify({ success: true, data: { id: 'pay-1' } }), {
        status: 201,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    const onSuccess = vi.fn();
    render(
      <PaymentModal open={true} onClose={vi.fn()} order={makeOrder()} onSuccess={onSuccess} />,
    );

    for (const label of ['Cash', 'UPI', 'Card', 'Online', 'Store Credit']) {
      expect(screen.getByRole('button', { name: label })).toBeInTheDocument();
    }

    fireEvent.change(screen.getByLabelText(/Payment Amount/i), { target: { value: '250' } });
    fireEvent.click(screen.getByRole('button', { name: 'UPI' }));
    fireEvent.change(screen.getByLabelText(/Reference/i), { target: { value: 'UTR-123456' } });
    fireEvent.click(screen.getByRole('button', { name: 'Record Payment' }));

    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));

    expect(capturedBody.orderId).toBe('ord-pay-1');
    expect(capturedBody.amount).toBe(250);
    expect(capturedBody.mode).toBe(PaymentMode.UPI);
    expect(capturedBody.reference).toBe('UTR-123456');
    expect(typeof capturedBody.idempotencyKey).toBe('string');
    expect(capturedBody.idempotencyKey.length).toBeGreaterThan(8);
    expect(capturedHeaders['x-branch-id']).toBe('store-kp-002');
    expect(capturedHeaders['Authorization']).toBe('Bearer test-jwt-token');
  });

  it('reuses the exact same idempotencyKey when retrying the same failed submission', async () => {
    const keys: string[] = [];
    let attempt = 0;

    global.fetch = vi.fn().mockImplementation(async (_url, init) => {
      const body = JSON.parse(String(init?.body || '{}'));
      keys.push(body.idempotencyKey);
      attempt++;
      if (attempt === 1) {
        return new Response(JSON.stringify({ message: 'Transient error' }), { status: 503 });
      }
      return new Response(JSON.stringify({ success: true, data: { id: 'pay-2' } }), {
        status: 201,
      });
    });

    const onSuccess = vi.fn();
    render(
      <PaymentModal open={true} onClose={vi.fn()} order={makeOrder()} onSuccess={onSuccess} />,
    );

    fireEvent.change(screen.getByLabelText(/Payment Amount/i), { target: { value: '100' } });
    fireEvent.click(screen.getByRole('button', { name: 'Record Payment' }));
    await waitFor(() => expect(screen.getByText('Transient error')).toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: 'Record Payment' }));
    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));

    expect(keys.length).toBe(2);
    expect(keys[0]).toBe(keys[1]);
  });
});
