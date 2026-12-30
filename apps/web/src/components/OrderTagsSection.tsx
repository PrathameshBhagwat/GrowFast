import React, { useState, useMemo, useEffect, useCallback, useRef } from 'react';
import { Card, Button } from '@growfast/ui';
import {
  OrderDetailDTO,
  OrderPhotoDTO,
  Role,
  GROWFAST_REFERENCE_TAG_DESIGN,
  type TagDesignConfig,
  isWeightBasedOrderItem,
  resolveTagServiceCode,
  resolveGarmentCategory,
  resolveTagDimensionsMm,
  formatPieceNumber,
} from '@growfast/shared-types';
import { PhysicalTagData } from './PhysicalTag';
import { TagPreviewModal } from './TagPreviewModal';
import { TagDesignApi } from '../services/tag-design.api';
import {
  WORKSTATION_PREFS_CHANGED_EVENT,
  checkTscBridgeHealth,
  formatPrinterBridgeError,
  getWorkstationPrinterPrefs,
  printTagsDirectToTscBridge,
  resolveEffectivePrinterSettings,
  saveWorkstationPrinterPrefs,
  type BridgeHealthResult,
  type WorkstationPrinterPrefs,
} from '../services/tsc-print.service';
import {
  Printer,
  Eye,
  Tag as TagIcon,
  CheckSquare,
  Square,
  Camera,
  Check,
  Compass,
  AlertTriangle,
  CheckCircle2,
  RefreshCw,
} from 'lucide-react';

export interface OrderTagsSectionProps {
  order: OrderDetailDTO;
  onViewPhotos: (photos: OrderPhotoDTO[], index: number, label: string) => void;
  className?: string;
  design?: TagDesignConfig;
}

interface GarmentTagEntry {
  garmentId: string;
  orderItemId: string;
  tagId: string;
  unitNumber: number;
  totalPieces: number;
  pieceNumber: string;
  garmentName: string;
  serviceType: string;
  isReady: boolean;
  isCancelled: boolean;
  isDelivered: boolean;
  photos: OrderPhotoDTO[];
  tagData: PhysicalTagData;
}

