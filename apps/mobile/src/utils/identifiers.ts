/**
 * Canonical mobile identifier and display-label helpers.
 * Ensures internal database primary keys (CUIDs, UUIDs, temporary IDs) are
 * never exposed in customer-facing or staff-facing UI surfaces.
 */

export interface CustomerIdentifiable {
  id?: string | null;
  customerCode?: string | null;
}

export interface StaffIdentifiable {
  role?: string | null;
  storeName?: string | null;
  branchName?: string | null;
}

const CANONICAL_CUSTOMER_CODE_RE = /^CUS-[A-Z0-9-]+$/i;
const CUID_RE = /^c[a-z0-9]{20,}$/i;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const INTERNAL_PREFIX_RE = /^(cust|emp|store|ord|pay|del|local|draft|temp)[_-]/i;

const ROLE_DISPLAY_LABELS: Record<string, string> = {
  OWNER: 'Owner',
  COUNTER: 'Counter Staff',
  WORKER: 'Workshop Staff',
  DELIVERY: 'Delivery Staff',
};

/**
 * Returns true if the supplied string appears to be an internal DB/local key
 * rather than a human-friendly business identifier.
 */
export function isInternalRecordId(value?: string | null): boolean {
  if (!value) return false;
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (CANONICAL_CUSTOMER_CODE_RE.test(trimmed)) return false;
  return CUID_RE.test(trimmed) || UUID_RE.test(trimmed) || INTERNAL_PREFIX_RE.test(trimmed);
}

/**
 * Returns true if the string matches the canonical `CUS-XXXXXX` format.
 */
export function isValidCustomerCode(value?: string | null): boolean {
  if (!value) return false;
  return CANONICAL_CUSTOMER_CODE_RE.test(value.trim());
}

/**
 * Extracts the safe business customer code (`CUS-XXXXXX`) for display.
 * Returns `null` when only an internal database/offline ID exists so UI never
 * leaks raw PKs or fabricated pseudo-numeric slices.
 */
export function formatCustomerCode(customer?: CustomerIdentifiable | null): string | null {
  if (!customer) return null;

  const rawCode = typeof customer.customerCode === 'string' ? customer.customerCode.trim() : '';
  if (rawCode && !isInternalRecordId(rawCode)) {
    return rawCode.toUpperCase();
  }

  const rawId = typeof customer.id === 'string' ? customer.id.trim() : '';
  if (rawId && CANONICAL_CUSTOMER_CODE_RE.test(rawId)) {
    return rawId.toUpperCase();
  }

  return null;
}

/**
 * Returns the customer's business code if present, or a clean status label.
 */
export function formatCustomerDisplayId(
  customer?: CustomerIdentifiable | null,
  fallback: string = 'New Customer',
): string {
  return formatCustomerCode(customer) ?? fallback;
}

/**
 * Normalizes a customer search query for lookup.
 * Strips optional `#` prefix when staff enter `#CUS-000001`.
 */
export function normalizeCustomerSearchQuery(query: string): string {
  const trimmed = query.trim();
  if (trimmed.startsWith('#')) {
    const withoutHash = trimmed.slice(1).trim();
    if (withoutHash) {
      return withoutHash;
    }
  }
  return trimmed;
}

/**
 * Converts a Role enum string into a human-readable label.
 */
export function formatStaffRoleLabel(role?: string | null): string {
  if (!role) return 'Staff';
  const normalized = role.trim().toUpperCase();
  return ROLE_DISPLAY_LABELS[normalized] ?? normalized;
}

/**
 * Builds a clean secondary line for staff directory rows and settings cards
 * without exposing raw employee database IDs.
 */
export function formatStaffRoleSubtitle(staff?: StaffIdentifiable | null): string {
  if (!staff) return 'Staff Account';
  const roleLabel = formatStaffRoleLabel(staff.role);
  const branchLabel = (staff.branchName ?? staff.storeName ?? '').trim();
  if (branchLabel) {
    return `${roleLabel} • ${branchLabel}`;
  }
  return `${roleLabel} Account`;
}
