import { PhotoType, type OrderPhotoDTO } from '@growfast/shared-types';
import { apiClient } from '../api/client';
import {
  savePhotoLocally,
  deletePhoto as deleteDraftPhotoRow,
  type PendingPhoto,
} from '../db/photos';

export type PhotoCaptureSource = 'CAMERA' | 'GALLERY';
export type PhotoSlotOperation = 'UPLOADING' | 'REPLACING' | 'DELETING';

export const PHOTO_MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024;
export const DEFAULT_IMAGE_QUALITY = 0.8;
export const ALLOWED_IMAGE_EXTENSIONS = [
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
  '.heic',
  '.heif',
] as const;

export interface CapturedImageAsset {
  uri: string;
  fileName?: string | null;
  mimeType?: string | null;
  fileSize?: number | null;
  width?: number | null;
  height?: number | null;
}

export interface ImagePickerAdapter {
  requestCameraPermissionsAsync: () => Promise<{ granted: boolean }>;
  requestMediaLibraryPermissionsAsync: () => Promise<{ granted: boolean }>;
  launchCameraAsync: (options: {
    mediaTypes: string[];
    quality: number;
  }) => Promise<{ canceled: boolean; assets?: CapturedImageAsset[] | null }>;
  launchImageLibraryAsync: (options: {
    mediaTypes: string[];
    quality: number;
  }) => Promise<{ canceled: boolean; assets?: CapturedImageAsset[] | null }>;
}

export type GarmentPhotoTarget =
  | {
      mode: 'DRAFT';
      clientDraftId: string;
      garmentCatalogId: string;
      garmentName: string;
      orderItemId?: string;
      pieceId?: string;
      unitNumber: number;
      photoType?: PhotoType;
    }
  | {
      mode: 'SERVER';
      orderId: string;
      orderItemId?: string;
      physicalGarmentId?: string;
      garmentName: string;
      unitNumber?: number;
      tagId?: string | null;
      branchStoreId?: string;
      photoType?: PhotoType;
    };

export type PersistedGarmentPhoto = PendingPhoto | OrderPhotoDTO;

export interface GarmentSlotError {
  message: string;
  retryable: boolean;
  failedAction: 'ADD' | 'REPLACE' | 'DELETE';
  pendingAsset?: CapturedImageAsset;
  targetPhotoId?: string;
}

export type GarmentPhotoActionResult =
  | {
      status: 'SUCCESS';
      slotKey: string;
      photo?: PersistedGarmentPhoto;
      deletedPhotoId?: string;
      warning?: string;
    }
  | { status: 'CANCELED'; slotKey: string }
  | { status: 'IGNORED_BUSY'; slotKey: string }
  | { status: 'PERMISSION_DENIED'; slotKey: string; message: string; source: PhotoCaptureSource }
  | { status: 'ERROR'; slotKey: string; error: GarmentSlotError };

export interface GarmentPhotoDeps {
  saveDraftPhoto: typeof savePhotoLocally;
  deleteDraftPhoto: typeof deleteDraftPhotoRow;
  serverPhotosApi: {
    upload: typeof apiClient.photos.upload;
    delete: typeof apiClient.photos.delete;
  };
  picker?: ImagePickerAdapter;
}

const DEFAULT_DEPS: GarmentPhotoDeps = {
  saveDraftPhoto: savePhotoLocally,
  deleteDraftPhoto: deleteDraftPhotoRow,
  serverPhotosApi: {
    upload: (params) => apiClient.photos.upload(params),
    delete: (photoId, branchStoreId) => apiClient.photos.delete(photoId, branchStoreId),
  },
};

/**
 * Generates a stable, unique concurrency key per physical garment slot.
 */
export function buildGarmentSlotKey(target: GarmentPhotoTarget): string {
  if (target.mode === 'DRAFT') {
    const pieceKey =
      target.pieceId ||
      `${target.orderItemId || target.garmentCatalogId}:u${target.unitNumber || 1}`;
    return `draft:${target.clientDraftId}:${pieceKey}`;
  }
  const pgKey = target.physicalGarmentId || `item:${target.orderItemId || 'order'}`;
  return `server:${target.orderId}:${pgKey}`;
}

/**
 * Validates captured/selected image metadata before local persistence or server upload.
 */
