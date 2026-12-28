import type {
  CancelOrderItemQuantityRequest,
  CancelOrderItemsRequest,
  CancelOrderRequest,
  CancelOrderResultDTO,
  CreateAdjustmentRequest,
  FinancialAdjustmentDTO,
  OrderCancellationDTO,
  OrderDetailDTO,
  PaymentSummaryDTO,
} from '@growfast/shared-types';
import { apiFetch } from './api';

type Envelope<T> = T | { success?: boolean; data: T };

function unwrap<T>(payload: Envelope<T>): T {
  if (payload && typeof payload === 'object' && 'data' in payload && payload.data !== undefined) {
    return payload.data;
  }
  return payload as T;
}

export async function fetchOrderDetail(orderId: string): Promise<OrderDetailDTO> {
  const res = await apiFetch<Envelope<OrderDetailDTO>>(`/orders/${orderId}`);
  return unwrap(res);
}

export type CancelOrderPayload = Omit<CancelOrderRequest, 'orderId'> & { orderId?: string };
export type CancelOrderItemsPayload = Omit<CancelOrderItemsRequest, 'orderId'> & {
  orderId?: string;
};
export type CancelOrderItemQuantityPayload = Omit<
  CancelOrderItemQuantityRequest,
  'orderId' | 'orderItemId' | 'quantity'
> & {
  orderId?: string;
  orderItemId?: string;
  cancelEntireItem?: boolean;
  quantity?: number;
  garmentIds?: string[];
};
export type CreateAdjustmentPayload = Omit<CreateAdjustmentRequest, 'orderId'> & {
  orderId?: string;
};

export async function cancelOrder(
  orderId: string,
  body: CancelOrderPayload,
): Promise<CancelOrderResultDTO> {
  const res = await apiFetch<Envelope<CancelOrderResultDTO>>(`/orders/${orderId}/cancel`, {
    method: 'POST',
    body: JSON.stringify(body),
  });
  return unwrap(res);
}

export async function cancelOrderItems(
  orderId: string,
  body: CancelOrderItemsPayload,
): Promise<CancelOrderResultDTO> {
  const res = await apiFetch<Envelope<CancelOrderResultDTO>>(`/orders/${orderId}/cancel-items`, {
    method: 'POST',
    body: JSON.stringify(body),
  });
  return unwrap(res);
}

export async function cancelOrderItemQuantity(
  orderId: string,
  itemId: string,
  body: CancelOrderItemQuantityPayload,
): Promise<CancelOrderResultDTO> {
  const res = await apiFetch<Envelope<CancelOrderResultDTO>>(
    `/orders/${orderId}/items/${itemId}/cancel`,
    {
      method: 'POST',
      body: JSON.stringify(body),
    },
  );
  return unwrap(res);
}

export async function getOrderCancellations(orderId: string): Promise<OrderCancellationDTO[]> {
  const res = await apiFetch<Envelope<OrderCancellationDTO[]>>(`/orders/${orderId}/cancellations`);
  return unwrap(res);
}

export async function getOrderPaymentSummary(orderId: string): Promise<PaymentSummaryDTO> {
  const res = await apiFetch<Envelope<PaymentSummaryDTO>>(`/orders/${orderId}/payments/summary`);
  return unwrap(res);
}

export async function getOrderAdjustments(orderId: string): Promise<FinancialAdjustmentDTO[]> {
  const res = await apiFetch<Envelope<FinancialAdjustmentDTO[]>>(`/orders/${orderId}/adjustments`);
  return unwrap(res);
}

export async function createFinancialAdjustment(
  orderId: string,
  body: CreateAdjustmentPayload,
): Promise<FinancialAdjustmentDTO> {
  const res = await apiFetch<Envelope<FinancialAdjustmentDTO>>(`/orders/${orderId}/adjustments`, {
    method: 'POST',
    body: JSON.stringify(body),
  });
  return unwrap(res);
}
