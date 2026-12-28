import React, { useEffect, useState } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  ScrollView,
  Switch,
  TextInput,
  ActivityIndicator,
} from 'react-native';
import { useRouter } from 'expo-router';
import {
  Role,
  isValidExpressSurchargePercent,
  calculateOrderTotals,
  ExpressDeliveryOption,
} from '@growfast/shared-types';
import { useAuth } from '../../src/contexts/AuthContext';
import { useTheme, ThemeMode } from '../../src/contexts/ThemeContext';
import { useBranch } from '../../src/contexts/BranchContext';
import { useNotification } from '../../src/contexts/NotificationContext';
import { apiClient } from '../../src/api/client';
import { formatStaffRoleLabel } from '../../src/utils/identifiers';
import { GrowFastLogo } from '../../src/components/GrowFastLogo';
import { BranchSelector } from '../../src/components/BranchSelector';

export default function SettingsScreen() {
  const router = useRouter();
  const { logout, user } = useAuth();
  const { theme, setTheme, colors } = useTheme();
  const { activeBranchId, activeBranch, refreshBranches } = useBranch();
  const { showSuccess, showWarning, showFromError } = useNotification();

  const isOwner = user?.role === Role.OWNER;
  const targetBranchId =
    activeBranchId && activeBranchId !== 'all' ? activeBranchId : user?.storeId || null;
  const [expressLoading, setExpressLoading] = useState(false);
  const [savingTier, setSavingTier] = useState<'SAME_DAY' | 'NEXT_DAY' | null>(null);
  const [sameDayEnabled, setSameDayEnabled] = useState(false);
  const [sameDayPercentInput, setSameDayPercentInput] = useState('');
  const [nextDayEnabled, setNextDayEnabled] = useState(false);
  const [nextDayPercentInput, setNextDayPercentInput] = useState('');
  const [branchConfigName, setBranchConfigName] = useState<string | null>(null);

  useEffect(() => {
    if (!isOwner || !targetBranchId) return;
    let cancelled = false;
    setExpressLoading(true);
    // Reset fields immediately on branch switch so stale branch settings never linger
    setSameDayEnabled(false);
    setSameDayPercentInput('');
    setNextDayEnabled(false);
    setNextDayPercentInput('');
    setBranchConfigName(activeBranch?.name || null);

    apiClient.store
      .getConfig(targetBranchId)
      .then((cfg) => {
        if (cancelled) return;
        setBranchConfigName(cfg?.name || activeBranch?.name || null);
        setSameDayEnabled(Boolean(cfg?.sameDayExpressEnabled));
        setSameDayPercentInput(
          cfg?.sameDayExpressSurchargePercent != null
            ? String(cfg.sameDayExpressSurchargePercent)
            : '',
        );
        setNextDayEnabled(Boolean(cfg?.nextDayExpressEnabled));
        setNextDayPercentInput(
          cfg?.nextDayExpressSurchargePercent != null
            ? String(cfg.nextDayExpressSurchargePercent)
            : '',
        );
      })
      .catch((err) => {
        if (cancelled) return;
        setBranchConfigName(activeBranch?.name || null);
        showFromError(err, 'Failed to Load Express Settings');
      })
      .finally(() => {
        if (!cancelled) setExpressLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isOwner, targetBranchId, activeBranch?.name, showFromError]);

  const buildIllustrativePreview = (rawInput: string, fallbackPercent: number) => {
    const trimmed = rawInput.trim();
    const parsed = trimmed.length > 0 ? Number(trimmed) : fallbackPercent;
    const isValid = isValidExpressSurchargePercent(parsed);
    const surchargePercent = isValid ? Number(parsed.toFixed(2)) : fallbackPercent;
    const totals = calculateOrderTotals([{ quantity: 1, unitPrice: 500 }], {
      isExpress: true,
      expressDeliveryOption: ExpressDeliveryOption.SAME_DAY,
      expressSurchargePercent: surchargePercent,
    });
    return {
      normalSubtotal: totals.subtotal,
      surchargePercent,
      expressSurcharge: totals.expressSurcharge,
      finalTotal: totals.totalAmount,
    };
  };

  const handleSaveExpressTier = async (tier: 'SAME_DAY' | 'NEXT_DAY') => {
    if (!targetBranchId) return;
    const isSameDay = tier === 'SAME_DAY';
    const enabled = isSameDay ? sameDayEnabled : nextDayEnabled;
    const rawPercent = (isSameDay ? sameDayPercentInput : nextDayPercentInput).trim();
    const tierLabel = isSameDay ? 'Same Day Express' : 'Next Day Express';

    let parsedPercent: number | null = null;
    if (rawPercent.length === 0) {
      if (enabled) {
        showWarning(
          'Percentage Required',
          `Enter a valid non-negative surcharge percentage before enabling ${tierLabel}.`,
        );
        return;
      }
      parsedPercent = null;
    } else {
      const numeric = Number(rawPercent);
      if (!isValidExpressSurchargePercent(numeric)) {
        showWarning(
          'Invalid Percentage',
          `${tierLabel} surcharge percentage must be a finite non-negative number.`,
        );
        return;
      }
      parsedPercent = Number(numeric.toFixed(2));
    }

    setSavingTier(tier);
    try {
      const payload = isSameDay
        ? { sameDayExpressEnabled: enabled, sameDayExpressSurchargePercent: parsedPercent }
        : { nextDayExpressEnabled: enabled, nextDayExpressSurchargePercent: parsedPercent };

      const updated = await apiClient.store.updateConfig(payload, targetBranchId);
      if (isSameDay) {
        setSameDayEnabled(Boolean(updated.sameDayExpressEnabled));
        setSameDayPercentInput(
          updated.sameDayExpressSurchargePercent != null
            ? String(updated.sameDayExpressSurchargePercent)
            : '',
        );
      } else {
        setNextDayEnabled(Boolean(updated.nextDayExpressEnabled));
        setNextDayPercentInput(
          updated.nextDayExpressSurchargePercent != null
            ? String(updated.nextDayExpressSurchargePercent)
            : '',
        );
      }
      await refreshBranches();
      const label = updated.name || branchConfigName || 'Selected branch';
      const activeState = isSameDay ? updated.sameDayExpressEnabled : updated.nextDayExpressEnabled;
      const activePercent = isSameDay
        ? updated.sameDayExpressSurchargePercent
        : updated.nextDayExpressSurchargePercent;
      showSuccess(
        'Express Settings Saved',
        activeState
          ? `${tierLabel} enabled for ${label} (+${Number(activePercent)}%).`
          : `${tierLabel} disabled for ${label}.`,
      );
    } catch (err) {
      showFromError(err, `Failed to Save ${tierLabel}`, {
        onRetry: () => handleSaveExpressTier(tier),
      });
    } finally {
      setSavingTier(null);
    }
  };

  const handleLogout = async () => {
    await logout();
    router.replace('/(auth)/login');
  };

  const themeOptions: { key: ThemeMode; label: string; icon: string }[] = [
    { key: 'light', label: 'Light', icon: '☀️' },
    { key: 'dark', label: 'Dark', icon: '🌙' },
    { key: 'system', label: 'System', icon: '⚙️' },
  ];

  return (
    <ScrollView
      style={[styles.container, { backgroundColor: colors.background }]}
      contentContainerStyle={styles.contentContainer}
    >
      <View style={styles.brandHero}>
        <GrowFastLogo size={72} containerStyle={styles.logoContainer} />
        <Text style={[styles.brandTitle, { color: colors.textPrimary }]}>
          Super Laundry and DryClean
        </Text>
        <Text style={[styles.brandSubtitle, { color: colors.textSecondary }]}>
          Operations & POS Management
        </Text>
      </View>

      {/* Theme & Appearance Card */}
      <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
        <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>Appearance & Theme</Text>
        <Text style={[styles.themeDescription, { color: colors.textSecondary }]}>
          Choose interface appearance mode
        </Text>
        <View style={styles.themeOptionsRow}>
          {themeOptions.map((opt) => {
            const isSelected = theme === opt.key;
            return (
              <TouchableOpacity
                key={opt.key}
                style={[
                  styles.themeOptionBtn,
                  {
                    backgroundColor: isSelected ? colors.primary : colors.surfaceSecondary,
                    borderColor: isSelected ? colors.primary : colors.border,
                  },
                ]}
                onPress={() => setTheme(opt.key)}
                activeOpacity={0.8}
                accessibilityRole="button"
                accessibilityLabel={`Set theme to ${opt.label}`}
              >
                <Text style={styles.themeOptionIcon}>{opt.icon}</Text>
                <Text
                  style={[
                    styles.themeOptionText,
                    { color: isSelected ? '#FFFFFF' : colors.textPrimary },
                  ]}
                >
                  {opt.label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
      </View>

      {/* Active Branch Card */}
      <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
        <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>Operating Branch</Text>
        <Text style={[styles.themeDescription, { color: colors.textSecondary }]}>
          Current operating store or consolidated view
        </Text>
        <View style={{ marginTop: 10 }}>
          <BranchSelector />
        </View>
      </View>

      {isOwner && targetBranchId ? (
        <View
          style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}
        >
          <View style={styles.expressHeaderRow}>
            <View style={{ flex: 1, paddingRight: 10 }}>
              <Text style={[styles.sectionTitle, { color: colors.textPrimary, marginBottom: 4 }]}>
                Express Service Configuration
              </Text>
              <Text
                style={[styles.themeDescription, { color: colors.textSecondary, marginBottom: 4 }]}
              >
                Branch: {branchConfigName || activeBranch?.name || 'Active Branch'} (Thursday off
                rules still apply)
              </Text>
              <Text style={[styles.helperHint, { color: colors.textMuted }]}>
                100% additional charge = 2× normal service price. • 50% additional charge = 1.5×
                normal service price.
              </Text>
            </View>
          </View>

          {expressLoading ? (
            <View style={styles.expressLoadingRow}>
              <ActivityIndicator size="small" color={colors.primary} />
              <Text style={[styles.infoText, { color: colors.textSecondary, marginBottom: 0 }]}>
                Loading branch settings...
              </Text>
            </View>
          ) : (
            <View style={styles.expressControls}>
              {/* SAME DAY EXPRESS */}
              <View
                style={[
                  styles.tierCard,
                  {
                    backgroundColor: colors.surfaceSecondary,
                    borderColor: colors.border,
                  },
                ]}
              >
                <View style={styles.expressHeaderRow}>
                  <Text style={[styles.tierTitle, { color: colors.textPrimary }]}>
                    SAME DAY EXPRESS
                  </Text>
                  <View
                    style={[
                      styles.statusBadge,
                      { backgroundColor: sameDayEnabled ? colors.successBg : colors.warningBg },
                    ]}
                  >
                    <Text
                      style={[
                        styles.statusBadgeText,
                        { color: sameDayEnabled ? colors.success : colors.warning },
                      ]}
                    >
                      {sameDayEnabled ? 'Enabled' : 'Disabled'}
                    </Text>
                  </View>
                </View>

                <View style={styles.expressToggleRow}>
                  <Text style={[styles.expressLabel, { color: colors.textPrimary }]}>
                    Enable Same Day Express
                  </Text>
                  <Switch
                    value={sameDayEnabled}
                    onValueChange={setSameDayEnabled}
                    trackColor={{ false: colors.border, true: colors.primary }}
                    thumbColor="#FFFFFF"
                    accessibilityLabel="Toggle Same Day Express"
                  />
                </View>

                <View style={styles.surchargeFieldRow}>
                  <Text style={[styles.expressLabel, { color: colors.textSecondary }]}>
                    Additional Charge (%)
                  </Text>
                  <View style={styles.percentInputWrap}>
                    <TextInput
                      value={sameDayPercentInput}
                      onChangeText={setSameDayPercentInput}
                      keyboardType="decimal-pad"
                      maxLength={8}
                      placeholder="100"
                      placeholderTextColor={colors.textMuted}
                      style={[
                        styles.surchargeInput,
                        {
                          backgroundColor: colors.surface,
                          borderColor: colors.border,
                          color: colors.textPrimary,
                        },
                      ]}
                      accessibilityLabel="Same Day Express percentage surcharge"
                    />
                    <Text style={[styles.percentSuffix, { color: colors.textSecondary }]}>%</Text>
                  </View>
                </View>

                {(() => {
                  const preview = buildIllustrativePreview(sameDayPercentInput, 100);
                  return (
                    <View
                      style={[
                        styles.previewBox,
                        { backgroundColor: colors.surface, borderColor: colors.border },
                      ]}
                    >
                      <Text style={[styles.previewTitle, { color: colors.textMuted }]}>
                        Illustrative Price Preview (Not a Saved Order)
                      </Text>
                      <Text style={[styles.previewLine, { color: colors.textSecondary }]}>
                        Normal service price: ₹{preview.normalSubtotal} • Configured surcharge:{' '}
                        {preview.surchargePercent}%
                      </Text>
                      <Text
                        style={[
                          styles.previewLine,
                          { color: colors.textPrimary, fontWeight: '700' },
                        ]}
                      >
                        Express surcharge: ₹{preview.expressSurcharge} → Final service price: ₹
                        {preview.finalTotal}
                      </Text>
                    </View>
                  );
                })()}

                <TouchableOpacity
                  style={[
                    styles.saveExpressBtn,
                    { backgroundColor: colors.primary },
                    savingTier === 'SAME_DAY' && { opacity: 0.65 },
                  ]}
                  onPress={() => handleSaveExpressTier('SAME_DAY')}
                  disabled={savingTier !== null}
                  accessibilityRole="button"
                  accessibilityLabel="Save Same Day Express settings"
                >
                  {savingTier === 'SAME_DAY' ? (
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  ) : (
                    <Text style={styles.saveExpressBtnText}>Save Same Day Express</Text>
                  )}
                </TouchableOpacity>
              </View>

              {/* NEXT DAY EXPRESS */}
              <View
                style={[
                  styles.tierCard,
                  {
                    backgroundColor: colors.surfaceSecondary,
                    borderColor: colors.border,
                  },
                ]}
              >
                <View style={styles.expressHeaderRow}>
                  <Text style={[styles.tierTitle, { color: colors.textPrimary }]}>
                    NEXT DAY EXPRESS
                  </Text>
                  <View
                    style={[
                      styles.statusBadge,
                      { backgroundColor: nextDayEnabled ? colors.successBg : colors.warningBg },
                    ]}
                  >
                    <Text
                      style={[
                        styles.statusBadgeText,
                        { color: nextDayEnabled ? colors.success : colors.warning },
                      ]}
                    >
                      {nextDayEnabled ? 'Enabled' : 'Disabled'}
                    </Text>
                  </View>
                </View>

                <View style={styles.expressToggleRow}>
                  <Text style={[styles.expressLabel, { color: colors.textPrimary }]}>
                    Enable Next Day Express
                  </Text>
                  <Switch
                    value={nextDayEnabled}
                    onValueChange={setNextDayEnabled}
                    trackColor={{ false: colors.border, true: colors.primary }}
                    thumbColor="#FFFFFF"
                    accessibilityLabel="Toggle Next Day Express"
                  />
                </View>

                <View style={styles.surchargeFieldRow}>
                  <Text style={[styles.expressLabel, { color: colors.textSecondary }]}>
                    Additional Charge (%)
                  </Text>
                  <View style={styles.percentInputWrap}>
                    <TextInput
                      value={nextDayPercentInput}
                      onChangeText={setNextDayPercentInput}
                      keyboardType="decimal-pad"
                      maxLength={8}
                      placeholder="50"
                      placeholderTextColor={colors.textMuted}
                      style={[
                        styles.surchargeInput,
                        {
                          backgroundColor: colors.surface,
                          borderColor: colors.border,
                          color: colors.textPrimary,
                        },
                      ]}
                      accessibilityLabel="Next Day Express percentage surcharge"
                    />
                    <Text style={[styles.percentSuffix, { color: colors.textSecondary }]}>%</Text>
                  </View>
                </View>

                {(() => {
                  const preview = buildIllustrativePreview(nextDayPercentInput, 50);
                  return (
                    <View
                      style={[
                        styles.previewBox,
                        { backgroundColor: colors.surface, borderColor: colors.border },
                      ]}
                    >
                      <Text style={[styles.previewTitle, { color: colors.textMuted }]}>
                        Illustrative Price Preview (Not a Saved Order)
                      </Text>
                      <Text style={[styles.previewLine, { color: colors.textSecondary }]}>
                        Normal service price: ₹{preview.normalSubtotal} • Configured surcharge:{' '}
                        {preview.surchargePercent}%
                      </Text>
                      <Text
                        style={[
                          styles.previewLine,
                          { color: colors.textPrimary, fontWeight: '700' },
                        ]}
                      >
                        Express surcharge: ₹{preview.expressSurcharge} → Final service price: ₹
                        {preview.finalTotal}
                      </Text>
                    </View>
                  );
                })()}

                <TouchableOpacity
                  style={[
                    styles.saveExpressBtn,
                    { backgroundColor: colors.primary },
                    savingTier === 'NEXT_DAY' && { opacity: 0.65 },
                  ]}
                  onPress={() => handleSaveExpressTier('NEXT_DAY')}
                  disabled={savingTier !== null}
                  accessibilityRole="button"
                  accessibilityLabel="Save Next Day Express settings"
                >
                  {savingTier === 'NEXT_DAY' ? (
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  ) : (
                    <Text style={styles.saveExpressBtnText}>Save Next Day Express</Text>
                  )}
                </TouchableOpacity>
              </View>
            </View>
          )}
        </View>
      ) : null}

      {user ? (
        <View
          style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}
        >
          <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>Logged-in Staff</Text>
          <Text style={[styles.infoText, { color: colors.textSecondary }]}>Name: {user.name}</Text>
          <Text style={[styles.infoText, { color: colors.textSecondary }]}>
            Role: {formatStaffRoleLabel(user.role)}
          </Text>
          {user.storeName ? (
            <Text style={[styles.infoText, { color: colors.textSecondary }]}>
              Store: {user.storeName}
            </Text>
          ) : null}
        </View>
      ) : null}

      <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
        <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>
          Application Information
        </Text>
        <Text style={[styles.infoText, { color: colors.textSecondary }]}>
          App: Super Laundry Mobile POS
        </Text>
        <Text style={[styles.infoText, { color: colors.textSecondary }]}>
          Version: 1.0.0 (Phase B Foundation)
        </Text>
        <Text style={[styles.infoText, { color: colors.textSecondary }]}>
          Architecture: Expo + React Native + SQLite
        </Text>
      </View>

      <TouchableOpacity
        style={styles.logoutButton}
        onPress={handleLogout}
        accessibilityRole="button"
        accessibilityLabel="Log out of application"
      >
        <Text style={styles.logoutButtonText}>Log Out</Text>
      </TouchableOpacity>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#f8fafc',
  },
  contentContainer: {
    padding: 16,
    paddingBottom: 32,
  },
  brandHero: {
    alignItems: 'center',
    paddingVertical: 20,
    marginBottom: 12,
  },
  logoContainer: {
    marginBottom: 10,
  },
  brandTitle: {
    fontSize: 20,
    fontWeight: '800',
    color: '#0f172a',
    letterSpacing: -0.3,
  },
  brandSubtitle: {
    fontSize: 13,
    color: '#64748b',
    marginTop: 2,
  },
  card: {
    backgroundColor: '#ffffff',
    borderRadius: 16,
    padding: 18,
    marginBottom: 20,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    shadowColor: '#0f172a',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.04,
    shadowRadius: 4,
    elevation: 1,
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: '#0f172a',
    marginBottom: 12,
  },
  themeDescription: {
    fontSize: 13,
    marginBottom: 12,
  },
  themeOptionsRow: {
    flexDirection: 'row',
    gap: 8,
  },
  themeOptionBtn: {
    flex: 1,
    minHeight: 44,
    height: 44,
    borderRadius: 10,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  themeOptionIcon: {
    fontSize: 15,
  },
  themeOptionText: {
    fontSize: 13,
    fontWeight: '700',
  },
  infoText: {
    fontSize: 14,
    color: '#475569',
    marginBottom: 6,
  },
  expressHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  statusBadge: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
  },
  statusBadgeText: {
    fontSize: 12,
    fontWeight: '700',
  },
  expressLoadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 8,
  },
  expressControls: {
    gap: 14,
  },
  tierCard: {
    borderRadius: 12,
    borderWidth: 1,
    padding: 14,
    gap: 10,
  },
  tierTitle: {
    fontSize: 13,
    fontWeight: '800',
    letterSpacing: 0.4,
  },
  expressToggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 44,
  },
  expressLabel: {
    fontSize: 14,
    fontWeight: '600',
  },
  surchargeFieldRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  surchargeInput: {
    width: 84,
    minHeight: 44,
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 12,
    textAlign: 'center',
    fontSize: 15,
    fontWeight: '700',
  },
  percentInputWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  percentSuffix: {
    fontSize: 15,
    fontWeight: '700',
  },
  helperHint: {
    fontSize: 12,
    lineHeight: 16,
  },
  previewBox: {
    borderRadius: 10,
    borderWidth: 1,
    padding: 10,
    gap: 3,
  },
  previewTitle: {
    fontSize: 11,
    fontWeight: '700',
    textTransform: 'uppercase',
  },
  previewLine: {
    fontSize: 12,
    lineHeight: 16,
  },
  saveExpressBtn: {
    minHeight: 46,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
  },
  saveExpressBtnText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
  },
  logoutButton: {
    backgroundColor: '#ef4444',
    minHeight: 48,
    paddingVertical: 14,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 8,
  },
  logoutButtonText: {
    color: '#ffffff',
    fontSize: 16,
    fontWeight: '700',
  },
});