export const OrderTagsSection: React.FC<OrderTagsSectionProps> = ({
  order,
  onViewPhotos,
  className = '',
  design,
}) => {
  const [selectedTagIds, setSelectedTagIds] = useState<Set<string>>(new Set());
  const [previewModalOpen, setPreviewModalOpen] = useState(false);
  const [previewTags, setPreviewTags] = useState<PhysicalTagData[]>([]);
  const [initialPreviewIndex, setInitialPreviewIndex] = useState(0);
  const [previewMode, setPreviewMode] = useState<'single' | 'all' | 'calibration'>('single');
  const [previewInitialError, setPreviewInitialError] = useState<string | null>(null);
  const [activeDesign, setActiveDesign] = useState<TagDesignConfig>(
    design || GROWFAST_REFERENCE_TAG_DESIGN,
  );
  const [bridgeHealth, setBridgeHealth] = useState<BridgeHealthResult | null>(null);
  const [isCheckingBridge, setIsCheckingBridge] = useState(false);
  const [isDirectPrinting, setIsDirectPrinting] = useState(false);
  const [workstationPrefs, setWorkstationPrefs] = useState<WorkstationPrinterPrefs>(() =>
    getWorkstationPrinterPrefs(),
  );
  const [directPrintBanner, setDirectPrintBanner] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);
  const directPrintLockRef = useRef(false);
  const recentPrintDispatchRef = useRef<{ sig: string; at: number } | null>(null);

  const canLoadStoreDesign = useMemo(() => {
    try {
      const raw = localStorage.getItem('growfast_employee');
      if (!raw) return false;
      const parsed = JSON.parse(raw);
      return (
        parsed?.role === Role.OWNER ||
        parsed?.role === Role.MANAGER ||
        parsed?.role === Role.COUNTER
      );
    } catch {
      return false;
    }
  }, []);

  const loadStoreDesign = useCallback(() => {
    if (design) {
      setActiveDesign(design);
      return;
    }
    if (!canLoadStoreDesign) return;
    let isMounted = true;
    TagDesignApi.getDesign()
      .then((cfg) => {
        if (isMounted && cfg) {
          setActiveDesign(cfg);
        }
      })
      .catch(() => {});
    return () => {
      isMounted = false;
    };
  }, [design, canLoadStoreDesign]);

  const syncWorkstationPrefs = useCallback(() => {
    const latest = getWorkstationPrinterPrefs();
    setWorkstationPrefs((prev) =>
      JSON.stringify(prev) === JSON.stringify(latest) ? prev : latest,
    );
  }, []);

  useEffect(() => {
    window.addEventListener(WORKSTATION_PREFS_CHANGED_EVENT, syncWorkstationPrefs);
    window.addEventListener('storage', syncWorkstationPrefs);
    return () => {
      window.removeEventListener(WORKSTATION_PREFS_CHANGED_EVENT, syncWorkstationPrefs);
      window.removeEventListener('storage', syncWorkstationPrefs);
    };
  }, [syncWorkstationPrefs]);

  useEffect(() => {
    const cleanup = loadStoreDesign();
    const onBranchChanged = () => {
      void loadStoreDesign();
    };
    window.addEventListener('growfast:branch-changed', onBranchChanged);
    return () => {
      if (typeof cleanup === 'function') cleanup();
      window.removeEventListener('growfast:branch-changed', onBranchChanged);
    };
  }, [loadStoreDesign]);

  const refreshBridge = useCallback(async () => {
    setIsCheckingBridge(true);
    try {
      const res = await checkTscBridgeHealth().catch(() => null);
      if (res) {
        setBridgeHealth(res);
        if (res.connected && res.recommendedPrinter) {
          const currentPrefs = getWorkstationPrinterPrefs();
          if (!currentPrefs.printerName) {
            saveWorkstationPrinterPrefs({ printerName: res.recommendedPrinter });
          }
        }
      }
    } finally {
      setIsCheckingBridge(false);
    }
  }, []);

  useEffect(() => {
    void refreshBridge();
    const onFocusOrVisible = () => {
      if (typeof document === 'undefined' || document.visibilityState !== 'hidden') {
        void refreshBridge();
      }
    };
    window.addEventListener('focus', onFocusOrVisible);
    document.addEventListener('visibilitychange', onFocusOrVisible);
    return () => {
      window.removeEventListener('focus', onFocusOrVisible);
      document.removeEventListener('visibilitychange', onFocusOrVisible);
    };
  }, [refreshBridge]);

  const effectiveSettings = useMemo(
    () =>
      resolveEffectivePrinterSettings(activeDesign, {
        printerName: workstationPrefs.printerName,
        copies: workstationPrefs.copies,
        gapMm: workstationPrefs.gapMm,
        darkness: workstationPrefs.darkness,
        speed: workstationPrefs.speed,
        orientation: workstationPrefs.orientation,
        widthMm: workstationPrefs.widthMm,
        heightMm: workstationPrefs.heightMm,
        printMethod: workstationPrefs.printMethod,
        mediaType: workstationPrefs.mediaType,
      }),
    [activeDesign, workstationPrefs],
  );

  const labelDims = useMemo(
    () =>
      resolveTagDimensionsMm({
        width: `${effectiveSettings.widthMm} mm`,
        height: `${effectiveSettings.heightMm} mm`,
        printerSettings: effectiveSettings,
      }),
    [effectiveSettings],
  );

  const selectedBridgePrinter = useMemo(() => {
    if (!bridgeHealth?.connected) return null;
    const exact = bridgeHealth.printers.find(
      (p) => p.name.toLowerCase() === effectiveSettings.printerName.toLowerCase(),
    );
    if (exact) return exact;
    if (bridgeHealth.recommendedPrinter) {
      return (
        bridgeHealth.printers.find(
          (p) => p.name.toLowerCase() === bridgeHealth.recommendedPrinter!.toLowerCase(),
        ) || null
      );
    }
    return null;
  }, [bridgeHealth, effectiveSettings.printerName]);

  // Extract all authoritative physical garments across all order items
  const tagEntries: GarmentTagEntry[] = useMemo(() => {
    const list: GarmentTagEntry[] = [];
    if (!order.items || order.items.length === 0) return list;

    const shortcuts = activeDesign?.serviceShortcuts;

    // Pass 1: Compute active and raw totals per (garmentCategory + '::' + serviceShortcut)
    // and total active garments in the order for "Total: N Pcs"
    const activeCategoryTotals = new Map<string, number>();
    const rawCategoryTotals = new Map<string, number>();
    let totalOrderPieces = 0;
    for (const item of order.items) {
      if (!item.physicalGarments || item.physicalGarments.length === 0) {
        continue;
      }
      const cat = resolveGarmentCategory(item.garmentCategory, item.garmentName);
      const isWeightBased = isWeightBasedOrderItem({ weight: item.weight });
      const svc = resolveTagServiceCode({
        serviceType: item.serviceType,
        serviceName: item.serviceName,
        weight: item.weight,
        isWeightBased,
        customShortcuts: shortcuts,
      });
      const groupKey = `${cat}::${svc}`;

      const rawCount = item.physicalGarments.length;
      const activeCount = item.physicalGarments.filter((g) => !g.isCancelled).length;
      rawCategoryTotals.set(groupKey, (rawCategoryTotals.get(groupKey) || 0) + rawCount);
      activeCategoryTotals.set(groupKey, (activeCategoryTotals.get(groupKey) || 0) + activeCount);
      totalOrderPieces += activeCount;
    }

    // Pass 2: Assign contiguous active piece numbering per category + service group
    // (cancelled pieces retain historical numbering for disabled audit cards only)
    const activeCategoryCounters = new Map<string, number>();
    const rawCategoryCounters = new Map<string, number>();

    for (const item of order.items) {
      if (!item.physicalGarments || item.physicalGarments.length === 0) {
        continue;
      }
      const cat = resolveGarmentCategory(item.garmentCategory, item.garmentName);
      const isWeightBased = isWeightBasedOrderItem({ weight: item.weight });
      const svc = resolveTagServiceCode({
        serviceType: item.serviceType,
        serviceName: item.serviceName,
        weight: item.weight,
        isWeightBased,
        customShortcuts: shortcuts,
      });
      const groupKey = `${cat}::${svc}`;
      const activeCategoryTotal = activeCategoryTotals.get(groupKey) || 0;
      const rawCategoryTotal = rawCategoryTotals.get(groupKey) || item.quantity;

      // Sort physical garments within this item by unitNumber ascending
      const physicalGars = [...item.physicalGarments].sort((a, b) => a.unitNumber - b.unitNumber);

      for (const pg of physicalGars) {
        const pieceTagId = pg.tagId || `GF-${pg.id.slice(-6).toUpperCase()}`;
        const rawPieceNum = (rawCategoryCounters.get(groupKey) || 0) + 1;
        rawCategoryCounters.set(groupKey, rawPieceNum);

        let currentPieceNum = rawPieceNum;
        let totalCategoryPieces = rawCategoryTotal;
        if (!pg.isCancelled) {
          currentPieceNum = (activeCategoryCounters.get(groupKey) || 0) + 1;
          activeCategoryCounters.set(groupKey, currentPieceNum);
          totalCategoryPieces = activeCategoryTotal > 0 ? activeCategoryTotal : rawCategoryTotal;
        }

        const pieceNumber = formatPieceNumber(currentPieceNum, totalCategoryPieces);
        const resolvedDueDate =
          (order as any).effectiveDueDate ||
          order.systemDueDate ||
          (order as any).dueDate ||
          order.orderDate;

        const tagData: PhysicalTagData = {
          orderNumber: order.orderNumber,
          tagId: pieceTagId,
          unitNumber: currentPieceNum,
          totalPieces: totalCategoryPieces,
          itemTotal: `${totalOrderPieces > 0 ? totalOrderPieces : totalCategoryPieces} Pcs`,
          pieceNumber,
          customerName: order.customerName,
          serviceType: item.serviceType,
          serviceName: item.serviceName,
          weight: item.weight ?? null,
          isWeightBased,
          garmentName: item.garmentName,
          garmentCategory: cat,
          shopName: activeDesign?.shopName || 'GrowFast',
          serviceShortcut: svc,
          storeName: order.storeName,
          storeLocation: order.storeAddress ? order.storeAddress.split(',')[0].trim() : undefined,
          orderDate: order.orderDate,
          dueDate: resolvedDueDate,
          isCancelled: Boolean(pg.isCancelled),
          isDelivered: Boolean(pg.isDelivered),
        };

        list.push({
          garmentId: pg.id,
          orderItemId: item.id,
          tagId: pieceTagId,
          unitNumber: rawPieceNum,
          totalPieces: totalCategoryPieces,
          pieceNumber,
          garmentName: item.garmentName,
          serviceType: item.serviceType,
          isReady: Boolean(pg.isReady),
          isCancelled: Boolean(pg.isCancelled),
          isDelivered: Boolean(pg.isDelivered),
          photos: pg.photos || [],
          tagData,
        });
      }
    }

    // Keep items in order, with garments grouped by item and piece positions contiguous
    return list;
  }, [order, activeDesign]);

  // Non-cancelled garments eligible for bulk printing
  const activeEntries = useMemo(() => tagEntries.filter((e) => !e.isCancelled), [tagEntries]);

  const allActiveSelected =
    activeEntries.length > 0 && activeEntries.every((e) => selectedTagIds.has(e.garmentId));

  const handleToggleSelect = (garmentId: string) => {
    setSelectedTagIds((prev) => {
      const next = new Set(prev);
      if (next.has(garmentId)) {
        next.delete(garmentId);
      } else {
        next.add(garmentId);
      }
      return next;
    });
  };

  const handleSelectAllToggle = () => {
    if (allActiveSelected) {
      setSelectedTagIds(new Set());
    } else {
      setSelectedTagIds(new Set(activeEntries.map((e) => e.garmentId)));
    }
  };

  const attemptDirectOrPreviewPrint = async (
    targetTags: PhysicalTagData[],
    mode: 'single' | 'all',
  ) => {
    if (targetTags.length === 0) return;

    // Duplicate click/request prevention within 3 seconds for identical tag batch
    const batchSig = `${mode}|${effectiveSettings.printerName}|${effectiveSettings.copies}|${targetTags.map((t) => t.tagId || `${t.orderNumber}:${t.unitNumber}`).join(',')}`;
    const now = Date.now();
    if (
      directPrintLockRef.current ||
      isDirectPrinting ||
      (recentPrintDispatchRef.current &&
        recentPrintDispatchRef.current.sig === batchSig &&
        now - recentPrintDispatchRef.current.at < 3000)
    ) {
      return;
    }

    // Acquire lock synchronously BEFORE any await so rapid double-clicks never slip through
    directPrintLockRef.current = true;
    try {
      // Reconnect automatically if bridge restarted or printer was unplugged/replugged
      let currentHealth = bridgeHealth;
      let currentPrinter = selectedBridgePrinter;
      if (currentHealth !== null && (!currentHealth.connected || !currentPrinter?.isReady)) {
        const freshHealth = await checkTscBridgeHealth().catch(() => null);
        if (freshHealth) {
          setBridgeHealth(freshHealth);
          currentHealth = freshHealth;
          if (freshHealth.connected) {
            currentPrinter =
              freshHealth.printers.find(
                (p) => p.name.toLowerCase() === effectiveSettings.printerName.toLowerCase(),
              ) ||
              (freshHealth.recommendedPrinter
                ? freshHealth.printers.find(
                    (p) => p.name.toLowerCase() === freshHealth.recommendedPrinter!.toLowerCase(),
                  ) || null
                : null);
          }
        }
      }

      // Silent direct print via Local TSC TE244 Bridge when connected and ready
      if (currentHealth?.connected && currentPrinter?.isReady) {
        setIsDirectPrinting(true);
        setDirectPrintBanner(null);

        try {
          const res = await printTagsDirectToTscBridge({
            tags: targetTags,
            design: activeDesign,
            settingsOverride: {
              ...effectiveSettings,
              printerName: currentPrinter.name,
            },
          });
          recentPrintDispatchRef.current = { sig: batchSig, at: Date.now() };
          setDirectPrintBanner({
            type: 'success',
            message: `Print Job Submitted • ${res.deduplicated ? 'Already queued' : 'Submitted to spooler'} (${res.printerName}): ${res.tagCount} tag(s) queued (Job #${res.spoolJobId || res.jobId}). Verify physical output on printer.`,
          });
          return;
        } catch (err: any) {
          const errMsg = `Printing Failed • ${
            err?.message ||
            'Direct TSC TE244 print failed. Verify printer power/paper or use browser fallback.'
          }`;
          setDirectPrintBanner({ type: 'error', message: errMsg });
          setPreviewTags(targetTags);
          setInitialPreviewIndex(0);
          setPreviewMode(mode);
          setPreviewInitialError(errMsg);
          setPreviewModalOpen(true);
          return;
        } finally {
          setIsDirectPrinting(false);
        }
      }

      // Bridge offline or printer reported hardware error -> open TagPreviewModal cleanly with actionable status
      const hardwareErr =
        currentHealth?.connected && currentPrinter && !currentPrinter.isReady
          ? formatPrinterBridgeError(
              currentPrinter.errorCode,
              `${currentPrinter.name}: ${currentPrinter.statusMessage}`,
            )
          : currentHealth?.connected && currentHealth.driverInstalled === false
            ? formatPrinterBridgeError('DRIVER_REQUIRED', currentHealth.errorMessage)
            : !currentHealth?.connected && currentHealth?.errorCode === 'BRIDGE_TIMEOUT'
              ? formatPrinterBridgeError('BRIDGE_TIMEOUT', currentHealth.errorMessage)
              : null;
      setPreviewInitialError(hardwareErr);
      setPreviewTags(targetTags);
      setInitialPreviewIndex(0);
      setPreviewMode(mode);
      setPreviewModalOpen(true);
    } finally {
      directPrintLockRef.current = false;
    }
  };

  const handleOpenCalibration = () => {
    setPreviewInitialError(null);
    setPreviewTags([]);
    setInitialPreviewIndex(0);
    setPreviewMode('calibration');
    setPreviewModalOpen(true);
  };

  const handlePreviewSingle = (entry: GarmentTagEntry) => {
    setPreviewInitialError(null);
    setPreviewTags([entry.tagData]);
    setInitialPreviewIndex(0);
    setPreviewMode('single');
    setPreviewModalOpen(true);
  };

  const handlePrintSingle = (entry: GarmentTagEntry) => {
    void attemptDirectOrPreviewPrint([entry.tagData], 'single');
  };

  const handlePreviewSelected = () => {
    const selected = tagEntries
      .filter((e) => selectedTagIds.has(e.garmentId))
      .map((e) => e.tagData);
    if (selected.length === 0) return;
    void attemptDirectOrPreviewPrint(selected, selected.length > 1 ? 'all' : 'single');
  };

  const handlePrintAll = () => {
    const activeTags = activeEntries.map((e) => e.tagData);
    if (activeTags.length === 0) return;
    void attemptDirectOrPreviewPrint(activeTags, 'all');
  };

  if (!order || !Array.isArray(order.items)) {
    return (
      <Card className={`no-print-card ${className}`}>
        <div
          role="alert"
          className="p-4 text-sm text-red-700 bg-red-50 rounded-xl border border-red-200"
        >
          Garment tag data is unavailable for this order. Reload the order page and try again.
        </div>
      </Card>
    );
  }

  const selectedCount = selectedTagIds.size;

  // Check if order has only weight-based items without physical garments
  const hasWeightBasedOnly =
    tagEntries.length === 0 && order.items && order.items.some((item) => (item.weight ?? 0) > 0);

  return (
    <Card className={`no-print-card ${className}`}>
      {/* ─── Header & Summary ───────────────────────────────────────── */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4 pb-3 border-b border-gray-200 dark:border-slate-800">
        <div>
          <div className="flex items-center gap-2">
            <TagIcon className="text-blue-600 dark:text-blue-400" size={20} />
            <h2 className="text-lg font-bold text-gray-900 dark:text-slate-100">Garment Tags</h2>
            <span
              id="total-tags-badge"
              className="text-xs font-semibold px-2.5 py-0.5 rounded-full bg-blue-100 text-blue-800 dark:bg-blue-900/40 dark:text-blue-300"
            >
              {tagEntries.length} {tagEntries.length === 1 ? 'Piece' : 'Pieces'}
            </span>
          </div>
          <p
            data-testid="counter-print-status"
            className="text-xs text-gray-500 dark:text-slate-400 mt-1"
          >
            {labelDims.widthMm} × {labelDims.heightMm} mm washable cloth tags •{' '}
            {isDirectPrinting ? (
              <span className="font-semibold text-blue-700 dark:text-blue-400">
                Printing in Progress...
              </span>
            ) : isCheckingBridge && !bridgeHealth ? (
              <span className="font-semibold text-blue-700 dark:text-blue-400">
                Checking Print Bridge...
              </span>
            ) : bridgeHealth?.connected ? (
              selectedBridgePrinter && !selectedBridgePrinter.isReady ? (
                <span className="font-semibold text-amber-700 dark:text-amber-400">
                  Print Bridge Connected • Printer Offline ({selectedBridgePrinter.name}:{' '}
                  {selectedBridgePrinter.statusMessage})
                </span>
              ) : bridgeHealth.driverInstalled === false || bridgeHealth.errorCode ? (
                <span className="font-semibold text-amber-700 dark:text-amber-400">
                  Print Bridge Connected • {bridgeHealth.errorMessage}
                </span>
              ) : (
                <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                  Print Bridge Connected • Printer Connected — Direct TSC Print Ready (
                  {selectedBridgePrinter?.name || effectiveSettings.printerName})
                </span>
              )
            ) : bridgeHealth?.errorCode === 'BRIDGE_TIMEOUT' ? (
              <span className="text-amber-700 dark:text-amber-400">
                {bridgeHealth.errorMessage}
              </span>
            ) : (
              <span className="text-amber-700 dark:text-amber-400">
                Print Bridge Unavailable (Local TSC Bridge offline) — Start GrowFastPrintBridge or
                allow browser Local Network Access, then click Check Printer
              </span>
            )}
          </p>
        </div>

        {/* ─── Batch Actions Toolbar (Tag Designer is exclusive to Owner Settings) ─ */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={refreshBridge}
            disabled={isCheckingBridge}
            aria-label="Refresh printer connection"
            style={{
              minHeight: '44px',
              borderRadius: '9999px',
              boxShadow: 'var(--shadow-neu-card-sm)',
            }}
            className="text-xs font-semibold px-3 min-h-[44px] flex items-center gap-1.5 text-gray-700 dark:text-slate-300 border border-gray-300/80 dark:border-slate-700 bg-white dark:bg-slate-850 cursor-pointer"
            title="Check Local TSC TE244 Print Bridge connection"
          >
            <RefreshCw size={14} className={isCheckingBridge ? 'animate-spin' : ''} />
            {isCheckingBridge
              ? 'Checking...'
              : bridgeHealth?.connected
                ? 'TSC Connected'
                : 'Check Printer'}
          </button>
          {/* Calibration / Test Tag button */}
          <Button
            id="calibrate-tag-btn"
            variant="ghost"
            size="sm"
            onClick={handleOpenCalibration}
            style={{
              minHeight: '44px',
              borderRadius: '9999px',
              boxShadow: 'var(--shadow-neu-card-sm)',
            }}
            className="text-xs font-semibold px-3.5 min-h-[44px] flex items-center gap-1.5 text-gray-700 dark:text-slate-300 hover:text-blue-600 dark:hover:text-blue-400 border border-gray-300/80 dark:border-slate-700 bg-white dark:bg-slate-850 cursor-pointer"
            icon={<Compass size={15} />}
            title="Test 40×40 mm printer calibration"
          >
            Test Tag
          </Button>

          {tagEntries.length > 0 && activeEntries.length > 0 && (
            <button
              type="button"
              id="select-all-tags-btn"
              onClick={handleSelectAllToggle}
              style={{
                minHeight: '44px',
                borderRadius: '9999px',
                boxShadow: 'var(--shadow-neu-card-sm)',
              }}
              className="text-xs font-semibold text-gray-700 dark:text-slate-300 hover:text-blue-600 dark:hover:text-blue-400 flex items-center gap-1.5 px-3.5 py-2 border border-gray-300/80 dark:border-slate-700 bg-white dark:bg-slate-800 min-h-[44px] transition-colors cursor-pointer"
            >
              {allActiveSelected ? (
                <>
                  <CheckSquare size={16} className="text-blue-600" /> Deselect All
                </>
              ) : (
                <>
                  <Square size={16} /> Select All ({activeEntries.length})
                </>
              )}
            </button>
          )}

          {tagEntries.length > 0 && selectedCount > 0 && (
            <Button
              id="print-selected-tags-btn"
              variant="primary"
              size="sm"
              onClick={handlePreviewSelected}
              style={{ minHeight: '44px', borderRadius: '9999px' }}
              className="text-xs font-bold px-4 min-h-[44px] flex items-center gap-1.5 shadow-sm"
              icon={<Printer size={16} />}
            >
              Print Selected ({selectedCount})
            </Button>
          )}

          {tagEntries.length > 0 && (
            <Button
              id="print-all-tags-btn"
              variant="outline"
              size="sm"
              disabled={activeEntries.length === 0 || isDirectPrinting}
              onClick={handlePrintAll}
              style={{
                minHeight: '44px',
                borderRadius: '9999px',
                boxShadow: 'var(--shadow-neu-card-sm)',
              }}
              className="text-xs font-semibold px-4 min-h-[44px] flex items-center gap-1.5"
              icon={<Printer size={16} />}
            >
              {isDirectPrinting
                ? 'Printing in Progress...'
                : `Print All Tags (${activeEntries.length})`}
            </Button>
          )}
        </div>
      </div>

      {directPrintBanner && (
        <div
          role={directPrintBanner.type === 'error' ? 'alert' : 'status'}
          className={`mb-4 flex items-center gap-2 p-3 rounded-xl border text-xs ${
            directPrintBanner.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800 dark:bg-emerald-950/40 dark:border-emerald-800 dark:text-emerald-200'
              : 'bg-red-50 border-red-200 text-red-800 dark:bg-red-950/40 dark:border-red-800 dark:text-red-200'
          }`}
        >
          {directPrintBanner.type === 'success' ? (
            <CheckCircle2 size={16} className="shrink-0" />
          ) : (
            <AlertTriangle size={16} className="shrink-0" />
          )}
          <span>{directPrintBanner.message}</span>
        </div>
      )}

      {/* ─── Empty States ────────────────────────────────────────────── */}
      {tagEntries.length === 0 && (
        <div
          id="no-tags-empty-state"
          style={{
            borderRadius: '16px',
            boxShadow: 'var(--shadow-neu-inset)',
            background: 'var(--bg-surface-inset)',
          }}
          className="text-center py-8 px-4 border border-gray-200/60 dark:border-slate-800/80"
        >
          <TagIcon className="mx-auto text-gray-400 dark:text-slate-500 mb-2" size={32} />
          <h3 className="text-sm font-semibold text-gray-800 dark:text-slate-200">
            {hasWeightBasedOnly ? 'Weight-Based Laundry Batch' : 'No Garment Tags Available'}
          </h3>
          <p className="text-xs text-gray-500 dark:text-slate-400 mt-1 max-w-md mx-auto">
            {hasWeightBasedOnly
              ? 'This order contains weight-based laundry. Weight-based batches do not produce individual physical garment tags.'
              : 'This order does not currently have individual physical garments assigned.'}
          </p>
        </div>
      )}

      {/* ─── Tag Grid / Row ──────────────────────────────────────────── */}
      {tagEntries.length > 0 && (
        <div
          id="tag-grid"
          className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4"
        >
          {tagEntries.map((entry) => {
            const isSelected = selectedTagIds.has(entry.garmentId);

            return (
              <div
                key={entry.garmentId}
                id={`tag-card-${entry.garmentId}`}
                data-testid={`tag-card-${entry.unitNumber}`}
                style={{
                  borderRadius: '16px',
                  boxShadow: isSelected ? 'var(--shadow-neu-card)' : 'var(--shadow-neu-card-sm)',
                }}
                className={`relative flex flex-col justify-between p-3.5 border transition-all ${
                  entry.isCancelled
                    ? 'bg-gray-50/70 border-gray-200/80 border-dashed dark:bg-slate-900/40 dark:border-slate-800 opacity-75'
                    : isSelected
                      ? 'bg-blue-50/70 border-blue-400 dark:bg-blue-950/40 dark:border-blue-600 ring-1 ring-blue-400'
                      : 'bg-white border-gray-200/80 dark:bg-slate-850 dark:border-slate-800 hover:border-gray-300 dark:hover:border-slate-700'
                }`}
              >
                {/* ─── Top: Checkbox, Piece Info & Status ───────── */}
                <div className="flex items-start justify-between gap-2 mb-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <button
                      type="button"
                      id={`select-tag-checkbox-${entry.garmentId}`}
                      aria-label={`Select tag for Piece ${entry.pieceNumber}`}
                      disabled={entry.isCancelled}
                      onClick={() => handleToggleSelect(entry.garmentId)}
                      className={`p-1.5 rounded-md min-h-[44px] min-w-[44px] flex items-center justify-center transition-colors cursor-pointer shrink-0 ${
                        entry.isCancelled
                          ? 'opacity-40 cursor-not-allowed'
                          : 'hover:bg-gray-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      {isSelected ? (
                        <CheckSquare size={18} className="text-blue-600 dark:text-blue-400" />
                      ) : (
                        <Square size={18} className="text-gray-400 dark:text-slate-500" />
                      )}
                    </button>

                    <div className="min-w-0">
                      <span className="text-xs font-bold text-gray-900 dark:text-slate-100 block truncate">
                        Piece {entry.pieceNumber}
                      </span>
                      <span className="text-[11px] text-gray-600 dark:text-slate-400 block break-words line-clamp-2 leading-tight">
                        {entry.garmentName}
                      </span>
                    </div>
                  </div>

                  {/* Status Badges */}
                  <div className="shrink-0">
                    {entry.isCancelled ? (
                      <span className="px-2 py-0.5 text-[10px] font-bold rounded-full bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-300 border border-red-200 dark:border-red-800">
                        CANCELLED
                      </span>
                    ) : entry.isDelivered ? (
                      <span className="px-2 py-0.5 text-[10px] font-bold rounded-full bg-green-100 text-green-800 dark:bg-green-950/60 dark:text-green-300 border border-green-200 dark:border-green-800 flex items-center gap-1">
                        <Check size={10} strokeWidth={3} /> DELIVERED
                      </span>
                    ) : entry.isReady ? (
                      <span className="px-2 py-0.5 text-[10px] font-bold rounded-full bg-green-100 text-green-700 dark:bg-green-950/60 dark:text-green-300 border border-green-200 dark:border-green-800">
                        READY
                      </span>
                    ) : (
                      <span className="px-2 py-0.5 text-[10px] font-medium rounded-full bg-gray-100 text-gray-600 dark:bg-slate-800 dark:text-slate-300">
                        PROCESSING
                      </span>
                    )}
                  </div>
                </div>

                {/* ─── Middle: Tag Identity Box ────────────────────────────── */}
                <div
                  style={{
                    borderRadius: '12px',
                    boxShadow: 'var(--shadow-neu-inset)',
                    background: 'var(--bg-surface-inset)',
                  }}
                  className="p-2.5 border border-gray-100 dark:border-slate-800/80 my-2 space-y-1.5"
                >
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-[10px] uppercase font-bold text-gray-400 dark:text-slate-500">
                      Order / Piece
                    </span>
                    <span
                      id={`tag-order-piece-${entry.garmentId}`}
                      className="font-mono text-xs font-black text-blue-700 dark:text-blue-300 tracking-wider"
                    >
                      #{order.orderNumber} ({entry.unitNumber}/{entry.totalPieces})
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-gray-500 dark:text-slate-400">
                    <span className="uppercase font-semibold text-[10px] text-gray-400 dark:text-slate-500">
                      Internal Tag ID
                    </span>
                    <span
                      id={`tag-id-display-${entry.garmentId}`}
                      className="font-mono text-xs font-bold text-gray-800 dark:text-slate-200 bg-white dark:bg-slate-800 px-1.5 py-0.5 rounded border border-gray-200/80 dark:border-slate-700 select-all shadow-xs"
                    >
                      {entry.tagId}
                    </span>
                  </div>
                </div>

                {/* ─── Footer: Photos Row (>=44px touch target) ──────── */}
                <div className="flex items-center justify-between py-1 border-t border-gray-100 dark:border-slate-800">
                  {entry.photos.length > 0 ? (
                    <button
                      type="button"
                      id={`view-photos-btn-${entry.garmentId}`}
                      onClick={() =>
                        onViewPhotos(
                          entry.photos,
                          0,
                          `${entry.garmentName} (Piece ${entry.unitNumber}/${entry.totalPieces} • Tag ${entry.tagId})`,
                        )
                      }
                      className="text-xs text-blue-600 dark:text-blue-400 hover:underline flex items-center gap-1.5 min-h-[44px] px-1 cursor-pointer font-medium"
                      title="View garment photos"
                    >
                      <Camera size={14} />
                      <span>{entry.photos.length} photos</span>
                    </button>
                  ) : (
                    <span className="text-[11px] text-gray-400 dark:text-slate-500 flex items-center gap-1.5 min-h-[44px] px-1">
                      <Camera size={14} className="opacity-40" />
                      <span>No photos</span>
                    </span>
                  )}
                </div>

                {/* ─── Actions Row: Preview & Print side-by-side (50% each) ─ */}
                <div className="grid grid-cols-2 gap-2 pt-2 border-t border-gray-100 dark:border-slate-800">
                  <Button
                    id={`preview-tag-btn-${entry.garmentId}`}
                    variant="ghost"
                    size="sm"
                    onClick={() => handlePreviewSingle(entry)}
                    style={{
                      minHeight: '44px',
                      borderRadius: '12px',
                      boxShadow: 'var(--shadow-neu-card-sm)',
                    }}
                    className="w-full text-xs min-h-[44px] flex items-center justify-center gap-1.5 border border-gray-200/80 dark:border-slate-700 text-gray-700 dark:text-slate-300 hover:bg-gray-100 dark:hover:bg-slate-800 cursor-pointer"
                    title="Preview 40×40 mm tag"
                    icon={<Eye size={14} />}
                  >
                    Preview
                  </Button>
                  <Button
                    id={`print-tag-btn-${entry.garmentId}`}
                    variant="outline"
                    size="sm"
                    disabled={entry.isCancelled}
                    onClick={() => handlePrintSingle(entry)}
                    style={{
                      minHeight: '44px',
                      borderRadius: '12px',
                      boxShadow: 'var(--shadow-neu-card-sm)',
                    }}
                    className={`w-full text-xs min-h-[44px] font-semibold flex items-center justify-center gap-1.5 cursor-pointer ${
                      entry.isCancelled
                        ? 'opacity-40 cursor-not-allowed'
                        : 'text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-800 bg-blue-50/50 dark:bg-blue-950/30 hover:bg-blue-100 dark:hover:bg-blue-900/50'
                    }`}
                    title={entry.isCancelled ? 'Cancelled garment cannot be printed' : 'Print tag'}
                    icon={<Printer size={14} />}
                  >
                    Print
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* ─── Physical Tag Preview & Direct Print Modal ───────────────── */}
      <TagPreviewModal
        open={previewModalOpen}
        onClose={() => {
          setPreviewModalOpen(false);
          syncWorkstationPrefs();
        }}
        tags={previewTags}
        initialIndex={initialPreviewIndex}
        initialMode={previewMode}
        design={activeDesign}
        initialError={previewInitialError}
        onDirectPrintSuccess={(summary) =>
          setDirectPrintBanner({
            type: 'success',
            message: `Direct print confirmed: ${summary.tagCount} tag(s) sent to ${summary.printerName}.`,
          })
        }
      />
    </Card>
  );
};