export function validateImageAsset(
  asset: CapturedImageAsset | null | undefined,
): { valid: true } | { valid: false; error: string } {
  if (!asset || !asset.uri || !asset.uri.trim()) {
    return { valid: false, error: 'Selected image file URI is empty or invalid.' };
  }

  if (
    asset.fileSize != null &&
    typeof asset.fileSize === 'number' &&
    asset.fileSize > PHOTO_MAX_FILE_SIZE_BYTES
  ) {
    return {
      valid: false,
      error: 'Photo exceeds the 10 MB size limit. Please choose a smaller image.',
    };
  }

  if (asset.mimeType && !asset.mimeType.toLowerCase().startsWith('image/')) {
    return {
      valid: false,
      error: `Unsupported media type (${asset.mimeType}). Please select an image file.`,
    };
  }

  const nameOrPath = (asset.fileName || asset.uri.split('?')[0] || '').trim();
  const lastDot = nameOrPath.lastIndexOf('.');
  const lastSlash = Math.max(nameOrPath.lastIndexOf('/'), nameOrPath.lastIndexOf('\\'));
  if (lastDot > lastSlash && lastDot !== -1) {
    const ext = nameOrPath.slice(lastDot).toLowerCase();
    // Ignore non-file extension suffixes on content:// URIs only if unreasonably long
    if (ext.length <= 6 && !(ALLOWED_IMAGE_EXTENSIONS as readonly string[]).includes(ext)) {
      return {
        valid: false,
        error: `Unsupported image format "${ext}". Allowed: JPG, PNG, WebP, HEIC.`,
      };
    }
  }

  return { valid: true };
}

async function resolveImagePicker(override?: ImagePickerAdapter): Promise<ImagePickerAdapter> {
  if (override) return override;
  const mod = await import('expo-image-picker');
  return mod as unknown as ImagePickerAdapter;
}

/**
 * Unified camera / gallery picker used across garment capture and delivery proof flows.
 */
export async function captureImageFromSource(
  source: PhotoCaptureSource,
  pickerOverride?: ImagePickerAdapter,
): Promise<
  | { status: 'CAPTURED'; asset: CapturedImageAsset }
  | { status: 'CANCELED' }
  | { status: 'PERMISSION_DENIED'; message: string }
  | { status: 'INVALID'; error: string }
> {
  const picker = await resolveImagePicker(pickerOverride);

  if (source === 'CAMERA') {
    const perm = await picker.requestCameraPermissionsAsync();
    if (!perm.granted) {
      return {
        status: 'PERMISSION_DENIED',
        message: 'Camera access is required to capture photos. Allow camera access in settings.',
      };
    }
    const result = await picker.launchCameraAsync({
      mediaTypes: ['images'],
      quality: DEFAULT_IMAGE_QUALITY,
    });
    if (result.canceled || !result.assets || result.assets.length === 0) {
      return { status: 'CANCELED' };
    }
    const asset = result.assets[0];
    const check = validateImageAsset(asset);
    if (!check.valid) return { status: 'INVALID', error: check.error };
    return { status: 'CAPTURED', asset };
  }

  const perm = await picker.requestMediaLibraryPermissionsAsync();
  if (!perm.granted) {
    return {
      status: 'PERMISSION_DENIED',
      message: 'Photo library access is required to select photos. Allow access in settings.',
    };
  }
  const result = await picker.launchImageLibraryAsync({
    mediaTypes: ['images'],
    quality: DEFAULT_IMAGE_QUALITY,
  });
  if (result.canceled || !result.assets || result.assets.length === 0) {
    return { status: 'CANCELED' };
  }
  const asset = result.assets[0];
  const check = validateImageAsset(asset);
  if (!check.valid) return { status: 'INVALID', error: check.error };
  return { status: 'CAPTURED', asset };
}

/**
 * Unified stateful garment photo coordinator shared by Order Creation and Order Details.
 *
 * - Enforces per-slot concurrency locks (prevents double-tap duplicates while letting
 *   different garments upload independently without blocking the whole screen).
 * - Guarantees failed uploads never produce false success state and preserve safe retry.
 * - Replaces photos by uploading/saving the replacement BEFORE deleting the previous photo.
 */
