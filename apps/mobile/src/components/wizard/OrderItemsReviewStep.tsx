import React, { useMemo } from 'react';
import { View, Text, TouchableOpacity, ScrollView, StyleSheet, Platform } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import {
  CreateOrderItemRequest,
  GarmentCatalogDTO,
  ServiceTypeDTO,
  PhotoType,
  formatCatalogServiceName,
  roundCurrency,
} from '@growfast/shared-types';
import { PendingPhoto } from '../../db/photos';
import { useNotification } from '../../contexts/NotificationContext';
import { useGarmentPhotoActions } from '../../hooks/useGarmentPhotos';
import { GarmentPhotoCapture } from '../GarmentPhotoCapture';
import { getStrictDraftPiecePhotos } from '../../utils/garment-photos';

// Safe component wrapper for Ionicons across React 18/19 type definitions
const Icon = Ionicons as unknown as React.ComponentType<{
  name: string;
  size?: number;
  color?: string;
  style?: any;
}>;

export interface OrderItemsReviewStepProps {
  clientDraftId?: string;
  items: CreateOrderItemRequest[];
  garments: GarmentCatalogDTO[];
  services: ServiceTypeDTO[];
  photos: PendingPhoto[];
  onEditItem: (index: number) => void;
  onRemoveItem: (index: number) => void;
  onAddMoreItems: () => void;
  onContinueToFinalReview: () => void;
  onUpdateItemQuantity?: (index: number, newQty: number) => void;
  onPhotosUpdated?: () => void;
}

