import React from 'react';
import { View, Text, StyleSheet, TouchableOpacity } from 'react-native';
import { PhotoType } from '@growfast/shared-types';
import { PendingPhoto } from '../db/photos';
import { useGarmentPhotoActions } from '../hooks/useGarmentPhotos';
import { GarmentPhotoCapture } from './GarmentPhotoCapture';

interface PhotoQueueViewProps {
  clientDraftId: string;
  photos: PendingPhoto[];
  onPhotosChanged: () => void;
  readOnly?: boolean;
}

/**
 * Compatibility wrapper around the unified `GarmentPhotoCapture` component & shared
 * `useGarmentPhotoActions` hook for draft editors.
 */
export function PhotoQueueView({
  clientDraftId,
  photos,
  onPhotosChanged,
  readOnly = false,
}: PhotoQueueViewProps) {
  const controller = useGarmentPhotoActions({
    onSuccess: () => {
      onPhotosChanged();
    },
  });

  const target = {
    mode: 'DRAFT' as const,
    clientDraftId,
    garmentCatalogId: 'draft-order',
    garmentName: 'Order Intake',
    unitNumber: 1,
    photoType: PhotoType.FRONT,
  };

  return (
    <View style={styles.container}>
      <View style={styles.headerRow}>
        <Text style={styles.title}>Garment Intake Photos ({photos.length})</Text>
      </View>

      {readOnly ? (
        <View style={styles.readonlyRow}>
          <Text style={styles.readonlyText}>{photos.length} photo(s) attached to this draft.</Text>
        </View>
      ) : (
        <GarmentPhotoCapture
          target={target}
          photos={photos}
          controller={controller}
          displayName="Draft Intake Photos"
          statusLabel={photos.length > 0 ? `✓ ${photos.length} attached` : 'Optional for draft'}
          statusTone={photos.length > 0 ? 'success' : 'neutral'}
        />
      )}

      {photos.length > 1 && !readOnly ? (
        <View style={styles.extraActionsRow}>
          <TouchableOpacity
            style={styles.addAnotherBtn}
            onPress={() => controller.addPhoto(target, 'CAMERA')}
            disabled={Boolean(controller.getSlotState(target).busyOperation)}
          >
            <Text style={styles.addAnotherText}>+ Capture Additional Photo</Text>
          </TouchableOpacity>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    marginVertical: 12,
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 4,
  },
  title: {
    fontSize: 15,
    fontWeight: '700',
    color: '#1e293b',
  },
  readonlyRow: {
    backgroundColor: '#f1f5f9',
    borderRadius: 8,
    padding: 12,
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  readonlyText: {
    fontSize: 13,
    color: '#475569',
  },
  extraActionsRow: {
    marginTop: 8,
    flexDirection: 'row',
  },
  addAnotherBtn: {
    minHeight: 44,
    paddingHorizontal: 14,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#bfdbfe',
    backgroundColor: '#eff6ff',
    justifyContent: 'center',
    alignItems: 'center',
  },
  addAnotherText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#1d4ed8',
  },
});
