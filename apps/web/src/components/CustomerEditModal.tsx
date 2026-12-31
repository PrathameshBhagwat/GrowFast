import React, { useState, useEffect } from 'react';
import { Modal, Input, Select, Button } from '@growfast/ui';
import {
  MembershipTier,
  type CustomerDTO,
  type UpdateCustomerRequest,
  type ApiResponse,
} from '@growfast/shared-types';
import { Edit3, AlertCircle } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';

const API_URL = import.meta.env.VITE_API_URL || '/api';

export interface CustomerEditModalProps {
  open: boolean;
  customer: CustomerDTO;
  onClose: () => void;
  onSuccess: (updatedCustomer: CustomerDTO) => void;
}

const MEMBERSHIP_OPTIONS = [
  { value: MembershipTier.NONE, label: 'None (Standard)' },
  { value: MembershipTier.SILVER, label: 'Silver (5% Discount)' },
  { value: MembershipTier.GOLD, label: 'Gold (10% Discount)' },
  { value: MembershipTier.PLATINUM, label: 'Platinum (15% Discount)' },
];

export const CustomerEditModal: React.FC<CustomerEditModalProps> = ({
  open,
  customer,
  onClose,
  onSuccess,
}) => {
  const { token } = useAuth();

  // Active form field states
  const [name, setName] = useState(customer.name);
  const [phone, setPhone] = useState(customer.phone);
  const [address, setAddress] = useState(customer.address || '');
  const [pincode, setPincode] = useState(customer.pincode || '');
  const [membership, setMembership] = useState<string>(customer.membership || MembershipTier.NONE);
  const [discountPercent, setDiscountPercent] = useState<string>(
    String(customer.discountPercent ?? 0),
  );
  const [whatsappOptIn, setWhatsappOptIn] = useState<boolean>(Boolean(customer.whatsappOptIn));
  const [whatsappMarketingOptIn, setWhatsappMarketingOptIn] = useState<boolean>(
    Boolean(customer.whatsappMarketingOptIn),
  );

  // Validation & Error states
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [apiError, setApiError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Populate/Reset form state whenever modal opens or customer prop changes
  useEffect(() => {
    if (open && customer) {
      setName(customer.name);
      setPhone(customer.phone);
      setAddress(customer.address || '');
      setPincode(customer.pincode || '');
      setMembership(customer.membership || MembershipTier.NONE);
      setDiscountPercent(String(customer.discountPercent ?? 0));
      setWhatsappOptIn(Boolean(customer.whatsappOptIn));
      setWhatsappMarketingOptIn(Boolean(customer.whatsappMarketingOptIn));
      setErrors({});
      setApiError(null);
      setIsSubmitting(false);
    }
  }, [open, customer]);

  // Auto update discount percent when membership changes
  const handleMembershipChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const val = e.target.value;
    setMembership(val);
    if (val === MembershipTier.SILVER) setDiscountPercent('5');
    else if (val === MembershipTier.GOLD) setDiscountPercent('10');
    else if (val === MembershipTier.PLATINUM) setDiscountPercent('15');
    else setDiscountPercent('0');
  };

  // Validate form fields before API call
  const validateForm = (): boolean => {
    const newErrors: Record<string, string> = {};

    const trimmedName = name.trim();
    if (!trimmedName) {
      newErrors.name = 'Customer name is required';
    }

    const trimmedPhone = phone.trim().replace(/[\s\-()]/g, '');
    if (!trimmedPhone) {
      newErrors.phone = 'WhatsApp number is required';
    } else if (!/^\+?[0-9]{10,15}$/.test(trimmedPhone)) {
      newErrors.phone = 'Enter a valid 10 to 15-digit WhatsApp number';
    }

    if (pincode.trim() && !/^[A-Za-z0-9\s\-]{3,10}$/.test(pincode.trim())) {
      newErrors.pincode = 'Enter a valid pincode';
    }

    const disc = parseFloat(discountPercent);
    if (isNaN(disc) || disc < 0 || disc > 100) {
      newErrors.discountPercent = 'Discount must be between 0% and 100%';
    }

    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setApiError(null);

    if (!validateForm()) return;

    setIsSubmitting(true);

    try {
      const cleanPhone = phone.trim().replace(/[\s\-()]/g, '');

      const payload: UpdateCustomerRequest = {
        name: name.trim(),
        phone: cleanPhone,
        address: address.trim() || null,
        pincode: pincode.trim() || null,
        membership: membership as MembershipTier,
        discountPercent: parseFloat(discountPercent) || 0,
        whatsappOptIn,
        whatsappMarketingOptIn,
      };

      let updatedResult: CustomerDTO;

      if (token) {
        let res: Response | null = null;
        try {
          res = await fetch(`${API_URL}/customers/${customer.id}`, {
            method: 'PATCH',
            headers: {
              Authorization: `Bearer ${token}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify(payload),
          });
        } catch {
          res = null;
        }

        if (res && res.ok) {
          const data: ApiResponse<CustomerDTO> = await res.json();
          updatedResult = data.data;
        } else if (res && res.status === 409) {
          const data = await res.json().catch(() => ({}));
          const msg =
            data.message || `A customer with WhatsApp number ${cleanPhone} already exists.`;
          setErrors((prev) => ({
            ...prev,
            phone: msg,
          }));
          throw new Error(msg);
        } else if (res && res.status > 0 && res.status < 500) {
          const data = await res.json().catch(() => ({}));
          throw new Error(data.message || `Failed to update customer (HTTP ${res.status})`);
        } else {
          const data = res ? await res.json().catch(() => ({})) : {};
          throw new Error(
            data.message ||
              (res
                ? `Failed to update customer (HTTP ${res.status}). Please try again.`
                : 'Unable to reach the server. Changes were not saved.'),
          );
        }
      } else {
        throw new Error('Authentication required. Please sign in and try again.');
      }

      onSuccess(updatedResult);
      onClose();
    } catch (err: any) {
      setApiError(err.message || 'An error occurred while updating customer details.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title={`Edit Customer (${customer.id})`} width="520px">
      <form
        onSubmit={handleSubmit}
        style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}
      >
        {apiError && (
          <div
            style={{
              padding: '12px 16px',
              borderRadius: '8px',
              background: '#FEF2F2',
              border: '1px solid #FCA5A5',
              color: '#991B1B',
              fontSize: '0.875rem',
              display: 'flex',
              alignItems: 'center',
              gap: '10px',
            }}
          >
            <AlertCircle size={18} color="#DC2626" style={{ flexShrink: 0 }} />
            <span>{apiError}</span>
          </div>
        )}

        {/* Customer Name */}
        <Input
          id="edit-customer-name"
          label="Customer Name *"
          placeholder="e.g. Rahul Sharma"
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            if (errors.name) {
              setErrors((prev) => ({ ...prev, name: '' }));
            }
          }}
          error={errors.name}
          disabled={isSubmitting}
          autoFocus
        />

        {/* WhatsApp Number (Single primary contact field) */}
        <Input
          id="edit-customer-whatsapp"
          label="WhatsApp Number *"
          placeholder="e.g. 9876543210"
          value={phone}
          onChange={(e) => {
            const nextPhone = e.target.value;
            setPhone(nextPhone);
            const cleanNext = nextPhone.trim().replace(/[\s\-()]/g, '');
            const cleanOriginal = (customer.phone || '').trim().replace(/[\s\-()]/g, '');
            if (cleanNext !== cleanOriginal) {
              setWhatsappOptIn(false);
              setWhatsappMarketingOptIn(false);
            }
            if (errors.phone) {
              setErrors((prev) => ({ ...prev, phone: '' }));
            }
          }}
          error={errors.phone}
          disabled={isSubmitting}
        />

        {/* Address and Pincode */}
        <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: '12px' }}>
          <Input
            id="edit-customer-address"
            label="Address"
            placeholder="e.g. Flat 402, Rohan Vasanta, Baner Road, Pune"
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            disabled={isSubmitting}
          />

          <Input
            id="edit-customer-pincode"
            label="Pincode"
            placeholder="e.g. 411001"
            value={pincode}
            onChange={(e) => setPincode(e.target.value)}
            error={errors.pincode}
            disabled={isSubmitting}
          />
        </div>

        {/* Membership & Discount Section */}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
          <Select
            id="edit-customer-membership"
            label="Membership Tier"
            options={MEMBERSHIP_OPTIONS}
            value={membership}
            onChange={handleMembershipChange}
            disabled={isSubmitting}
          />

          <Input
            id="edit-customer-discount"
            label="Discount %"
            type="number"
            min="0"
            max="100"
            value={discountPercent}
            onChange={(e) => setDiscountPercent(e.target.value)}
            error={errors.discountPercent}
            disabled={isSubmitting}
          />
        </div>

        {/* Explicit WhatsApp Consent */}
        <label
          htmlFor="edit-customer-whatsapp-consent"
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '10px',
            minHeight: '44px',
            padding: '10px 12px',
            borderRadius: '8px',
            border: '1px solid var(--border, #E2E8F0)',
            background: whatsappOptIn
              ? 'var(--bg-success-subtle, #F0FDF4)'
              : 'var(--bg-surface-muted, #F8FAFC)',
            cursor: isSubmitting ? 'not-allowed' : 'pointer',
            userSelect: 'none',
          }}
        >
          <input
            id="edit-customer-whatsapp-consent"
            type="checkbox"
            checked={whatsappOptIn}
            onChange={(e) => setWhatsappOptIn(e.target.checked)}
            disabled={isSubmitting}
            style={{
              width: '18px',
              height: '18px',
              flexShrink: 0,
              accentColor: '#16A34A',
              cursor: isSubmitting ? 'not-allowed' : 'pointer',
            }}
          />
          <span
            style={{
              fontSize: '0.875rem',
              lineHeight: '1.35',
              color: 'var(--text-primary, #0F172A)',
              fontWeight: 500,
            }}
          >
            I agree to receive WhatsApp order updates and notifications.
          </span>
        </label>

        {/* Separate Optional WhatsApp Marketing Consent */}
        <label
          htmlFor="edit-customer-whatsapp-marketing-consent"
          style={{
            display: 'flex',
            alignItems: 'flex-start',
            gap: '10px',
            minHeight: '44px',
            padding: '10px 12px',
            borderRadius: '8px',
            border: '1px solid var(--border, #E2E8F0)',
            background: whatsappMarketingOptIn
              ? 'var(--bg-success-subtle, #F0FDF4)'
              : 'var(--bg-surface-muted, #F8FAFC)',
            cursor: isSubmitting ? 'not-allowed' : 'pointer',
            userSelect: 'none',
          }}
        >
          <input
            id="edit-customer-whatsapp-marketing-consent"
            type="checkbox"
            checked={whatsappMarketingOptIn}
            onChange={(e) => setWhatsappMarketingOptIn(e.target.checked)}
            disabled={isSubmitting}
            style={{
              width: '18px',
              height: '18px',
              marginTop: '2px',
              flexShrink: 0,
              accentColor: '#16A34A',
              cursor: isSubmitting ? 'not-allowed' : 'pointer',
            }}
          />
          <span
            style={{
              fontSize: '0.84rem',
              lineHeight: '1.35',
              color: 'var(--text-primary, #0F172A)',
              fontWeight: 500,
            }}
          >
            I agree to receive promotional offers, discounts and welcome messages from Super Laundry
            and DryClean on WhatsApp. I can opt out anytime.
          </span>
        </label>

        {/* Modal Actions */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'flex-end',
            gap: '12px',
            marginTop: '8px',
            paddingTop: '16px',
            borderTop: '1px solid var(--border)',
          }}
        >
          <Button
            type="button"
            variant="outline"
            size="md"
            onClick={onClose}
            disabled={isSubmitting}
            style={{ minHeight: '44px', minWidth: '88px' }}
          >
            Cancel
          </Button>
          <Button
            id="edit-customer-submit"
            type="submit"
            variant="primary"
            size="md"
            loading={isSubmitting}
            disabled={isSubmitting}
            icon={<Edit3 size={18} />}
            style={{ minHeight: '44px', minWidth: '150px' }}
          >
            Save Changes
          </Button>
        </div>
      </form>
    </Modal>
  );
};
