import { CustomerDTO } from '@growfast/shared-types';

export interface ActiveCustomerSelectionState {
  selectedCustomer: CustomerDTO | null;
  manualCustomerName: string;
  manualCustomerPhone: string;
  manualCustomerAddress: string;
  manualCustomerPincode: string;
  manualWhatsappOptIn: boolean;
  manualWhatsappMarketingOptIn: boolean;
}

/**
 * Applies a newly selected `CustomerDTO` immediately and clears any leftover
 * manual/offline customer fields and consent flags so stale details from a
 * previous selection can never leak across views or submission payloads.
 */
export function applyCustomerSelection(customer: CustomerDTO): ActiveCustomerSelectionState {
  return {
    selectedCustomer: customer,
    manualCustomerName: '',
    manualCustomerPhone: '',
    manualCustomerAddress: '',
    manualCustomerPincode: '',
    manualWhatsappOptIn: false,
    manualWhatsappMarketingOptIn: false,
  };
}

/**
 * Clears the active customer and resets all manual/offline customer fields and
 * consent flags back to their safe defaults.
 */
export function clearCustomerSelection(): ActiveCustomerSelectionState {
  return {
    selectedCustomer: null,
    manualCustomerName: '',
    manualCustomerPhone: '',
    manualCustomerAddress: '',
    manualCustomerPincode: '',
    manualWhatsappOptIn: false,
    manualWhatsappMarketingOptIn: false,
  };
}

/**
 * Resolves the authoritative customer display values for headers/cards/receipts,
 * giving strict priority to `selectedCustomer` whenever present.
 */
export function resolveDisplayedCustomerDetails(state: ActiveCustomerSelectionState): {
  customerId: string;
  name: string;
  phone: string;
  address: string | null;
  discountPercent: number;
  isOfflineManual: boolean;
} {
  if (state.selectedCustomer) {
    return {
      customerId: state.selectedCustomer.id,
      name: state.selectedCustomer.name || state.manualCustomerName || 'Walk-in Customer',
      phone: state.selectedCustomer.phone || state.manualCustomerPhone || 'No phone provided',
      address: state.selectedCustomer.address ?? null,
      discountPercent: state.selectedCustomer.discountPercent || 0,
      isOfflineManual: false,
    };
  }

  return {
    customerId: 'cust-offline-temp',
    name: state.manualCustomerName.trim() || 'Walk-in Customer',
    phone: state.manualCustomerPhone.trim() || 'No phone provided',
    address: null,
    discountPercent: 0,
    isOfflineManual: Boolean(state.manualCustomerName.trim() || state.manualCustomerPhone.trim()),
  };
}

/**
 * Resolves the customer ID to send in `CreateOrderRequest`, ensuring switching
 * away from a resumed draft customer never falls back to a stale `draft.customerId`.
 */
export function resolveSubmissionCustomerId(selectedCustomer: CustomerDTO | null): string {
  return selectedCustomer?.id || 'cust-offline-temp';
}

/**
 * Checks whether an async search response still corresponds to the latest issued request.
 */
export function isLatestCustomerSearchResponse(
  requestSeq: number,
  latestIssuedSeq: number,
): boolean {
  return requestSeq > 0 && requestSeq === latestIssuedSeq;
}
