import React, { useState, useEffect, useRef } from 'react';
import { Modal, Button } from '@growfast/ui';
import { PhysicalTag, PhysicalTagData } from './PhysicalTag';
import { TagCalibrationCard } from './TagCalibrationCard';
import { TagPrintLayout } from './TagPrintLayout';
import {
  Printer,
  X,
  ChevronLeft,
  ChevronRight,
  Grid,
  Eye,
  Compass,
  AlertTriangle,
  CheckCircle2,
  RefreshCw,
  Sliders,
  HelpCircle,
  Download,
} from 'lucide-react';
import {
  GROWFAST_REFERENCE_TAG_DESIGN,
  resolveTagDimensionsMm,
  type TagDesignConfig,
  type TagPrintOrientation,
  type TagPrintMethod,
  type TagMediaType,
  type TagPrinterSettings,
} from '@growfast/shared-types';
import {
  PRINTER_SETUP_INSTALLER_FILENAME,
  PRINTER_SETUP_VERSION,
  TSC_PRINT_STATE_CHANGED_EVENT,
  checkTscBridgeHealth,
  formatPrinterBridgeError,
  getUnresolvedPrintJobs,
  getWorkstationPrinterPrefs,
  isPrintSubmissionLocked,
  printTagsBatchToTscBridge,
  reconcileUnresolvedPrintJobs,
  resolveEffectivePrinterSettings,
  resolvePrinterSetupDownloadUrl,
  saveWorkstationPrinterPrefs,
  type BatchPrintResult,
  type BridgeHealthResult,
  type UnresolvedPrintJob,
} from '../services/tsc-print.service';

export interface TagPreviewModalProps {
  open: boolean;
  onClose: () => void;
  tags: PhysicalTagData[];
  initialIndex?: number;
  initialMode?: 'single' | 'all' | 'calibration';
  design?: TagDesignConfig;
  initialError?: string | null;
  initialBatchResult?: BatchPrintResult | null;
  installerDownloadUrl?: string;
  onDirectPrintSuccess?: (summary: {
    printerName: string;
    tagCount: number;
    jobId: string;
    spoolJobId?: number;
    summaryMessage?: string;
  }) => void;
}

