import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { mapErrorToNotification, NotificationType } from '../utils/error-mapper';

export interface NotificationAction {
  label: string;
  onPress: () => void;
}

export interface NotificationOptions {
  durationMs?: number;
  persistent?: boolean;
  action?: NotificationAction;
  dedupeKey?: string;
}

export interface NotificationItem {
  id: string;
  type: NotificationType;
  title: string;
  message?: string;
  durationMs: number;
  persistent: boolean;
  action?: NotificationAction;
  fingerprint: string;
  createdAt: number;
}

export interface ConfirmAction {
  label: string;
  variant?: 'primary' | 'secondary' | 'destructive';
  onPress?: () => void | Promise<void>;
}

export interface ConfirmDialogOptions {
  title: string;
  message: string;
  confirmText?: string;
  cancelText?: string;
  destructive?: boolean;
  actions?: ConfirmAction[];
  onConfirm?: () => void | Promise<void>;
  onCancel?: () => void;
}

export interface ActiveConfirmDialog {
  id: string;
  title: string;
  message: string;
  confirmText: string;
  cancelText: string;
  destructive: boolean;
  actions?: ConfirmAction[];
  resolve: (confirmed: boolean) => void;
  onConfirm?: () => void | Promise<void>;
  onCancel?: () => void;
}

export interface NotificationContextValue {
  currentNotification: NotificationItem | null;
  confirmDialog: ActiveConfirmDialog | null;
  activeOutletId: symbol | null;
  registerOutlet: (id: symbol) => void;
  unregisterOutlet: (id: symbol) => void;
  showNotification: (
    type: NotificationType,
    title: string,
    message?: string,
    options?: NotificationOptions,
  ) => void;
  showSuccess: (title: string, message?: string, options?: NotificationOptions) => void;
  showError: (title: string, message?: string, options?: NotificationOptions) => void;
  showWarning: (title: string, message?: string, options?: NotificationOptions) => void;
  showInfo: (title: string, message?: string, options?: NotificationOptions) => void;
  showFromError: (
    error: unknown,
    contextTitle?: string,
    options?: NotificationOptions & { onRetry?: () => void },
  ) => void;
  showConfirm: (options: ConfirmDialogOptions) => Promise<boolean>;
  resolveConfirm: (confirmed: boolean) => void;
  dismiss: (id?: string) => void;
}

const DEFAULT_DURATIONS_MS: Record<NotificationType, number> = {
  success: 3400,
  info: 3800,
  warning: 4800,
  error: 5400,
};

export const DEDUPLICATION_WINDOW_MS = 2000;

export function computeNotificationFingerprint(
  type: NotificationType,
  title: string,
  message?: string,
  dedupeKey?: string,
): string {
  if (dedupeKey) return `${type}::${dedupeKey}`;
  return `${type}::${title.trim()}::${(message ?? '').trim()}`;
}

export function shouldDeduplicateNotification(
  current: Pick<NotificationItem, 'fingerprint' | 'createdAt'> | null,
  nextFingerprint: string,
  nowMs: number,
  windowMs: number = DEDUPLICATION_WINDOW_MS,
): boolean {
  if (!current) return false;
  if (current.fingerprint !== nextFingerprint) return false;
  return nowMs - current.createdAt < windowMs;
}

export function selectActiveOutletId(outletStack: readonly symbol[]): symbol | null {
  if (outletStack.length === 0) return null;
  return outletStack[outletStack.length - 1] ?? null;
}

export function buildNotificationItem(
  id: string,
  type: NotificationType,
  title: string,
  message?: string,
  options?: NotificationOptions,
  nowMs: number = Date.now(),
): NotificationItem {
  const defaultDuration = options?.action
    ? Math.max(DEFAULT_DURATIONS_MS[type], 6500)
    : DEFAULT_DURATIONS_MS[type];
  return {
    id,
    type,
    title: title.trim() || 'Notice',
    message: message?.trim() || undefined,
    durationMs: options?.durationMs ?? defaultDuration,
    persistent: Boolean(options?.persistent),
    action: options?.action,
    fingerprint: computeNotificationFingerprint(type, title, message, options?.dedupeKey),
    createdAt: nowMs,
  };
}

const noopConfirm = async () => false;

const NotificationContext = createContext<NotificationContextValue>({
  currentNotification: null,
  confirmDialog: null,
  activeOutletId: null,
  registerOutlet: () => {},
  unregisterOutlet: () => {},
  showNotification: () => {},
  showSuccess: () => {},
  showError: () => {},
  showWarning: () => {},
  showInfo: () => {},
  showFromError: () => {},
  showConfirm: noopConfirm,
  resolveConfirm: () => {},
  dismiss: () => {},
});

let nextIdCounter = 1;
function generateId(prefix: string): string {
  nextIdCounter += 1;
  return `${prefix}-${Date.now()}-${nextIdCounter}`;
}

