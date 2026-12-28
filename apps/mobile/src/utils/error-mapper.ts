/**
 * Centralized error-to-notification mapper for the GrowFast mobile app.
 * Translates raw HTTP, domain, network, and storage errors into clear,
 * actionable user messages with retry eligibility hints.
 */

export type NotificationType = 'success' | 'error' | 'warning' | 'info';

export interface MappedErrorDescriptor {
  type: 'error' | 'warning';
  title: string;
  message: string;
  statusCode?: number;
  code?: string;
  retryable: boolean;
  actionLabel?: string;
}

function extractStatusCode(error: unknown): number | undefined {
  if (!error || typeof error !== 'object') return undefined;
  const record = error as Record<string, unknown>;
  const raw = record.statusCode ?? record.status;
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return raw;
  }
  return undefined;
}

function extractErrorCode(error: unknown): string | undefined {
  if (!error || typeof error !== 'object') return undefined;
  const record = error as Record<string, unknown>;
  if (typeof record.code === 'string' && record.code.trim()) {
    return record.code.trim();
  }
  return undefined;
}

function extractRawMessage(error: unknown): string {
  if (typeof error === 'string') return error.trim();
  if (error instanceof Error) return error.message.trim();
  if (error && typeof error === 'object') {
    const record = error as Record<string, unknown>;
    if (Array.isArray(record.message)) {
      return record.message
        .filter((item): item is string => typeof item === 'string')
        .join(', ')
        .trim();
    }
    if (typeof record.message === 'string') {
      return record.message.trim();
    }
    if (typeof record.error === 'string') {
      return record.error.trim();
    }
  }
  return '';
}

function sanitizeMessage(raw: string, fallback: string): string {
  if (!raw) return fallback;
  // Strip raw HTTP boilerplate or stack lines if accidentally included
  const firstLine = raw.split(/\r?\n/)[0]?.trim() ?? '';
  if (!firstLine) return fallback;
  if (/^(TypeError|ReferenceError|SyntaxError):/i.test(firstLine)) {
    return fallback;
  }
  return firstLine;
}

export function mapErrorToNotification(
  error: unknown,
  contextTitle?: string,
): MappedErrorDescriptor {
  const statusCode = extractStatusCode(error);
  const code = extractErrorCode(error);
  const rawMessage = extractRawMessage(error);
  const lower = rawMessage.toLowerCase();

  // Express delivery unconfigured on selected branch
  if (lower.includes('express service is not configured')) {
    return {
      type: 'warning',
      title: contextTitle || 'Express Not Configured',
      message:
        'Express delivery is not enabled for this branch yet. Select Standard Delivery, or ask the Store Owner to configure Express surcharge in Store Settings.',
      statusCode: statusCode ?? 400,
      code: 'EXPRESS_NOT_CONFIGURED',
      retryable: false,
    };
  }

  // Timeout / Offline / Network failure
  if (
    code === 'TIMEOUT' ||
    code === 'NETWORK_ERROR' ||
    lower.includes('timed out') ||
    lower.includes('timeout') ||
    lower.includes('network request failed') ||
    lower.includes('failed to fetch') ||
    lower.includes('econnrefused') ||
    lower.includes('offline')
  ) {
    return {
      type: 'warning',
      title: contextTitle || 'Connection Issue',
      message: 'Could not reach the server cleanly. Check your connection and tap Retry.',
      statusCode,
      code: code ?? 'NETWORK_ERROR',
      retryable: true,
      actionLabel: 'Retry',
    };
  }

  // Authentication / PIN / Expired Session
  if (
    statusCode === 401 ||
    lower.includes('invalid pin') ||
    lower.includes('session expired') ||
    lower.includes('unauthorized')
  ) {
    const isPin = lower.includes('pin') || lower.includes('credentials');
    return {
      type: 'error',
      title: contextTitle || (isPin ? 'Invalid PIN' : 'Session Expired'),
      message: isPin
        ? 'The 4-digit PIN is incorrect. Please check and try again.'
        : 'Your login session has expired. Please sign in again to continue.',
      statusCode: 401,
      code: isPin ? 'INVALID_PIN' : 'UNAUTHORIZED',
      retryable: false,
    };
  }

  // Forbidden / Role / Branch Isolation
  if (
    statusCode === 403 ||
    lower.includes('forbidden') ||
    lower.includes('do not have permission') ||
    lower.includes('branch access')
  ) {
    return {
      type: 'error',
      title: contextTitle || 'Access Restricted',
      message: sanitizeMessage(
        rawMessage,
        'You do not have permission to perform this action on the selected branch.',
      ),
      statusCode: 403,
      code: 'FORBIDDEN',
      retryable: false,
    };
  }

  // Conflict / Duplicates / Payment Idempotency / Already Settled
  if (
    statusCode === 409 ||
    lower.includes('already exists') ||
    lower.includes('already settled') ||
    lower.includes('already paid') ||
    lower.includes('duplicate')
  ) {
    return {
      type: 'warning',
      title: contextTitle || 'Conflict Detected',
      message: sanitizeMessage(
        rawMessage,
        'This record or transaction was already updated. Refresh to see the latest state.',
      ),
      statusCode: 409,
      code: 'CONFLICT',
      retryable: false,
    };
  }

  // Not Found
  if (statusCode === 404 || lower.includes('not found')) {
    return {
      type: 'error',
      title: contextTitle || 'Not Found',
      message: sanitizeMessage(
        rawMessage,
        'The requested record could not be found. It may belong to another branch or was updated.',
      ),
      statusCode: 404,
      code: 'NOT_FOUND',
      retryable: false,
    };
  }

  // Photo / Storage failures
  if (
    lower.includes('photo') &&
    (lower.includes('upload') || lower.includes('failed') || lower.includes('camera'))
  ) {
    return {
      type: 'error',
      title: contextTitle || 'Photo Action Failed',
      message: sanitizeMessage(
        rawMessage,
        'Unable to process the garment photo right now. Please try again.',
      ),
      statusCode,
      code: 'PHOTO_ERROR',
      retryable: true,
      actionLabel: 'Retry',
    };
  }

  // Validation / Bad Request (400 / 422)
  if (statusCode === 400 || statusCode === 422) {
    return {
      type: 'error',
      title: contextTitle || 'Check Details',
      message: sanitizeMessage(rawMessage, 'Please review the entered fields and try again.'),
      statusCode,
      code: 'VALIDATION_ERROR',
      retryable: false,
    };
  }

  // Server 5xx
  if (statusCode !== undefined && statusCode >= 500) {
    return {
      type: 'error',
      title: contextTitle || 'Server Unavailable',
      message: 'The Super Laundry server ran into a temporary issue. Please try again in a moment.',
      statusCode,
      code: 'SERVER_ERROR',
      retryable: true,
      actionLabel: 'Retry',
    };
  }

  // Generic Fallback
  return {
    type: 'error',
    title: contextTitle || 'Action Failed',
    message: sanitizeMessage(
      rawMessage,
      'Something went wrong while completing this action. Please try again.',
    ),
    statusCode,
    code,
    retryable: statusCode === undefined || statusCode >= 500,
    actionLabel: statusCode === undefined || statusCode >= 500 ? 'Retry' : undefined,
  };
}
