export interface BranchLocation {
  slug: 'charoli' | 'alephata';
  displayName: string;
  shortName: string;
  locality: string;
  openingHoursDisplay: string;
  openingHoursDetail: string;
  streetAddress: string;
  addressVerified: boolean;
  googleMapsUrl: string;
  serviceNote: string;
}

export interface BusinessContactConfig {
  brandName: string;
  tagline: string;
  canonicalDomain: string;
  canonicalOrigin: string;
  employeePortalOrigin: string;
  /**
   * Official business phone number. Intentionally blank until verified.
   */
  businessPhoneNumber: string;
  /**
   * Official WhatsApp Business phone number in international format without '+' or spaces
   * (for example, '91XXXXXXXXXX'). Intentionally blank until official number is provisioned.
   */
  businessWhatsAppNumber: string;
  /**
   * Public business mailboxes. Kept blank until domain email hosting is approved and verified.
   */
  businessEmailInfo: string;
  businessEmailSupport: string;
  /**
   * Public enquiry submission endpoint URL (e.g., Formspree/Worker endpoint once approved).
   * Intentionally blank until an approved submission backend is configured.
   */
  enquirySubmissionEndpoint: string;
}

/**
 * Central website configuration. Update branch details, official phone/WhatsApp,
 * and email addresses here once business records are confirmed.
 */
export const BUSINESS_PHONE_NUMBER = '';
export const BUSINESS_WHATSAPP_NUMBER = '';

export const SITE_CONFIG: BusinessContactConfig = {
  brandName: 'Super Laundry and DryClean',
  tagline: 'Laundry & Dry Cleaning Services',
  canonicalDomain: 'superdrycleaning.com',
  canonicalOrigin: 'https://superdrycleaning.com',
  employeePortalOrigin: 'https://app.superdrycleaning.com',
  businessPhoneNumber: BUSINESS_PHONE_NUMBER,
  businessWhatsAppNumber: BUSINESS_WHATSAPP_NUMBER,
  businessEmailInfo: '',
  businessEmailSupport: '',
  enquirySubmissionEndpoint: '',
};

export const BRANCH_LOCATIONS: readonly BranchLocation[] = [
  {
    slug: 'charoli',
    displayName: 'Super Laundry and DryClean — Charoli',
    shortName: 'Charoli',
    locality: 'Charoli',
    openingHoursDisplay: '9:00 AM to 8:00 PM',
    openingHoursDetail: 'Operating hours: 9:00 AM to 8:00 PM',
    streetAddress: '',
    addressVerified: false,
    googleMapsUrl: '',
    serviceNote: 'Drop-off garment care counter serving Charoli.',
  },
  {
    slug: 'alephata',
    displayName: 'Super Laundry and DryClean — Alephata',
    shortName: 'Alephata',
    locality: 'Alephata',
    openingHoursDisplay: '9:00 AM to 8:00 PM',
    openingHoursDetail: 'Operating hours: 9:00 AM to 8:00 PM',
    streetAddress: '',
    addressVerified: false,
    googleMapsUrl: '',
    serviceNote: 'Drop-off garment care counter serving Alephata.',
  },
];

export function hasConfiguredPhone(): boolean {
  return SITE_CONFIG.businessPhoneNumber.replace(/\D/g, '').length >= 10;
}

export function hasConfiguredWhatsApp(): boolean {
  return SITE_CONFIG.businessWhatsAppNumber.replace(/\D/g, '').length >= 10;
}

export function buildWhatsAppEnquiryUrl(message?: string): string | null {
  const digits = SITE_CONFIG.businessWhatsAppNumber.replace(/\D/g, '');
  if (digits.length < 10) {
    return null;
  }
  const text = message?.trim();
  return text
    ? `https://wa.me/${digits}?text=${encodeURIComponent(text)}`
    : `https://wa.me/${digits}`;
}

export function hasConfiguredEmail(): boolean {
  return Boolean(SITE_CONFIG.businessEmailInfo.trim() || SITE_CONFIG.businessEmailSupport.trim());
}

export function hasEnquirySubmissionBackend(): boolean {
  return Boolean(SITE_CONFIG.enquirySubmissionEndpoint.trim());
}