export const NotificationProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [currentNotification, setCurrentNotification] = useState<NotificationItem | null>(null);
  const [confirmDialog, setConfirmDialog] = useState<ActiveConfirmDialog | null>(null);
  const [outletStack, setOutletStack] = useState<symbol[]>([]);

  const currentNotificationRef = useRef<NotificationItem | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    currentNotificationRef.current = currentNotification;
  }, [currentNotification]);

  const clearDismissTimer = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => clearDismissTimer();
  }, [clearDismissTimer]);

  const dismiss = useCallback(
    (id?: string) => {
      clearDismissTimer();
      setCurrentNotification((prev) => {
        if (!prev) return null;
        if (id && prev.id !== id) return prev;
        return null;
      });
    },
    [clearDismissTimer],
  );

  const scheduleAutoDismiss = useCallback(
    (item: NotificationItem) => {
      clearDismissTimer();
      if (item.persistent || item.durationMs <= 0) return;
      timerRef.current = setTimeout(() => {
        setCurrentNotification((prev) => (prev?.id === item.id ? null : prev));
      }, item.durationMs);
    },
    [clearDismissTimer],
  );

  const showNotification = useCallback(
    (type: NotificationType, title: string, message?: string, options?: NotificationOptions) => {
      const now = Date.now();
      const fingerprint = computeNotificationFingerprint(type, title, message, options?.dedupeKey);

      if (shouldDeduplicateNotification(currentNotificationRef.current, fingerprint, now)) {
        const refreshed: NotificationItem = {
          ...currentNotificationRef.current!,
          action: options?.action ?? currentNotificationRef.current!.action,
          createdAt: now,
        };
        setCurrentNotification(refreshed);
        scheduleAutoDismiss(refreshed);
        return;
      }

      const item = buildNotificationItem(generateId('notif'), type, title, message, options, now);
      setCurrentNotification(item);
      scheduleAutoDismiss(item);
    },
    [scheduleAutoDismiss],
  );

  const showSuccess = useCallback(
    (title: string, message?: string, options?: NotificationOptions) => {
      showNotification('success', title, message, options);
    },
    [showNotification],
  );

  const showError = useCallback(
    (title: string, message?: string, options?: NotificationOptions) => {
      showNotification('error', title, message, options);
    },
    [showNotification],
  );

  const showWarning = useCallback(
    (title: string, message?: string, options?: NotificationOptions) => {
      showNotification('warning', title, message, options);
    },
    [showNotification],
  );

  const showInfo = useCallback(
    (title: string, message?: string, options?: NotificationOptions) => {
      showNotification('info', title, message, options);
    },
    [showNotification],
  );

  const showFromError = useCallback(
    (
      error: unknown,
      contextTitle?: string,
      options?: NotificationOptions & { onRetry?: () => void },
    ) => {
      const mapped = mapErrorToNotification(error, contextTitle);
      const retryAction: NotificationAction | undefined =
        options?.action ??
        (mapped.retryable && options?.onRetry
          ? {
              label: mapped.actionLabel ?? 'Retry',
              onPress: options.onRetry,
            }
          : undefined);

      showNotification(mapped.type, mapped.title, mapped.message, {
        ...options,
        action: retryAction,
      });
    },
    [showNotification],
  );

  const showConfirm = useCallback((options: ConfirmDialogOptions): Promise<boolean> => {
    return new Promise<boolean>((resolve) => {
      setConfirmDialog((prev) => {
        // Resolve any previously superseded confirm safely as false
        if (prev) {
          try {
            prev.resolve(false);
          } catch {
            // ignore
          }
        }
        return {
          id: generateId('confirm'),
          title: options.title,
          message: options.message,
          confirmText: options.confirmText || 'Confirm',
          cancelText: options.cancelText || 'Cancel',
          destructive: Boolean(options.destructive),
          actions: options.actions,
          resolve,
          onConfirm: options.onConfirm,
          onCancel: options.onCancel,
        };
      });
    });
  }, []);

  const resolveConfirm = useCallback((confirmed: boolean) => {
    setConfirmDialog((prev) => {
      if (!prev) return null;
      const { resolve, onConfirm, onCancel } = prev;
      setTimeout(() => {
        try {
          if (confirmed) {
            onConfirm?.();
          } else {
            onCancel?.();
          }
        } finally {
          resolve(confirmed);
        }
      }, 0);
      return null;
    });
  }, []);

  const registerOutlet = useCallback((id: symbol) => {
    setOutletStack((prev) => {
      if (prev.includes(id)) return prev;
      return [...prev, id];
    });
  }, []);

  const unregisterOutlet = useCallback((id: symbol) => {
    setOutletStack((prev) => prev.filter((item) => item !== id));
  }, []);

  const activeOutletId = useMemo(() => selectActiveOutletId(outletStack), [outletStack]);

  const value = useMemo<NotificationContextValue>(
    () => ({
      currentNotification,
      confirmDialog,
      activeOutletId,
      registerOutlet,
      unregisterOutlet,
      showNotification,
      showSuccess,
      showError,
      showWarning,
      showInfo,
      showFromError,
      showConfirm,
      resolveConfirm,
      dismiss,
    }),
    [
      currentNotification,
      confirmDialog,
      activeOutletId,
      registerOutlet,
      unregisterOutlet,
      showNotification,
      showSuccess,
      showError,
      showWarning,
      showInfo,
      showFromError,
      showConfirm,
      resolveConfirm,
      dismiss,
    ],
  );

  return <NotificationContext.Provider value={value}>{children}</NotificationContext.Provider>;
};

export function useNotification(): NotificationContextValue {
  return useContext(NotificationContext);
}
