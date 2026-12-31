import React, { useState, useEffect, useRef } from 'react';
import { Modal, Button, Card } from '@growfast/ui';
import { OrderDetailDTO, PaymentMode } from '@growfast/shared-types';
import { CheckCircle2, Printer } from 'lucide-react';
import { getBranchHeaders } from '../services/api';

const PAYMENT_MODE_OPTIONS: { value: PaymentMode; label: string }[] = [
  { value: PaymentMode.CASH, label: 'Cash' },
  { value: PaymentMode.UPI, label: 'UPI' },
  { value: PaymentMode.CARD, label: 'Card' },
  { value: PaymentMode.ONLINE, label: 'Online' },
  { value: PaymentMode.STORE_CREDIT, label: 'Store Credit' },
];

function generateIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `web-pay-${crypto.randomUUID()}`;
  }
  return `web-pay-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

interface PaymentModalProps {
  open: boolean;
  onClose: () => void;
  order: OrderDetailDTO;
  onSuccess: () => Promise<void> | void;
  onOpenReceipt?: () => void;
  onOpenReceiptAndPrint?: () => void;
}

const API_URL = import.meta.env.VITE_API_URL || '/api';

export function PaymentModal({
  open,
  onClose,
  order,
  onSuccess,
  onOpenReceipt,
  onOpenReceiptAndPrint,
}: PaymentModalProps) {
  const [amount, setAmount] = useState<string>('');
  const [mode, setMode] = useState<PaymentMode>(PaymentMode.CASH);
  const [reference, setReference] = useState<string>('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [paymentSuccess, setPaymentSuccess] = useState<{
    amountReceived: number;
    mode: PaymentMode;
  } | null>(null);
  const idempotencyKeyRef = useRef<string>(generateIdempotencyKey());

  useEffect(() => {
    if (open) {
      setPaymentSuccess(null);
      setAmount('');
      setMode(PaymentMode.CASH);
      setReference('');
      setError(null);
      idempotencyKeyRef.current = generateIdempotencyKey();
    }
  }, [open, order.id]);

  // Rotate idempotency key only when the user edits payment parameters so retries reuse the same key
  const rotateKey = () => {
    idempotencyKeyRef.current = generateIdempotencyKey();
  };

  const numAmount = Math.round((parseFloat(amount) || 0) * 100) / 100;
  const remainingAfterPayment = Math.max(0, Math.round((order.amountDue - numAmount) * 100) / 100);
  const totalPaidAfter = Math.round((order.amountPaid + numAmount) * 100) / 100;
  const newStatus = remainingAfterPayment === 0 ? 'PAID' : 'PARTIAL';

  const handleClose = () => {
    if (loading) return;
    setPaymentSuccess(null);
    setAmount('');
    setMode(PaymentMode.CASH);
    setReference('');
    setError(null);
    onClose();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading) return; // Prevent duplicate submissions

    if (numAmount <= 0) {
      setError('Amount must be greater than zero.');
      return;
    }
    if (numAmount > order.amountDue) {
      setError('Amount cannot exceed current balance.');
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const payload: Record<string, unknown> = {
        orderId: order.id,
        amount: numAmount,
        mode,
        idempotencyKey: idempotencyKeyRef.current,
      };
      if (mode !== PaymentMode.CASH && reference.trim()) {
        payload.reference = reference.trim();
      }

      const res = await fetch(`${API_URL}/payments`, {
        method: 'POST',
        headers: getBranchHeaders(),
        body: JSON.stringify(payload),
      });

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.message || 'Payment failed');
      }

      // 1. Backend confirmed payment
      // 2. Refresh authoritative order state from backend
      await onSuccess();

      // 3. Switch to post-payment success screen
      setPaymentSuccess({
        amountReceived: numAmount,
        mode,
      });
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  // ─── Post-Payment Success State ─────────────────────────────────────────────
  if (paymentSuccess) {
    const isFullyPaid = order.amountDue === 0;

    return (
      <Modal open={open} onClose={handleClose} title="Payment Successful">
        <div className="py-3 text-center space-y-4">
          <div className="w-12 h-12 bg-green-100 text-green-600 rounded-full flex items-center justify-center mx-auto shadow-xs">
            <CheckCircle2 size={32} />
          </div>

          <div>
            <h3 className="text-xl font-bold text-gray-900">Payment Confirmed</h3>
            {isFullyPaid ? (
              <div className="mt-2 space-y-1">
                <p className="text-base font-semibold text-green-700 dark:text-green-400 font-mono">
                  ₹{paymentSuccess.amountReceived.toFixed(2)} received
                </p>
                <span className="inline-block px-2.5 py-0.5 rounded-full text-xs font-bold bg-green-100 dark:bg-emerald-950/60 text-green-800 dark:text-emerald-300 border border-green-200 dark:border-emerald-800">
                  Order Fully Paid
                </span>
              </div>
            ) : (
              <div className="mt-3 space-y-1.5 bg-gray-50 dark:bg-slate-900/60 border border-gray-200 dark:border-slate-800 rounded-lg p-3 max-w-xs mx-auto text-left text-xs sm:text-sm">
                <div className="flex justify-between">
                  <span className="text-gray-600 dark:text-slate-400 font-medium">Paid:</span>
                  <span className="font-bold text-gray-900 dark:text-white font-mono">
                    ₹{paymentSuccess.amountReceived.toFixed(2)}
                  </span>
                </div>
                <div className="flex justify-between text-amber-700 dark:text-amber-400">
                  <span className="font-medium">Remaining:</span>
                  <span className="font-bold font-mono">₹{order.amountDue.toFixed(2)}</span>
                </div>
                <div className="pt-1.5 border-t border-gray-200 dark:border-slate-800 flex justify-between text-xs">
                  <span className="text-gray-500 dark:text-slate-400 font-medium">Status:</span>
                  <span className="font-bold text-yellow-800 dark:text-yellow-300 bg-yellow-100 dark:bg-yellow-950/60 border border-yellow-200 dark:border-yellow-900/50 px-2 py-0.5 rounded">
                    PARTIAL
                  </span>
                </div>
              </div>
            )}
          </div>

          <div className="flex flex-col sm:flex-row gap-2.5 justify-center pt-2 border-t border-gray-100">
            <Button
              type="button"
              variant="outline"
              id="post-payment-view-receipt-btn"
              onClick={() => {
                handleClose();
                onOpenReceipt?.();
              }}
              style={{ minHeight: '44px' }}
              className="min-h-[44px] text-xs font-semibold"
            >
              View Receipt
            </Button>
            <Button
              type="button"
              variant="primary"
              id="post-payment-print-receipt-btn"
              onClick={() => {
                handleClose();
                if (onOpenReceiptAndPrint) {
                  onOpenReceiptAndPrint();
                } else if (onOpenReceipt) {
                  onOpenReceipt();
                }
              }}
              style={{ minHeight: '44px' }}
              className="min-h-[44px] text-xs font-bold shadow-sm"
              icon={<Printer size={16} />}
            >
              Print Receipt
            </Button>
          </div>

          <div>
            <button
              type="button"
              id="post-payment-done-btn"
              onClick={handleClose}
              className="text-xs text-gray-500 hover:text-gray-700 underline pt-1 cursor-pointer"
            >
              Done &amp; Return to Order
            </button>
          </div>
        </div>
      </Modal>
    );
  }

  // ─── Initial Payment Entry Form ─────────────────────────────────────────────
  return (
    <Modal open={open} onClose={handleClose} title="Record Payment">
      <form onSubmit={handleSubmit} className="space-y-4 pt-2">
        {error && <div className="bg-red-50 text-red-600 p-3 rounded-md text-sm">{error}</div>}

        <div className="bg-[var(--bg-surface-inset)] p-4 rounded-2xl space-y-2 mb-4 border border-[var(--border)] shadow-[var(--shadow-neu-inset)]">
          <div className="flex justify-between text-sm">
            <span className="text-[var(--text-secondary)]">Order Total</span>
            <span className="font-medium font-mono text-[var(--text-primary)]">
              ₹{order.totalAmount.toFixed(2)}
            </span>
          </div>
          <div className="flex justify-between text-sm">
            <span className="text-[var(--text-secondary)]">Already Paid</span>
            <span className="font-medium text-emerald-600 dark:text-emerald-400 font-mono">
              ₹{order.amountPaid.toFixed(2)}
            </span>
          </div>
          <div className="flex justify-between text-sm pt-2 border-t border-[var(--border)]">
            <span className="font-bold text-[var(--text-primary)]">Current Balance Due</span>
            <span className="font-bold text-rose-600 dark:text-rose-400 font-mono">
              ₹{order.amountDue.toFixed(2)}
            </span>
          </div>
        </div>

        <div>
          <label
            htmlFor="payment-amount-input"
            className="block text-sm font-semibold text-[var(--text-primary)] mb-1.5"
          >
            Payment Amount (₹)
          </label>
          <input
            id="payment-amount-input"
            type="number"
            min="0.01"
            max={order.amountDue}
            step="0.01"
            required
            className="w-full px-4 py-2.5 border border-[var(--border)] bg-[var(--bg-surface-inset)] rounded-xl text-[var(--text-primary)] shadow-[var(--shadow-neu-inset)] focus:outline-none focus:ring-2 focus:ring-blue-500 min-h-[44px]"
            value={amount}
            onChange={(e) => {
              setAmount(e.target.value);
              rotateKey();
            }}
            disabled={loading}
          />
        </div>

        <div>
          <label
            htmlFor="payment-mode-select"
            className="block text-sm font-semibold text-[var(--text-primary)] mb-1.5"
          >
            Payment Mode
          </label>
          <div id="payment-mode-select" className="grid grid-cols-3 gap-2">
            {PAYMENT_MODE_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                disabled={loading}
                onClick={() => {
                  setMode(opt.value);
                  rotateKey();
                }}
                className={`min-h-[44px] px-2 py-2 rounded-xl text-xs font-semibold border transition-colors cursor-pointer ${
                  mode === opt.value
                    ? 'bg-blue-600 text-white border-blue-600'
                    : 'bg-[var(--bg-surface-inset)] text-[var(--text-primary)] border-[var(--border)] hover:border-blue-400'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {mode !== PaymentMode.CASH && (
          <div>
            <label
              htmlFor="payment-reference-input"
              className="block text-sm font-semibold text-[var(--text-primary)] mb-1.5"
            >
              Reference / Transaction ID (Optional)
            </label>
            <input
              id="payment-reference-input"
              type="text"
              maxLength={120}
              placeholder="e.g. UPI UTR / Card Auth Code"
              className="w-full px-4 py-2.5 border border-[var(--border)] bg-[var(--bg-surface-inset)] rounded-xl text-[var(--text-primary)] shadow-[var(--shadow-neu-inset)] focus:outline-none focus:ring-2 focus:ring-blue-500 min-h-[44px]"
              value={reference}
              onChange={(e) => {
                setReference(e.target.value);
                rotateKey();
              }}
              disabled={loading}
            />
          </div>
        )}

        {numAmount > 0 && numAmount <= order.amountDue && (
          <Card className="bg-blue-50/50 dark:bg-blue-950/30 border-blue-100 dark:border-blue-900/60">
            <h4 className="text-sm font-semibold text-blue-900 dark:text-blue-200 mb-2">
              Simulated After Payment
            </h4>
            <div className="space-y-1">
              <div className="flex justify-between text-xs">
                <span className="text-blue-700 dark:text-blue-300">New Paid Amount</span>
                <span className="font-medium text-blue-900 dark:text-blue-100 font-mono">
                  ₹{totalPaidAfter.toFixed(2)}
                </span>
              </div>
              <div className="flex justify-between text-xs">
                <span className="text-blue-700 dark:text-blue-300">New Balance</span>
                <span className="font-medium text-blue-900 dark:text-blue-100 font-mono">
                  ₹{remainingAfterPayment.toFixed(2)}
                </span>
              </div>
              <div className="flex justify-between text-xs pt-1 border-t border-blue-100 dark:border-blue-900/40 mt-1">
                <span className="text-blue-700 dark:text-blue-300">Status</span>
                <span className="font-bold text-blue-900 dark:text-blue-200">{newStatus}</span>
              </div>
            </div>
          </Card>
        )}

        <div className="flex justify-end gap-3 pt-4 border-t border-gray-200">
          <Button
            type="button"
            variant="ghost"
            onClick={handleClose}
            disabled={loading}
            style={{ minHeight: '44px' }}
            className="min-h-[44px]"
          >
            Cancel
          </Button>
          <Button
            type="submit"
            variant="primary"
            disabled={loading || numAmount <= 0 || numAmount > order.amountDue}
            style={{ minHeight: '44px' }}
            className="min-h-[44px] font-bold"
          >
            {loading ? 'Recording...' : 'Record Payment'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
