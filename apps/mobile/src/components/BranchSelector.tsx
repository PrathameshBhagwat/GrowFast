import React, { useState } from 'react';
import { View, Text, TouchableOpacity, Modal, StyleSheet, Pressable, Platform } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useBranch } from '../contexts/BranchContext';
import { useTheme } from '../contexts/ThemeContext';
import { type BranchDTO } from '@growfast/shared-types';

const Icon = Ionicons as unknown as React.ComponentType<{
  name: string;
  size?: number;
  color?: string;
  style?: any;
}>;

export interface BranchSelectorProps {
  compact?: boolean;
  onBranchChange?: (branchId: string) => void;
}

/**
 * Normalizes full branch names to short, concise display names:
 * "Charholi Branch" -> "Charholi"
 * "Alephata Branch" -> "Alephata"
 */
export function getShortBranchName(name?: string | null, fallbackId?: string): string {
  if (!name) {
    return fallbackId === 'store-kp-002' ? 'Alephata' : 'Charholi';
  }
  const cleaned = name
    .replace(/\s+Branch$/i, '')
    .replace(/\s+Store$/i, '')
    .replace(/\s+Location$/i, '')
    .trim();
  return cleaned || name;
}

export function BranchSelector({ compact = false, onBranchChange }: BranchSelectorProps) {
  const { branches, activeBranchId, activeBranch, canSwitchBranch, setActiveBranchId } =
    useBranch();
  const { colors, isDark } = useTheme();

  const [modalVisible, setModalVisible] = useState(false);

  // Short, polished branch display name
  const rawName =
    activeBranch?.name ||
    (activeBranchId === 'store-kp-002' ? 'Alephata Branch' : 'Charholi Branch');
  const shortName = getShortBranchName(rawName, activeBranchId);

  // Filter available physical branches (strictly Charholi & Alephata, never "all")
  const physicalBranches = branches.filter((b) => b.id && b.id !== 'all');

  const handleSelectBranch = async (branchId: string) => {
    setModalVisible(false);
    await setActiveBranchId(branchId);
    if (onBranchChange) {
      onBranchChange(branchId);
    }
  };

  const handlePillPress = () => {
    if (canSwitchBranch) {
      setModalVisible(true);
    }
  };

  return (
    <>
      <TouchableOpacity
        style={styles.touchableTarget}
        onPress={handlePillPress}
        disabled={!canSwitchBranch}
        activeOpacity={canSwitchBranch ? 0.7 : 1}
        accessibilityRole={canSwitchBranch ? 'button' : 'text'}
        accessibilityLabel={`Active Branch: ${shortName}${canSwitchBranch ? ', tap to switch' : ' (Assigned)'}`}
        accessibilityHint={
          canSwitchBranch ? 'Opens branch selection options' : 'Assigned store location'
        }
        testID="mobile-branch-selector-button"
      >
        <View
          style={[
            styles.compactPill,
            compact && styles.extraCompactPill,
            {
              backgroundColor: isDark ? 'rgba(37, 99, 235, 0.16)' : '#EFF6FF',
              borderColor: isDark ? 'rgba(59, 130, 246, 0.45)' : '#BFDBFE',
            },
          ]}
        >
          {/* Blue Building/Store Icon */}
          <Icon
            name="business-outline"
            size={13}
            color={isDark ? '#60A5FA' : '#2563EB'}
            style={styles.pillIcon}
          />

          {/* Short Branch Display Name */}
          <Text
            style={[styles.branchNameText, { color: isDark ? '#93C5FD' : '#1D4ED8' }]}
            numberOfLines={1}
            testID="mobile-branch-name-text"
          >
            {shortName}
          </Text>

          {/* Small Chevron for OWNER only */}
          {canSwitchBranch && (
            <Icon
              name="chevron-down"
              size={11}
              color={isDark ? '#93C5FD' : '#2563EB'}
              style={styles.chevronIcon}
            />
          )}
        </View>
      </TouchableOpacity>

      {/* Switch Branch Modal (for OWNER) */}
      {canSwitchBranch && (
        <Modal
          visible={modalVisible}
          transparent
          animationType="fade"
          onRequestClose={() => setModalVisible(false)}
        >
          <Pressable
            style={styles.modalOverlay}
            onPress={() => setModalVisible(false)}
            accessibilityRole="button"
            accessibilityLabel="Close branch selector modal"
          >
            <Pressable
              style={[
                styles.modalCard,
                {
                  backgroundColor: colors.surface,
                  borderColor: colors.border,
                },
              ]}
              onPress={(e) => e.stopPropagation()}
            >
              {/* Header */}
              <View style={[styles.modalHeader, { borderBottomColor: colors.border }]}>
                <View>
                  <Text style={[styles.modalTitle, { color: colors.textPrimary }]}>
                    Select Active Branch
                  </Text>
                  <Text style={[styles.modalSubtitle, { color: colors.textSecondary }]}>
                    Choose a physical store location
                  </Text>
                </View>
                <TouchableOpacity
                  style={[styles.closeButton, { backgroundColor: colors.surfaceSecondary }]}
                  onPress={() => setModalVisible(false)}
                  accessibilityRole="button"
                  accessibilityLabel="Close modal"
                >
                  <Icon name="close" size={18} color={colors.textPrimary} />
                </TouchableOpacity>
              </View>

              {/* Physical Branches Only (Charholi, Alephata) */}
              {physicalBranches.map((b) => {
                const isSelected = activeBranchId === b.id;
                return (
                  <TouchableOpacity
                    key={b.id}
                    style={[
                      styles.optionRow,
                      isSelected && styles.selectedOptionRow,
                      {
                        backgroundColor: isSelected
                          ? isDark
                            ? 'rgba(37, 99, 235, 0.16)'
                            : '#EFF6FF'
                          : 'transparent',
                        borderBottomColor: colors.border,
                      },
                    ]}
                    onPress={() => handleSelectBranch(b.id)}
                    activeOpacity={0.7}
                    accessibilityRole="button"
                    accessibilityLabel={`Select ${b.name}`}
                    testID={`option-branch-${b.id}`}
                  >
                    <View
                      style={[
                        styles.optionIconBox,
                        {
                          backgroundColor: isSelected ? colors.primary : colors.surfaceSecondary,
                        },
                      ]}
                    >
                      <Icon
                        name="business-outline"
                        size={18}
                        color={isSelected ? '#FFFFFF' : colors.textPrimary}
                      />
                    </View>
                    <View style={styles.optionDetails}>
                      <View style={styles.optionTitleRow}>
                        <Text style={[styles.optionTitle, { color: colors.textPrimary }]}>
                          {b.name}
                        </Text>
                        {b.code && (
                          <View style={styles.codeBadge}>
                            <Text style={styles.codeBadgeText}>{b.code}</Text>
                          </View>
                        )}
                      </View>
                      {b.address && (
                        <Text
                          style={[styles.optionAddress, { color: colors.textSecondary }]}
                          numberOfLines={1}
                        >
                          {b.address}
                        </Text>
                      )}
                    </View>
                    {isSelected && (
                      <Icon name="checkmark-circle" size={22} color={colors.primary} />
                    )}
                  </TouchableOpacity>
                );
              })}
            </Pressable>
          </Pressable>
        </Modal>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  touchableTarget: {
    minHeight: 44, // Minimum 44dp interactive touch target
    minWidth: 44,
    justifyContent: 'center',
    alignItems: 'center',
  },
  compactPill: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 32,
    paddingHorizontal: 10,
    borderRadius: 16,
    borderWidth: 1,
    gap: 4,
  },
  extraCompactPill: {
    height: 30,
    paddingHorizontal: 8,
    borderRadius: 15,
    gap: 3,
  },
  pillIcon: {
    marginRight: 1,
  },
  branchNameText: {
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: -0.1,
  },
  chevronIcon: {
    marginLeft: 1,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.55)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  modalCard: {
    width: '100%',
    maxWidth: 440,
    borderRadius: 16,
    borderWidth: 1,
    overflow: 'hidden',
    ...Platform.select({
      ios: {
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 4 },
        shadowOpacity: 0.15,
        shadowRadius: 12,
      },
      android: {
        elevation: 6,
      },
    }),
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 16,
    borderBottomWidth: 1,
  },
  modalTitle: {
    fontSize: 16,
    fontWeight: '800',
  },
  modalSubtitle: {
    fontSize: 12,
    marginTop: 2,
  },
  closeButton: {
    width: 44, // 44dp touch target
    height: 44,
    borderRadius: 22,
    justifyContent: 'center',
    alignItems: 'center',
  },
  optionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 14,
    paddingHorizontal: 16,
    minHeight: 52, // >= 44dp touch target
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  selectedOptionRow: {
    borderLeftWidth: 3,
    borderLeftColor: '#2563EB',
  },
  optionIconBox: {
    width: 36,
    height: 36,
    borderRadius: 10,
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 12,
  },
  optionDetails: {
    flex: 1,
  },
  optionTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  optionTitle: {
    fontSize: 14,
    fontWeight: '700',
  },
  optionAddress: {
    fontSize: 12,
    marginTop: 2,
  },
  codeBadge: {
    backgroundColor: '#2563EB',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  codeBadgeText: {
    color: '#FFFFFF',
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.5,
  },
});
