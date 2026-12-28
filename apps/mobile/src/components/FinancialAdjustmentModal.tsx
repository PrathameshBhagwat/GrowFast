import React, { useEffect, useState } from 'react';
import {
  Modal,
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  TextInput,
  ActivityIndicator,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
  SafeAreaView,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import {
  OrderDetailDTO,
  AdjustmentType,
  calculatePendingRefundAmount,
  roundCurrency,
} from '@growfast/shared-types';
import { apiClient } from '../api/client';
import { useTheme } from '../contexts/ThemeContext';
import { useNotification } from '../contexts/NotificationContext';
import { NotificationOutlet } from './NotificationHost';

const IonIcon = Ionicons as unknown as React.ComponentType<{
  name: string;
  size?: number;
  color?: string;
  style?: any;
}>;

export interface FinancialAdjustmentModalProps {
  visible: boolean;
  order: OrderDetailDTO | null;
  onClose: () => void;
  onSuccess: () => void | Promise<void>;
}

export function FinancialAdjustmentModal({
  visible,
  order,
  onClose,
  onSuccess,
}: FinancialAdjustmentModalProps) {
  const { colors, isDark } = useTheme();
  const { showSuccess } = useNotification();

  const existingRefunds = order?.refundAmount || 0;
  const existingStoreCredits = order?.storeCreditAmount || 0;
  const effectivePaid = order
    ? (order.effectivePaid ??
      roundCurrency((order.amountPaid || 0) - existingRefunds - existingStoreCredits))
    : 0;
  const maxEligible = order ? calculatePendingRefundAmount(order.totalAmount, effectivePaid) : 0;

  const [type, setType] = useState<AdjustmentType>(AdjustmentType.REFUND);
  const [amount, setAmount] = useState<string>('');
  const [reason, setReason] = useState<string>('');
  const [reference, setReference] = useState<string>('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (visible && order) {
      setType(AdjustmentType.REFUND);
      setAmount(maxEligible > 0 ? maxEligible.toFixed(2) : '');
      setReason('');
      setReference('');
      setError(null);
      setSubmitting(false);
    }
  }, [visible, order?.id, maxEligible]);

  if (!order) return null;

  const numAmount = parseFloat(amount) || 0;

  const handleSubmit = async () => {
    if (numAmount <= 0) {
      setError('Adjustment amount must be greater than zero.');
      return;
    }
    if (numAmount > maxEligible + 0.001) {
      setError(`Amount cannot exceed the maximum eligible amount of ₹${maxEligible.toFixed(2)}.`);
      return;
    }
    if (!reason.trim()) {
      setError('A reason is required for financial adjustments.');
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      await apiClient.adjustments.create(order.id, {
        type,
        amount: roundCurrency(numAmount),
        reason: reason.trim(),
        reference: reference.trim() || undefined,
      });
      showSuccess(
        'Adjustment Recorded',
        `${type === AdjustmentType.REFUND ? 'Refund' : 'Store credit'} of ₹${roundCurrency(numAmount).toFixed(2)} recorded.`,
      );
      await onSuccess();
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Financial adjustment failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      visible={visible}
      animationType="slide"
      transparent={false}
      onRequestClose={() => {
        if (!submitting) onClose();
      }}
    >
      <SafeAreaView style={[styles.safeArea, { backgroundColor: colors.surface }]}>
        <KeyboardAvoidingView
          style={[styles.container, { backgroundColor: colors.background }]}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <View
            style={[
              styles.header,
              { backgroundColor: colors.surface, borderBottomColor: colors.border },
            ]}
          >
            <TouchableOpacity
              onPress={() => {
                if (!submitting) onClose();
              }}
              style={styles.headerBtn}
              disabled={submitting}
            >
              <IonIcon name="close" size={24} color={colors.textPrimary} />
            </TouchableOpacity>
            <Text style={[styles.headerTitle, { color: colors.textPrimary }]}>
              Financial Adjustment
            </Text>
            <View style={styles.headerBtn} />
          </View>

          <ScrollView
            contentContainerStyle={styles.scrollContent}
            keyboardShouldPersistTaps="handled"
          >
            {error ? (
              <View style={styles.errorBox}>
                <Text style={styles.errorText}>{error}</Text>
              </View>
            ) : null}

            <View
              style={[
                styles.summaryBox,
                {
                  backgroundColor: isDark ? colors.surfaceSecondary : '#F8FAFC',
                  borderColor: colors.border,
                },
              ]}
            >
              <View style={styles.summaryRow}>
                <Text style={[styles.summaryLabel, { color: colors.textSecondary }]}>
                  Order Total
                </Text>
                <Text style={[styles.summaryVal, { color: colors.textPrimary }]}>
                  ₹{order.totalAmount.toFixed(2)}
                </Text>
              </View>
              <View style={styles.summaryRow}>
                <Text style={[styles.summaryLabel, { color: colors.textSecondary }]}>
                  Total Paid
                </Text>
                <Text style={[styles.summaryVal, { color: '#16A34A' }]}>
                  ₹{order.amountPaid.toFixed(2)}
                </Text>
              </View>
              {existingRefunds > 0 ? (
                <View style={styles.summaryRow}>
                  <Text style={[styles.summaryLabel, { color: colors.textSecondary }]}>
                    Already Refunded
                  </Text>
                  <Text style={[styles.summaryVal, { color: '#D97706' }]}>
                    -₹{existingRefunds.toFixed(2)}
                  </Text>
                </View>
              ) : null}
              {existingStoreCredits > 0 ? (
                <View style={styles.summaryRow}>
                  <Text style={[styles.summaryLabel, { color: colors.textSecondary }]}>
                    Already Credited
                  </Text>
                  <Text style={[styles.summaryVal, { color: '#1E69F5' }]}>
                    ₹{existingStoreCredits.toFixed(2)}
                  </Text>
                </View>
              ) : null}
              <View style={[styles.summaryRow, styles.divider, { borderTopColor: colors.border }]}>
                <Text style={[styles.maxLabel, { color: colors.textPrimary }]}>
                  Maximum Eligible Adjustment
                </Text>
                <Text style={styles.maxVal}>₹{maxEligible.toFixed(2)}</Text>
              </View>
            </View>

            <View style={styles.fieldGroup}>
              <Text style={[styles.label, { color: colors.textPrimary }]}>Adjustment Type</Text>
              <View style={styles.typeGrid}>
                <TouchableOpacity
                  onPress={() => setType(AdjustmentType.REFUND)}
                  style={[
                    styles.typeBtn,
                    {
                      borderColor: type === AdjustmentType.REFUND ? '#1E69F5' : colors.border,
                      backgroundColor:
                        type === AdjustmentType.REFUND
                          ? isDark
                            ? 'rgba(30,105,245,0.18)'
                            : '#EFF6FF'
                          : colors.surface,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.typeBtnText,
                      { color: type === AdjustmentType.REFUND ? '#1D4ED8' : colors.textSecondary },
                    ]}
                  >
                    Refund (Cash / Bank)
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={() => setType(AdjustmentType.STORE_CREDIT)}
                  style={[
                    styles.typeBtn,
                    {
                      borderColor: type === AdjustmentType.STORE_CREDIT ? '#1E69F5' : colors.border,
                      backgroundColor:
                        type === AdjustmentType.STORE_CREDIT
                          ? isDark
                            ? 'rgba(30,105,245,0.18)'
                            : '#EFF6FF'
                          : colors.surface,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.typeBtnText,
                      {
                        color:
                          type === AdjustmentType.STORE_CREDIT ? '#1D4ED8' : colors.textSecondary,
                      },
                    ]}
                  >
                    Store Credit
                  </Text>
                </TouchableOpacity>
              </View>
            </View>

            <View style={styles.fieldGroup}>
              <Text style={[styles.label, { color: colors.textPrimary }]}>Amount (₹)</Text>
              <TextInput
                value={amount}
                onChangeText={setAmount}
                keyboardType="decimal-pad"
                placeholder="0.00"
                placeholderTextColor={colors.textMuted}
                style={[
                  styles.input,
                  {
                    backgroundColor: colors.surface,
                    borderColor: colors.border,
                    color: colors.textPrimary,
                  },
                ]}
              />
            </View>

            <View style={styles.fieldGroup}>
              <Text style={[styles.label, { color: colors.textPrimary }]}>Reason *</Text>
              <TextInput
                value={reason}
                onChangeText={setReason}
                multiline
                numberOfLines={3}
                maxLength={500}
                placeholder="Reason for refund or store credit..."
                placeholderTextColor={colors.textMuted}
                style={[
                  styles.textArea,
                  {
                    backgroundColor: colors.surface,
                    borderColor: colors.border,
                    color: colors.textPrimary,
                  },
                ]}
              />
            </View>

            <View style={styles.fieldGroup}>
              <Text style={[styles.label, { color: colors.textPrimary }]}>
                Reference (Optional)
              </Text>
              <TextInput
                value={reference}
                onChangeText={setReference}
                placeholder="Transaction / Receipt ID"
                placeholderTextColor={colors.textMuted}
                style={[
                  styles.input,
                  {
                    backgroundColor: colors.surface,
                    borderColor: colors.border,
                    color: colors.textPrimary,
                  },
                ]}
              />
            </View>
          </ScrollView>

          <View
            style={[
              styles.footerBar,
              { backgroundColor: colors.surface, borderTopColor: colors.border },
            ]}
          >
            <TouchableOpacity
              onPress={onClose}
              style={[styles.cancelBtn, { borderColor: colors.border }]}
              disabled={submitting}
            >
              <Text style={[styles.cancelBtnText, { color: colors.textPrimary }]}>Cancel</Text>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={handleSubmit}
              disabled={submitting || maxEligible <= 0}
              style={[styles.submitBtn, { opacity: submitting || maxEligible <= 0 ? 0.5 : 1 }]}
            >
              {submitting ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <Text style={styles.submitBtnText}>Confirm Adjustment</Text>
              )}
            </TouchableOpacity>
          </View>
        </KeyboardAvoidingView>
      </SafeAreaView>
      <NotificationOutlet enabled={visible} />
    </Modal>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1 },
  container: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
  },
  headerBtn: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  headerTitle: { fontSize: 17, fontWeight: '800' },
  scrollContent: { padding: 16, gap: 16, paddingBottom: 32 },
  errorBox: {
    backgroundColor: '#FEF2F2',
    borderColor: '#FECACA',
    borderWidth: 1,
    borderRadius: 10,
    padding: 12,
  },
  errorText: { fontSize: 13, color: '#B91C1C', fontWeight: '600' },
  summaryBox: { borderWidth: 1, borderRadius: 12, padding: 14, gap: 8 },
  summaryRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  summaryLabel: { fontSize: 13 },
  summaryVal: { fontSize: 14, fontWeight: '700' },
  divider: { borderTopWidth: 1, paddingTop: 8, marginTop: 4 },
  maxLabel: { fontSize: 14, fontWeight: '800' },
  maxVal: { fontSize: 15, fontWeight: '800', color: '#1E69F5' },
  fieldGroup: { gap: 6 },
  label: { fontSize: 13, fontWeight: '700' },
  typeGrid: { flexDirection: 'row', gap: 10 },
  typeBtn: {
    flex: 1,
    minHeight: 44,
    borderWidth: 1.5,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 8,
  },
  typeBtnText: { fontSize: 13, fontWeight: '700' },
  input: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, height: 46, fontSize: 15 },
  textArea: {
    borderWidth: 1,
    borderRadius: 10,
    padding: 12,
    minHeight: 84,
    textAlignVertical: 'top',
    fontSize: 14,
  },
  footerBar: {
    flexDirection: 'row',
    gap: 12,
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: Platform.OS === 'ios' ? 24 : 12,
    borderTopWidth: 1,
  },
  cancelBtn: {
    flex: 1,
    height: 48,
    borderRadius: 12,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelBtnText: { fontSize: 14, fontWeight: '700' },
  submitBtn: {
    flex: 1.5,
    height: 48,
    borderRadius: 12,
    backgroundColor: '#1E69F5',
    alignItems: 'center',
    justifyContent: 'center',
  },
  submitBtnText: { fontSize: 14, fontWeight: '700', color: '#FFFFFF' },
});