export class GarmentPhotoService {
  private readonly deps: GarmentPhotoDeps;
  private readonly inFlightSlots = new Map<string, PhotoSlotOperation>();
  private readonly errorsBySlot = new Map<string, GarmentSlotError>();

  constructor(deps?: Partial<GarmentPhotoDeps>) {
    this.deps = {
      saveDraftPhoto: deps?.saveDraftPhoto ?? DEFAULT_DEPS.saveDraftPhoto,
      deleteDraftPhoto: deps?.deleteDraftPhoto ?? DEFAULT_DEPS.deleteDraftPhoto,
      serverPhotosApi: deps?.serverPhotosApi ?? DEFAULT_DEPS.serverPhotosApi,
      picker: deps?.picker,
    };
  }

  isSlotBusy(slotKey: string): boolean {
    return this.inFlightSlots.has(slotKey);
  }

  getSlotOperation(slotKey: string): PhotoSlotOperation | null {
    return this.inFlightSlots.get(slotKey) ?? null;
  }

  getSlotError(slotKey: string): GarmentSlotError | null {
    return this.errorsBySlot.get(slotKey) ?? null;
  }

  clearSlotError(slotKey: string): void {
    this.errorsBySlot.delete(slotKey);
  }

  getBusySnapshot(): Record<string, PhotoSlotOperation> {
    return Object.fromEntries(this.inFlightSlots.entries());
  }

  getErrorsSnapshot(): Record<string, GarmentSlotError> {
    return Object.fromEntries(this.errorsBySlot.entries());
  }

  async pickAndAdd(
    target: GarmentPhotoTarget,
    source: PhotoCaptureSource,
  ): Promise<GarmentPhotoActionResult> {
    const slotKey = buildGarmentSlotKey(target);
    if (this.inFlightSlots.has(slotKey)) {
      return { status: 'IGNORED_BUSY', slotKey };
    }

    this.inFlightSlots.set(slotKey, 'UPLOADING');
    try {
      const picked = await captureImageFromSource(source, this.deps.picker);
      if (picked.status === 'CANCELED') {
        return { status: 'CANCELED', slotKey };
      }
      if (picked.status === 'PERMISSION_DENIED') {
        return { status: 'PERMISSION_DENIED', slotKey, message: picked.message, source };
      }
      if (picked.status === 'INVALID') {
        const error: GarmentSlotError = {
          message: picked.error,
          retryable: false,
          failedAction: 'ADD',
        };
        this.errorsBySlot.set(slotKey, error);
        return { status: 'ERROR', slotKey, error };
      }

      return await this.persistAssetForAdd(target, slotKey, picked.asset);
    } catch (err: any) {
      const error: GarmentSlotError = {
        message: err?.message || 'Failed to capture garment photo.',
        retryable: false,
        failedAction: 'ADD',
      };
      this.errorsBySlot.set(slotKey, error);
      return { status: 'ERROR', slotKey, error };
    } finally {
      this.inFlightSlots.delete(slotKey);
    }
  }

  async uploadCapturedAsset(
    target: GarmentPhotoTarget,
    asset: CapturedImageAsset,
  ): Promise<GarmentPhotoActionResult> {
    const slotKey = buildGarmentSlotKey(target);
    if (this.inFlightSlots.has(slotKey)) {
      return { status: 'IGNORED_BUSY', slotKey };
    }

    const check = validateImageAsset(asset);
    if (!check.valid) {
      const error: GarmentSlotError = {
        message: check.error,
        retryable: false,
        failedAction: 'ADD',
      };
      this.errorsBySlot.set(slotKey, error);
      return { status: 'ERROR', slotKey, error };
    }

    this.inFlightSlots.set(slotKey, 'UPLOADING');
    try {
      return await this.persistAssetForAdd(target, slotKey, asset);
    } finally {
      this.inFlightSlots.delete(slotKey);
    }
  }

