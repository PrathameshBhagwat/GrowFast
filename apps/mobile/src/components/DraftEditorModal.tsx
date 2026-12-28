import React, { useState, useEffect } from 'react';
import {
  Modal,
  View,
  Text,
  TextInput,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
} from 'react-native';
import {
  CreateOrderItemRequest,
  ServiceCategory,
  PickupType,
  ExpressDeliveryOption,
  StoreConfigDTO,
  resolveExpressOptionConfig,
  getDayOfWeekInTimezone,
} from '@growfast/shared-types';
import { OrderDraft, saveDraft, queueDraftForSync, generateUUID } from '../db/drafts';
import { getPhotosForDraft, PendingPhoto } from '../db/photos';
import { PhotoQueueView } from './PhotoQueueView';
import { useNotification } from '../contexts/NotificationContext';
import { NotificationOutlet } from './NotificationHost';
import { apiClient } from '../api/client';

interface DraftEditorModalProps {
  visible: boolean;
  draft: OrderDraft | null;
  storeId: string;
  onClose: () => void;
  onSaved: () => void;
}

export function DraftEditorModal({
  visible,
  draft,
  storeId,
  onClose,
  onSaved,
}: DraftEditorModalProps) {
  const { showWarning, showFromError } = useNotification();
  const [clientDraftId, setClientDraftId] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [workflowType, setWorkflowType] = useState('LAUNDRY');
  const [pickupType, setPickupType] = useState<PickupType>(PickupType.STORE_PICKUP);
  const [expressOption, setExpressOption] = useState<ExpressDeliveryOption>(
    ExpressDeliveryOption.REGULAR,
  );
  const [storeConfig, setStoreConfig] = useState<Partial<StoreConfigDTO> | null>(null);
  const [notes, setNotes] = useState('');
  const [items, setItems] = useState<CreateOrderItemRequest[]>([]);
  const [photos, setPhotos] = useState<PendingPhoto[]>([]);

  // Item intake fields
  const [itemName, setItemName] = useState('');
  const [itemQuantity, setItemQuantity] = useState('1');
  const [itemService, setItemService] = useState<ServiceCategory>(ServiceCategory.WASH_IRON);

  useEffect(() => {
    if (visible) {
      if (draft) {
        setClientDraftId(draft.clientDraftId);
        setCustomerName(draft.customerName || '');
        setCustomerPhone(draft.customerPhone || '');
        setWorkflowType(draft.workflowType || 'LAUNDRY');
        setPickupType((draft.pickupType as PickupType) || PickupType.STORE_PICKUP);
        setExpressOption(
          (draft.payload?.expressDeliveryOption as ExpressDeliveryOption) ||
            (draft.isExpress ? ExpressDeliveryOption.SAME_DAY : ExpressDeliveryOption.REGULAR),
        );
        setNotes(draft.notes || '');
        setItems(draft.payload.items || []);
        getPhotosForDraft(draft.clientDraftId).then(setPhotos);
      } else {
        const newDraftId = generateUUID();
        setClientDraftId(newDraftId);
        setCustomerName('');
        setCustomerPhone('');
        setWorkflowType('LAUNDRY');
        setPickupType(PickupType.STORE_PICKUP);
        setExpressOption(ExpressDeliveryOption.REGULAR);
        setNotes('');
        setItems([]);
        setPhotos([]);
      }
    }
  }, [visible, draft]);

  // Fetch branch Express settings whenever visible or active branch changes
  useEffect(() => {
    if (!visible || !storeId) return;
    let cancelled = false;
    setStoreConfig(null);
    apiClient.store
      .getConfig(storeId)
      .then((cfg) => {
        if (!cancelled) setStoreConfig(cfg);
      })
      .catch(() => {
        if (!cancelled) setStoreConfig(null);
      });
    return () => {
      cancelled = true;
    };
  }, [visible, storeId]);

  const currentDayOfWeek = getDayOfWeekInTimezone(new Date(), 'Asia/Kolkata');
  const isThursdayOff = currentDayOfWeek === 4;
  const isWednesdayOff = currentDayOfWeek === 3;
  const nextDayResolution = resolveExpressOptionConfig(
    ExpressDeliveryOption.NEXT_DAY_EVENING,
    storeConfig,
  );
  const sameDayResolution = resolveExpressOptionConfig(ExpressDeliveryOption.SAME_DAY, storeConfig);
  const nextDayAvailable = nextDayResolution.isConfigured && !isWednesdayOff;
  const sameDayAvailable = sameDayResolution.isConfigured && !isThursdayOff;

  // Clear stale Express option if draft resumed under a branch or day where tier is unavailable
  useEffect(() => {
    if (!visible || !storeConfig || expressOption === ExpressDeliveryOption.REGULAR) return;
    if (expressOption === ExpressDeliveryOption.NEXT_DAY_EVENING && !nextDayAvailable) {
      setExpressOption(ExpressDeliveryOption.REGULAR);
      showWarning(
        'Express Option Updated',
        isWednesdayOff
          ? 'Next Day Express is unavailable on Wednesdays (Thursday store off). Switched to Regular.'
          : nextDayResolution.reason ||
              'Next Day Express is not enabled on this branch. Switched to Regular.',
      );
    } else if (expressOption === ExpressDeliveryOption.SAME_DAY && !sameDayAvailable) {
      setExpressOption(ExpressDeliveryOption.REGULAR);
      showWarning(
        'Express Option Updated',
        isThursdayOff
          ? 'Same Day Express is unavailable on Thursdays (Store weekly off). Switched to Regular.'
          : sameDayResolution.reason ||
              'Same Day Express is not enabled on this branch. Switched to Regular.',
      );
    }
  }, [
    visible,
    storeConfig,
    expressOption,
    nextDayAvailable,
    sameDayAvailable,
    isWednesdayOff,
    isThursdayOff,
    nextDayResolution.reason,
    sameDayResolution.reason,
    showWarning,
  ]);

  const refreshPhotos = async () => {
    if (clientDraftId) {
      const updated = await getPhotosForDraft(clientDraftId);
      setPhotos(updated);
    }
  };

  const handleAddItem = () => {
    if (!itemName.trim()) {
      showWarning('Validation', 'Please enter an item name (e.g. Shirt, Trousers)');
      return;
    }
    const qty = parseInt(itemQuantity, 10);
    if (isNaN(qty) || qty < 1) {
      showWarning('Validation', 'Quantity must be at least 1');
      return;
    }

    const newItem: CreateOrderItemRequest = {
      garmentCatalogId: 'cat-garment-default',
      serviceTypeId: itemService,
      quantity: qty,
      unitPrice: 50,
      defectNotes: itemName.trim(),
    };

    setItems([...items, newItem]);
    setItemName('');
    setItemQuantity('1');
  };

  const handleRemoveItem = (index: number) => {
    setItems(items.filter((_, i) => i !== index));
  };

  const validateDraft = (): boolean => {
    if (!customerName.trim()) {
      showWarning('Validation', 'Customer Name is required');
      return false;
    }
    if (!customerPhone.trim() || customerPhone.replace(/\D/g, '').length < 10) {
      showWarning('Validation', 'Please provide a valid 10-digit mobile number');
      return false;
    }
    if (items.length === 0) {
      showWarning('Validation', 'Please add at least one order item');
      return false;
    }
    return true;
  };

  const handleSaveAsDraft = async () => {
    if (!validateDraft()) return;
    const isExpress = expressOption !== ExpressDeliveryOption.REGULAR;

    try {
      await saveDraft({
        clientDraftId,
        storeId,
        customerName: customerName.trim(),
        customerPhone: customerPhone.trim(),
        workflowType,
        pickupType,
        isExpress,
        notes: notes.trim() || null,
        payload: {
          clientDraftId,
          customerId: draft?.customerId || 'cust-offline-temp',
          isExpress,
          expressDeliveryOption: expressOption,
          pickupType,
          notes: notes.trim() || undefined,
          items,
        },
      });
      onSaved();
      onClose();
    } catch (err: any) {
      showFromError(err, 'Save Error');
    }
  };

  const handleSubmitAndQueue = async () => {
    if (!validateDraft()) return;
    const isExpress = expressOption !== ExpressDeliveryOption.REGULAR;

    try {
      await saveDraft({
        clientDraftId,
        storeId,
        customerName: customerName.trim(),
        customerPhone: customerPhone.trim(),
        workflowType,
        pickupType,
        isExpress,
        notes: notes.trim() || null,
        payload: {
          clientDraftId,
          customerId: draft?.customerId || 'cust-offline-temp',
          isExpress,
          expressDeliveryOption: expressOption,
          pickupType,
          notes: notes.trim() || undefined,
          items,
        },
      });

      await queueDraftForSync(clientDraftId);
      onSaved();
      onClose();
    } catch (err: any) {
      showFromError(err, 'Queue Error');
    }
  };

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet">
      <View style={styles.container}>
        <View style={styles.header}>
          <Text style={styles.headerTitle}>{draft ? 'Edit Order Draft' : 'New Order Draft'}</Text>
          <TouchableOpacity
            style={styles.closeButton}
            onPress={onClose}
            accessible={true}
            accessibilityLabel="Close draft editor"
          >
            <Text style={styles.closeButtonText}>✕</Text>
          </TouchableOpacity>
        </View>

        <ScrollView style={styles.body} contentContainerStyle={styles.scrollContent}>
          {/* Customer Details */}
          <Text style={styles.sectionHeading}>Customer Details</Text>
          <View style={styles.inputGroup}>
            <Text style={styles.inputLabel}>Customer Name *</Text>
            <TextInput
              style={styles.textInput}
              value={customerName}
              onChangeText={setCustomerName}
              placeholder="e.g. Ramesh Kumar"
              placeholderTextColor="#94a3b8"
            />
          </View>

          <View style={styles.inputGroup}>
            <Text style={styles.inputLabel}>Mobile / WhatsApp Number *</Text>
            <TextInput
              style={styles.textInput}
              value={customerPhone}
              onChangeText={setCustomerPhone}
              placeholder="e.g. 9876543210"
              keyboardType="phone-pad"
              placeholderTextColor="#94a3b8"
            />
          </View>

          {/* Workflow & Options */}
          <Text style={styles.sectionHeading}>Order Options</Text>
          <View style={styles.toggleRow}>
            <Text style={styles.toggleLabel}>Workflow: {workflowType}</Text>
            <View style={styles.badgeToggle}>
              <TouchableOpacity
                style={[styles.badgeOption, workflowType === 'LAUNDRY' && styles.badgeOptionActive]}
                onPress={() => setWorkflowType('LAUNDRY')}
              >
                <Text
                  style={[
                    styles.badgeOptionText,
                    workflowType === 'LAUNDRY' && styles.badgeOptionTextActive,
                  ]}
                >
                  Laundry
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[
                  styles.badgeOption,
                  workflowType === 'DRY_CLEANING' && styles.badgeOptionActive,
                ]}
                onPress={() => setWorkflowType('DRY_CLEANING')}
              >
                <Text
                  style={[
                    styles.badgeOptionText,
                    workflowType === 'DRY_CLEANING' && styles.badgeOptionTextActive,
                  ]}
                >
                  Dry Clean
                </Text>
              </TouchableOpacity>
            </View>
          </View>

          <View style={styles.expressSection}>
            <Text style={styles.toggleLabel}>Turnaround Speed</Text>
            <View style={styles.expressChipsRow}>
              <TouchableOpacity
                style={[
                  styles.expressChip,
                  expressOption === ExpressDeliveryOption.REGULAR && styles.expressChipActive,
                ]}
                onPress={() => setExpressOption(ExpressDeliveryOption.REGULAR)}
              >
                <Text
                  style={[
                    styles.expressChipText,
                    expressOption === ExpressDeliveryOption.REGULAR && styles.expressChipTextActive,
                  ]}
                >
                  Regular (₹0)
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[
                  styles.expressChip,
                  expressOption === ExpressDeliveryOption.NEXT_DAY_EVENING &&
                    styles.expressChipActive,
                  !nextDayAvailable && styles.expressChipDisabled,
                ]}
                onPress={() => {
                  if (!nextDayAvailable) {
                    showWarning(
                      'Next Day Express Unavailable',
                      isWednesdayOff
                        ? 'Unavailable on Wednesdays (Thursday store off).'
                        : nextDayResolution.reason ||
                            'Next Day Express is disabled for this branch.',
                    );
                    return;
                  }
                  setExpressOption(ExpressDeliveryOption.NEXT_DAY_EVENING);
                }}
              >
                <Text
                  style={[
                    styles.expressChipText,
                    expressOption === ExpressDeliveryOption.NEXT_DAY_EVENING &&
                      styles.expressChipTextActive,
                    !nextDayAvailable && styles.expressChipTextDisabled,
                  ]}
                >
                  {nextDayAvailable
                    ? `Next Day (${nextDayResolution.configuredSurchargePercent === 0 ? '0%' : `+${nextDayResolution.configuredSurchargePercent}%`})`
                    : isWednesdayOff
                      ? 'Next Day (Thu Off)'
                      : 'Next Day (Disabled)'}
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[
                  styles.expressChip,
                  expressOption === ExpressDeliveryOption.SAME_DAY && styles.expressChipActive,
                  !sameDayAvailable && styles.expressChipDisabled,
                ]}
                onPress={() => {
                  if (!sameDayAvailable) {
                    showWarning(
                      'Same Day Express Unavailable',
                      isThursdayOff
                        ? 'Unavailable on Thursdays (Store weekly off).'
                        : sameDayResolution.reason ||
                            'Same Day Express is disabled for this branch.',
                    );
                    return;
                  }
                  setExpressOption(ExpressDeliveryOption.SAME_DAY);
                }}
              >
                <Text
                  style={[
                    styles.expressChipText,
                    expressOption === ExpressDeliveryOption.SAME_DAY &&
                      styles.expressChipTextActive,
                    !sameDayAvailable && styles.expressChipTextDisabled,
                  ]}
                >
                  {sameDayAvailable
                    ? `Same Day (${sameDayResolution.configuredSurchargePercent === 0 ? '0%' : `+${sameDayResolution.configuredSurchargePercent}%`})`
                    : isThursdayOff
                      ? 'Same Day (Thu Off)'
                      : 'Same Day (Disabled)'}
                </Text>
              </TouchableOpacity>
            </View>
          </View>

          {/* Order Items */}
          <Text style={styles.sectionHeading}>Order Items ({items.length})</Text>
          <View style={styles.addItemCard}>
            <TextInput
              style={[styles.textInput, { marginBottom: 8 }]}
              value={itemName}
              onChangeText={setItemName}
              placeholder="Garment (e.g. Shirt, Kurta, Saree)"
              placeholderTextColor="#94a3b8"
            />
            <View style={styles.addItemRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.subLabel}>Qty</Text>
                <TextInput
                  style={[styles.textInput, { height: 44 }]}
                  value={itemQuantity}
                  onChangeText={setItemQuantity}
                  keyboardType="numeric"
                />
              </View>
              <TouchableOpacity style={styles.addItemBtn} onPress={handleAddItem}>
                <Text style={styles.addItemBtnText}>+ Add Item</Text>
              </TouchableOpacity>
            </View>
          </View>

          {items.map((it, idx) => (
            <View key={idx} style={styles.itemRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.itemNameText}>{it.defectNotes || 'Garment Item'}</Text>
                <Text style={styles.itemMetaText}>
                  {it.serviceTypeId} • {it.quantity} pc(s)
                </Text>
              </View>
              <TouchableOpacity style={styles.removeItemBtn} onPress={() => handleRemoveItem(idx)}>
                <Text style={styles.removeItemText}>Remove</Text>
              </TouchableOpacity>
            </View>
          ))}

          {/* Photos */}
          <PhotoQueueView
            clientDraftId={clientDraftId}
            photos={photos}
            onPhotosChanged={refreshPhotos}
          />

          {/* Notes */}
          <View style={styles.inputGroup}>
            <Text style={styles.inputLabel}>Staff Notes</Text>
            <TextInput
              style={[styles.textInput, { height: 70 }]}
              value={notes}
              onChangeText={setNotes}
              placeholder="e.g. Stains on collar, urgent request"
              placeholderTextColor="#94a3b8"
              multiline
            />
          </View>
        </ScrollView>

        {/* Footer Actions */}
        <View style={styles.footer}>
          <TouchableOpacity style={styles.saveDraftBtn} onPress={handleSaveAsDraft}>
            <Text style={styles.saveDraftBtnText}>Save Draft</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.queueSyncBtn} onPress={handleSubmitAndQueue}>
            <Text style={styles.queueSyncBtnText}>Submit & Queue Sync</Text>
          </TouchableOpacity>
        </View>
      </View>
      <NotificationOutlet enabled={visible} />
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#ffffff',
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 16,
    borderBottomWidth: 1,
    borderBottomColor: '#e2e8f0',
  },
  headerTitle: {
    fontSize: 18,
    fontWeight: 'bold',
    color: '#0f172a',
  },
  closeButton: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeButtonText: {
    fontSize: 20,
    color: '#64748b',
  },
  body: {
    flex: 1,
  },
  scrollContent: {
    padding: 16,
    paddingBottom: 40,
  },
  sectionHeading: {
    fontSize: 15,
    fontWeight: '700',
    color: '#1e293b',
    marginTop: 16,
    marginBottom: 8,
  },
  inputGroup: {
    marginBottom: 12,
  },
  inputLabel: {
    fontSize: 13,
    fontWeight: '600',
    color: '#475569',
    marginBottom: 4,
  },
  textInput: {
    borderWidth: 1,
    borderColor: '#cbd5e1',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    color: '#0f172a',
    backgroundColor: '#f8fafc',
    minHeight: 44,
  },
  toggleRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#f1f5f9',
  },
  toggleLabel: {
    fontSize: 14,
    color: '#334155',
    fontWeight: '500',
  },
  badgeToggle: {
    flexDirection: 'row',
    backgroundColor: '#f1f5f9',
    borderRadius: 8,
    padding: 2,
  },
  badgeOption: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 6,
    minHeight: 44,
    justifyContent: 'center',
  },
  badgeOptionActive: {
    backgroundColor: '#3b82f6',
  },
  badgeOptionText: {
    fontSize: 13,
    color: '#64748b',
    fontWeight: '600',
  },
  badgeOptionTextActive: {
    color: '#ffffff',
  },
  expressSection: {
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#f1f5f9',
    gap: 8,
  },
  expressChipsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  expressChip: {
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#cbd5e1',
    backgroundColor: '#f8fafc',
    minHeight: 44,
    justifyContent: 'center',
  },
  expressChipActive: {
    borderColor: '#2563eb',
    backgroundColor: '#eff6ff',
  },
  expressChipDisabled: {
    opacity: 0.55,
    backgroundColor: '#f1f5f9',
  },
  expressChipText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#334155',
  },
  expressChipTextActive: {
    color: '#1d4ed8',
    fontWeight: '700',
  },
  expressChipTextDisabled: {
    color: '#94a3b8',
  },
  addItemCard: {
    backgroundColor: '#f8fafc',
    borderRadius: 8,
    padding: 12,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    marginBottom: 12,
  },
  addItemRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 12,
  },
  subLabel: {
    fontSize: 11,
    color: '#64748b',
    marginBottom: 2,
  },
  addItemBtn: {
    backgroundColor: '#2563eb',
    paddingHorizontal: 16,
    borderRadius: 8,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  addItemBtnText: {
    color: '#ffffff',
    fontSize: 13,
    fontWeight: '600',
  },
  itemRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 12,
    backgroundColor: '#f1f5f9',
    borderRadius: 8,
    marginBottom: 8,
  },
  itemNameText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#0f172a',
  },
  itemMetaText: {
    fontSize: 12,
    color: '#64748b',
    marginTop: 2,
  },
  removeItemBtn: {
    paddingHorizontal: 8,
    paddingVertical: 8,
    minHeight: 44,
    minWidth: 44,
    justifyContent: 'center',
    alignItems: 'center',
  },
  removeItemText: {
    color: '#ef4444',
    fontSize: 12,
    fontWeight: '600',
  },
  footer: {
    flexDirection: 'row',
    padding: 16,
    borderTopWidth: 1,
    borderTopColor: '#e2e8f0',
    gap: 12,
    backgroundColor: '#ffffff',
  },
  saveDraftBtn: {
    flex: 1,
    backgroundColor: '#f1f5f9',
    minHeight: 48,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#cbd5e1',
  },
  saveDraftBtnText: {
    color: '#334155',
    fontSize: 14,
    fontWeight: '600',
  },
  queueSyncBtn: {
    flex: 1,
    backgroundColor: '#2563eb',
    minHeight: 48,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  queueSyncBtnText: {
    color: '#ffffff',
    fontSize: 14,
    fontWeight: 'bold',
  },
});
