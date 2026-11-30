import React, { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { GarmentPhotoControllerHook } from '../hooks/useGarmentPhotos';
import { GarmentPhotoTarget, PhotoCaptureSource } from '../services/garment-photo.service';

const Icon = Ionicons as unknown as React.ComponentType<{
  name: string;
  size?: number;
  color?: string;
  style?: any;
}>;

export interface GarmentPhotoItem {
  id: string;
  url?: string | null;
  localFileUri?: string | null;
  type?: string | null;
  syncStatus?: string | null;
  uploadedAt?: string | null;
}

export interface GarmentPhotoCaptureProps {
  target: GarmentPhotoTarget;
  photos: GarmentPhotoItem[];
  controller: GarmentPhotoControllerHook;
  displayName: string;
  tagId?: string | null;
  statusLabel?: string | null;
  statusTone?: 'warning' | 'success' | 'neutral';
  disabled?: boolean;
  compact?: boolean;
  hideHeader?: boolean;
  resolveImageUri?: (rawUri: string) => string;
  onPreviewPhotos?: (resolvedUrls: string[], initialIndex: number) => void;
}

/**
 * Reusable single physical-garment photo capture/replace/delete slot shared across
 * Order Creation (ItemDetailsModal & Cart Review) and Order Details.
 */
export function GarmentPhotoCapture({
  target,
  photos,
  controller,
  displayName,
  tagId,
  statusLabel,
  statusTone = 'neutral',
  disabled = false,
  compact = false,
  hideHeader = false,
  resolveImageUri,
  onPreviewPhotos,
}: GarmentPhotoCaptureProps) {
  const [sourcePickerMode, setSourcePickerMode] = useState<
    null | { mode: 'ADD' } | { mode: 'REPLACE'; photoId: string }
  >(null);
  const [localPreviewIndex, setLocalPreviewIndex] = useState<number | null>(null);

  const { busyOperation, error } = controller.getSlotState(target);
  const isBusy = busyOperation !== null;
  const isActionDisabled = disabled || isBusy;

  const resolvedPhotos = useMemo(() => {
    return (photos || []).map((p) => {
      const rawUri = p.localFileUri || p.url || '';
      const uri = rawUri ? (resolveImageUri ? resolveImageUri(rawUri) : rawUri) : '';
      return { photo: p, uri };
    });
  }, [photos, resolveImageUri]);

  const primaryEntry = resolvedPhotos[0] || null;
  const hasPhoto = primaryEntry !== null;

  const isConfirmedOnServer =
    hasPhoto && (target.mode === 'SERVER' || primaryEntry.photo.syncStatus === 'UPLOADED');

  const resolvedStatusText =
    statusLabel ??
    (!hasPhoto
      ? '⚠️ Photo needed'
      : isConfirmedOnServer
        ? `✓ Uploaded (${photos.length})`
        : primaryEntry.photo.syncStatus === 'FAILED'
          ? '! Upload failed'
          : primaryEntry.photo.syncStatus === 'UPLOADING'
            ? 'Uploading...'
            : 'In draft • Uploads on submit');

  const resolvedTone =
    statusLabel != null
      ? statusTone
      : !hasPhoto || primaryEntry?.photo.syncStatus === 'FAILED'
        ? 'warning'
        : isConfirmedOnServer
          ? 'success'
          : 'neutral';

  const handleOpenPreview = (index: number = 0) => {
    if (resolvedPhotos.length === 0) return;
    if (onPreviewPhotos) {
      onPreviewPhotos(
        resolvedPhotos.map((entry) => entry.uri),
        index,
      );
      return;
    }
    setLocalPreviewIndex(Math.max(0, Math.min(index, resolvedPhotos.length - 1)));
  };

  const handleSourceSelected = async (source: PhotoCaptureSource) => {
    const mode = sourcePickerMode;
    setSourcePickerMode(null);
    if (!mode || isActionDisabled) return;

    if (mode.mode === 'REPLACE') {
      await controller.replacePhoto(target, mode.photoId, source);
    } else {
      await controller.addPhoto(target, source);
    }
  };

  const busyLabel =
    busyOperation === 'REPLACING'
      ? 'Replacing photo...'
      : busyOperation === 'DELETING'
        ? 'Deleting photo...'
        : 'Uploading photo...';

  const previewEntry =
    localPreviewIndex !== null ? resolvedPhotos[localPreviewIndex] || null : null;

  return (
    <View style={[styles.container, compact && styles.containerCompact]}>
      {!hideHeader ? (
        <View style={styles.headerRow}>
          <View style={styles.titleBlock}>
            <Text style={styles.titleText} numberOfLines={1} ellipsizeMode="tail">
              {displayName}
            </Text>
            {tagId ? (
              <Text style={styles.tagText} numberOfLines={1} ellipsizeMode="tail">
                Tag: {tagId}
              </Text>
            ) : null}
          </View>
          <View
            style={[
              styles.statusPill,
              resolvedTone === 'success'
                ? styles.statusPillSuccess
                : resolvedTone === 'warning'
                  ? styles.statusPillWarning
                  : styles.statusPillNeutral,
            ]}
          >
            <Text
              style={[
                styles.statusPillText,
                resolvedTone === 'success'
                  ? styles.statusPillTextSuccess
                  : resolvedTone === 'warning'
                    ? styles.statusPillTextWarning
                    : styles.statusPillTextNeutral,
              ]}
              numberOfLines={1}
            >
              {resolvedStatusText}
            </Text>
          </View>
        </View>
      ) : null}

      {isBusy ? (
        <View style={styles.busyBanner}>
          <ActivityIndicator size="small" color="#1d4ed8" />
          <Text style={styles.busyText}>{busyLabel}</Text>
        </View>
      ) : null}

      {!hasPhoto ? (
        <View style={styles.emptyActionRow}>
          <TouchableOpacity
            style={[
              styles.addPhotoButton,
              compact && styles.addPhotoButtonCompact,
              isActionDisabled && styles.buttonDisabled,
            ]}
            onPress={() => setSourcePickerMode({ mode: 'ADD' })}
            disabled={isActionDisabled}
            accessible={true}
            accessibilityRole="button"
            accessibilityLabel={`Add photo for ${displayName}`}
            activeOpacity={0.75}
          >
            <Icon name="camera-outline" size={18} color="#1d4ed8" style={{ marginRight: 8 }} />
            <Text style={styles.addPhotoButtonText} numberOfLines={1}>
              Add Photo
            </Text>
          </TouchableOpacity>
        </View>
      ) : (
        <View style={styles.attachedRow}>
          <TouchableOpacity
            style={styles.thumbnailTouchable}
            onPress={() => handleOpenPreview(0)}
            disabled={isBusy}
            accessible={true}
            accessibilityRole="button"
            accessibilityLabel={`Preview photo for ${displayName}`}
            activeOpacity={0.8}
          >
            <Image
              source={{ uri: primaryEntry.uri }}
              style={styles.thumbnailImage}
              resizeMode="cover"
            />
            {primaryEntry.photo.syncStatus === 'UPLOADED' ? (
              <View style={[styles.syncBadge, styles.syncBadgeOk]}>
                <Text style={styles.syncBadgeText}>✓</Text>
              </View>
            ) : primaryEntry.photo.syncStatus === 'FAILED' ? (
              <View style={[styles.syncBadge, styles.syncBadgeFail]}>
                <Text style={styles.syncBadgeText}>!</Text>
              </View>
            ) : null}
            {resolvedPhotos.length > 1 ? (
              <View style={styles.multiBadge}>
                <Text style={styles.multiBadgeText}>+{resolvedPhotos.length - 1}</Text>
              </View>
            ) : null}
          </TouchableOpacity>

          <View style={styles.actionButtonsGroup}>
            <TouchableOpacity
              style={[styles.replaceButton, isActionDisabled && styles.buttonDisabled]}
              onPress={() =>
                setSourcePickerMode({ mode: 'REPLACE', photoId: primaryEntry.photo.id })
              }
              disabled={isActionDisabled}
              accessible={true}
              accessibilityRole="button"
              accessibilityLabel={`Replace photo for ${displayName}`}
              activeOpacity={0.75}
            >
              <Icon name="refresh-outline" size={16} color="#1d4ed8" style={{ marginRight: 5 }} />
              <Text style={styles.replaceButtonText}>Replace</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.deleteButton, isActionDisabled && styles.buttonDisabled]}
              onPress={() =>
                controller.confirmAndDeletePhoto(target, primaryEntry.photo.id, displayName)
              }
              disabled={isActionDisabled}
              accessible={true}
              accessibilityRole="button"
              accessibilityLabel={`Delete photo for ${displayName}`}
              activeOpacity={0.75}
            >
              <Icon name="trash-outline" size={16} color="#dc2626" style={{ marginRight: 5 }} />
              <Text style={styles.deleteButtonText}>Delete</Text>
            </TouchableOpacity>
          </View>
        </View>
      )}

      {error ? (
        <View style={styles.errorBanner}>
          <View style={styles.errorTextWrap}>
            <Text style={styles.errorText}>{error.message}</Text>
          </View>
          {error.retryable ? (
            <TouchableOpacity
              style={styles.retryButton}
              onPress={() => controller.retrySlot(target)}
              disabled={isBusy}
              accessible={true}
              accessibilityRole="button"
              accessibilityLabel={`Retry photo operation for ${displayName}`}
            >
              <Text style={styles.retryButtonText}>Retry</Text>
            </TouchableOpacity>
          ) : (
            <TouchableOpacity
              style={styles.dismissErrorBtn}
              onPress={() => controller.clearSlotError(target)}
              accessible={true}
              accessibilityRole="button"
              accessibilityLabel="Dismiss photo error"
            >
              <Text style={styles.dismissErrorText}>✕</Text>
            </TouchableOpacity>
          )}
        </View>
      ) : null}

      {/* Unified Camera / Gallery Action Sheet Modal */}
      {sourcePickerMode !== null ? (
        <Modal
          visible={true}
          transparent={true}
          animationType="fade"
          onRequestClose={() => setSourcePickerMode(null)}
        >
          <Pressable style={styles.modalOverlay} onPress={() => setSourcePickerMode(null)}>
            <Pressable style={styles.sheetCard} onPress={(e) => e.stopPropagation()}>
              <View style={styles.sheetHeader}>
                <Text style={styles.sheetTitle} numberOfLines={1} ellipsizeMode="tail">
                  {sourcePickerMode.mode === 'REPLACE' ? 'Replace Photo' : 'Add Photo'}
                </Text>
                <TouchableOpacity
                  style={styles.sheetCloseBtn}
                  onPress={() => setSourcePickerMode(null)}
                  accessible={true}
                  accessibilityRole="button"
                  accessibilityLabel="Close photo source menu"
                >
                  <Text style={styles.sheetCloseText}>✕</Text>
                </TouchableOpacity>
              </View>

              <Text style={styles.sheetSubtitle} numberOfLines={2}>
                {sourcePickerMode.mode === 'REPLACE'
                  ? `Select a replacement image for ${displayName}`
                  : `Capture or select a photo for ${displayName}`}
              </Text>

              <TouchableOpacity
                style={styles.sheetOptionButton}
                onPress={() => handleSourceSelected('CAMERA')}
                accessible={true}
                accessibilityRole="button"
                accessibilityLabel={`Take photo with camera for ${displayName}`}
              >
                <View style={styles.sheetIconBlue}>
                  <Icon name="camera" size={22} color="#1d4ed8" />
                </View>
                <View style={styles.sheetOptionTextCol}>
                  <Text style={styles.sheetOptionTitle}>Take Photo with Camera</Text>
                  <Text style={styles.sheetOptionSubtitle}>Use device camera</Text>
                </View>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.sheetOptionButton}
                onPress={() => handleSourceSelected('GALLERY')}
                accessible={true}
                accessibilityRole="button"
                accessibilityLabel={`Choose photo from gallery for ${displayName}`}
              >
                <View style={styles.sheetIconTeal}>
                  <Icon name="images-outline" size={22} color="#0891b2" />
                </View>
                <View style={styles.sheetOptionTextCol}>
                  <Text style={styles.sheetOptionTitle}>Choose from Gallery</Text>
                  <Text style={styles.sheetOptionSubtitle}>Select existing photo from device</Text>
                </View>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.sheetCancelBtn}
                onPress={() => setSourcePickerMode(null)}
                accessible={true}
                accessibilityRole="button"
                accessibilityLabel="Cancel"
              >
                <Text style={styles.sheetCancelText}>Cancel</Text>
              </TouchableOpacity>
            </Pressable>
          </Pressable>
        </Modal>
      ) : null}

      {/* Self-contained Photo Preview & Delete Modal when caller doesn't supply custom lightbox */}
      {previewEntry !== null ? (
        <Modal
          visible={true}
          transparent={true}
          animationType="fade"
          onRequestClose={() => setLocalPreviewIndex(null)}
        >
          <Pressable style={styles.modalOverlay} onPress={() => setLocalPreviewIndex(null)}>
            <Pressable style={styles.previewCard} onPress={(e) => e.stopPropagation()}>
              <View style={styles.sheetHeader}>
                <Text style={styles.sheetTitle} numberOfLines={1} ellipsizeMode="tail">
                  {displayName} ({(localPreviewIndex ?? 0) + 1}/{resolvedPhotos.length})
                </Text>
                <TouchableOpacity
                  style={styles.sheetCloseBtn}
                  onPress={() => setLocalPreviewIndex(null)}
                  accessible={true}
                  accessibilityRole="button"
                  accessibilityLabel="Close photo preview"
                >
                  <Text style={styles.sheetCloseText}>✕</Text>
                </TouchableOpacity>
              </View>

              <View style={styles.previewImageBox}>
                <Image
                  source={{ uri: previewEntry.uri }}
                  style={styles.previewImage}
                  resizeMode="contain"
                />
              </View>

              {resolvedPhotos.length > 1 ? (
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.previewStrip}
                >
                  {resolvedPhotos.map((entry, idx) => (
                    <TouchableOpacity
                      key={entry.photo.id}
                      style={[
                        styles.previewStripThumbWrap,
                        idx === localPreviewIndex && styles.previewStripThumbActive,
                      ]}
                      onPress={() => setLocalPreviewIndex(idx)}
                    >
                      <Image
                        source={{ uri: entry.uri }}
                        style={styles.previewStripThumb}
                        resizeMode="cover"
                      />
                    </TouchableOpacity>
                  ))}
                </ScrollView>
              ) : null}

              <View style={styles.previewActionsRow}>
                {!disabled ? (
                  <>
                    <TouchableOpacity
                      style={styles.previewReplaceBtn}
                      onPress={() => {
                        const targetId = previewEntry.photo.id;
                        setLocalPreviewIndex(null);
                        setSourcePickerMode({ mode: 'REPLACE', photoId: targetId });
                      }}
                    >
                      <Icon
                        name="refresh-outline"
                        size={17}
                        color="#1d4ed8"
                        style={{ marginRight: 6 }}
                      />
                      <Text style={styles.previewReplaceBtnText}>Replace</Text>
                    </TouchableOpacity>

                    <TouchableOpacity
                      style={styles.previewDeleteBtn}
                      onPress={() => {
                        const targetId = previewEntry.photo.id;
                        setLocalPreviewIndex(null);
                        controller.confirmAndDeletePhoto(target, targetId, displayName);
                      }}
                    >
                      <Icon
                        name="trash-outline"
                        size={17}
                        color="#dc2626"
                        style={{ marginRight: 6 }}
                      />
                      <Text style={styles.previewDeleteBtnText}>Delete</Text>
                    </TouchableOpacity>
                  </>
                ) : null}

                <TouchableOpacity
                  style={styles.previewDoneBtn}
                  onPress={() => setLocalPreviewIndex(null)}
                >
                  <Text style={styles.previewDoneBtnText}>Done</Text>
                </TouchableOpacity>
              </View>
            </Pressable>
          </Pressable>
        </Modal>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    backgroundColor: '#f8fafc',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    padding: 10,
    marginTop: 8,
  },
  containerCompact: {
    padding: 8,
    marginTop: 6,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginBottom: 8,
  },
  titleBlock: {
    flex: 1,
    minWidth: 0,
  },
  titleText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#0f172a',
  },
  tagText: {
    fontSize: 11,
    color: '#64748b',
    marginTop: 2,
  },
  statusPill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    flexShrink: 0,
  },
  statusPillSuccess: {
    backgroundColor: '#dcfce7',
  },
  statusPillWarning: {
    backgroundColor: '#fef3c7',
  },
  statusPillNeutral: {
    backgroundColor: '#e2e8f0',
  },
  statusPillText: {
    fontSize: 11,
    fontWeight: '700',
  },
  statusPillTextSuccess: {
    color: '#15803d',
  },
  statusPillTextWarning: {
    color: '#b45309',
  },
  statusPillTextNeutral: {
    color: '#475569',
  },
  busyBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#eff6ff',
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 8,
    marginBottom: 8,
  },
  busyText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#1d4ed8',
  },
  emptyActionRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  addPhotoButton: {
    flex: 1,
    minHeight: 44,
    borderRadius: 8,
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: '#60a5fa',
    backgroundColor: '#eff6ff',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 14,
  },
  addPhotoButtonCompact: {
    minHeight: 44,
  },
  addPhotoButtonText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#1d4ed8',
  },
  attachedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  thumbnailTouchable: {
    width: 52,
    height: 52,
    borderRadius: 8,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: '#cbd5e1',
    backgroundColor: '#e2e8f0',
    position: 'relative',
  },
  thumbnailImage: {
    width: '100%',
    height: '100%',
  },
  syncBadge: {
    position: 'absolute',
    bottom: 2,
    right: 2,
    width: 16,
    height: 16,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  syncBadgeOk: {
    backgroundColor: '#16a34a',
  },
  syncBadgeFail: {
    backgroundColor: '#dc2626',
  },
  syncBadgeText: {
    color: '#ffffff',
    fontSize: 10,
    fontWeight: '800',
  },
  multiBadge: {
    position: 'absolute',
    top: 2,
    left: 2,
    backgroundColor: 'rgba(15, 23, 42, 0.78)',
    borderRadius: 6,
    paddingHorizontal: 5,
    paddingVertical: 1,
  },
  multiBadgeText: {
    color: '#ffffff',
    fontSize: 10,
    fontWeight: '700',
  },
  actionButtonsGroup: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  replaceButton: {
    flex: 1,
    minHeight: 44,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#bfdbfe',
    backgroundColor: '#eff6ff',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 10,
  },
  replaceButtonText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#1d4ed8',
  },
  deleteButton: {
    flex: 1,
    minHeight: 44,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#fecaca',
    backgroundColor: '#fef2f2',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 10,
  },
  deleteButtonText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#dc2626',
  },
  buttonDisabled: {
    opacity: 0.45,
  },
  errorBanner: {
    marginTop: 8,
    backgroundColor: '#fef2f2',
    borderWidth: 1,
    borderColor: '#fecaca',
    borderRadius: 8,
    padding: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  errorTextWrap: {
    flex: 1,
  },
  errorText: {
    fontSize: 12,
    color: '#b91c1c',
    fontWeight: '500',
  },
  retryButton: {
    minHeight: 44,
    minWidth: 64,
    paddingHorizontal: 12,
    borderRadius: 6,
    backgroundColor: '#dc2626',
    alignItems: 'center',
    justifyContent: 'center',
  },
  retryButtonText: {
    color: '#ffffff',
    fontSize: 12,
    fontWeight: '700',
  },
  dismissErrorBtn: {
    minWidth: 44,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dismissErrorText: {
    color: '#b91c1c',
    fontSize: 15,
    fontWeight: '700',
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  sheetCard: {
    width: '100%',
    maxWidth: 400,
    backgroundColor: '#ffffff',
    borderRadius: 16,
    padding: 16,
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 4,
    gap: 8,
  },
  sheetTitle: {
    flex: 1,
    fontSize: 17,
    fontWeight: '700',
    color: '#0f172a',
  },
  sheetCloseBtn: {
    minWidth: 44,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sheetCloseText: {
    fontSize: 18,
    color: '#64748b',
  },
  sheetSubtitle: {
    fontSize: 13,
    color: '#475569',
    marginBottom: 14,
  },
  sheetOptionButton: {
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    padding: 10,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    backgroundColor: '#f8fafc',
    marginBottom: 10,
  },
  sheetIconBlue: {
    width: 44,
    height: 44,
    borderRadius: 10,
    backgroundColor: '#dbeafe',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  sheetIconTeal: {
    width: 44,
    height: 44,
    borderRadius: 10,
    backgroundColor: '#cffafe',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  sheetOptionTextCol: {
    flex: 1,
  },
  sheetOptionTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: '#0f172a',
  },
  sheetOptionSubtitle: {
    fontSize: 12,
    color: '#64748b',
    marginTop: 2,
  },
  sheetCancelBtn: {
    minHeight: 46,
    borderRadius: 10,
    backgroundColor: '#f1f5f9',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
  },
  sheetCancelText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#475569',
  },
  previewCard: {
    width: '100%',
    maxWidth: 440,
    backgroundColor: '#ffffff',
    borderRadius: 16,
    padding: 16,
  },
  previewImageBox: {
    width: '100%',
    height: 280,
    backgroundColor: '#0f172a',
    borderRadius: 10,
    overflow: 'hidden',
    marginTop: 8,
  },
  previewImage: {
    width: '100%',
    height: '100%',
  },
  previewStrip: {
    flexDirection: 'row',
    gap: 8,
    paddingTop: 10,
  },
  previewStripThumbWrap: {
    width: 48,
    height: 48,
    borderRadius: 8,
    overflow: 'hidden',
    borderWidth: 2,
    borderColor: 'transparent',
  },
  previewStripThumbActive: {
    borderColor: '#2563eb',
  },
  previewStripThumb: {
    width: '100%',
    height: '100%',
  },
  previewActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 14,
  },
  previewReplaceBtn: {
    flex: 1,
    minHeight: 44,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#bfdbfe',
    backgroundColor: '#eff6ff',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  previewReplaceBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#1d4ed8',
  },
  previewDeleteBtn: {
    flex: 1,
    minHeight: 44,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#fecaca',
    backgroundColor: '#fef2f2',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  previewDeleteBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#dc2626',
  },
  previewDoneBtn: {
    minHeight: 44,
    minWidth: 80,
    paddingHorizontal: 14,
    borderRadius: 8,
    backgroundColor: '#1d4ed8',
    alignItems: 'center',
    justifyContent: 'center',
  },
  previewDoneBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#ffffff',
  },
});
