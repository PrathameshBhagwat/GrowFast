import { useCallback, useRef, useState } from 'react';
import { useNotification } from '../contexts/NotificationContext';
import {
  buildGarmentSlotKey,
  GarmentPhotoActionResult,
  GarmentPhotoService,
  GarmentPhotoTarget,
  GarmentSlotError,
  PhotoCaptureSource,
  PhotoSlotOperation,
} from '../services/garment-photo.service';

export interface UseGarmentPhotoActionsOptions {
  /**
   * Called after a photo add, replace, or delete succeeds so callers can refresh
   * local draft SQLite state or re-fetch server order/photo state.
   */
  onSuccess?: (
    result: Extract<GarmentPhotoActionResult, { status: 'SUCCESS' }>,
    target: GarmentPhotoTarget,
    action: 'ADD' | 'REPLACE' | 'DELETE',
  ) => Promise<void> | void;
}

export interface GarmentPhotoControllerHook {
  busyBySlot: Record<string, PhotoSlotOperation>;
  errorsBySlot: Record<string, GarmentSlotError>;
  getSlotState: (target: GarmentPhotoTarget) => {
    slotKey: string;
    busyOperation: PhotoSlotOperation | null;
    error: GarmentSlotError | null;
  };
  addPhoto: (
    target: GarmentPhotoTarget,
    source: PhotoCaptureSource,
  ) => Promise<GarmentPhotoActionResult>;
  replacePhoto: (
    target: GarmentPhotoTarget,
    existingPhotoId: string,
    source: PhotoCaptureSource,
  ) => Promise<GarmentPhotoActionResult>;
  confirmAndDeletePhoto: (
    target: GarmentPhotoTarget,
    photoId: string,
    displayLabel?: string,
  ) => void;
  deletePhotoNow: (
    target: GarmentPhotoTarget,
    photoId: string,
  ) => Promise<GarmentPhotoActionResult>;
  retrySlot: (target: GarmentPhotoTarget) => Promise<GarmentPhotoActionResult>;
  clearSlotError: (target: GarmentPhotoTarget) => void;
}

/**
 * React hook exposing per-garment photo actions backed by a shared `GarmentPhotoService`
 * instance. Locks are tracked per physical garment slot so double-taps are blocked while
 * different garments can upload concurrently without blocking the screen.
 */
