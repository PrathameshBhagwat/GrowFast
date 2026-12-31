import React, { useState, useEffect, useRef } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ActivityIndicator,
  StyleSheet,
  Platform,
  ScrollView,
} from 'react-native';
import { CustomerDTO, CreateCustomerRequest, MembershipTier } from '@growfast/shared-types';
import { apiClient } from '../../api/client';
import { useNotification } from '../../contexts/NotificationContext';
import { formatCustomerCode, normalizeCustomerSearchQuery } from '../../utils/identifiers';
import { isLatestCustomerSearchResponse } from '../../utils/customer-selection';
import { WizardIcon } from './WizardIcon';

export interface ManualCustomerExtras {
  address?: string;
  pincode?: string;
  whatsappOptIn?: boolean;
  whatsappMarketingOptIn?: boolean;
}

export interface CustomerStepProps {
  selectedCustomer: CustomerDTO | null;
  onSelectCustomer: (customer: CustomerDTO) => void;
  onClearCustomer?: () => void;
  manualCustomerName: string;
  manualCustomerPhone: string;
  onChangeManualDetails: (name: string, phone: string, extras?: ManualCustomerExtras) => void;
  isConnected: boolean;
}

export function CustomerStep({
  selectedCustomer,
  onSelectCustomer,
  manualCustomerName,
  manualCustomerPhone,
  onChangeManualDetails,
  isConnected,
}: CustomerStepProps) {
  const { showInfo, showWarning, showFromError } = useNotification();
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<CustomerDTO[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const searchRequestSeqRef = useRef(0);

  // New customer quick-create form state
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [newName, setNewName] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [newAddress, setNewAddress] = useState('');
  const [newPincode, setNewPincode] = useState('');
  const [newWhatsappOptIn, setNewWhatsappOptIn] = useState(false);
  const [newWhatsappMarketingOptIn, setNewWhatsappMarketingOptIn] = useState(false);
  const [isCreating, setIsCreating] = useState(false);

  // Debounced search with monotonic request sequencing so slow older responses
  // never overwrite a newer query or selection state.
  useEffect(() => {
    if (!isConnected) {
      searchRequestSeqRef.current += 1;
      setSearchResults([]);
      setSearchError(null);
      setIsSearching(false);
      return;
    }

    const trimmed = searchQuery.trim();
    if (!trimmed || trimmed.length < 2) {
      searchRequestSeqRef.current += 1;
      setSearchResults([]);
      setSearchError(null);
      setIsSearching(false);
      return;
    }

    const requestSeq = ++searchRequestSeqRef.current;
    setIsSearching(true);
    setSearchError(null);

    const timer = setTimeout(async () => {
      try {
        const resp = await apiClient.customers.search(normalizeCustomerSearchQuery(trimmed), 1, 15);
        if (!isLatestCustomerSearchResponse(requestSeq, searchRequestSeqRef.current)) {
          return;
        }
        setSearchResults(resp.data || []);
        setSearchError(null);
      } catch (err: any) {
        if (!isLatestCustomerSearchResponse(requestSeq, searchRequestSeqRef.current)) {
          return;
        }
        setSearchError(err?.message || 'Failed to search customers');
        setSearchResults([]);
      } finally {
        if (isLatestCustomerSearchResponse(requestSeq, searchRequestSeqRef.current)) {
          setIsSearching(false);
        }
      }
    }, 350);

    return () => {
      searchRequestSeqRef.current += 1;
      clearTimeout(timer);
    };
  }, [searchQuery, isConnected]);

  const handleSelectResult = (customer: CustomerDTO) => {
    // Invalidate any in-flight search responses from older queries and apply immediately
    searchRequestSeqRef.current += 1;
    setIsSearching(false);
    setSearchError(null);
    setShowCreateForm(false);
    onSelectCustomer(customer);
  };

  const handleCreateCustomer = async () => {
    if (!newName.trim()) {
      showWarning('Validation', 'Customer Name is required');
      return;
    }
    const cleanPhone = newPhone.replace(/\D/g, '');
    if (cleanPhone.length < 10) {
      showWarning('Validation', 'Valid 10-digit WhatsApp phone number is required');
      return;
    }

    if (!isConnected) {
      onChangeManualDetails(newName.trim(), newPhone.trim(), {
        address: newAddress.trim() || undefined,
        pincode: newPincode.trim() || undefined,
        whatsappOptIn: newWhatsappOptIn,
        whatsappMarketingOptIn: newWhatsappMarketingOptIn,
      });
      setShowCreateForm(false);
      setNewName('');
      setNewPhone('');
      setNewAddress('');
      setNewPincode('');
      setNewWhatsappOptIn(false);
      setNewWhatsappMarketingOptIn(false);
      showInfo(
        'Offline Mode',
        'Customer details recorded for local draft. Server account will be created or matched upon synchronization.',
      );
      return;
    }

    setIsCreating(true);
    try {
      const payload: CreateCustomerRequest = {
        name: newName.trim(),
        phone: newPhone.trim(),
        address: newAddress.trim() || undefined,
        pincode: newPincode.trim() || undefined,
        whatsappOptIn: newWhatsappOptIn,
        whatsappMarketingOptIn: newWhatsappMarketingOptIn,
      };
      const created = await apiClient.customers.create(payload);
      handleSelectResult(created);
      setNewName('');
      setNewPhone('');
      setNewAddress('');
      setNewPincode('');
      setNewWhatsappOptIn(false);
      setNewWhatsappMarketingOptIn(false);
    } catch (err: any) {
      showFromError(err, 'Customer Creation Error');
    } finally {
      setIsCreating(false);
    }
  };

  const getMembershipBadgeLabel = (tier?: MembershipTier | string | null) => {
    if (!tier || tier === 'NONE' || tier === 'STANDARD') return 'NONE';
    return String(tier).toUpperCase();
  };

  const hasActiveCustomer = Boolean(selectedCustomer || manualCustomerName.trim());

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.scrollContent}>
      {/* 1. LIVE SELECTED CUSTOMER SUMMARY (Updates immediately on 1-tap selection) */}
      {selectedCustomer ? (
        <View style={styles.selectedSection}>
          <View style={styles.sectionHeaderRow}>
            <View style={styles.sectionIconBox}>
              <WizardIcon name="person-outline" size={20} color="#0866F5" fallbackText="👤" />
            </View>
            <Text style={styles.sectionTitle}>Selected Customer</Text>
          </View>

          <View style={styles.selectedCustomerCard}>
            <View style={styles.cardTopRow}>
              <View style={styles.avatarCircle}>
                <WizardIcon name="person-outline" size={24} color="#0866F5" fallbackText="👤" />
              </View>
              <View style={styles.nameContainer}>
                <Text style={styles.customerNameText} numberOfLines={1}>
                  {selectedCustomer.name}
                </Text>
              </View>
              <View style={styles.membershipPill}>
                <Text style={styles.membershipPillText}>
                  {getMembershipBadgeLabel(selectedCustomer.membership)}
                </Text>
              </View>
            </View>

            <View style={styles.detailsGroup}>
              <View style={styles.detailRow}>
                <View style={styles.detailIconCircleBlue}>
                  <WizardIcon name="call" size={15} color="#0866F5" fallbackText="📞" />
                </View>
                <Text style={styles.phoneText}>{selectedCustomer.phone}</Text>
              </View>

              <View style={styles.detailRow}>
                <View style={styles.detailIconCircleBlue}>
                  <WizardIcon name="id-card-outline" size={16} color="#0866F5" fallbackText="🪪" />
                </View>
                <Text style={styles.idText}>
                  {formatCustomerCode(selectedCustomer)
                    ? `ID: ${formatCustomerCode(selectedCustomer)}`
                    : 'Existing Customer Account'}
                </Text>
              </View>

              {selectedCustomer.address ? (
                <View style={styles.detailRow}>
                  <View style={styles.detailIconCircleRed}>
                    <WizardIcon name="location-sharp" size={16} color="#EF4444" fallbackText="📍" />
                  </View>
                  <Text style={styles.addressText} numberOfLines={2}>
                    {selectedCustomer.address}
                  </Text>
                </View>
              ) : null}
            </View>

            {selectedCustomer.discountPercent > 0 ? (
              <View style={styles.discountBadge}>
                <Text style={styles.discountBadgeText}>
                  🎉 {selectedCustomer.discountPercent}% Member Discount Applied
                </Text>
              </View>
            ) : null}
          </View>
        </View>
      ) : manualCustomerName.trim() ? (
        <View style={styles.selectedSection}>
          <View style={styles.sectionHeaderRow}>
            <View style={styles.sectionIconBox}>
              <WizardIcon name="person-outline" size={20} color="#0866F5" fallbackText="👤" />
            </View>
            <Text style={styles.sectionTitle}>Selected Customer</Text>
          </View>

          <View style={styles.selectedCustomerCard}>
            <View style={styles.cardTopRow}>
              <View style={styles.avatarCircle}>
                <WizardIcon name="person-outline" size={24} color="#0866F5" fallbackText="👤" />
              </View>
              <View style={styles.nameContainer}>
                <Text style={styles.customerNameText} numberOfLines={1}>
                  {manualCustomerName}
                </Text>
              </View>
              <View style={styles.membershipPill}>
                <Text style={styles.membershipPillText}>OFFLINE</Text>
              </View>
            </View>

            <View style={styles.detailsGroup}>
              <View style={styles.detailRow}>
                <View style={styles.detailIconCircleBlue}>
                  <WizardIcon name="call" size={15} color="#0866F5" fallbackText="📞" />
                </View>
                <Text style={styles.phoneText}>{manualCustomerPhone || 'No phone provided'}</Text>
              </View>
            </View>
          </View>
        </View>
      ) : null}

      {/* 2. DYNAMIC SEARCH & SWITCH INTERFACE (Always accessible without intermediate Change button) */}
      <View style={styles.sectionHeaderRow}>
        <View style={styles.sectionIconBox}>
          <WizardIcon name="search-outline" size={20} color="#0866F5" fallbackText="🔍" />
        </View>
        <Text style={styles.sectionTitle}>
          {hasActiveCustomer ? 'Switch Customer' : 'Find or Add Customer'}
        </Text>
      </View>

      {!isConnected ? (
        <View style={styles.offlineNotice}>
          <Text style={styles.offlineNoticeTitle}>Device is Offline</Text>
          <Text style={styles.offlineNoticeText}>
            Customer search is unavailable offline. Enter customer details manually below to save to
            local draft.
          </Text>
        </View>
      ) : null}

      {isConnected ? (
        <View style={styles.searchSection}>
          <Text style={styles.inputLabel}>Search by Name, WhatsApp, or Customer ID</Text>
          <View style={styles.searchInputContainer}>
            <WizardIcon name="search-outline" size={18} color="#94A3B8" fallbackText="🔍" />
            <TextInput
              style={styles.searchInput}
              placeholder="Search phone or name..."
              placeholderTextColor="#94A3B8"
              value={searchQuery}
              onChangeText={setSearchQuery}
              autoCapitalize="none"
              autoCorrect={false}
            />
            {searchQuery.length > 0 ? (
              <TouchableOpacity
                onPress={() => setSearchQuery('')}
                style={styles.clearSearchBtn}
                accessible={true}
                accessibilityRole="button"
                accessibilityLabel="Clear customer search"
              >
                <Text style={styles.clearSearchBtnText}>✕</Text>
              </TouchableOpacity>
            ) : null}
          </View>

          {isSearching ? (
            <View style={styles.searchingRow}>
              <ActivityIndicator size="small" color="#0866F5" />
              <Text style={styles.searchingText}>Searching customer registry...</Text>
            </View>
          ) : null}

          {searchError ? <Text style={styles.errorText}>⚠️ {searchError}</Text> : null}
        </View>
      ) : null}

      {searchResults.length > 0 ? (
        <View style={styles.resultsContainer}>
          <Text style={styles.resultsHeader}>Search Results ({searchResults.length})</Text>
          {searchResults.map((item) => {
            const badgeLabel = getMembershipBadgeLabel(item.membership);
            const isCurrent = selectedCustomer?.id === item.id;
            return (
              <TouchableOpacity
                key={item.id}
                style={[styles.customerResultCard, isCurrent && styles.customerResultCardSelected]}
                onPress={() => handleSelectResult(item)}
                accessible={true}
                accessibilityRole="button"
                accessibilityState={{ selected: isCurrent }}
                accessibilityLabel={`Select customer ${item.name}`}
              >
                <View style={styles.avatarCircleSmall}>
                  <WizardIcon name="person-outline" size={18} color="#0866F5" fallbackText="👤" />
                </View>
                <View style={{ flex: 1, marginLeft: 10 }}>
                  <Text style={styles.resultName}>{item.name}</Text>
                  <Text style={styles.resultPhone}>{item.phone}</Text>
                  {formatCustomerCode(item) ? (
                    <Text style={styles.resultCode}>ID: {formatCustomerCode(item)}</Text>
                  ) : null}
                </View>
                {isCurrent ? (
                  <View style={styles.selectedResultPill}>
                    <Text style={styles.selectedResultPillText}>Selected</Text>
                  </View>
                ) : (
                  <View style={styles.membershipPill}>
                    <Text style={styles.membershipPillText}>{badgeLabel}</Text>
                  </View>
                )}
              </TouchableOpacity>
            );
          })}
        </View>
      ) : null}

      {isConnected &&
      searchQuery.trim().length >= 2 &&
      !isSearching &&
      !searchError &&
      searchResults.length === 0 ? (
        <View style={styles.emptyResults}>
          <Text style={styles.emptyResultsText}>No customers found matching "{searchQuery}"</Text>
        </View>
      ) : null}

      <View style={styles.createCustomerContainer}>
        {!showCreateForm ? (
          <TouchableOpacity
            style={styles.openCreateBtn}
            onPress={() => setShowCreateForm(true)}
            accessible={true}
            accessibilityRole="button"
            accessibilityLabel="Add new customer"
          >
            <WizardIcon name="person-add-outline" size={18} color="#0866F5" fallbackText="＋" />
            <Text style={styles.openCreateBtnText}>
              {!isConnected && hasActiveCustomer
                ? 'Enter Different Offline Customer'
                : 'Create New Customer'}
            </Text>
          </TouchableOpacity>
        ) : (
          <View style={styles.createForm}>
            <View style={styles.createFormHeader}>
              <Text style={styles.createFormTitle}>New Customer Intake</Text>
              <TouchableOpacity
                onPress={() => setShowCreateForm(false)}
                style={styles.cancelCreateBtn}
              >
                <Text style={styles.cancelCreateText}>Cancel</Text>
              </TouchableOpacity>
            </View>

            <View style={styles.inputGroup}>
              <Text style={styles.inputLabel}>Full Name *</Text>
              <TextInput
                style={styles.textInput}
                placeholder="e.g. Anand Sharma"
                placeholderTextColor="#94A3B8"
                value={newName}
                onChangeText={setNewName}
              />
            </View>

            <View style={styles.inputGroup}>
              <Text style={styles.inputLabel}>WhatsApp / Mobile Phone *</Text>
              <TextInput
                style={styles.textInput}
                placeholder="e.g. 9876543210"
                placeholderTextColor="#94A3B8"
                keyboardType="phone-pad"
                value={newPhone}
                onChangeText={setNewPhone}
              />
            </View>

            <View style={styles.inputGroup}>
              <Text style={styles.inputLabel}>Delivery Address (Optional)</Text>
              <TextInput
                style={[styles.textInput, { height: 60 }]}
                placeholder="e.g. Flat 302, Green Valley Apartments"
                placeholderTextColor="#94A3B8"
                multiline
                value={newAddress}
                onChangeText={setNewAddress}
              />
            </View>

            <View style={styles.inputGroup}>
              <Text style={styles.inputLabel}>Pincode (Optional)</Text>
              <TextInput
                style={styles.textInput}
                placeholder="e.g. 560001"
                placeholderTextColor="#94A3B8"
                keyboardType="numeric"
                value={newPincode}
                onChangeText={setNewPincode}
              />
            </View>

            <TouchableOpacity
              style={[styles.consentRow, newWhatsappOptIn && styles.consentRowChecked]}
              onPress={() => setNewWhatsappOptIn((prev) => !prev)}
              activeOpacity={0.75}
              accessible={true}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: newWhatsappOptIn }}
              accessibilityLabel="I agree to receive WhatsApp order updates and notifications."
            >
              <View
                style={[styles.consentCheckbox, newWhatsappOptIn && styles.consentCheckboxChecked]}
              >
                {newWhatsappOptIn ? <Text style={styles.consentCheckmark}>✓</Text> : null}
              </View>
              <Text style={styles.consentLabel}>
                I agree to receive WhatsApp order updates and notifications.
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.consentRow, newWhatsappMarketingOptIn && styles.consentRowChecked]}
              onPress={() => setNewWhatsappMarketingOptIn((prev) => !prev)}
              activeOpacity={0.75}
              accessible={true}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: newWhatsappMarketingOptIn }}
              accessibilityLabel="I agree to receive promotional offers, discounts and welcome messages from Super Laundry and DryClean on WhatsApp. I can opt out anytime."
            >
              <View
                style={[
                  styles.consentCheckbox,
                  newWhatsappMarketingOptIn && styles.consentCheckboxChecked,
                ]}
              >
                {newWhatsappMarketingOptIn ? <Text style={styles.consentCheckmark}>✓</Text> : null}
              </View>
              <Text style={styles.consentLabel}>
                I agree to receive promotional offers, discounts and welcome messages from Super
                Laundry and DryClean on WhatsApp. I can opt out anytime.
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.saveCustomerBtn, isCreating && styles.saveCustomerBtnDisabled]}
              onPress={handleCreateCustomer}
              disabled={isCreating}
              accessible={true}
              accessibilityRole="button"
              accessibilityLabel="Save Customer and Continue"
            >
              {isCreating ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <Text style={styles.saveCustomerBtnText}>Save Customer & Select</Text>
              )}
            </TouchableOpacity>
          </View>
        )}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#F8FAFC',
  },
  scrollContent: {
    padding: 16,
    paddingBottom: 40,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 16,
  },
  sectionIconBox: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: '#EDF5FF',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
  },
  sectionTitle: {
    fontSize: 20,
    fontWeight: '700',
    color: '#101F3D',
  },
  selectedCustomerCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    padding: 18,
    borderWidth: 1.5,
    borderColor: '#3B82F6',
    ...Platform.select({
      web: {
        boxShadow: '0 4px 12px rgba(8, 102, 245, 0.08)',
      },
      default: {
        shadowColor: '#0866F5',
        shadowOpacity: 0.08,
        shadowRadius: 10,
        shadowOffset: { width: 0, height: 4 },
        elevation: 3,
      },
    }),
  },
  cardTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 16,
  },
  avatarCircle: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: '#E0EFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarCircleSmall: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#E0EFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  nameContainer: {
    flex: 1,
    marginLeft: 12,
  },
  customerNameText: {
    fontSize: 18,
    fontWeight: '700',
    color: '#101F3D',
  },
  membershipPill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 8,
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#DCE5F0',
  },
  membershipPillText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#647894',
    letterSpacing: 0.5,
  },
  detailsGroup: {
    gap: 12,
  },
  detailRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  detailIconCircleBlue: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: '#EDF5FF',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
  },
  detailIconCircleRed: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: '#FEE2E2',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
  },
  phoneText: {
    fontSize: 15,
    fontWeight: '600',
    color: '#101F3D',
  },
  idText: {
    fontSize: 14,
    color: '#647894',
    fontWeight: '500',
  },
  addressText: {
    fontSize: 14,
    color: '#101F3D',
    fontWeight: '500',
    flex: 1,
  },
  discountBadge: {
    backgroundColor: '#F0FDF4',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    marginTop: 12,
    alignSelf: 'flex-start',
    borderWidth: 1,
    borderColor: '#DCFCE7',
  },
  discountBadgeText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#16A34A',
  },
  offlineNotice: {
    backgroundColor: '#FFF7ED',
    padding: 12,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#FED7AA',
    marginBottom: 16,
  },
  offlineNoticeTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: '#C2410C',
  },
  offlineNoticeText: {
    fontSize: 12,
    color: '#9A3412',
    marginTop: 2,
  },
  searchSection: {
    marginBottom: 16,
  },
  inputLabel: {
    fontSize: 13,
    fontWeight: '600',
    color: '#647894',
    marginBottom: 6,
  },
  searchInputContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#DCE5F0',
    borderRadius: 12,
    paddingHorizontal: 12,
    backgroundColor: '#FFFFFF',
    minHeight: 46,
  },
  searchInput: {
    flex: 1,
    fontSize: 14,
    color: '#101F3D',
    marginLeft: 8,
    paddingVertical: 8,
  },
  clearSearchBtn: {
    minWidth: 44,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  selectedSection: {
    marginBottom: 20,
  },
  clearSearchBtnText: {
    fontSize: 14,
    color: '#94A3B8',
    fontWeight: '700',
  },
  searchingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 8,
  },
  searchingText: {
    fontSize: 12,
    color: '#647894',
  },
  errorText: {
    fontSize: 12,
    color: '#EF4444',
    marginTop: 4,
  },
  resultsContainer: {
    marginBottom: 16,
  },
  resultsHeader: {
    fontSize: 13,
    fontWeight: '700',
    color: '#647894',
    marginBottom: 8,
  },
  customerResultCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#DCE5F0',
    marginBottom: 8,
    minHeight: 60,
  },
  customerResultCardSelected: {
    borderColor: '#0866F5',
    borderWidth: 1.5,
    backgroundColor: '#F0F7FF',
  },
  selectedResultPill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 8,
    backgroundColor: '#0866F5',
  },
  selectedResultPillText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  resultName: {
    fontSize: 15,
    fontWeight: '700',
    color: '#101F3D',
  },
  resultPhone: {
    fontSize: 13,
    color: '#647894',
    marginTop: 2,
  },
  resultCode: {
    fontSize: 11,
    color: '#94A3B8',
    marginTop: 1,
    fontFamily: 'monospace',
  },
  emptyResults: {
    padding: 16,
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#DCE5F0',
    alignItems: 'center',
    marginBottom: 16,
  },
  emptyResultsText: {
    fontSize: 13,
    color: '#647894',
  },
  createCustomerContainer: {
    marginTop: 8,
  },
  openCreateBtn: {
    minHeight: 48,
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: '#BFDBFE',
    borderStyle: 'dashed',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  openCreateBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#0866F5',
  },
  createForm: {
    backgroundColor: '#FFFFFF',
    padding: 16,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#DCE5F0',
  },
  createFormHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  createFormTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: '#101F3D',
  },
  cancelCreateBtn: {
    minHeight: 44,
    paddingHorizontal: 10,
    justifyContent: 'center',
  },
  cancelCreateText: {
    fontSize: 13,
    color: '#EF4444',
    fontWeight: '600',
  },
  inputGroup: {
    marginBottom: 12,
  },
  textInput: {
    borderWidth: 1,
    borderColor: '#DCE5F0',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    color: '#101F3D',
    backgroundColor: '#F8FAFC',
    minHeight: 44,
  },
  saveCustomerBtn: {
    backgroundColor: '#0866F5',
    minHeight: 48,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 8,
  },
  saveCustomerBtnDisabled: {
    backgroundColor: '#94A3B8',
  },
  saveCustomerBtnText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
  },
  consentRow: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#DCE5F0',
    backgroundColor: '#F8FAFC',
    marginBottom: 12,
  },
  consentRowChecked: {
    borderColor: '#86EFAC',
    backgroundColor: '#F0FDF4',
  },
  consentCheckbox: {
    width: 22,
    height: 22,
    borderRadius: 6,
    borderWidth: 1.5,
    borderColor: '#94A3B8',
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  consentCheckboxChecked: {
    borderColor: '#16A34A',
    backgroundColor: '#16A34A',
  },
  consentCheckmark: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '800',
    lineHeight: 16,
  },
  consentLabel: {
    flex: 1,
    fontSize: 13,
    lineHeight: 18,
    color: '#101F3D',
    fontWeight: '500',
  },
});
