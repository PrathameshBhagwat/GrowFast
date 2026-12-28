import React, { useEffect, useRef } from 'react';
import {
  Animated,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../contexts/ThemeContext';
import { useNotification } from '../contexts/NotificationContext';
import { NotificationType } from '../utils/error-mapper';

const Icon = Ionicons as unknown as React.ComponentType<{
  name: string;
  size?: number;
  color?: string;
  style?: any;
}>;

const TYPE_ICONS: Record<NotificationType, string> = {
  success: 'checkmark-circle',
  error: 'alert-circle',
  warning: 'warning',
  info: 'information-circle',
};

export interface NotificationOutletProps {
  /**
   * Set to `false` inside closed Modals so this outlet stays dormant until visible.
   */
  enabled?: boolean;
}

/**
 * Renders active toast banners and confirmation dialogs in the topmost
 * visible window layer (either the root layout or the currently visible Modal).
 */
export const NotificationOutlet: React.FC<NotificationOutletProps> = ({ enabled = true }) => {
  const outletIdRef = useRef<symbol>(Symbol('notification-outlet'));
  const {
    currentNotification,
    confirmDialog,
    activeOutletId,
    registerOutlet,
    unregisterOutlet,
    dismiss,
    resolveConfirm,
  } = useNotification();
  const { colors, isDark } = useTheme();
  const insets = useSafeAreaInsets();

  const slideAnim = useRef(new Animated.Value(-24)).current;
  const opacityAnim = useRef(new Animated.Value(0)).current;
  const dialogFadeAnim = useRef(new Animated.Value(0)).current;
  const confirmTapLockRef = useRef(false);

  useEffect(() => {
    const myId = outletIdRef.current;
    if (!enabled) {
      unregisterOutlet(myId);
      return;
    }
    registerOutlet(myId);
    return () => {
      unregisterOutlet(myId);
    };
  }, [enabled, registerOutlet, unregisterOutlet]);

  const isTopOutlet = enabled && activeOutletId === outletIdRef.current;

  useEffect(() => {
    if (!isTopOutlet || !currentNotification) {
      slideAnim.setValue(-24);
      opacityAnim.setValue(0);
      return;
    }

    slideAnim.setValue(-20);
    opacityAnim.setValue(0);
    Animated.parallel([
      Animated.spring(slideAnim, {
        toValue: 0,
        useNativeDriver: true,
        tension: 95,
        friction: 11,
      }),
      Animated.timing(opacityAnim, {
        toValue: 1,
        duration: 180,
        useNativeDriver: true,
      }),
    ]).start();
  }, [
    isTopOutlet,
    currentNotification?.id,
    currentNotification?.createdAt,
    slideAnim,
    opacityAnim,
  ]);

  useEffect(() => {
    if (!isTopOutlet || !confirmDialog) {
      confirmTapLockRef.current = false;
      dialogFadeAnim.setValue(0);
      return;
    }
    confirmTapLockRef.current = false;
    dialogFadeAnim.setValue(0);
    Animated.timing(dialogFadeAnim, {
      toValue: 1,
      duration: 160,
      useNativeDriver: true,
    }).start();
  }, [isTopOutlet, confirmDialog?.id, dialogFadeAnim]);

  if (!isTopOutlet || (!currentNotification && !confirmDialog)) {
    return null;
  }

  const getPalette = (type: NotificationType) => {
    switch (type) {
      case 'success':
        return { accent: colors.success, iconBg: colors.successBg };
      case 'error':
        return { accent: colors.error, iconBg: colors.errorBg };
      case 'warning':
        return { accent: colors.warning, iconBg: colors.warningBg };
      case 'info':
      default:
        return { accent: colors.primary, iconBg: colors.primaryBg };
    }
  };

  const handleConfirmDecision = (
    confirmed: boolean,
    actionCallback?: () => void | Promise<void>,
  ) => {
    if (confirmTapLockRef.current) return;
    confirmTapLockRef.current = true;
    if (actionCallback) {
      dismiss();
      resolveConfirm(false);
      setTimeout(() => {
        actionCallback();
      }, 0);
      return;
    }
    resolveConfirm(confirmed);
  };

  const palette = currentNotification ? getPalette(currentNotification.type) : null;
  const topOffset = Math.max(insets.top, Platform.OS === 'android' ? 12 : 16) + 6;

  return (
    <View style={styles.rootLayer} pointerEvents="box-none" testID="notification-outlet-active">
      {currentNotification && palette && (
        <View style={[styles.toastAnchor, { top: topOffset }]} pointerEvents="box-none">
          <Animated.View
            accessible
            accessibilityRole="alert"
            accessibilityLiveRegion="polite"
            accessibilityLabel={`${currentNotification.title}. ${currentNotification.message ?? ''}`}
            style={[
              styles.toastCard,
              {
                backgroundColor: colors.surfaceElevated,
                borderColor: colors.border,
                shadowColor: isDark ? '#000000' : '#0F172A',
                opacity: opacityAnim,
                transform: [{ translateY: slideAnim }],
              },
            ]}
          >
            <View style={[styles.accentStripe, { backgroundColor: palette.accent }]} />

            <View style={[styles.iconBadge, { backgroundColor: palette.iconBg }]}>
              <Icon name={TYPE_ICONS[currentNotification.type]} size={20} color={palette.accent} />
            </View>

            <View style={styles.textBlock}>
              <Text style={[styles.toastTitle, { color: colors.textPrimary }]} numberOfLines={2}>
                {currentNotification.title}
              </Text>
              {currentNotification.message ? (
                <Text
                  style={[styles.toastMessage, { color: colors.textSecondary }]}
                  numberOfLines={4}
                >
                  {currentNotification.message}
                </Text>
              ) : null}
            </View>

            {currentNotification.action ? (
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityLabel={currentNotification.action.label}
                onPress={() => {
                  const fn = currentNotification.action?.onPress;
                  dismiss(currentNotification.id);
                  fn?.();
                }}
                style={[
                  styles.actionBtn,
                  {
                    backgroundColor: palette.iconBg,
                    borderColor: palette.accent,
                  },
                ]}
                activeOpacity={0.75}
              >
                <Text style={[styles.actionBtnText, { color: palette.accent }]}>
                  {currentNotification.action.label}
                </Text>
              </TouchableOpacity>
            ) : null}

            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel="Dismiss notification"
              onPress={() => dismiss(currentNotification.id)}
              style={styles.closeBtn}
              hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
              activeOpacity={0.7}
            >
              <Icon name="close" size={18} color={colors.textSecondary} />
            </TouchableOpacity>
          </Animated.View>
        </View>
      )}

      {confirmDialog ? (
        <Animated.View
          style={[
            styles.dialogBackdrop,
            {
              opacity: dialogFadeAnim,
              backgroundColor: isDark ? 'rgba(2, 6, 23, 0.78)' : 'rgba(15, 23, 42, 0.56)',
            },
          ]}
        >
          <Pressable
            style={styles.backdropDismissArea}
            onPress={() => handleConfirmDecision(false)}
            accessibilityLabel="Cancel confirmation dialog"
          />

          <View
            accessible
            accessibilityRole="alert"
            style={[
              styles.dialogCard,
              {
                backgroundColor: colors.surface,
                borderColor: colors.border,
                shadowColor: '#000000',
              },
            ]}
          >
            <View
              style={[
                styles.dialogIconCircle,
                {
                  backgroundColor: confirmDialog.destructive ? colors.errorBg : colors.primaryBg,
                },
              ]}
            >
              <Icon
                name={confirmDialog.destructive ? 'alert-circle' : 'help-circle'}
                size={28}
                color={confirmDialog.destructive ? colors.error : colors.primary}
              />
            </View>

            <Text style={[styles.dialogTitle, { color: colors.textPrimary }]}>
              {confirmDialog.title}
            </Text>
            <Text style={[styles.dialogMessage, { color: colors.textSecondary }]}>
              {confirmDialog.message}
            </Text>

            {confirmDialog.actions && confirmDialog.actions.length > 0 ? (
              <View
                style={
                  confirmDialog.actions.length >= 3
                    ? styles.dialogActionsStacked
                    : styles.dialogActions
                }
              >
                {confirmDialog.actions.map((act, idx) => {
                  const isPrimary = act.variant === 'primary';
                  const isDestructive = act.variant === 'destructive';
                  return (
                    <TouchableOpacity
                      key={`${act.label}-${idx}`}
                      accessibilityRole="button"
                      accessibilityLabel={act.label}
                      onPress={() => handleConfirmDecision(true, act.onPress)}
                      style={[
                        styles.dialogBtn,
                        confirmDialog.actions && confirmDialog.actions.length >= 3
                          ? styles.dialogBtnStacked
                          : undefined,
                        isPrimary
                          ? { backgroundColor: colors.primary }
                          : isDestructive
                            ? { backgroundColor: colors.error }
                            : {
                                backgroundColor: colors.surfaceSecondary,
                                borderColor: colors.border,
                                borderWidth: 1,
                              },
                      ]}
                      activeOpacity={0.78}
                    >
                      <Text
                        style={[
                          styles.dialogBtnText,
                          {
                            color: isPrimary || isDestructive ? '#FFFFFF' : colors.textPrimary,
                          },
                        ]}
                      >
                        {act.label}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            ) : (
              <View style={styles.dialogActions}>
                <TouchableOpacity
                  accessibilityRole="button"
                  accessibilityLabel={confirmDialog.cancelText}
                  onPress={() => handleConfirmDecision(false)}
                  style={[
                    styles.dialogBtn,
                    styles.dialogCancelBtn,
                    {
                      backgroundColor: colors.surfaceSecondary,
                      borderColor: colors.border,
                    },
                  ]}
                  activeOpacity={0.75}
                >
                  <Text style={[styles.dialogBtnText, { color: colors.textPrimary }]}>
                    {confirmDialog.cancelText}
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  accessibilityRole="button"
                  accessibilityLabel={confirmDialog.confirmText}
                  onPress={() => handleConfirmDecision(true)}
                  style={[
                    styles.dialogBtn,
                    styles.dialogConfirmBtn,
                    {
                      backgroundColor: confirmDialog.destructive ? colors.error : colors.primary,
                    },
                  ]}
                  activeOpacity={0.8}
                >
                  <Text style={[styles.dialogBtnText, { color: '#FFFFFF' }]}>
                    {confirmDialog.confirmText}
                  </Text>
                </TouchableOpacity>
              </View>
            )}
          </View>
        </Animated.View>
      ) : null}
    </View>
  );
};

const styles = StyleSheet.create({
  rootLayer: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 9999,
    elevation: 9999,
  },
  toastAnchor: {
    position: 'absolute',
    left: 14,
    right: 14,
    alignItems: 'center',
    zIndex: 10000,
    elevation: 10000,
  },
  toastCard: {
    width: '100%',
    maxWidth: 540,
    minHeight: 56,
    borderRadius: 14,
    borderWidth: 1,
    paddingVertical: 12,
    paddingLeft: 14,
    paddingRight: 8,
    flexDirection: 'row',
    alignItems: 'center',
    overflow: 'hidden',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.16,
    shadowRadius: 16,
    elevation: 12,
  },
  accentStripe: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    width: 4,
  },
  iconBadge: {
    width: 34,
    height: 34,
    borderRadius: 10,
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 11,
  },
  textBlock: {
    flex: 1,
    justifyContent: 'center',
    paddingRight: 4,
  },
  toastTitle: {
    fontSize: 14,
    fontWeight: '700',
    letterSpacing: 0.1,
    lineHeight: 19,
  },
  toastMessage: {
    fontSize: 12.5,
    fontWeight: '500',
    lineHeight: 17,
    marginTop: 2,
  },
  actionBtn: {
    minHeight: 44,
    minWidth: 64,
    paddingHorizontal: 12,
    borderRadius: 10,
    borderWidth: 1,
    justifyContent: 'center',
    alignItems: 'center',
    marginLeft: 6,
  },
  actionBtnText: {
    fontSize: 12.5,
    fontWeight: '700',
  },
  closeBtn: {
    width: 44,
    height: 44,
    justifyContent: 'center',
    alignItems: 'center',
    borderRadius: 22,
  },
  dialogBackdrop: {
    ...StyleSheet.absoluteFillObject,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 24,
    zIndex: 10001,
    elevation: 10001,
  },
  backdropDismissArea: {
    ...StyleSheet.absoluteFillObject,
  },
  dialogCard: {
    width: '100%',
    maxWidth: 400,
    borderRadius: 20,
    borderWidth: 1,
    padding: 22,
    alignItems: 'center',
    shadowOffset: { width: 0, height: 14 },
    shadowOpacity: 0.24,
    shadowRadius: 24,
    elevation: 16,
  },
  dialogIconCircle: {
    width: 52,
    height: 52,
    borderRadius: 26,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 14,
  },
  dialogTitle: {
    fontSize: 18,
    fontWeight: '700',
    textAlign: 'center',
    marginBottom: 8,
  },
  dialogMessage: {
    fontSize: 14,
    lineHeight: 20,
    textAlign: 'center',
    marginBottom: 20,
  },
  dialogActions: {
    flexDirection: 'row',
    width: '100%',
    gap: 10,
  },
  dialogActionsStacked: {
    flexDirection: 'column',
    width: '100%',
    gap: 8,
  },
  dialogBtn: {
    flex: 1,
    minHeight: 46,
    borderRadius: 12,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 14,
  },
  dialogBtnStacked: {
    flex: 0,
    width: '100%',
    minHeight: 46,
  },
  dialogCancelBtn: {
    borderWidth: 1,
  },
  dialogConfirmBtn: {},
  dialogBtnText: {
    fontSize: 14.5,
    fontWeight: '700',
  },
});
