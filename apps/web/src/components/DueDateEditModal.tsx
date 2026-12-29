import { useState, useMemo } from 'react';
import { Modal, Button, Input } from '@growfast/ui';
import {
  DueDateMode,
  getCalendarDateKeyInTimezone,
  isThursdayInTimezone,
  parseManualDueDateInput,
} from '@growfast/shared-types';
import { useAuth } from '../contexts/AuthContext';

const API_URL = import.meta.env.VITE_API_URL || '/api';

interface DueDateEditModalProps {
  open: boolean;
  onClose: () => void;
  orderId: string;
  currentDueDate: string;
  currentMode?: DueDateMode;
  onSuccess: () => void;
}

export function DueDateEditModal({
  open,
  onClose,
  orderId,
  currentDueDate,
  currentMode = DueDateMode.AUTO,
  onSuccess,
}: DueDateEditModalProps) {
  const { token } = useAuth();

  const initialDateKey = currentDueDate
    ? getCalendarDateKeyInTimezone(currentDueDate, 'Asia/Kolkata')
    : getCalendarDateKeyInTimezone(new Date(), 'Asia/Kolkata');

  const [mode, setMode] = useState<DueDateMode>(currentMode);
  const [effectiveDueDate, setEffectiveDueDate] = useState(initialDateKey);
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isThursdayWarning = useMemo(() => {
    if (mode !== DueDateMode.MANUAL || !effectiveDueDate) return false;
    return isThursdayInTimezone(parseManualDueDateInput(effectiveDueDate), 'Asia/Kolkata');
  }, [mode, effectiveDueDate]);

  const handleSave = async () => {
    if (mode === DueDateMode.MANUAL) {
      if (!effectiveDueDate) {
        setError('Due date is required');
        return;
      }
      if (!reason || reason.trim().length < 5) {
        setError('A reason of at least 5 characters is required');
        return;
      }
    }

    setSaving(true);
    setError(null);

    try {
      const payload =
        mode === DueDateMode.AUTO
          ? {
              dueDateMode: DueDateMode.AUTO,
              reason: reason.trim() || 'Switched back to automatic branch turnaround',
            }
          : {
              dueDateMode: DueDateMode.MANUAL,
              effectiveDueDate: parseManualDueDateInput(effectiveDueDate).toISOString(),
              reason: reason.trim(),
            };

      const res = await fetch(`${API_URL}/orders/${orderId}/due-date`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(payload),
      });

      const body = await res.json();

      if (!res.ok) {
        throw new Error(body.message || 'Failed to update due date');
      }

      onSuccess();
      onClose();
    } catch (err: any) {
      setError(err.message || 'An error occurred');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="Update Expected Delivery Date">
      <div className="space-y-4 py-4">
        {error && <div className="text-sm text-red-600 p-2 bg-red-50 rounded">{error}</div>}

        <div>
          <label className="block text-sm font-semibold text-[var(--text-primary)] mb-1.5">
            Due Date Mode
          </label>
          <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Due Date Mode">
            <button
              type="button"
              role="radio"
              aria-checked={mode === DueDateMode.AUTO}
              onClick={() => {
                setMode(DueDateMode.AUTO);
                setError(null);
              }}
              className={`min-h-[44px] rounded-lg border px-3 text-sm font-semibold transition-colors ${
                mode === DueDateMode.AUTO
                  ? 'border-blue-600 bg-blue-50 text-blue-700'
                  : 'border-gray-300 bg-white text-gray-700'
              }`}
            >
              Automatic
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={mode === DueDateMode.MANUAL}
              onClick={() => {
                setMode(DueDateMode.MANUAL);
                setError(null);
              }}
              className={`min-h-[44px] rounded-lg border px-3 text-sm font-semibold transition-colors ${
                mode === DueDateMode.MANUAL
                  ? 'border-blue-600 bg-blue-50 text-blue-700'
                  : 'border-gray-300 bg-white text-gray-700'
              }`}
            >
              Set Manually
            </button>
          </div>
        </div>

        {mode === DueDateMode.AUTO ? (
          <div className="rounded-lg border border-blue-200 bg-blue-50 p-3 text-sm text-blue-800">
            Recalculates the promised delivery date using the order&apos;s branch turnaround rules
            (including Thursday weekly-off adjustment).
          </div>
        ) : (
          <div>
            <label className="block text-sm font-semibold text-[var(--text-primary)] mb-1.5">
              New Delivery Date
            </label>
            <Input
              type="date"
              value={effectiveDueDate}
              onChange={(e) => setEffectiveDueDate(e.target.value)}
            />
            {isThursdayWarning && (
              <div
                role="alert"
                className="mt-2 rounded-lg border border-amber-300 bg-amber-50 p-2 text-xs text-amber-800"
              >
                Warning: Selected date falls on Thursday (branch weekly off day). Your selected date
                will be preserved exactly.
              </div>
            )}
          </div>
        )}

        <div>
          <label className="block text-sm font-semibold text-[var(--text-primary)] mb-1.5">
            {mode === DueDateMode.AUTO ? 'Reason (optional)' : 'Override Reason'}
          </label>
          <Input
            type="text"
            placeholder={
              mode === DueDateMode.AUTO
                ? 'e.g., Switched back to branch auto timeline'
                : 'e.g., Customer requested early delivery'
            }
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
          {mode === DueDateMode.MANUAL && (
            <p className="text-xs text-[var(--text-secondary)] mt-1">
              Required for audit log (min 5 characters)
            </p>
          )}
        </div>
      </div>
      <div className="flex justify-end gap-3 mt-4">
        <Button variant="ghost" onClick={onClose} disabled={saving}>
          Cancel
        </Button>
        <Button onClick={handleSave} disabled={saving}>
          {saving ? 'Saving...' : 'Save Changes'}
        </Button>
      </div>
    </Modal>
  );
}