  async pickAndReplace(
    target: GarmentPhotoTarget,
    existingPhotoId: string,
    source: PhotoCaptureSource,
  ): Promise<GarmentPhotoActionResult> {
    const slotKey = buildGarmentSlotKey(target);
    if (this.inFlightSlots.has(slotKey)) {
      return { status: 'IGNORED_BUSY', slotKey };
    }

    this.inFlightSlots.set(slotKey, 'REPLACING');
    try {
      const picked = await captureImageFromSource(source, this.deps.picker);
      if (picked.status === 'CANCELED') {
        return { status: 'CANCELED', slotKey };
      }
      if (picked.status === 'PERMISSION_DENIED') {
        return { status: 'PERMISSION_DENIED', slotKey, message: picked.message, source };
      }
      if (picked.status === 'INVALID') {
        const error: GarmentSlotError = {
          message: picked.error,
          retryable: false,
          failedAction: 'REPLACE',
          targetPhotoId: existingPhotoId,
        };
        this.errorsBySlot.set(slotKey, error);
        return { status: 'ERROR', slotKey, error };
      }

      return await this.persistAssetForReplace(target, slotKey, existingPhotoId, picked.asset);
    } catch (err: any) {
      const error: GarmentSlotError = {
        message: err?.message || 'Failed to capture replacement photo.',
        retryable: false,
        failedAction: 'REPLACE',
        targetPhotoId: existingPhotoId,
      };
      this.errorsBySlot.set(slotKey, error);
      return { status: 'ERROR', slotKey, error };
    } finally {
      this.inFlightSlots.delete(slotKey);
    }
  }

  async replaceWithCapturedAsset(
    target: GarmentPhotoTarget,
    existingPhotoId: string,
    asset: CapturedImageAsset,
  ): Promise<GarmentPhotoActionResult> {
    const slotKey = buildGarmentSlotKey(target);
    if (this.inFlightSlots.has(slotKey)) {
      return { status: 'IGNORED_BUSY', slotKey };
    }

    const check = validateImageAsset(asset);
    if (!check.valid) {
      const error: GarmentSlotError = {
        message: check.error,
        retryable: false,
        failedAction: 'REPLACE',
        targetPhotoId: existingPhotoId,
      };
      this.errorsBySlot.set(slotKey, error);
      return { status: 'ERROR', slotKey, error };
    }

    this.inFlightSlots.set(slotKey, 'REPLACING');
    try {
      return await this.persistAssetForReplace(target, slotKey, existingPhotoId, asset);
    } finally {
      this.inFlightSlots.delete(slotKey);
    }
  }

  async deleteTargetPhoto(
    target: GarmentPhotoTarget,
    photoId: string,
  ): Promise<GarmentPhotoActionResult> {
    const slotKey = buildGarmentSlotKey(target);
    if (this.inFlightSlots.has(slotKey)) {
      return { status: 'IGNORED_BUSY', slotKey };
    }

    this.inFlightSlots.set(slotKey, 'DELETING');
    try {
      if (!photoId || !photoId.trim()) {
        throw new Error('Photo ID is missing.');
      }

      if (target.mode === 'DRAFT') {
        await this.deps.deleteDraftPhoto(photoId);
      } else {
        await this.deps.serverPhotosApi.delete(photoId, target.branchStoreId);
      }

      this.errorsBySlot.delete(slotKey);
      return {
        status: 'SUCCESS',
        slotKey,
        deletedPhotoId: photoId,
      };
    } catch (err: any) {
      const error: GarmentSlotError = {
        message: err?.message || 'Failed to delete photo.',
        retryable: true,
        failedAction: 'DELETE',
        targetPhotoId: photoId,
      };
      this.errorsBySlot.set(slotKey, error);
      return { status: 'ERROR', slotKey, error };
    } finally {
      this.inFlightSlots.delete(slotKey);
    }
  }

  /**
   * Safely retries the last failed operation using the stored validated asset or delete target.
   */
  async retrySlot(target: GarmentPhotoTarget): Promise<GarmentPhotoActionResult> {
    const slotKey = buildGarmentSlotKey(target);
    const errState = this.errorsBySlot.get(slotKey);
    if (!errState || !errState.retryable) {
      return { status: 'CANCELED', slotKey };
    }

    if (errState.failedAction === 'DELETE' && errState.targetPhotoId) {
      return await this.deleteTargetPhoto(target, errState.targetPhotoId);
    }

    if (errState.failedAction === 'REPLACE' && errState.pendingAsset && errState.targetPhotoId) {
      return await this.replaceWithCapturedAsset(
        target,
        errState.targetPhotoId,
        errState.pendingAsset,
      );
    }

    if (errState.failedAction === 'ADD' && errState.pendingAsset) {
      return await this.uploadCapturedAsset(target, errState.pendingAsset);
    }

    return { status: 'CANCELED', slotKey };
  }