export function useGarmentPhotoActions(
  options?: UseGarmentPhotoActionsOptions,
): GarmentPhotoControllerHook {
  const { showWarning, showFromError, showConfirm } = useNotification();
  const serviceRef = useRef<GarmentPhotoService | null>(null);
  if (!serviceRef.current) {
    serviceRef.current = new GarmentPhotoService();
  }
  const onSuccessRef = useRef(options?.onSuccess);
  onSuccessRef.current = options?.onSuccess;

  const [busyBySlot, setBusyBySlot] = useState<Record<string, PhotoSlotOperation>>({});
  const [errorsBySlot, setErrorsBySlot] = useState<Record<string, GarmentSlotError>>({});

  const syncSnapshots = useCallback(() => {
    const svc = serviceRef.current!;
    setBusyBySlot(svc.getBusySnapshot());
    setErrorsBySlot(svc.getErrorsSnapshot());
  }, []);

  const handleOutcome = useCallback(
    async (
      result: GarmentPhotoActionResult,
      target: GarmentPhotoTarget,
      action: 'ADD' | 'REPLACE' | 'DELETE',
    ): Promise<GarmentPhotoActionResult> => {
      syncSnapshots();

      if (result.status === 'PERMISSION_DENIED') {
        showWarning('Permission Required', result.message);
        return result;
      }

      if (result.status === 'ERROR') {
        showFromError(
          { message: result.error.message },
          action === 'DELETE'
            ? 'Delete Photo Failed'
            : action === 'REPLACE'
              ? 'Replace Photo Failed'
              : 'Upload Failed',
        );
        return result;
      }

      if (result.status === 'SUCCESS') {
        if (result.warning) {
          showWarning('Photo Replaced', result.warning);
        }
        await onSuccessRef.current?.(result, target, action);
      }

      return result;
    },
    [showFromError, showWarning, syncSnapshots],
  );

  const addPhoto = useCallback(
    async (
      target: GarmentPhotoTarget,
      source: PhotoCaptureSource,
    ): Promise<GarmentPhotoActionResult> => {
      const svc = serviceRef.current!;
      const slotKey = buildGarmentSlotKey(target);
      if (svc.isSlotBusy(slotKey)) {
        return { status: 'IGNORED_BUSY', slotKey };
      }

      setBusyBySlot((prev) => ({ ...prev, [slotKey]: 'UPLOADING' }));
      const result = await svc.pickAndAdd(target, source);
      return await handleOutcome(result, target, 'ADD');
    },
    [handleOutcome],
  );

  const replacePhoto = useCallback(
    async (
      target: GarmentPhotoTarget,
      existingPhotoId: string,
      source: PhotoCaptureSource,
    ): Promise<GarmentPhotoActionResult> => {
      const svc = serviceRef.current!;
      const slotKey = buildGarmentSlotKey(target);
      if (svc.isSlotBusy(slotKey)) {
        return { status: 'IGNORED_BUSY', slotKey };
      }

      setBusyBySlot((prev) => ({ ...prev, [slotKey]: 'REPLACING' }));
      const result = await svc.pickAndReplace(target, existingPhotoId, source);
      return await handleOutcome(result, target, 'REPLACE');
    },
    [handleOutcome],
  );

  const deletePhotoNow = useCallback(
    async (target: GarmentPhotoTarget, photoId: string): Promise<GarmentPhotoActionResult> => {
      const svc = serviceRef.current!;
      const slotKey = buildGarmentSlotKey(target);
      if (svc.isSlotBusy(slotKey)) {
        return { status: 'IGNORED_BUSY', slotKey };
      }

      setBusyBySlot((prev) => ({ ...prev, [slotKey]: 'DELETING' }));
      const result = await svc.deleteTargetPhoto(target, photoId);
      return await handleOutcome(result, target, 'DELETE');
    },
    [handleOutcome],
  );

  const confirmAndDeletePhoto = useCallback(
    (target: GarmentPhotoTarget, photoId: string, displayLabel?: string) => {
      const svc = serviceRef.current!;
      const slotKey = buildGarmentSlotKey(target);
      if (svc.isSlotBusy(slotKey)) return;

      const label = displayLabel || target.garmentName;
      showConfirm({
        title: 'Delete Garment Photo',
        message: `Are you sure you want to delete this photo for ${label}?`,
        confirmText: 'Delete',
        cancelText: 'Cancel',
        destructive: true,
        onConfirm: async () => {
          await deletePhotoNow(target, photoId);
        },
      });
    },
    [deletePhotoNow, showConfirm],
  );

  const retrySlot = useCallback(
    async (target: GarmentPhotoTarget): Promise<GarmentPhotoActionResult> => {
      const svc = serviceRef.current!;
      const slotKey = buildGarmentSlotKey(target);
      if (svc.isSlotBusy(slotKey)) {
        return { status: 'IGNORED_BUSY', slotKey };
      }

      const prevErr = svc.getSlotError(slotKey);
      const action = prevErr?.failedAction || 'ADD';
      const pendingOp: PhotoSlotOperation =
        action === 'DELETE' ? 'DELETING' : action === 'REPLACE' ? 'REPLACING' : 'UPLOADING';

      setBusyBySlot((prev) => ({ ...prev, [slotKey]: pendingOp }));
      const result = await svc.retrySlot(target);
      return await handleOutcome(result, target, action);
    },
    [handleOutcome],
  );

  const clearSlotError = useCallback(
    (target: GarmentPhotoTarget) => {
      const slotKey = buildGarmentSlotKey(target);
      serviceRef.current?.clearSlotError(slotKey);
      syncSnapshots();
    },
    [syncSnapshots],
  );

  const getSlotState = useCallback(
    (target: GarmentPhotoTarget) => {
      const slotKey = buildGarmentSlotKey(target);
      return {
        slotKey,
        busyOperation: busyBySlot[slotKey] ?? null,
        error: errorsBySlot[slotKey] ?? null,
      };
    },
    [busyBySlot, errorsBySlot],
  );

  return {
    busyBySlot,
    errorsBySlot,
    getSlotState,
    addPhoto,
    replacePhoto,
    confirmAndDeletePhoto,
    deletePhotoNow,
    retrySlot,
    clearSlotError,
  };
}