export function OrderItemsReviewStep({
  clientDraftId,
  items,
  garments,
  services,
  photos,
  onEditItem,
  onRemoveItem,
  onAddMoreItems,
  onContinueToFinalReview,
  onUpdateItemQuantity,
  onPhotosUpdated,
}: OrderItemsReviewStepProps) {
  const { showConfirm } = useNotification();
  const photoController = useGarmentPhotoActions({
    onSuccess: () => {
      onPhotosUpdated?.();
    },
  });

  // Helpers
  const getGarmentName = (id: string): string => {
    const g = garments.find((item) => item.id === id);
    return g ? g.name : 'Garment';
  };

  const getServiceName = (id: string): string => {
    const s = services.find((item) => item.id === id);
    return s ? formatCatalogServiceName(s.name) : 'Standard Service';
  };

  // Summaries
  const totalPieces = useMemo(() => {
    return items.reduce((sum, it) => sum + (it.quantity || 1), 0);
  }, [items]);

  const totalWeight = useMemo(() => {
    return items.reduce((sum, it) => sum + (it.weight || 0), 0);
  }, [items]);

  const subtotal = useMemo(() => {
    return items.reduce((sum, it) => {
      const multiplier = it.weight && it.weight > 0 ? it.weight : it.quantity || 1;
      return sum + roundCurrency((it.unitPrice || 0) * multiplier);
    }, 0);
  }, [items]);

  const handleConfirmRemove = (index: number) => {
    const item = items[index];
    const name = getGarmentName(item.garmentCatalogId);
    showConfirm({
      title: 'Remove Item',
      message: `Are you sure you want to remove ${name} from this order?`,
      confirmText: 'Remove',
      cancelText: 'Cancel',
      destructive: true,
      onConfirm: () => onRemoveItem(index),
    });
  };

  if (items.length === 0) {
    return (
      <View style={styles.emptyContainer}>
        <Text style={styles.emptyEmoji}>🛒</Text>
        <Text style={styles.emptyTitle}>Your cart is empty</Text>
        <Text style={styles.emptySubtitle}>Add garments or laundry items from the catalog.</Text>
        <TouchableOpacity
          style={styles.browseButton}
          onPress={onAddMoreItems}
          accessible={true}
          accessibilityRole="button"
          accessibilityLabel="Browse garment catalog"
        >
          <Text style={styles.browseButtonText}>＋ Browse Catalog</Text>
        </TouchableOpacity>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <ScrollView style={styles.scrollView} contentContainerStyle={styles.scrollContent}>
        {/* Top Summary Banner */}
        <View style={styles.summaryBar}>
          <View style={styles.summaryBarItem}>
            <Text style={styles.summaryBarValue}>{totalPieces}</Text>
            <Text style={styles.summaryBarLabel}>Pieces</Text>
          </View>
          {totalWeight > 0 ? (
            <View style={styles.summaryBarItem}>
              <Text style={styles.summaryBarValue}>{totalWeight.toFixed(2)} kg</Text>
              <Text style={styles.summaryBarLabel}>Weight</Text>
            </View>
          ) : null}
          <View style={styles.summaryBarItem}>
            <Text style={styles.summaryBarValue}>{photos.length}</Text>
            <Text style={styles.summaryBarLabel}>Photos</Text>
          </View>
          <View style={styles.summaryBarItem}>
            <Text style={styles.summaryBarTotal}>₹{subtotal.toFixed(2)}</Text>
            <Text style={styles.summaryBarLabel}>Est. Subtotal</Text>
          </View>
        </View>

        {/* Action button to add more items */}
        <TouchableOpacity
          style={styles.addMoreButton}
          onPress={onAddMoreItems}
          accessible={true}
          accessibilityRole="button"
          accessibilityLabel="Add more items to order from catalog"
        >
          <Text style={styles.addMoreButtonText}>＋ Add More Items from Catalog</Text>
        </TouchableOpacity>

        {/* Itemized Cart List */}
        <Text style={styles.listSectionTitle}>Order Items ({items.length})</Text>

        {items.map((it, idx) => {
          const isWeight = it.weight != null && it.weight > 0;
          const multiplier = isWeight ? it.weight! : it.quantity || 1;
          const lineTotal = roundCurrency((it.unitPrice || 0) * multiplier);
          const garmentName = getGarmentName(it.garmentCatalogId);
          const serviceName = getServiceName(it.serviceTypeId);
          const pieceCount = it.quantity || 1;

          return (
            <View key={it.id || idx} style={styles.itemCard}>
              {/* Row 1: Garment Name & Line Total */}
              <View style={styles.itemHeaderRow}>
                <Text style={styles.itemName} numberOfLines={1}>
                  {garmentName}
                </Text>
                <Text style={styles.itemLineTotal}>₹{lineTotal.toFixed(2)}</Text>
              </View>

              {/* Row 2: Service Tag */}
              <View style={styles.serviceRow}>
                <Text style={styles.itemService}>{serviceName}</Text>
              </View>

              {/* Row 3: Separate Quantity Controls & Rate Metadata */}
              <View style={styles.quantityMetaRow}>
                <View style={styles.metaTextWrapper}>
                  <Text style={styles.itemMetaText}>
                    {isWeight
                      ? `${it.weight?.toFixed(2)} kg × ₹${it.unitPrice?.toFixed(2)}/kg`
                      : `${it.quantity} pc × ₹${it.unitPrice?.toFixed(2)}/pc`}
                  </Text>
                </View>

                {!isWeight && onUpdateItemQuantity ? (
                  <View style={styles.inlineStepperBox}>
                    <TouchableOpacity
                      style={styles.inlineStepperBtn}
                      onPress={() => {
                        const current = it.quantity || 1;
                        if (current <= 1) {
                          handleConfirmRemove(idx);
                        } else {
                          onUpdateItemQuantity(idx, current - 1);
                        }
                      }}
                      accessible={true}
                      accessibilityRole="button"
                      accessibilityLabel={`Decrease quantity of ${garmentName}`}
                    >
                      <Text style={styles.inlineStepperBtnText}>−</Text>
                    </TouchableOpacity>
                    <Text style={styles.inlineStepperQty}>{it.quantity || 1}</Text>
                    <TouchableOpacity
                      style={styles.inlineStepperBtn}
                      onPress={() => {
                        const current = it.quantity || 1;
                        onUpdateItemQuantity(idx, current + 1);
                      }}
                      accessible={true}
                      accessibilityRole="button"
                      accessibilityLabel={`Increase quantity of ${garmentName}`}
                    >
                      <Text style={styles.inlineStepperBtnText}>＋</Text>
                    </TouchableOpacity>
                  </View>
                ) : null}
              </View>

              {/* Defect Notes Box if present */}
              {it.defectNotes ? (
                <View style={styles.defectBox}>
                  <Text style={styles.defectBoxText}>⚠️ Defect: {it.defectNotes}</Text>
                </View>
              ) : null}

              {/* UNIFIED PER-PIECE PHOTO SLOTS (Dynamically 1 slot per physical garment) */}
              <View style={styles.multiPiecesSection}>
                <View style={styles.multiPiecesHeaderRow}>
                  <Text style={styles.multiPiecesSectionLabel}>
                    {pieceCount > 1
                      ? `Physical Garments (${pieceCount} pcs)`
                      : 'Garment Intake Photo'}
                  </Text>
                  <Text style={styles.multiPiecesSectionHint}>
                    {pieceCount > 1 ? 'One photo slot per piece' : 'Tap Add Photo to capture'}
                  </Text>
                </View>

                {Array.from({ length: pieceCount }, (_, i) => {
                  const u = i + 1;
                  const piece = it.pieces?.find((p) => p.unitNumber === u);
                  const piecePhotos = getStrictDraftPiecePhotos(photos, {
                    garmentCatalogId: it.garmentCatalogId,
                    orderItemId: it.id,
                    pieceId: piece?.pieceId,
                    unitNumber: u,
                    totalPiecesInItem: pieceCount,
                  });
                  const slotLabel = pieceCount > 1 ? `${garmentName} #${u}` : garmentName;

                  return (
                    <GarmentPhotoCapture
                      key={piece?.pieceId || `${it.id || idx}-piece-${u}`}
                      target={{
                        mode: 'DRAFT',
                        clientDraftId: clientDraftId || '',
                        garmentCatalogId: it.garmentCatalogId,
                        garmentName: slotLabel,
                        orderItemId: it.id,
                        pieceId: piece?.pieceId,
                        unitNumber: u,
                        photoType: PhotoType.FRONT,
                      }}
                      photos={piecePhotos}
                      controller={photoController}
                      displayName={slotLabel}
                      compact={pieceCount > 1}
                      disabled={!clientDraftId}
                    />
                  );
                })}
              </View>

              {/* Row 4: Item Actions (Edit Details + Remove Item) */}
              <View style={styles.actionButtonsRow}>
                <TouchableOpacity
                  style={styles.editActionBtn}
                  onPress={() => onEditItem(idx)}
                  accessible={true}
                  accessibilityRole="button"
                  accessibilityLabel={`Edit details for ${garmentName}`}
                  accessibilityHint="Opens configuration for quantity, services, defect notes, or piece photos"
                >
                  <Icon name="pencil-outline" size={19} color="#475569" />
                </TouchableOpacity>

                <TouchableOpacity
                  style={styles.removeActionBtn}
                  onPress={() => handleConfirmRemove(idx)}
                  accessible={true}
                  accessibilityRole="button"
                  accessibilityLabel={`Remove ${garmentName} from cart`}
                  accessibilityHint="Removes this garment and its associated draft photos from the order"
                >
                  <Icon name="trash-outline" size={19} color="#dc2626" />
                </TouchableOpacity>
              </View>
            </View>
          );
        })}
      </ScrollView>

      {/* Bottom Sticky Action Bar */}
      <View style={styles.bottomBar}>
        <View style={styles.bottomBarTotals}>
          <Text style={styles.bottomBarSubtotalLabel}>PROVISIONAL SUBTOTAL</Text>
          <Text style={styles.bottomBarSubtotalValue}>₹{subtotal.toFixed(2)}</Text>
        </View>

        <TouchableOpacity
          style={styles.continueButton}
          onPress={onContinueToFinalReview}
          accessible={true}
          accessibilityRole="button"
          accessibilityLabel="Continue to Review"
        >
          <Text style={styles.continueButtonText}>Continue to Review →</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#f8fafc',
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    padding: 16,
    paddingBottom: 24,
  },
  summaryBar: {
    flexDirection: 'row',
    backgroundColor: '#ffffff',
    borderRadius: 12,
    paddingVertical: 12,
    paddingHorizontal: 8,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    marginBottom: 12,
  },
  summaryBarItem: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    borderRightWidth: 1,
    borderRightColor: '#f1f5f9',
  },
  summaryBarValue: {
    fontSize: 16,
    fontWeight: '800',
    color: '#0f172a',
  },
  summaryBarTotal: {
    fontSize: 16,
    fontWeight: '800',
    color: '#2563eb',
  },
  summaryBarLabel: {
    fontSize: 11,
    color: '#64748b',
    marginTop: 2,
  },
  addMoreButton: {
    backgroundColor: '#EDF5FF',
    borderWidth: 1,
    borderColor: '#BFDBFE',
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 16,
    minHeight: 46,
  },
  addMoreButtonText: {
    color: '#0866F5',
    fontSize: 14,
    fontWeight: '700',
  },
  listSectionTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: '#0f172a',
    marginBottom: 10,
  },
  itemCard: {
    backgroundColor: '#ffffff',
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    marginBottom: 14,
    shadowColor: '#0f172a',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.04,
    shadowRadius: 4,
    elevation: 1,
  },
  itemHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 4,
  },
  itemName: {
    fontSize: 16,
    fontWeight: '700',
    color: '#0f172a',
    flex: 1,
    marginRight: 8,
  },
  itemLineTotal: {
    fontSize: 17,
    fontWeight: '800',
    color: '#0f172a',
  },
  serviceRow: {
    marginBottom: 8,
  },
  itemService: {
    fontSize: 13,
    fontWeight: '600',
    color: '#2563eb',
  },
  quantityMetaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  metaTextWrapper: {
    flex: 1,
    marginRight: 8,
  },
  itemMetaText: {
    fontSize: 13.5,
    color: '#64748b',
    fontWeight: '500',
  },
  inlineStepperBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#ffffff',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#cbd5e1',
    overflow: 'hidden',
    height: 38,
  },
  inlineStepperBtn: {
    width: 38,
    height: 38,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#f8fafc',
  },
  inlineStepperBtnText: {
    fontSize: 17,
    fontWeight: '700',
    color: '#1e293b',
    lineHeight: 20,
  },
  inlineStepperQty: {
    paddingHorizontal: 12,
    fontSize: 14,
    fontWeight: '700',
    color: '#0f172a',
  },
  defectBox: {
    backgroundColor: '#fef3c7',
    padding: 8,
    borderRadius: 8,
    marginBottom: 10,
  },
  defectBoxText: {
    fontSize: 12,
    color: '#b45309',
    fontWeight: '600',
  },

  // Action Buttons Row (Edit + Remove)
  actionButtonsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginTop: 4,
  },
  editActionBtn: {
    flex: 1,
    height: 44,
    minHeight: 44,
    minWidth: 44,
    borderRadius: 10,
    backgroundColor: '#f8fafc',
    borderWidth: 1,
    borderColor: '#e2e8f0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  removeActionBtn: {
    flex: 1,
    height: 44,
    minHeight: 44,
    minWidth: 44,
    borderRadius: 10,
    backgroundColor: '#fef2f2',
    borderWidth: 1,
    borderColor: '#fecaca',
    alignItems: 'center',
    justifyContent: 'center',
  },

  // Empty Cart State
  emptyContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
    backgroundColor: '#f8fafc',
  },
  emptyEmoji: {
    fontSize: 54,
    marginBottom: 16,
  },
  emptyTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: '#0f172a',
    marginBottom: 8,
  },
  emptySubtitle: {
    fontSize: 14,
    color: '#64748b',
    textAlign: 'center',
    marginBottom: 24,
  },
  browseButton: {
    backgroundColor: '#0866F5',
    paddingVertical: 12,
    paddingHorizontal: 24,
    borderRadius: 14,
    minHeight: 46,
    alignItems: 'center',
    justifyContent: 'center',
  },
  browseButtonText: {
    color: '#ffffff',
    fontSize: 15,
    fontWeight: '700',
  },

  // Bottom Sticky Bar
  bottomBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 14,
    backgroundColor: '#ffffff',
    borderTopWidth: 1,
    borderTopColor: '#e2e8f0',
    elevation: 4,
    ...Platform.select({
      web: {
        boxShadow: '0 -2px 8px rgba(0,0,0,0.05)',
      },
      default: {
        shadowColor: '#000000',
        shadowOpacity: 0.05,
        shadowOffset: { width: 0, height: -2 },
        shadowRadius: 4,
      },
    }),
  },
  bottomBarTotals: {
    flex: 1,
  },
  bottomBarSubtotalLabel: {
    fontSize: 10,
    fontWeight: '700',
    color: '#64748b',
    letterSpacing: 0.5,
  },
  bottomBarSubtotalValue: {
    fontSize: 18,
    fontWeight: '800',
    color: '#0f172a',
  },
  continueButton: {
    backgroundColor: '#0866F5',
    paddingVertical: 12,
    paddingHorizontal: 20,
    borderRadius: 14,
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
  },
  continueButtonText: {
    color: '#ffffff',
    fontSize: 15,
    fontWeight: '700',
  },

  // Per-piece photo container
  multiPiecesSection: {
    backgroundColor: '#f8fafc',
    borderRadius: 12,
    padding: 10,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  multiPiecesHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
    paddingBottom: 6,
    borderBottomWidth: 1,
    borderBottomColor: '#e2e8f0',
  },
  multiPiecesSectionLabel: {
    fontSize: 12.5,
    fontWeight: '800',
    color: '#0f172a',
  },
  multiPiecesSectionHint: {
    fontSize: 11,
    fontWeight: '600',
    color: '#64748b',
  },
});