  private async persistAssetForAdd(
    target: GarmentPhotoTarget,
    slotKey: string,
    asset: CapturedImageAsset,
  ): Promise<GarmentPhotoActionResult> {
    try {
      const saved = await this.writeTargetPhoto(target, asset);
      this.errorsBySlot.delete(slotKey);
      return { status: 'SUCCESS', slotKey, photo: saved };
    } catch (err: any) {
      const error: GarmentSlotError = {
        message: err?.message || 'Photo upload failed. Please retry.',
        retryable: true,
        failedAction: 'ADD',
        pendingAsset: asset,
      };
      this.errorsBySlot.set(slotKey, error);
      return { status: 'ERROR', slotKey, error };
    }
  }

  private async persistAssetForReplace(
    target: GarmentPhotoTarget,
    slotKey: string,
    existingPhotoId: string,
    asset: CapturedImageAsset,
  ): Promise<GarmentPhotoActionResult> {
    let savedNew: PersistedGarmentPhoto;
    try {
      savedNew = await this.writeTargetPhoto(target, asset);
    } catch (err: any) {
      // Upload failed before replacing — existing photo stays intact; safe to retry replace.
      const error: GarmentSlotError = {
        message: err?.message || 'Replacement upload failed. Existing photo was preserved.',
        retryable: true,
        failedAction: 'REPLACE',
        pendingAsset: asset,
        targetPhotoId: existingPhotoId,
      };
      this.errorsBySlot.set(slotKey, error);
      return { status: 'ERROR', slotKey, error };
    }

    try {
      if (existingPhotoId && savedNew && (savedNew as any).id !== existingPhotoId) {
        if (target.mode === 'DRAFT') {
          await this.deps.deleteDraftPhoto(existingPhotoId);
        } else {
          await this.deps.serverPhotosApi.delete(existingPhotoId, target.branchStoreId);
        }
      }
      this.errorsBySlot.delete(slotKey);
      return {
        status: 'SUCCESS',
        slotKey,
        photo: savedNew,
        deletedPhotoId: existingPhotoId,
      };
    } catch (cleanupErr: any) {
      // Replacement succeeded on backend/storage; only old association removal failed.
      // Never re-upload on retry — let user remove the leftover previous photo directly.
      this.errorsBySlot.delete(slotKey);
      return {
        status: 'SUCCESS',
        slotKey,
        photo: savedNew,
        warning:
          cleanupErr?.message ||
          'New photo saved, but previous photo could not be removed automatically.',
      };
    }
  }

  private async writeTargetPhoto(
    target: GarmentPhotoTarget,
    asset: CapturedImageAsset,
  ): Promise<PersistedGarmentPhoto> {
    if (target.mode === 'DRAFT') {
      if (!target.clientDraftId) {
        throw new Error('Order draft ID is missing.');
      }
      return await this.deps.saveDraftPhoto({
        clientDraftId: target.clientDraftId,
        sourceUri: asset.uri,
        photoType: target.photoType || PhotoType.FRONT,
        garmentId: target.garmentCatalogId,
        orderItemId: target.orderItemId,
        pieceId: target.pieceId,
        unitNumber: target.unitNumber,
      });
    }

    if (!target.orderId) {
      throw new Error('Order ID is required to upload photos.');
    }

    const uploaded = await this.deps.serverPhotosApi.upload({
      uri: asset.uri,
      orderId: target.orderId,
      orderItemId: target.orderItemId,
      physicalGarmentId: target.physicalGarmentId,
      photoType: target.photoType || PhotoType.FRONT,
      branchStoreId: target.branchStoreId,
    });

    if (!uploaded || !uploaded.id) {
      throw new Error('Server did not return a saved photo record.');
    }

    return {
      ...uploaded,
      orderItemId: uploaded.orderItemId ?? target.orderItemId ?? null,
      physicalGarmentId: uploaded.physicalGarmentId ?? target.physicalGarmentId ?? null,
      type: (uploaded.type as PhotoType) || target.photoType || PhotoType.FRONT,
      uploadedAt: uploaded.uploadedAt || new Date().toISOString(),
    };
  }
}

export const garmentPhotoService = new GarmentPhotoService();
