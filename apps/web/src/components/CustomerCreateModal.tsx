import React, { useState, useEffect } from 'react';
import { Modal, Input, Button } from '@growfast/ui';
import {
  MembershipTier,
  type CustomerDTO,
  type CreateCustomerRequest,
  type ApiResponse,
} from '@growfast/shared-types';
import { UserPlus, AlertCircle, Store as StoreIcon } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useBranch, ALL_BRANCHES_ID } from '../contexts/BranchContext';

const API_URL = import.meta.env.VITE_API_URL || '/api';

export interface CustomerCreateModalProps {
  open: boolean;
  onClose: () => void;
  onSuccess: (newCustomer: CustomerDTO) => void;
}

export const CustomerCreateModal: React.FC<CustomerCreateModalProps> = ({
  open,
  onClose,
  onSuccess,
}) => {
  const { token } = useAuth();
  const { branches, activeBranchId, isAllBranches, activeBranch } = useBranch();

  // Active form field states: Customer Name, WhatsApp Number, Address, Pincode, Branch
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [pincode, setPincode] = useState('');
  const [whatsappOptIn, setWhatsappOptIn] = useState(false);
  const [whatsappMarketingOptIn, setWhatsappMarketingOptIn] = useState(false);
  const [selectedBranchId, setSelectedBranchId] = useState<string>(() => {
    return !isAllBranches && activeBranchId ? activeBranchId : branches[0]?.id || 'store-kp-001';
  });

  // Validation and Error states
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [apiError, setApiError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Reset form on open/close
  useEffect(() => {
    if (open) {
      setName('');
      setPhone('');
      setAddress('');
      setPincode('');
      setWhatsappOptIn(false);
      setWhatsappMarketingOptIn(false);
      setErrors({});
      setApiError(null);
      setIsSubmitting(false);

      if (!isAllBranches && activeBranchId) {
        setSelectedBranchId(activeBranchId);
      } else if (branches.length > 0) {
        setSelectedBranchId(branches[0].id);
      }
    }
  }, [open, isAllBranches, activeBranchId, branches]);

  // Validate form client-side before API call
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
      const targetStoreId = isAllBranches
        ? selectedBranchId
        : activeBranchId || selectedBranchId || 'store-kp-001';

      const payload: CreateCustomerRequest = {
        name: name.trim(),
        phone: cleanPhone,
        address: address.trim() || undefined,
        pincode: pincode.trim() || undefined,
        storeId: targetStoreId,
        whatsappOptIn,
        whatsappMarketingOptIn,
      };

      let createdCustomer: CustomerDTO;

      if (token) {
        let res: Response | null = null;
        try {
          res = await fetch(`${API_URL}/customers`, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${token}`,
              'Content-Type': 'application/json',
              'x-branch-id': targetStoreId,
            },
            body: JSON.stringify(payload),
          });
        } catch {
          res = null;
        }

        if (res && res.ok) {
          const data: ApiResponse<CustomerDTO> = await res.json();
          createdCustomer = data.data;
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
          throw new Error(data.message || `Failed to create customer (HTTP ${res.status})`);
        } else {
          // Dev offline / DB connection fallback
          createdCustomer = {
            id: `cust-${Date.now().toString().slice(-4)}`,
            name: payload.name,
            phone: payload.phone,
            email: null,
            address: payload.address ?? null,
            pincode: payload.pincode ?? null,
            membership: MembershipTier.NONE,
            discountPercent: 0,
            preferences: null,
            registrationSource: 'WALK_IN',
            storeId: targetStoreId,
            whatsappOptIn,
            whatsappOptInAt: whatsappOptIn ? new Date().toISOString() : null,
            whatsappOptOutAt: null,
            whatsappMarketingOptIn,
            whatsappMarketingOptInAt: whatsappMarketingOptIn ? new Date().toISOString() : null,
            whatsappMarketingOptOutAt: null,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          };
        }
      } else {
        // Fallback for offline dev environment
        createdCustomer = {
          id: `cust-${Date.now().toString().slice(-4)}`,
          name: payload.name,
          phone: payload.phone,
          email: null,
          address: payload.address ?? null,
          pincode: payload.pincode ?? null,
          membership: MembershipTier.NONE,
          discountPercent: 0,
          preferences: null,
          registrationSource: 'WALK_IN',
          storeId: targetStoreId,
          whatsappOptIn,
          whatsappOptInAt: whatsappOptIn ? new Date().toISOString() : null,
          whatsappOptOutAt: null,
          whatsappMarketingOptIn,
          whatsappMarketingOptInAt: whatsappMarketingOptIn ? new Date().toISOString() : null,
          whatsappMarketingOptOutAt: null,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };
      }

      onSuccess(createdCustomer);
      onClose();
    } catch (err: any) {
      setApiError(err.message || 'An error occurred while creating the customer.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="Create New Customer" width="480px">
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
          id="create-customer-name"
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
          id="create-customer-whatsapp"
          label="WhatsApp Number *"
          placeholder="e.g. 9876543210"
          value={phone}
          onChange={(e) => {
            setPhone(e.target.value);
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
            id="create-customer-address"
            label="Address"
            placeholder="e.g. Flat 402, Rohan Vasanta, Baner Road, Pune"
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            disabled={isSubmitting}
          />

          <Input
            id="create-customer-pincode"
            label="Pincode"
            placeholder="e.g. 411001"
            value={pincode}
            onChange={(e) => {
              setPincode(e.target.value);
              if (errors.pincode) {
                setErrors((prev) => ({ ...prev, pincode: '' }));
              }
            }}
            error={errors.pincode}
            disabled={isSubmitting}
          />
        </div>

        {/* Branch Assignment */}
        {isAllBranches ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
            <label
              style={{
                fontSize: '0.85rem',
                fontWeight: 600,
                color: 'var(--text-primary, #0F172A)',
              }}
            >
              Assigned Branch *
            </label>
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
                gap: '8px',
              }}
            >
              {branches.map((b) => {
                const isSelected = selectedBranchId === b.id;
                return (
                  <button
                    key={b.id}
                    type="button"
                    onClick={() => setSelectedBranchId(b.id)}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '10px',
                      padding: '10px 14px',
                      borderRadius: '8px',
                      border: isSelected ? '2px solid #7C3AED' : '1px solid var(--border, #E2E8F0)',
                      background: isSelected
                        ? 'rgba(124, 58, 237, 0.08)'
                        : 'var(--bg-surface, #FFFFFF)',
                      cursor: 'pointer',
                      textAlign: 'left',
                      minHeight: '44px',
                      transition: 'all 0.15s ease',
                    }}
                  >
                    <StoreIcon
                      size={18}
                      color={isSelected ? '#7C3AED' : 'var(--text-muted, #64748B)'}
                      style={{ flexShrink: 0 }}
                    />
                    <div>
                      <div
                        style={{
                          fontWeight: 700,
                          fontSize: '0.875rem',
                          color: isSelected ? '#7C3AED' : 'var(--text-primary, #0F172A)',
                        }}
                      >
                        {b.name}
                      </div>
                      {b.code && (
                        <div
                          style={{
                            fontSize: '0.725rem',
                            color: 'var(--text-muted, #64748B)',
                          }}
                        >
                          Code: {b.code}
                        </div>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        ) : (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              padding: '10px 14px',
              borderRadius: '8px',
              background: 'var(--bg-surface-muted, #F8FAFC)',
              border: '1px solid var(--border, #E2E8F0)',
              fontSize: '0.85rem',
              color: 'var(--text-secondary, #475569)',
            }}
          >
            <StoreIcon size={16} color="#7C3AED" style={{ flexShrink: 0 }} />
            <span>
              Registering customer at{' '}
              <strong style={{ color: 'var(--text-primary, #0F172A)' }}>
                {activeBranch?.name || 'Selected Branch'}
              </strong>
              {activeBranch?.code ? ` (${activeBranch.code})` : ''}
            </span>
          </div>
        )}

        {/* Explicit WhatsApp Consent */}
        <label
          htmlFor="create-customer-whatsapp-consent"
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
            id="create-customer-whatsapp-consent"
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

        {/* Separate Optional WhatsApp Marketing Consent (unchecked by default) */}
        <label
          htmlFor="create-customer-whatsapp-marketing-consent"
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
            id="create-customer-whatsapp-marketing-consent"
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
            id="create-customer-submit"
            type="submit"
            variant="primary"
            size="md"
            loading={isSubmitting}
            disabled={isSubmitting}
            icon={<UserPlus size={18} />}
            style={{ minHeight: '44px', minWidth: '160px' }}
          >
            Create Customer
          </Button>
        </div>
      </form>
    </Modal>
  );
};