export const TagPreviewModal: React.FC<TagPreviewModalProps> = ({
  open,
  onClose,
  tags,
  initialIndex = 0,
  initialMode = 'single',
  design,
  initialError = null,
  initialBatchResult = null,
  installerDownloadUrl,
  onDirectPrintSuccess,
}) => {
  const [currentIndex, setCurrentIndex] = useState(
    Math.min(Math.max(0, initialIndex), Math.max(0, tags.length - 1)),
  );
  const [viewMode, setViewMode] = useState<'single' | 'all' | 'calibration'>(initialMode);

  const [bridgeHealth, setBridgeHealth] = useState<BridgeHealthResult | null>(null);
  const [isCheckingBridge, setIsCheckingBridge] = useState(false);
  const [isPrinting, setIsPrinting] = useState(false);
  const [unresolvedJobs, setUnresolvedJobs] = useState<UnresolvedPrintJob[]>(() =>
    getUnresolvedPrintJobs(),
  );
  const [submissionLocked, setSubmissionLocked] = useState<boolean>(() =>
    isPrintSubmissionLocked(),
  );
  const [printError, setPrintError] = useState<string | null>(initialError);
  const [printSuccess, setPrintSuccess] = useState<string | null>(null);
  const [showPrinterSettings, setShowPrinterSettings] = useState(false);
  const [showSetupGuide, setShowSetupGuide] = useState(false);

  const syncPrintState = React.useCallback(() => {
    setUnresolvedJobs(getUnresolvedPrintJobs());
    setSubmissionLocked(isPrintSubmissionLocked());
  }, []);

  useEffect(() => {
    window.addEventListener(TSC_PRINT_STATE_CHANGED_EVENT, syncPrintState);
    window.addEventListener('storage', syncPrintState);
    return () => {
      window.removeEventListener(TSC_PRINT_STATE_CHANGED_EVENT, syncPrintState);
      window.removeEventListener('storage', syncPrintState);
    };
  }, [syncPrintState]);

  const verifiedInstallerUrl = React.useMemo(
    () =>
      installerDownloadUrl !== undefined
        ? resolvePrinterSetupDownloadUrl(installerDownloadUrl)
        : resolvePrinterSetupDownloadUrl(),
    [installerDownloadUrl],
  );

  const basePrinterSettings = React.useMemo(() => {
    const prefs = getWorkstationPrinterPrefs();
    return resolveEffectivePrinterSettings(design, {
      printerName: prefs.printerName,
      copies: prefs.copies,
      gapMm: prefs.gapMm,
      darkness: prefs.darkness,
      speed: prefs.speed,
      orientation: prefs.orientation,
      widthMm: prefs.widthMm,
      heightMm: prefs.heightMm,
      printMethod: prefs.printMethod,
      mediaType: prefs.mediaType,
    });
  }, [design, open]);

  const [printerSettings, setPrinterSettings] = useState<TagPrinterSettings>(basePrinterSettings);
  const activeJobLockRef = useRef(false);

  useEffect(() => {
    setPrinterSettings(basePrinterSettings);
  }, [basePrinterSettings]);

  const refreshBridgeStatus = React.useCallback(async () => {
    setIsCheckingBridge(true);
    try {
      const health = await checkTscBridgeHealth();
      setBridgeHealth(health);
    } finally {
      setIsCheckingBridge(false);
    }
  }, []);

  useEffect(() => {
    if (open) {
      setViewMode(initialMode);
      setCurrentIndex(Math.min(Math.max(0, initialIndex), Math.max(0, tags.length - 1)));
      setPrintError(initialError || null);
      setPrintSuccess(null);
      syncPrintState();
      void refreshBridgeStatus();
    }
  }, [
    open,
    initialMode,
    initialIndex,
    tags.length,
    initialError,
    initialBatchResult,
    refreshBridgeStatus,
    syncPrintState,
  ]);

  const activeTags = React.useMemo(() => tags.filter((t) => !t.isCancelled), [tags]);
  const safeIndex = Math.min(currentIndex, Math.max(0, tags.length - 1));
  const currentTag = tags[safeIndex];

  const isCalibration = viewMode === 'calibration';
  const configuredDims = resolveTagDimensionsMm({
    width: `${printerSettings.widthMm} mm`,
    height: `${printerSettings.heightMm} mm`,
    printerSettings,
  });

  const handleSettingChange = <K extends keyof TagPrinterSettings>(
    key: K,
    val: TagPrinterSettings[K],
  ) => {
    setPrinterSettings((prev) => {
      const next = { ...prev, [key]: val };
      saveWorkstationPrinterPrefs({ [key]: val });
      return next;
    });
  };

  const handlePrev = () => {
    setCurrentIndex((prev) => (prev > 0 ? prev - 1 : tags.length - 1));
  };

  const handleNext = () => {
    setCurrentIndex((prev) => (prev < tags.length - 1 ? prev + 1 : 0));
  };

  const handleDirectPrint = async () => {
    if (activeJobLockRef.current || isPrinting || isPrintSubmissionLocked()) return;
    if (!isCalibration && activeTags.length === 0) {
      setPrintError('No active garment tags are available to print.');
      return;
    }

    const activeUnresolved = getUnresolvedPrintJobs();
    if (activeUnresolved.length > 0) {
      setPrintError(
        formatPrinterBridgeError(
          'SUBMISSION_UNCERTAIN',
          `Uncertain submission ${activeUnresolved[activeUnresolved.length - 1].jobId} requires queue and label inspection before printing again.`,
        ),
      );
      return;
    }

    activeJobLockRef.current = true;
    setIsPrinting(true);
    setPrintError(null);
    setPrintSuccess(null);

    try {
      const batchRes = await printTagsBatchToTscBridge({
        tags: isCalibration ? [] : activeTags,
        isCalibration,
        design,
        settingsOverride: printerSettings,
      });

      syncPrintState();
      if (batchRes.ok) {
        setPrintSuccess(batchRes.summaryMessage);
        if (onDirectPrintSuccess) {
          onDirectPrintSuccess({
            printerName: batchRes.printerName,
            tagCount: batchRes.tagCount,
            jobId: batchRes.jobId,
            spoolJobId: batchRes.spoolJobId,
            summaryMessage: batchRes.summaryMessage,
          });
        }
      } else {
        setPrintError(batchRes.summaryMessage);
        const latestHealth = await checkTscBridgeHealth().catch(() => null);
        if (latestHealth) setBridgeHealth(latestHealth);
        setShowSetupGuide(true);
      }
    } finally {
      setIsPrinting(false);
      activeJobLockRef.current = false;
      syncPrintState();
    }
  };

  const handleBrowserPrintFallback = () => {
    if (getUnresolvedPrintJobs().length > 0 || isPrintSubmissionLocked()) {
      setPrintError(formatPrinterBridgeError('SUBMISSION_UNCERTAIN'));
      return;
    }
    if (!isCalibration && activeTags.length === 0) {
      setPrintError('No active garment tags are available to print.');
      return;
    }
    setPrintError(null);
    window.print();
  };

  if (!open) {
    return null;
  }

  const baseDesignForRender = design || GROWFAST_REFERENCE_TAG_DESIGN;
  const effectiveDesignForRender: TagDesignConfig = {
    ...baseDesignForRender,
    width: `${configuredDims.widthMm} mm`,
    height: `${configuredDims.heightMm} mm`,
    printerSettings,
  };

  const selectedPrinterInfo = bridgeHealth?.targetPrinter || null;
  const showDirectPrintControl =
    Boolean(bridgeHealth?.connected) ||
    bridgeHealth?.compatible === false ||
    bridgeHealth?.errorCode === 'BRIDGE_TIMEOUT' ||
    bridgeHealth?.errorCode === 'LOCAL_NETWORK_DENIED';
  const canDirectPrint =
    Boolean(bridgeHealth?.connected && bridgeHealth?.compatible && bridgeHealth?.printerReady) &&
    unresolvedJobs.length === 0 &&
    !isPrinting &&
    !submissionLocked &&
    (isCalibration || activeTags.length > 0);

  return (
    <>
      <Modal
        open={open}
        onClose={onClose}
        title={
          isCalibration
            ? `${configuredDims.widthMm} × ${configuredDims.heightMm} mm Tag Calibration Test`
            : `Physical Tag Preview (${configuredDims.widthMm} × ${configuredDims.heightMm} mm)`
        }
        width={viewMode === 'all' && tags.length > 1 ? '760px' : '600px'}
      >
        <div className="space-y-4">
          {/* ─── Top Control Toolbar (Hidden in Print) ───────────────────── */}
          <div className="no-print flex flex-wrap items-center justify-between gap-3 p-3.5 bg-[var(--bg-surface-inset)] rounded-2xl border border-[var(--border)] shadow-[var(--shadow-neu-inset)]">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold text-[var(--text-secondary)]">
                {isCalibration
                  ? 'Calibration Mode'
                  : `${tags.length} ${tags.length === 1 ? 'tag' : 'tags'} ready`}
              </span>

              {/* View Mode Switcher */}
              <div className="inline-flex p-0.5 rounded-xl bg-[var(--bg-surface)] shadow-[var(--shadow-neu-card-sm)] border border-[var(--border)] ml-1">
                <button
                  type="button"
                  id="tag-view-single-btn"
                  onClick={() => setViewMode('single')}
                  aria-label="View single tag"
                  className={`px-3 py-2 text-xs font-semibold rounded-lg min-h-[44px] flex items-center gap-1.5 transition-colors cursor-pointer ${
                    viewMode === 'single'
                      ? 'bg-blue-600 text-white shadow-xs'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <Eye size={14} /> Single
                </button>
                {tags.length > 1 && (
                  <button
                    type="button"
                    id="tag-view-all-btn"
                    onClick={() => setViewMode('all')}
                    aria-label="View all tags"
                    className={`px-3 py-2 text-xs font-semibold rounded-lg min-h-[44px] flex items-center gap-1.5 transition-colors cursor-pointer ${
                      viewMode === 'all'
                        ? 'bg-blue-600 text-white shadow-xs'
                        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <Grid size={14} /> All ({tags.length})
                  </button>
                )}
                <button
                  type="button"
                  id="tag-view-calib-btn"
                  onClick={() => setViewMode('calibration')}
                  aria-label="Calibration test tag"
                  className={`px-3 py-2 text-xs font-semibold rounded-lg min-h-[44px] flex items-center gap-1.5 transition-colors cursor-pointer ${
                    isCalibration
                      ? 'bg-blue-600 text-white shadow-xs'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <Compass size={14} /> Calibration
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="outline"
                id="toggle-printer-settings-btn"
                onClick={() => setShowPrinterSettings((prev) => !prev)}
                style={{ minHeight: '44px' }}
                className="min-h-[44px] text-xs font-semibold rounded-full shadow-[var(--shadow-neu-card-sm)] border border-[var(--border)]"
                icon={<Sliders size={15} />}
              >
                Label Setup
              </Button>
              <Button
                variant="outline"
                id="close-tag-preview-btn"
                onClick={onClose}
                style={{ minHeight: '44px' }}
                className="min-h-[44px] text-xs font-semibold rounded-full shadow-[var(--shadow-neu-card-sm)] border border-[var(--border)]"
                icon={<X size={16} />}
              >
                Close
              </Button>
              {showDirectPrintControl ? (
                <Button
                  variant="primary"
                  id="trigger-tag-print-btn"
                  disabled={!canDirectPrint}
                  onClick={handleDirectPrint}
                  style={{ minHeight: '44px' }}
                  className="min-h-[44px] font-bold text-xs px-5 rounded-full shadow-[var(--shadow-neu-card-sm)] bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white flex items-center gap-2"
                  icon={<Printer size={16} />}
                >
                  {isPrinting || submissionLocked
                    ? 'Submitting batch...'
                    : isCalibration
                      ? 'Direct Print Calibration'
                      : `Direct Print (${activeTags.length})`}
                </Button>
              ) : (
                <Button
                  variant="primary"
                  id="trigger-tag-print-btn"
                  disabled={
                    unresolvedJobs.length > 0 || (!isCalibration && activeTags.length === 0)
                  }
                  onClick={handleBrowserPrintFallback}
                  style={{ minHeight: '44px' }}
                  className="min-h-[44px] font-bold text-xs px-5 rounded-full shadow-[var(--shadow-neu-card-sm)] bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white flex items-center gap-2"
                  icon={<Printer size={16} />}
                >
                  {isCalibration
                    ? 'Print Calibration Tag'
                    : `Print ${tags.length === 1 ? 'Tag' : `All Selected (${tags.length})`}`}
                </Button>
              )}
            </div>
          </div>

          {/* ─── TSC TE244 Direct Bridge Status Strip ────────────────────── */}
          <div
            data-testid="tsc-bridge-status-bar"
            className={`no-print flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl border text-xs ${
              bridgeHealth?.connected && bridgeHealth?.compatible
                ? !bridgeHealth.printerReady
                  ? 'bg-amber-50 border-amber-200 text-amber-900 dark:bg-amber-950/40 dark:border-amber-800 dark:text-amber-200'
                  : 'bg-emerald-50 border-emerald-200 text-emerald-900 dark:bg-emerald-950/40 dark:border-emerald-800 dark:text-emerald-200'
                : bridgeHealth?.compatible === false
                  ? 'bg-red-50 border-red-200 text-red-900 dark:bg-red-950/40 dark:border-red-800 dark:text-red-200'
                  : 'bg-slate-100 border-slate-200 text-slate-700 dark:bg-slate-900/70 dark:border-slate-800 dark:text-slate-300'
            }`}
          >
            <div className="flex items-center gap-2 min-w-0">
              <span
                className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                  bridgeHealth?.connected && bridgeHealth?.compatible
                    ? !bridgeHealth.printerReady
                      ? 'bg-amber-500'
                      : 'bg-emerald-500'
                    : bridgeHealth?.compatible === false
                      ? 'bg-red-500'
                      : 'bg-slate-400'
                }`}
              />
              <span className="font-semibold truncate">
                {isCheckingBridge && !bridgeHealth
                  ? 'Checking GrowFast Printing Service on 127.0.0.1:17440...'
                  : bridgeHealth?.compatible === false
                    ? `Printing Service Update Required • ${bridgeHealth.errorMessage}`
                    : bridgeHealth?.connected && bridgeHealth?.compatible
                      ? bridgeHealth.printerReady && selectedPrinterInfo
                        ? `Printer Connected: ${selectedPrinterInfo.name} (${selectedPrinterInfo.portName} · ${selectedPrinterInfo.statusMessage})`
                        : `${bridgeHealth.errorMessage || 'Printer Offline — Check USB & Power'}`
                      : bridgeHealth?.errorCode === 'BRIDGE_TIMEOUT'
                        ? 'Print Bridge Timed Out on 127.0.0.1:17440'
                        : bridgeHealth?.errorCode === 'LOCAL_NETWORK_DENIED'
                          ? 'Local Network Permission Required on 127.0.0.1:17440'
                          : 'Printer Bridge Not Running on 127.0.0.1:17440 (Manual browser fallback available)'}
              </span>
            </div>
            <div className="flex items-center gap-2">
              {(!bridgeHealth?.connected || bridgeHealth?.compatible === false) &&
                verifiedInstallerUrl && (
                  <a
                    href={verifiedInstallerUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    download={PRINTER_SETUP_INSTALLER_FILENAME}
                    data-testid="download-printer-setup-bar-btn"
                    className="inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-1 rounded bg-blue-600 text-white hover:bg-blue-700"
                  >
                    <Download size={12} /> Download Printer Setup
                  </a>
                )}
              {bridgeHealth?.connected && unresolvedJobs.length === 0 && (
                <button
                  type="button"
                  id="browser-print-fallback-btn"
                  onClick={handleBrowserPrintFallback}
                  className="text-[11px] font-semibold underline cursor-pointer px-2 py-1"
                >
                  Browser Print Fallback
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowSetupGuide((prev) => !prev)}
                className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-1 rounded border border-current/25 hover:bg-black/5 cursor-pointer"
              >
                <HelpCircle size={13} /> Setup
              </button>
              <button
                type="button"
                onClick={refreshBridgeStatus}
                disabled={isCheckingBridge}
                aria-label="Refresh printer bridge status"
                className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-1 rounded border border-current/25 hover:bg-black/5 cursor-pointer"
              >
                <RefreshCw size={12} className={isCheckingBridge ? 'animate-spin' : ''} /> Refresh
              </button>
            </div>
          </div>

          {unresolvedJobs.length > 0 && (
            <div
              role="alert"
              data-testid="modal-uncertain-submission-hold"
              className="no-print flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl bg-amber-50 border border-amber-300 text-amber-950 dark:bg-amber-950/50 dark:border-amber-700 dark:text-amber-100 text-xs"
            >
              <div className="flex items-start gap-2">
                <AlertTriangle size={16} className="shrink-0 mt-0.5 text-amber-600" />
                <span>
                  Uncertain submission (Job{' '}
                  <code>{unresolvedJobs[unresolvedJobs.length - 1].jobId}</code>). Inspect the
                  Windows <strong>TSC TE244</strong> queue and physical labels before clearing this
                  hold.
                </span>
              </div>
              <Button
                id="modal-reconcile-uncertain-btn"
                variant="outline"
                size="sm"
                onClick={() => reconcileUnresolvedPrintJobs()}
                style={{ minHeight: '44px' }}
                className="text-xs font-bold shrink-0"
              >
                Queue &amp; Labels Checked — Clear Hold
              </Button>
            </div>
          )}

          {/* ─── Actionable Error / Confirmation Feedback ───────────────── */}
          {(printError ||
            bridgeHealth?.compatible === false ||
            (bridgeHealth?.connected && !bridgeHealth?.printerReady && bridgeHealth?.errorCode) ||
            bridgeHealth?.errorCode === 'BRIDGE_TIMEOUT' ||
            bridgeHealth?.errorCode === 'LOCAL_NETWORK_DENIED') && (
            <div
              role="alert"
              data-testid="printer-actionable-error"
              className="no-print flex flex-col gap-2 p-3 rounded-xl bg-red-50 border border-red-200 text-red-800 dark:bg-red-950/40 dark:border-red-800 dark:text-red-200 text-xs"
            >
              <div className="flex items-start gap-2">
                <AlertTriangle size={16} className="shrink-0 mt-0.5" />
                <span>
                  {printError ||
                    bridgeHealth?.errorMessage ||
                    formatPrinterBridgeError(
                      selectedPrinterInfo?.errorCode || bridgeHealth?.errorCode,
                      selectedPrinterInfo?.statusMessage || bridgeHealth?.errorMessage,
                    )}
                </span>
              </div>
            </div>
          )}

          {printSuccess && (
            <div
              role="status"
              className="no-print flex items-center gap-2 p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 dark:bg-emerald-950/40 dark:border-emerald-800 dark:text-emerald-200 text-xs font-medium"
            >
              <CheckCircle2 size={16} className="shrink-0" />
              <span>{printSuccess}</span>
            </div>
          )}

          {/* ─── Collapsible Setup Instructions (GrowFast Printer Setup v2.1.0) */}
          {showSetupGuide && (
            <div
              data-testid="printer-setup-guide"
              className="no-print p-4 rounded-xl bg-blue-50/70 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-800 text-xs text-slate-700 dark:text-slate-200 space-y-2.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="font-bold text-blue-900 dark:text-blue-200">
                    GrowFast Printing Service — Version {PRINTER_SETUP_VERSION}
                  </div>
                  <div className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5">
                    Windows x64 Tray Service (<code>{PRINTER_SETUP_INSTALLER_FILENAME}</code>) •
                    Starts automatically on Windows sign-in and detects your USB TSC TE244 printer.
                  </div>
                </div>

                {verifiedInstallerUrl ? (
                  <a
                    href={verifiedInstallerUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    download={PRINTER_SETUP_INSTALLER_FILENAME}
                    data-testid="download-printer-setup-btn"
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[44px] rounded-full bg-blue-600 hover:bg-blue-700 text-white font-semibold shadow-xs transition-colors"
                  >
                    <Download size={14} /> Download Printer Setup (v{PRINTER_SETUP_VERSION})
                  </a>
                ) : (
                  <span
                    data-testid="printer-setup-download-unavailable"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-100/90 dark:bg-amber-950/50 border border-amber-300 dark:border-amber-700 text-amber-900 dark:text-amber-200 font-medium"
                  >
                    Download link is not configured. Ask your administrator for the approved{' '}
                    <code>{PRINTER_SETUP_INSTALLER_FILENAME}</code> package.
                  </span>
                )}
              </div>

              <ol className="list-decimal list-inside space-y-1.5 text-[11px] leading-relaxed">
                <li>
                  <strong>Install Once:</strong> Download and run{' '}
                  <code>{PRINTER_SETUP_INSTALLER_FILENAME}</code>, click <strong>Install</strong>,
                  and wait for <strong>Finish</strong>. If Windows SmartScreen appears for this
                  unsigned installer, confirm the approved GrowFast package before continuing.
                </li>
                <li>
                  <strong>Automatic Printer Detection:</strong> Setup detects your compatible USB{' '}
                  <strong>TSC TE244</strong> (across <code>USB001–USB005+</code>) and remembers your
                  selection if multiple printers are connected.
                </li>
                <li>
                  <strong>Every Day Use:</strong> The tray service starts automatically when you
                  sign in to Windows. Ensure the printer LED is steady green, then click{' '}
                  <strong>Print Tags</strong> in Super Laundry and DryClean.
                </li>
                <li>
                  <strong>Browser Access:</strong> Allow Chrome or Edge{' '}
                  <strong>&ldquo;Local network access&rdquo;</strong> for{' '}
                  <code>127.0.0.1:17440</code> if prompted, then click <strong>Refresh</strong>.
                  Never automatically resubmit an uncertain job.
                </li>
              </ol>
            </div>
          )}

          {/* ─── Collapsible Label & Printer Hardware Configuration ──────── */}
          {showPrinterSettings && (
            <div className="no-print p-3.5 rounded-xl bg-[var(--bg-surface-inset)] border border-[var(--border)] grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div className="col-span-2">
                <label className="block font-semibold text-[var(--text-secondary)] mb-1">
                  Target Printer
                </label>
                {bridgeHealth?.connected && bridgeHealth.printers.length > 0 ? (
                  <select
                    aria-label="Target Printer"
                    value={printerSettings.printerName}
                    onChange={(e) => handleSettingChange('printerName', e.target.value)}
                    className="w-full min-h-[44px] px-2.5 py-1.5 rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] text-[var(--text-primary)]"
                  >
                    {bridgeHealth.printers.map((p) => (
                      <option key={p.name} value={p.name}>
                        {p.name} {p.isReady ? '(Ready)' : `(${p.statusMessage})`}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    type="text"
                    aria-label="Target Printer"
                    value={printerSettings.printerName}
                    onChange={(e) => handleSettingChange('printerName', e.target.value)}
                    className="w-full min-h-[44px] px-2.5 py-1.5 rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] text-[var(--text-primary)]"
                  />
                )}
              </div>

              <div>
                <label className="block font-semibold text-[var(--text-secondary)] mb-1">
                  Width (mm)
                </label>
                <input
                  type="number"
                  min={15}
                  max={120}
                  aria-label="Label Width mm"
                  value={printerSettings.widthMm}
                  onChange={(e) => handleSettingChange('widthMm', Number(e.target.value) || 40)}
                  className="w-full min-h-[44px] px-2.5 py-1.5 rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] text-[var(--text-primary)]"
                />
              </div>

              <div>
                <label className="block font-semibold text-[var(--text-secondary)] mb-1">
                  Height (mm)
                </label>
                <input
                  type="number"
                  min={15}
                  max={120}
                  aria-label="Label Height mm"
                  value={printerSettings.heightMm}
                  onChange={(e) => handleSettingChange('heightMm', Number(e.target.value) || 40)}
                  className="w-full min-h-[44px] px-2.5 py-1.5 rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] text-[var(--text-primary)]"
                />
              </div>

              <div>
                <label className="block font-semibold text-[var(--text-secondary)] mb-1">
                  Gap (mm)
                </label>
                <input
                  type="number"
                  min={0}
                  max={15}
                  step={0.5}
                  aria-label="Label Gap mm"
                  value={printerSettings.gapMm}
                  onChange={(e) => handleSettingChange('gapMm', Number(e.target.value))}
                  className="w-full min-h-[44px] px-2.5 py-1.5 rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] text-[var(--text-primary)]"
                />
              </div>

              <div>
                <label className="block font-semibold text-[var(--text-secondary)] mb-1">
                  Darkness (1-15)
                </label>
                <input
                  type="number"
                  min={1}
                  max={15}
                  aria-label="Print Darkness"
                  value={printerSettings.darkness}
                  onChange={(e) => handleSettingChange('darkness', Number(e.target.value) || 10)}
                  className="w-full min-h-[44px] px-2.5 py-1.5 rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] text-[var(--text-primary)]"
                />
              </div>

              <div>
                <label className="block font-semibold text-[var(--text-secondary)] mb-1">
                  Speed (1-6 ips)
                </label>
                <input
                  type="number"
                  min={1}
                  max={6}
                  aria-label="Print Speed"
                  value={printerSettings.speed}
                  onChange={(e) => handleSettingChange('speed', Number(e.target.value) || 4)}
                  className="w-full min-h-[44px] px-2.5 py-1.5 rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] text-[var(--text-primary)]"
                />
              </div>

              <div>
                <label className="block font-semibold text-[var(--text-secondary)] mb-1">
                  Orientation
                </label>
                <select
                  aria-label="Print Orientation"
                  value={printerSettings.orientation}
                  onChange={(e) =>
                    handleSettingChange('orientation', e.target.value as TagPrintOrientation)
                  }
                  className="w-full min-h-[44px] px-2.5 py-1.5 rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] text-[var(--text-primary)]"
                >
                  <option value="0">0° (Standard)</option>
                  <option value="180">180° (Inverted)</option>
                </select>
              </div>

              <div>
                <label className="block font-semibold text-[var(--text-secondary)] mb-1">
                  Copies
                </label>
                <input
                  type="number"
                  min={1}
                  max={10}
                  aria-label="Label Copies"
                  value={printerSettings.copies}
                  onChange={(e) => handleSettingChange('copies', Number(e.target.value) || 1)}
                  className="w-full min-h-[44px] px-2.5 py-1.5 rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] text-[var(--text-primary)]"
                />
              </div>

              <div>
                <label className="block font-semibold text-[var(--text-secondary)] mb-1">
                  Ribbon / Print Method
                </label>
                <select
                  aria-label="Print Method"
                  value={printerSettings.printMethod || 'ThermalTransfer'}
                  onChange={(e) =>
                    handleSettingChange('printMethod', e.target.value as TagPrintMethod)
                  }
                  className="w-full min-h-[44px] px-2.5 py-1.5 rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] text-[var(--text-primary)]"
                >
                  <option value="ThermalTransfer">Thermal Transfer (Ribbon)</option>
                  <option value="DirectThermal">Direct Thermal (No Ribbon)</option>
                </select>
              </div>

              <div>
                <label className="block font-semibold text-[var(--text-secondary)] mb-1">
                  Media Sensor
                </label>
                <select
                  aria-label="Media Type"
                  value={printerSettings.mediaType || 'Gap'}
                  onChange={(e) => handleSettingChange('mediaType', e.target.value as TagMediaType)}
                  className="w-full min-h-[44px] px-2.5 py-1.5 rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] text-[var(--text-primary)]"
                >
                  <option value="Gap">Gap</option>
                  <option value="BlackMark">Black Mark</option>
                  <option value="Continuous">Continuous</option>
                </select>
              </div>
            </div>
          )}

          {/* ─── Real Label Specification Badge ─────────────────────────── */}
          <div className="no-print flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-secondary)] px-1">
            <span className="flex items-center gap-1.5">
              <span className="inline-block w-2.5 h-2.5 rounded-full bg-blue-500"></span>
              Physical target:{' '}
              <strong className="text-[var(--text-primary)]">
                {configuredDims.widthMm} mm × {configuredDims.heightMm} mm
              </strong>{' '}
              (Gap {printerSettings.gapMm} mm • Darkness {printerSettings.darkness} • Speed{' '}
              {printerSettings.speed})
            </span>
            <span>Copies: {printerSettings.copies} • Scale: 100%</span>
          </div>

          {/* ─── Calibration / Empty Error / Single / All Preview ──────── */}
          {isCalibration ? (
            <div className="no-print flex flex-col items-center justify-center p-6 bg-[var(--bg-surface-inset)] rounded-2xl border border-[var(--border)] shadow-[var(--shadow-neu-inset)]">
              <div className="text-xs text-[var(--text-secondary)] mb-4 text-center max-w-sm">
                Print this calibration pattern and measure with a physical ruler to verify exact{' '}
                {configuredDims.widthMm}×{configuredDims.heightMm} mm dimensions and printer
                alignment.
              </div>
              <div
                className="relative bg-white shadow-xl rounded-sm p-1 border border-gray-300"
                style={{
                  width: `${configuredDims.widthMm + 2}mm`,
                  height: `${configuredDims.heightMm + 2}mm`,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <TagCalibrationCard
                  widthMm={configuredDims.widthMm}
                  heightMm={configuredDims.heightMm}
                />
              </div>
            </div>
          ) : tags.length === 0 ? (
            <div
              role="alert"
              data-testid="tag-preview-empty-error"
              className="no-print flex flex-col items-center justify-center p-8 text-center rounded-2xl border border-amber-200 bg-amber-50/70 dark:bg-amber-950/30 dark:border-amber-800 text-amber-900 dark:text-amber-200"
            >
              <AlertTriangle size={28} className="mb-2 text-amber-600" />
              <div className="text-sm font-bold">Tag Preview Unavailable</div>
              <p className="text-xs mt-1 max-w-sm">
                No garment tag data is available for preview. Ensure the order has physical piece
                items that are not cancelled.
              </p>
            </div>
          ) : viewMode === 'single' && currentTag ? (
            <div className="no-print flex flex-col items-center justify-center p-6 bg-[var(--bg-surface-inset)] rounded-2xl border border-[var(--border)] shadow-[var(--shadow-neu-inset)]">
              <div
                className="relative bg-white shadow-xl rounded-sm p-1 border border-gray-300"
                style={{
                  width: `${configuredDims.widthMm + 2}mm`,
                  height: `${configuredDims.heightMm + 2}mm`,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <PhysicalTag data={currentTag} design={effectiveDesignForRender} />
              </div>

              {tags.length > 1 && (
                <div className="flex items-center justify-center gap-4 mt-5">
                  <button
                    type="button"
                    id="prev-tag-preview-btn"
                    onClick={handlePrev}
                    aria-label="Previous tag"
                    className="p-2 rounded-full border border-[var(--border)] bg-[var(--bg-surface)] hover:border-blue-400 text-[var(--text-primary)] min-h-[44px] min-w-[44px] flex items-center justify-center cursor-pointer shadow-[var(--shadow-neu-card-sm)] transition-all"
                  >
                    <ChevronLeft size={20} />
                  </button>

                  <span className="text-sm font-bold text-[var(--text-primary)] min-w-[120px] text-center font-mono">
                    Piece {currentTag.unitNumber}/{currentTag.totalPieces} ({safeIndex + 1} of{' '}
                    {tags.length})
                  </span>

                  <button
                    type="button"
                    id="next-tag-preview-btn"
                    onClick={handleNext}
                    aria-label="Next tag"
                    className="p-2 rounded-full border border-[var(--border)] bg-[var(--bg-surface)] hover:border-blue-400 text-[var(--text-primary)] min-h-[44px] min-w-[44px] flex items-center justify-center cursor-pointer shadow-[var(--shadow-neu-card-sm)] transition-all"
                  >
                    <ChevronRight size={20} />
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div className="no-print max-h-[60vh] overflow-y-auto p-4 bg-gray-100 dark:bg-slate-950/70 rounded-xl border border-gray-200 dark:border-slate-800">
              <div className="flex flex-wrap items-center justify-center gap-4">
                {tags.map((tag, idx) => (
                  <div
                    key={`${tag.tagId}-${idx}`}
                    className="flex flex-col items-center bg-white p-2 rounded shadow-sm border border-gray-300"
                  >
                    <PhysicalTag data={tag} design={effectiveDesignForRender} />
                    <span className="text-[11px] font-semibold text-gray-600 mt-1">
                      Piece {tag.unitNumber}/{tag.totalPieces}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </Modal>

      {/* ─── Portaled Print-Only DOM (Outside .no-print-card & Modal!) ─ */}
      <TagPrintLayout
        tags={tags}
        isCalibration={isCalibration}
        id="printable-tags"
        design={effectiveDesignForRender}
        copies={printerSettings.copies}
        portalToBody={true}
      />
    </>
  );
};
