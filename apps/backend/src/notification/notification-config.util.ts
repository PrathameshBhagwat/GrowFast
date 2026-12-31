/**
 * Parse NOTIFICATION_WORKER_ENABLED strictly as an opt-in flag.
 * Returns true only when explicitly set to "true" (ignoring surrounding quotes,
 * whitespace, and casing) so unset, empty, or false-like values never enable
 * background polling or immediate notification dispatch.
 */
export function isNotificationWorkerEnabled(rawValue: string | undefined): boolean {
  if (!rawValue) return false;
  const normalized = rawValue
    .trim()
    .replace(/^['"]+|['"]+$/g, '')
    .trim()
    .toLowerCase();
  return normalized === 'true';
}

/**
 * Normalize a phone number to E.164 (+<country><number>) for WhatsApp dispatch.
 *
 * Rules:
 * - Already formatted international E.164 (+<8..15 digits>, non-zero country code): preserved,
 *   while rejecting malformed Indian +91 numbers (e.g., double country codes like +9191...).
 * - International 00-prefixed numbers (00<8..15 digits>): converted to +<digits>.
 * - 12-digit 91-prefixed Indian mobile numbers (91[6-9]XXXXXXXXX): converted to +91[6-9]XXXXXXXXX.
 * - 11-digit trunk-0 Indian mobile numbers (0[6-9]XXXXXXXXX): converted to +91[6-9]XXXXXXXXX.
 * - 10-digit Indian mobile numbers ([6-9]XXXXXXXXX): converted to +91[6-9]XXXXXXXXX.
 * - Returns null for empty, invalid, double-prefixed, or ambiguous unprefixed non-Indian
 *   numbers so foreign numbers are never silently prefixed with +91.
 */
export function normalizeWhatsAppPhone(rawPhone: string | null | undefined): string | null {
  if (!rawPhone || typeof rawPhone !== 'string') {
    return null;
  }

  const trimmed = rawPhone.trim();
  if (!trimmed) {
    return null;
  }

  if (/[^0-9+\s\-().]/.test(trimmed) || trimmed.indexOf('+', 1) !== -1) {
    return null;
  }

  const hasLeadingPlus = trimmed.startsWith('+');
  const digits = trimmed.replace(/\D/g, '');
  if (!digits) {
    return null;
  }

  // Handle explicit international prefix: "+..." or "00..."
  if (hasLeadingPlus || digits.startsWith('00')) {
    const intlDigits = hasLeadingPlus ? digits : digits.slice(2);
    if (!/^[1-9]\d{7,14}$/.test(intlDigits)) {
      return null;
    }
    // Prevent double country codes or malformed Indian numbers under +91
    if (intlDigits.startsWith('91') && !/^91[6-9]\d{9}$/.test(intlDigits)) {
      return null;
    }
    return `+${intlDigits}`;
  }

  // Existing 91-prefixed Indian mobile number (12 digits) without '+'
  if (/^91[6-9]\d{9}$/.test(digits)) {
    return `+${digits}`;
  }

  // Trunk-0 Indian mobile number (11 digits)
  if (/^0[6-9]\d{9}$/.test(digits)) {
    return `+91${digits.slice(1)}`;
  }

  // Valid Indian 10-digit mobile number (starts with 6, 7, 8, or 9)
  if (/^[6-9]\d{9}$/.test(digits)) {
    return `+91${digits}`;
  }

  // Ambiguous unprefixed non-Indian or malformed number — do not guess country code
  return null;
}
