import React, { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { Card, Button, LoadingState, Modal } from '@growfast/ui';
import { PhysicalTag, PhysicalTagData } from '../components/PhysicalTag';
import { TagCalibrationCard } from '../components/TagCalibrationCard';
import { TagPrintLayout } from '../components/TagPrintLayout';
import { TagDesignApi } from '../services/tag-design.api';
import { friendlyErrorMessage } from '../services/api';
import {
  REFERENCE_TAG_DESIGN,
  DEFAULT_TAG_DESIGN,
  CANONICAL_7FIELD_TAG_DESIGN,
  CANONICAL_7FIELD_TAG_FIELDS,
  GROWFAST_REFERENCE_TAG_DESIGN,
  DEFAULT_SERVICE_SHORTCUTS,
  PER_PIECE_TAG_SERVICES,
  PER_WEIGHT_TAG_SERVICES,
  isWeightBasedOrderItem,
  resolvePerWeightServiceCode,
  resolveTagServiceCode,
  resolveGarmentCategory,
  sanitizePrinterSettings,
  formatPieceNumber,
  SUPPORTED_TAG_FONTS,
  SUPPORTED_TAG_PRINTERS,
  SUPPORTED_TAG_DIMENSIONS,
  type TagDesignConfig,
  type TagFieldConfig,
  type TagFieldKey,
  type TagTextAlign,
  type TagPrintOrientation,
  type TagPrinterSettings,
  type TagDesignAuditEntry,
} from '@growfast/shared-types';
import {
  TSC_PRINT_STATE_CHANGED_EVENT,
  getUnresolvedPrintJobs,
  isPrintSubmissionLocked,
  printTagsBatchToTscBridge,
  reconcileUnresolvedPrintJobs,
  resolveEffectivePrinterSettings,
  type UnresolvedPrintJob,
} from '../services/tsc-print.service';
import {
  Save,
  RotateCcw,
  Printer,
  ChevronUp,
  ChevronDown,
  Eye,
  EyeOff,
  AlignLeft,
  AlignCenter,
  AlignRight,
  CheckCircle2,
  AlertCircle,
  Sliders,
  Maximize2,
  Layers,
  Download,
  History,
  Clock,
  User,
  ShieldAlert,
  Info,
  Tag as TagIcon,
} from 'lucide-react';

const SAMPLE_PRESETS: { label: string; data: PhysicalTagData }[] = [
  {
    label: 'Canonical 40×40 mm (Shirt - DC 1/5)',
    data: {
      orderNumber: 'ORD-000662',
      tagId: 'GF-662-1',
      unitNumber: 1,
      totalPieces: 5,
      customerName: 'Sarthak Gite',
      serviceType: 'DRY_CLEAN',
      garmentName: 'Shirt',
      garmentCategory: 'SHIRT',
      pieceNumber: '1/5',
      shopName: 'SUPER LAUNDRY',
      serviceShortcut: 'DC',
      storeName: 'Super Laundry and DryClean',
      storeLocation: 'Airoli',
      customerAddress: 'Flat 402, Sunshine Heights, Airoli',
      itemTotal: '5 Pcs',
      remarks: 'Gentle wash',
      colour: 'White',
      orderDate: '2026-11-03T10:00:00.000Z',
      bookingDate: '2026-11-03T10:00:00.000Z',
      dueDate: '2026-11-03T18:00:00.000Z',
      barcodeValue: 'ORD000662-01',
      qrCodeValue: 'GF-662-1',
      isWorkshop: false,
    },
  },
  {
    label: 'Canonical 40×40 mm (Pant - DC 1/3)',
    data: {
      orderNumber: 'ORD-000662',
      tagId: 'GF-662-6',
      unitNumber: 1,
      totalPieces: 3,
      customerName: 'Sarthak Gite',
      serviceType: 'DRY_CLEAN',
      garmentName: 'Pants',
      garmentCategory: 'PANT',
      pieceNumber: '1/3',
      shopName: 'SUPER LAUNDRY',
      serviceShortcut: 'DC',
      storeName: 'Super Laundry and DryClean',
      storeLocation: 'Airoli',
      customerAddress: 'Flat 402, Sunshine Heights, Airoli',
      itemTotal: '3 Pcs',
      remarks: 'Crease line required',
      colour: 'Black',
      orderDate: '2026-11-03T10:00:00.000Z',
      bookingDate: '2026-11-03T10:00:00.000Z',
      dueDate: '2026-11-03T18:00:00.000Z',
      barcodeValue: 'ORD000662-06',
      qrCodeValue: 'GF-662-6',
      isWorkshop: false,
    },
  },
  {
    label: 'Canonical 40×40 mm (Jacket - SI 1/2)',
    data: {
      orderNumber: 'ORD-000662',
      tagId: 'GF-662-9',
      unitNumber: 1,
      totalPieces: 2,
      customerName: 'Sarthak Gite',
      serviceType: 'STEAM_PRESS',
      serviceName: 'Steam Iron',
      weight: null,
      isWeightBased: false,
      garmentName: 'Jacket',
      garmentCategory: 'JACKET',
      pieceNumber: '1/2',
      shopName: 'SUPER LAUNDRY',
      serviceShortcut: 'SI',
      storeName: 'Super Laundry and DryClean',
      storeLocation: 'Airoli',
      customerAddress: 'Flat 402, Sunshine Heights, Airoli',
      itemTotal: '2 Pcs',
      remarks: 'Delicate lapel',
      colour: 'Navy',
      orderDate: '2026-11-03T10:00:00.000Z',
      bookingDate: '2026-11-03T10:00:00.000Z',
      dueDate: '2026-11-03T18:00:00.000Z',
      barcodeValue: 'ORD000662-09',
      qrCodeValue: 'GF-662-9',
      isWorkshop: false,
    },
  },
  {
    label: 'Per-Weight Laundry (Wash and Fold - W-WF 1/4)',
    data: {
      orderNumber: 'ORD-000012',
      tagId: 'GF-PW-12-1',
      unitNumber: 1,
      totalPieces: 4,
      customerName: 'Samadhan Jadhav',
      serviceType: 'WASH',
      serviceName: 'Wash and Fold',
      weight: 2,
      isWeightBased: true,
      garmentName: 'Weight Based',
      garmentCategory: 'WEIGHT_BASED',
      pieceNumber: '1/4',
      shopName: 'SUPER LAUNDRY',
      storeName: 'Super Laundry and DryClean',
      storeLocation: 'Charholi',
      itemTotal: '4 Pcs',
      orderDate: '2026-12-30T10:00:00.000Z',
      bookingDate: '2026-12-30T10:00:00.000Z',
      dueDate: '2027-01-02T18:00:00.000Z',
      barcodeValue: 'GF-PW-12-1',
      qrCodeValue: 'GF-PW-12-1',
      isWorkshop: false,
    },
  },
  {
    label: 'Standard Order (Silk Saree)',
    data: {
      orderNumber: 'ORD-001284',
      tagId: 'GF-8402A',
      unitNumber: 1,
      totalPieces: 5,
      customerName: 'Aishwarya Gangam',
      serviceType: 'DRY_CLEAN',
      garmentName: 'Silk Saree',
      garmentCategory: 'SAREE',
      pieceNumber: '1/5',
      shopName: 'SUPER LAUNDRY',
      serviceShortcut: 'DC',
      storeName: 'Super Laundry and DryClean',
      storeLocation: 'Airoli, Navi Mumbai',
      customerAddress: 'Flat 402, Sunshine Heights, Airoli',
      itemTotal: '5 Pcs',
      remarks: 'Mild stain on border',
      colour: 'Navy Blue',
      orderDate: '2026-10-18T10:00:00.000Z',
      bookingDate: '2026-10-18T10:00:00.000Z',
      dueDate: '2026-10-21T18:00:00.000Z',
      barcodeValue: 'ORD001284-01',
      qrCodeValue: 'GF-8402A',
      isWorkshop: false,
    },
  },
  {
    label: 'Workshop Processing Tag (Prepone Test)',
    data: {
      orderNumber: 'ORD-001285',
      tagId: 'GF-8403W',
      unitNumber: 2,
      totalPieces: 5,
      customerName: 'Aishwarya Gangam',
      serviceType: 'DRY_CLEAN',
      garmentName: 'Heavy Designer Sherwani',
      garmentCategory: 'SHERWANI',
      pieceNumber: '2/5',
      shopName: 'SUPER LAUNDRY',
      serviceShortcut: 'DC',
      storeName: 'Super Laundry Central Workshop',
      storeLocation: 'Airoli Hub',
      customerAddress: 'Flat 402, Sunshine Heights, Airoli',
      itemTotal: '5 Pcs',
      remarks: 'Zari embroidery inspection required',
      colour: 'Golden Cream',
      orderDate: '2026-10-18T10:00:00.000Z',
      bookingDate: '2026-10-18T10:00:00.000Z',
      dueDate: '2026-10-21T18:00:00.000Z',
      barcodeValue: 'ORD001285-02',
      qrCodeValue: 'GF-8403W',
      isWorkshop: true, // Marked as workshop tag to verify prepone calculation
    },
  },
  {
    label: 'Long Text Stress Test',
    data: {
      orderNumber: 'ORD-009999',
      tagId: 'GF-LONGLBL-999',
      unitNumber: 48,
      totalPieces: 50,
      customerName: 'Dr. Rajeshwari Swaminathan-Venkatesh',
      serviceType: 'WASH_IRON',
      garmentName: 'Embroidered Heavy Designer Sherwani with Dupatta',
      garmentCategory: 'EMBROIDERED SHERWANI',
      pieceNumber: '48/50',
      shopName: 'SUPER LAUNDRY',
      serviceShortcut: 'WSI',
      storeName: 'Super Laundry Flagship Hub',
      storeLocation: 'Navi Mumbai Central Sector 19',
      customerAddress: 'Villa 12, Palm Meadows Estate, Sector 19',
      itemTotal: '50 Pcs',
      remarks: 'Handle with delicate silicone solvent only',
      colour: 'Royal Purple & Gold',
      orderDate: '2026-10-18T10:00:00.000Z',
      bookingDate: '2026-10-18T10:00:00.000Z',
      dueDate: '2026-10-22T18:00:00.000Z',
      barcodeValue: 'ORD009999-48',
      qrCodeValue: 'GF-LONGLBL-999',
      isWorkshop: false,
    },
  },
];

export const TagDesignerPage: React.FC = () => {
  const navigate = useNavigate();
  const { employee } = useAuth();

  const [design, setDesign] = useState<TagDesignConfig>(GROWFAST_REFERENCE_TAG_DESIGN);
  const [initialDesignJson, setInitialDesignJson] = useState<string>('');
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [isDownloadingFont, setIsDownloadingFont] = useState(false);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [sampleIndex, setSampleIndex] = useState(0);
  const [showHistoryModal, setShowHistoryModal] = useState(false);
  const [auditList, setAuditList] = useState<TagDesignAuditEntry[]>([]);
  const [isLoadingHistory, setIsLoadingHistory] = useState(false);
  const [unresolvedJobs, setUnresolvedJobs] = useState<UnresolvedPrintJob[]>(() =>
    getUnresolvedPrintJobs(),
  );
  const [submissionLocked, setSubmissionLocked] = useState<boolean>(() =>
    isPrintSubmissionLocked(),
  );
  const [isSamplePrinting, setIsSamplePrinting] = useState(false);

  // Check if owner role
  const isOwner = employee?.role === 'OWNER';

  useEffect(() => {
    const syncState = () => {
      setUnresolvedJobs(getUnresolvedPrintJobs());
      setSubmissionLocked(isPrintSubmissionLocked());
    };
    window.addEventListener(TSC_PRINT_STATE_CHANGED_EVENT, syncState);
    window.addEventListener('storage', syncState);
    return () => {
      window.removeEventListener(TSC_PRINT_STATE_CHANGED_EVENT, syncState);
      window.removeEventListener('storage', syncState);
    };
  }, []);

  // Load existing active design
  useEffect(() => {
    if (!isOwner) {
      setIsLoading(false);
      return;
    }
    let isMounted = true;
    TagDesignApi.getDesign()
      .then((loaded) => {
        if (isMounted) {
          const active = loaded || GROWFAST_REFERENCE_TAG_DESIGN;
          setDesign(active);
          setInitialDesignJson(JSON.stringify(active));
        }
      })
      .catch((err) => {
        if (isMounted) {
          setErrorMessage(friendlyErrorMessage(err));
        }
      })
      .finally(() => {
        if (isMounted) {
          setIsLoading(false);
        }
      });
    return () => {
      isMounted = false;
    };
  }, [isOwner]);

  // Determine if there are unsaved changes
  const isDirty = useMemo(() => {
    if (!initialDesignJson) return false;
    return JSON.stringify(design) !== initialDesignJson;
  }, [design, initialDesignJson]);

  // General tag setting handlers
  const activePrinterSettings = useMemo(() => resolveEffectivePrinterSettings(design), [design]);

  const updatePrinterSetting = <K extends keyof TagPrinterSettings>(
    key: K,
    val: TagPrinterSettings[K],
  ) => {
    setDesign((prev) => {
      const nextSettings = sanitizePrinterSettings(
        {
          ...resolveEffectivePrinterSettings(prev),
          [key]: val,
        },
        {
          width: prev.width,
          height: prev.height,
          printer: prev.printer,
          wetStrengthPaper: prev.wetStrengthPaper,
        },
      );
      return {
        ...prev,
        printer: key === 'printerName' ? String(val) : prev.printer,
        printerSettings: nextSettings,
      };
    });
  };

  const handleWidthChange = (width: string) => {
    setDesign((prev) => {
      const current = resolveEffectivePrinterSettings(prev);
      const nextSettings = sanitizePrinterSettings(
        { ...current, widthMm: undefined },
        {
          width,
          height: prev.height,
          printer: prev.printer,
          wetStrengthPaper: prev.wetStrengthPaper,
        },
      );
      return { ...prev, width, printerSettings: nextSettings };
    });
  };

  const handleHeightChange = (height: string) => {
    setDesign((prev) => {
      const current = resolveEffectivePrinterSettings(prev);
      const nextSettings = sanitizePrinterSettings(
        { ...current, heightMm: undefined },
        {
          width: prev.width,
          height,
          printer: prev.printer,
          wetStrengthPaper: prev.wetStrengthPaper,
        },
      );
      return { ...prev, height, printerSettings: nextSettings };
    });
  };

  const handlePrinterChange = (printer: string) => {
    setDesign((prev) => ({
      ...prev,
      printer,
      printerSettings: sanitizePrinterSettings(
        { ...resolveEffectivePrinterSettings(prev), printerName: printer },
        {
          width: prev.width,
          height: prev.height,
          printer,
          wetStrengthPaper: prev.wetStrengthPaper,
        },
      ),
    }));
  };

  const handleWetStrengthToggle = (wetStrengthPaper: boolean) => {
    setDesign((prev) => {
      const current = resolveEffectivePrinterSettings(prev);
      const nextDarkness = wetStrengthPaper
        ? Math.max(current.darkness, 10)
        : Math.min(current.darkness, 8);
      return {
        ...prev,
        wetStrengthPaper,
        printerSettings: { ...current, darkness: nextDarkness },
      };
    });
  };

  const handleTestSamplePrint = async () => {
    setErrorMessage(null);
    setSuccessMessage(null);

    const hold = getUnresolvedPrintJobs();
    if (hold.length > 0) {
      setErrorMessage(
        `Print Hold Active (${hold[hold.length - 1].jobId}): Check Windows TSC TE244 queue and physical labels before clearing the hold.`,
      );
      return;
    }

    if (isSamplePrinting || isPrintSubmissionLocked()) {
      return;
    }

    setIsSamplePrinting(true);
    try {
      const res = await printTagsBatchToTscBridge({
        tags: [activeSample],
        design,
        settingsOverride: activePrinterSettings,
      });
      setUnresolvedJobs(getUnresolvedPrintJobs());
      setSubmissionLocked(isPrintSubmissionLocked());
      if (res.ok) {
        setSuccessMessage(res.summaryMessage);
        setTimeout(() => setSuccessMessage(null), 6000);
        return;
      }
      setErrorMessage(res.summaryMessage);
    } finally {
      setIsSamplePrinting(false);
    }
  };

  const handleOverallAlignChange = (align: TagTextAlign) => {
    setDesign((prev) => ({ ...prev, align }));
  };

  const handleWorkshopPreponeToggle = (preponeWorkshopDueDate: boolean) => {
    setDesign((prev) => ({ ...prev, preponeWorkshopDueDate }));
  };

  const handleWorkshopDaysChange = (days: number) => {
    const clamped = Math.max(0, Math.min(14, isNaN(days) ? 1 : days));
    setDesign((prev) => ({ ...prev, workshopPreponeDays: clamped }));
  };

  const handleShopNameChange = (shopName: string) => {
    setDesign((prev) => ({
      ...prev,
      shopName: shopName.slice(0, 50),
    }));
  };

  const handleServiceShortcutChange = (serviceKey: string, code: string) => {
    const cleanCode = code
      .toUpperCase()
      .replace(/[^A-Z0-9\-\/\+]/g, '')
      .slice(0, 6);
    setDesign((prev) => {
      const shortcuts = { ...(prev.serviceShortcuts || DEFAULT_SERVICE_SHORTCUTS) };
      shortcuts[serviceKey] = cleanCode;
      return {
        ...prev,
        serviceShortcuts: shortcuts,
      };
    });
  };

  const duplicateShortcutCodes = useMemo(() => {
    const counts = new Map<string, number>();
    const activeShortcuts = design.serviceShortcuts || DEFAULT_SERVICE_SHORTCUTS;
    for (const srv of PER_PIECE_TAG_SERVICES) {
      const code = (activeShortcuts[srv.id] || activeShortcuts[srv.name] || srv.defaultShortcut)
        .trim()
        .toUpperCase();
      if (code) {
        counts.set(code, (counts.get(code) || 0) + 1);
      }
    }
    const dups = new Set<string>();
    for (const [code, count] of counts.entries()) {
      if (count > 1) dups.add(code);
    }
    return dups;
  }, [design.serviceShortcuts]);

  const hasDuplicateShortcuts = duplicateShortcutCodes.size > 0;

  // Compute active preview sample unconditionally at top level (preserves Rules of Hooks)
  const activeSample = useMemo(() => {
    const preset = SAMPLE_PRESETS[sampleIndex] || SAMPLE_PRESETS[0];
    const base = preset.data;
    const cat = resolveGarmentCategory(base.garmentCategory, base.garmentName);
    const svc = resolveTagServiceCode({
      serviceType: base.serviceType,
      serviceName: base.serviceName,
      weight: base.weight,
      isWeightBased: base.isWeightBased,
      customShortcuts: design.serviceShortcuts,
    });
    return {
      ...base,
      shopName: design.shopName || 'Super Laundry',
      serviceShortcut: svc,
      garmentCategory: cat,
      pieceNumber: base.pieceNumber || formatPieceNumber(base.unitNumber, base.totalPieces),
    };
  }, [sampleIndex, design.shopName, design.serviceShortcuts]);

  // Field configuration handlers
  const handleFieldToggle = (index: number) => {
    setDesign((prev) => {
      const nextFields = [...prev.fields];
      nextFields[index] = {
        ...nextFields[index],
        enabled: !nextFields[index].enabled,
      };
      return { ...prev, fields: nextFields };
    });
  };

  const handleMoveUp = (index: number) => {
    if (index === 0) return;
    setDesign((prev) => {
      const nextFields = [...prev.fields];
      const temp = nextFields[index - 1];
      nextFields[index - 1] = nextFields[index];
      nextFields[index] = temp;
      return { ...prev, fields: nextFields };
    });
  };

  const handleMoveDown = (index: number) => {
    setDesign((prev) => {
      if (index >= prev.fields.length - 1) return prev;
      const nextFields = [...prev.fields];
      const temp = nextFields[index + 1];
      nextFields[index + 1] = nextFields[index];
      nextFields[index] = temp;
      return { ...prev, fields: nextFields };
    });
  };

  const handleFieldFontChange = (index: number, font: string) => {
    setDesign((prev) => {
      const nextFields = [...prev.fields];
      nextFields[index] = { ...nextFields[index], font };
      return { ...prev, fields: nextFields };
    });
  };

  const handleFieldAlignmentChange = (index: number, alignment: TagTextAlign) => {
    setDesign((prev) => {
      const nextFields = [...prev.fields];
      nextFields[index] = { ...nextFields[index], alignment };
      return { ...prev, fields: nextFields };
    });
  };

  const handleFieldFontSizeChange = (index: number, delta: number) => {
    setDesign((prev) => {
      const nextFields = [...prev.fields];
      const current = nextFields[index].fontSize;
      const isLargeField =
        nextFields[index].field === 'barcode' || nextFields[index].field === 'bookingNo';
      const maxBound = isLargeField ? 28 : 18;
      const clamped = Math.min(maxBound, Math.max(6, Math.round((current + delta) * 2) / 2));
      nextFields[index] = { ...nextFields[index], fontSize: clamped };
      return { ...prev, fields: nextFields };
    });
  };

  const handleFieldStyleToggle = (index: number, style: 'bold' | 'italic' | 'underline') => {
    setDesign((prev) => {
      const nextFields = [...prev.fields];
      if (style === 'bold') {
        nextFields[index] = { ...nextFields[index], isBold: !nextFields[index].isBold };
      } else if (style === 'italic') {
        nextFields[index] = { ...nextFields[index], isItalic: !nextFields[index].isItalic };
      } else if (style === 'underline') {
        nextFields[index] = { ...nextFields[index], isUnderline: !nextFields[index].isUnderline };
      }
      return { ...prev, fields: nextFields };
    });
  };

  const handlePaddingChange = (side: 'top' | 'right' | 'bottom' | 'left', delta: number) => {
    setDesign((prev) => {
      const current = prev.containerPaddingMm?.[side] ?? 2.5;
      const clamped = Math.min(4.0, Math.max(1.5, Math.round((current + delta) * 10) / 10));
      return {
        ...prev,
        containerPaddingMm: {
          ...(prev.containerPaddingMm || REFERENCE_TAG_DESIGN.containerPaddingMm),
          [side]: clamped,
        },
      };
    });
  };

  const handleBorderStyleChange = (style: 'dashed' | 'solid' | 'none') => {
    setDesign((prev) => ({
      ...prev,
      borderStyle: style,
    }));
  };

  const handleSave = async () => {
    if (!isOwner) {
      setErrorMessage('Access denied: Only Store Owners can save tag design settings.');
      return;
    }

    setIsSaving(true);
    setSuccessMessage(null);
    setErrorMessage(null);

    try {
      const res = await TagDesignApi.saveDesign(design);
      if (res.data) {
        setDesign(res.data);
        setInitialDesignJson(JSON.stringify(res.data));
      }
      setSuccessMessage(
        'Design Tags configuration saved successfully! Active for all orders in your store.',
      );
      setTimeout(() => setSuccessMessage(null), 5000);
    } catch (err) {
      setErrorMessage(friendlyErrorMessage(err));
    } finally {
      setIsSaving(false);
    }
  };

  const handleReset = async () => {
    if (!isOwner) {
      setErrorMessage('Access denied: Only Store Owners can reset tag design settings.');
      return;
    }

    const confirmed = window.confirm(
      'Reset tag layout back to canonical reference default design (1.5 × 1.5 in)?',
    );
    if (!confirmed) return;

    setIsSaving(true);
    setSuccessMessage(null);
    setErrorMessage(null);

    try {
      const res = await TagDesignApi.resetDesign();
      if (res.data) {
        setDesign(res.data);
        setInitialDesignJson(JSON.stringify(res.data));
      } else {
        setDesign(GROWFAST_REFERENCE_TAG_DESIGN);
        setInitialDesignJson(JSON.stringify(GROWFAST_REFERENCE_TAG_DESIGN));
      }
      setSuccessMessage('Tag layout reset to canonical reference default.');
      setTimeout(() => setSuccessMessage(null), 5000);
    } catch (err) {
      setErrorMessage(friendlyErrorMessage(err));
    } finally {
      setIsSaving(false);
    }
  };

  const handleDownloadFont = async () => {
    if (!isOwner) {
      setErrorMessage('Access denied: Only Store Owners can download thermal printer font assets.');
      return;
    }

    setIsDownloadingFont(true);
    setErrorMessage(null);
    try {
      await TagDesignApi.downloadFont();
      setSuccessMessage('Font C39HrP36DmT.ttf downloaded successfully.');
      setTimeout(() => setSuccessMessage(null), 4000);
    } catch (err) {
      setErrorMessage(friendlyErrorMessage(err));
    } finally {
      setIsDownloadingFont(false);
    }
  };

  const handleOpenHistory = async () => {
    setShowHistoryModal(true);
    setIsLoadingHistory(true);
    try {
      const history = await TagDesignApi.getHistory();
      setAuditList(history.data || design.auditHistory || []);
    } catch {
      setAuditList(design.auditHistory || []);
    } finally {
      setIsLoadingHistory(false);
    }
  };

  if (!isOwner) {
    return (
      <div className="min-h-screen bg-[var(--bg-app)] text-[var(--text-primary)] flex items-center justify-center p-4">
        <Card className="max-w-md w-full p-6 text-center rounded-2xl border border-[var(--border)] bg-[var(--bg-surface)] shadow-[var(--shadow-neu-card)]">
          <div className="w-12 h-12 rounded-full bg-red-100 text-red-600 dark:bg-red-950 dark:text-red-400 flex items-center justify-center mx-auto mb-4 shadow-sm">
            <ShieldAlert size={24} />
          </div>
          <h1 className="text-lg font-bold text-[var(--text-primary)] mb-2">
            Owner Access Required
          </h1>
          <p className="text-sm text-[var(--text-secondary)] mb-6">
            Only authenticated Store Owners have permission to view, customize, or save Design Tags
            and font settings.
          </p>
          <Button variant="primary" onClick={() => navigate('/')} className="w-full rounded-full">
            Return to Dashboard
          </Button>
        </Card>
      </div>
    );
  }

  if (isLoading) {
    return <LoadingState message="Loading Design Tags..." fullPage />;
  }

  return (
    <div className="min-h-screen bg-[var(--bg-app)] text-[var(--text-primary)] p-3 sm:p-6 lg:p-8">
      {/* ─── Top Header Navigation ──────────────────────────────────── */}
      <div className="no-print max-w-7xl mx-auto mb-6">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-[var(--border)]">
          <div className="flex items-center gap-3">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <Sliders size={20} className="text-blue-600 dark:text-blue-400" />
                <h1 className="text-xl sm:text-2xl font-black text-[var(--text-primary)] tracking-tight">
                  Design Tags
                </h1>
                <span className="text-xs font-bold px-3 py-0.5 rounded-full bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300 border border-blue-200 dark:border-blue-800 shadow-xs">
                  {design.width || '1.5 in'} × {design.height || '1.5 in'}
                </span>
                {isDirty ? (
                  <span
                    id="unsaved-changes-badge"
                    className="text-xs font-bold px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-900 dark:bg-amber-950/80 dark:text-amber-200 border border-amber-300 dark:border-amber-700 flex items-center gap-1 shadow-xs"
                  >
                    <span className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse" />
                    Unsaved Changes
                  </span>
                ) : (
                  <span
                    id="saved-config-badge"
                    className="text-xs font-bold px-2.5 py-0.5 rounded-full bg-green-100 text-green-900 dark:bg-green-950/80 dark:text-green-200 border border-green-300 dark:border-green-700 flex items-center gap-1 shadow-xs"
                  >
                    <CheckCircle2 size={12} className="text-green-600 dark:text-green-400" />
                    Saved
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[var(--text-secondary)] mt-1">
                <span>Configure layout & typography for physical cloth tags</span>
                {design.lastUpdatedAt && (
                  <span className="flex items-center gap-1 text-[11px] font-mono text-[var(--text-secondary)]">
                    <Clock size={12} />
                    Last saved: {new Date(design.lastUpdatedAt).toLocaleDateString()} at{' '}
                    {new Date(design.lastUpdatedAt).toLocaleTimeString([], {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </span>
                )}
                {design.lastUpdatedBy?.name && (
                  <span className="flex items-center gap-1 text-[11px] font-medium text-[var(--text-secondary)]">
                    <User size={12} />
                    by {design.lastUpdatedBy.name} (Owner)
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              id="tag-design-history-btn"
              variant="outline"
              size="sm"
              onClick={handleOpenHistory}
              style={{ minHeight: '44px' }}
              className="min-h-[44px] text-xs font-semibold px-3.5 rounded-full shadow-[var(--shadow-neu-card-sm)] border border-[var(--border)]"
              icon={<History size={16} />}
              aria-label="View design change history"
            >
              History
            </Button>
            <Button
              id="download-font-btn"
              variant="outline"
              size="sm"
              onClick={handleDownloadFont}
              disabled={isDownloadingFont}
              style={{ minHeight: '44px' }}
              className="min-h-[44px] text-xs font-semibold px-3.5 rounded-full shadow-[var(--shadow-neu-card-sm)] border border-[var(--border)]"
              icon={<Download size={16} />}
              aria-label="Download Font"
            >
              {isDownloadingFont ? 'Downloading...' : 'Download Font'}
            </Button>
            <Button
              id="reset-tag-design-btn"
              variant="outline"
              size="sm"
              onClick={handleReset}
              disabled={isSaving}
              style={{ minHeight: '44px' }}
              className="min-h-[44px] text-xs font-semibold px-3.5 rounded-full shadow-[var(--shadow-neu-card-sm)] border border-[var(--border)]"
              icon={<RotateCcw size={16} />}
            >
              Reset Default
            </Button>
            <Button
              id="save-tag-design-btn"
              variant="primary"
              size="sm"
              onClick={handleSave}
              disabled={isSaving}
              style={{ minHeight: '44px' }}
              className="min-h-[44px] text-xs font-bold px-5 rounded-full shadow-[var(--shadow-neu-card-sm)] bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white"
              icon={<Save size={16} />}
            >
              {isSaving ? 'Saving...' : 'Save Design'}
            </Button>
          </div>
        </div>

        {/* ─── Feedback Alerts ────────────────────────────────────────── */}
        {successMessage && (
          <div
            id="designer-success-alert"
            className="mt-4 p-3 bg-green-50 dark:bg-green-950/60 border border-green-200 dark:border-green-800 text-green-800 dark:text-green-200 rounded-xl text-xs font-medium flex items-center gap-2 shadow-sm"
          >
            <CheckCircle2 size={16} className="text-green-600 dark:text-green-400 shrink-0" />
            <span>{successMessage}</span>
          </div>
        )}

        {errorMessage && (
          <div
            id="designer-error-alert"
            className="mt-4 p-3 bg-red-50 dark:bg-red-950/60 border border-red-200 dark:border-red-800 text-red-800 dark:text-red-200 rounded-xl text-xs font-medium flex items-center gap-2 shadow-sm"
          >
            <AlertCircle size={16} className="text-red-600 dark:text-red-400 shrink-0" />
            <span>{errorMessage}</span>
          </div>
        )}
      </div>

      {/* ─── Main Content Grid: Left Controls, Right Preview ──────────── */}
      <div className="no-print max-w-7xl mx-auto grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* ─── Left Column: Controls (lg:col-span-7) ───────────────────── */}
        <div className="lg:col-span-7 space-y-6">
          {/* Card 1: General Tag Settings (Reference Image Section A) */}
          <Card className="p-4 sm:p-5 rounded-2xl border border-[var(--border)] bg-[var(--bg-surface)] shadow-[var(--shadow-neu-card)]">
            <div className="pb-3 mb-4 border-b border-[var(--border)] flex items-center justify-between">
              <h2 className="text-base font-bold text-[var(--text-primary)] flex items-center gap-2">
                <Maximize2 size={18} className="text-blue-600 dark:text-blue-400" />
                General Tag Settings
              </h2>
              <span className="text-xs text-[var(--text-secondary)] font-medium">
                Physical Geometry
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4">
              {/* Width Selector */}
              <div>
                <label
                  htmlFor="tag-width-select"
                  className="block text-xs font-bold text-[var(--text-secondary)] mb-1.5"
                >
                  Width
                </label>
                <select
                  id="tag-width-select"
                  value={design.width || '1.5 in'}
                  onChange={(e) => handleWidthChange(e.target.value)}
                  className="w-full min-h-[44px] px-3 py-2 text-xs rounded-xl border border-[var(--border)] bg-[var(--bg-surface-inset)] shadow-[var(--shadow-neu-inset)] text-[var(--text-primary)] focus:ring-2 focus:ring-blue-500 font-medium"
                >
                  {SUPPORTED_TAG_DIMENSIONS.map((dim) => (
                    <option key={dim} value={dim}>
                      {dim}
                    </option>
                  ))}
                </select>
              </div>

              {/* Height Selector */}
              <div>
                <label
                  htmlFor="tag-height-select"
                  className="block text-xs font-bold text-[var(--text-secondary)] mb-1.5"
                >
                  Height
                </label>
                <select
                  id="tag-height-select"
                  value={design.height || '1.5 in'}
                  onChange={(e) => handleHeightChange(e.target.value)}
                  className="w-full min-h-[44px] px-3 py-2 text-xs rounded-xl border border-[var(--border)] bg-[var(--bg-surface-inset)] shadow-[var(--shadow-neu-inset)] text-[var(--text-primary)] focus:ring-2 focus:ring-blue-500 font-medium"
                >
                  {SUPPORTED_TAG_DIMENSIONS.map((dim) => (
                    <option key={dim} value={dim}>
                      {dim}
                    </option>
                  ))}
                </select>
              </div>

              {/* Printer Selector */}
              <div>
                <label
                  htmlFor="tag-printer-select"
                  className="block text-xs font-bold text-[var(--text-secondary)] mb-1.5"
                >
                  Printer
                </label>
                <select
                  id="tag-printer-select"
                  value={design.printer || 'TSC TE244'}
                  onChange={(e) => handlePrinterChange(e.target.value)}
                  className="w-full min-h-[44px] px-3 py-2 text-xs rounded-xl border border-[var(--border)] bg-[var(--bg-surface-inset)] shadow-[var(--shadow-neu-inset)] text-[var(--text-primary)] focus:ring-2 focus:ring-blue-500 font-medium"
                >
                  {SUPPORTED_TAG_PRINTERS.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>
              </div>

              {/* Align Selector */}
              <div>
                <label
                  htmlFor="tag-overall-align-select"
                  className="block text-xs font-bold text-[var(--text-secondary)] mb-1.5"
                >
                  Align
                </label>
                <select
                  id="tag-overall-align-select"
                  value={design.align || 'center'}
                  onChange={(e) => handleOverallAlignChange(e.target.value as TagTextAlign)}
                  className="w-full min-h-[44px] px-3 py-2 text-xs rounded-xl border border-[var(--border)] bg-[var(--bg-surface-inset)] shadow-[var(--shadow-neu-inset)] text-[var(--text-primary)] focus:ring-2 focus:ring-blue-500 font-medium"
                >
                  <option value="center">Center</option>
                  <option value="left">Left</option>
                  <option value="right">Right</option>
                </select>
              </div>

              {/* Wet Strength Paper Checkbox */}
              <div className="sm:col-span-2 flex items-center pt-2 sm:pt-6">
                <label className="flex items-center gap-2.5 cursor-pointer min-h-[44px] px-3.5 py-2.5 rounded-xl border border-[var(--border)] bg-[var(--bg-surface-inset)] shadow-[var(--shadow-neu-inset)] hover:border-blue-400 w-full transition-colors">
                  <input
                    type="checkbox"
                    id="wet-strength-paper-checkbox"
                    checked={Boolean(design.wetStrengthPaper)}
                    onChange={(e) => handleWetStrengthToggle(e.target.checked)}
                    className="w-4 h-4 rounded text-blue-600 border-gray-300 focus:ring-blue-500 cursor-pointer"
                  />
                  <div className="flex flex-col">
                    <span className="text-xs font-bold text-[var(--text-primary)]">
                      Wet Strength Paper
                    </span>
                    <span className="text-[11px] text-[var(--text-secondary)]">
                      Optimizes thermal heat settings for non-tear washable cloth tags
                    </span>
                  </div>
                </label>
              </div>

              {/* TSC TE244 Hardware & Label Calibration Settings */}
              <div className="sm:col-span-2 md:col-span-3 pt-3 border-t border-[var(--border)]">
                <div className="text-xs font-bold text-[var(--text-primary)] mb-2">
                  TSC TE244 Thermal Hardware Settings
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                  <div>
                    <label
                      htmlFor="tag-gap-mm-input"
                      className="block text-[11px] font-semibold text-[var(--text-secondary)] mb-1"
                    >
                      Gap (mm)
                    </label>
                    <input
                      id="tag-gap-mm-input"
                      type="number"
                      min={0}
                      max={15}
                      step={0.5}
                      value={activePrinterSettings.gapMm}
                      onChange={(e) => updatePrinterSetting('gapMm', Number(e.target.value))}
                      className="w-full min-h-[44px] px-2.5 py-1.5 text-xs rounded-xl border border-[var(--border)] bg-[var(--bg-surface-inset)] text-[var(--text-primary)]"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="tag-darkness-input"
                      className="block text-[11px] font-semibold text-[var(--text-secondary)] mb-1"
                    >
                      Darkness (1-15)
                    </label>
                    <input
                      id="tag-darkness-input"
                      type="number"
                      min={1}
                      max={15}
                      value={activePrinterSettings.darkness}
                      onChange={(e) =>
                        updatePrinterSetting('darkness', Number(e.target.value) || 10)
                      }
                      className="w-full min-h-[44px] px-2.5 py-1.5 text-xs rounded-xl border border-[var(--border)] bg-[var(--bg-surface-inset)] text-[var(--text-primary)]"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="tag-speed-input"
                      className="block text-[11px] font-semibold text-[var(--text-secondary)] mb-1"
                    >
                      Speed (1-6 ips)
                    </label>
                    <input
                      id="tag-speed-input"
                      type="number"
                      min={1}
                      max={6}
                      value={activePrinterSettings.speed}
                      onChange={(e) => updatePrinterSetting('speed', Number(e.target.value) || 4)}
                      className="w-full min-h-[44px] px-2.5 py-1.5 text-xs rounded-xl border border-[var(--border)] bg-[var(--bg-surface-inset)] text-[var(--text-primary)]"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="tag-orientation-select"
                      className="block text-[11px] font-semibold text-[var(--text-secondary)] mb-1"
                    >
                      Orientation
                    </label>
                    <select
                      id="tag-orientation-select"
                      value={activePrinterSettings.orientation}
                      onChange={(e) =>
                        updatePrinterSetting('orientation', e.target.value as TagPrintOrientation)
                      }
                      className="w-full min-h-[44px] px-2.5 py-1.5 text-xs rounded-xl border border-[var(--border)] bg-[var(--bg-surface-inset)] text-[var(--text-primary)]"
                    >
                      <option value="0">0° Standard</option>
                      <option value="180">180° Flipped</option>
                    </select>
                  </div>
                  <div>
                    <label
                      htmlFor="tag-copies-input"
                      className="block text-[11px] font-semibold text-[var(--text-secondary)] mb-1"
                    >
                      Default Copies
                    </label>
                    <input
                      id="tag-copies-input"
                      type="number"
                      min={1}
                      max={10}
                      value={activePrinterSettings.copies}
                      onChange={(e) => updatePrinterSetting('copies', Number(e.target.value) || 1)}
                      className="w-full min-h-[44px] px-2.5 py-1.5 text-xs rounded-xl border border-[var(--border)] bg-[var(--bg-surface-inset)] text-[var(--text-primary)]"
                    />
                  </div>
                </div>
              </div>

              {/* Shop Name Configuration */}
              <div className="sm:col-span-2 md:col-span-3 pt-3 border-t border-[var(--border)]">
                <label
                  htmlFor="tag-shop-name-input"
                  className="block text-xs font-bold text-[var(--text-secondary)] mb-1.5"
                >
                  Shop Name (Displayed on Line 1)
                </label>
                <input
                  type="text"
                  id="tag-shop-name-input"
                  maxLength={50}
                  value={design.shopName ?? 'Super Laundry'}
                  onChange={(e) => handleShopNameChange(e.target.value)}
                  placeholder="e.g. Super Laundry"
                  className="w-full min-h-[44px] px-3.5 py-2 text-xs font-bold rounded-xl border border-[var(--border)] bg-[var(--bg-surface-inset)] shadow-[var(--shadow-neu-inset)] text-[var(--text-primary)] focus:ring-2 focus:ring-blue-500 font-sans"
                />
                <span className="text-[11px] text-[var(--text-secondary)] mt-1 block">
                  Configured shop name displayed at the top of every garment tag (no branch or
                  address appended). Maximum 50 characters.
                </span>
              </div>
            </div>
          </Card>

          {/* Service Shortcuts Configuration Card */}
          <Card className="p-4 sm:p-5 rounded-2xl border border-[var(--border)] bg-[var(--bg-surface)] shadow-[var(--shadow-neu-card)]">
            <div className="pb-3 mb-4 border-b border-[var(--border)] flex items-center justify-between">
              <div>
                <h2 className="text-base font-bold text-[var(--text-primary)] flex items-center gap-2">
                  <TagIcon size={18} className="text-blue-600 dark:text-blue-400" />
                  Service Shortcuts Configuration
                </h2>
                <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                  Owner-configured service shortcut codes displayed on Line 4 of each garment tag
                  (1–6 characters).
                </p>
              </div>
            </div>

            {hasDuplicateShortcuts && (
              <div
                id="duplicate-shortcuts-warning"
                className="mb-4 p-2.5 bg-amber-50 dark:bg-amber-950/60 border border-amber-300 dark:border-amber-700 text-amber-800 dark:text-amber-200 rounded-xl text-xs flex items-center gap-2"
              >
                <AlertCircle size={14} className="shrink-0 text-amber-600 dark:text-amber-400" />
                <span>
                  Warning: Multiple services share the same shortcut code. Unique shortcuts are
                  recommended for accurate workshop processing.
                </span>
              </div>
            )}

            <div className="space-y-6">
              {/* ── Section A: Per-Piece Services (Owner Editable) ── */}
              <div data-testid="per-piece-services-section">
                <div className="mb-3">
                  <h3 className="text-xs font-extrabold uppercase tracking-wider text-[var(--text-primary)]">
                    PER PIECE SERVICES
                  </h3>
                  <p className="text-[11px] text-[var(--text-secondary)] mt-0.5">
                    Shortcuts used for individual garment tags.
                  </p>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead>
                      <tr className="border-b border-[var(--border)] text-[var(--text-secondary)]">
                        <th className="py-2 px-3 font-bold">Per-Piece Service</th>
                        <th className="py-2 px-3 font-bold">Shortcut Code (1–6 Chars)</th>
                        <th className="py-2 px-3 font-bold text-center">Tag Preview</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border)]">
                      {PER_PIECE_TAG_SERVICES.map((srv) => {
                        const currentCode =
                          design.serviceShortcuts?.[srv.id] ||
                          design.serviceShortcuts?.[srv.name] ||
                          DEFAULT_SERVICE_SHORTCUTS[srv.id] ||
                          DEFAULT_SERVICE_SHORTCUTS[srv.name] ||
                          srv.defaultShortcut;
                        const isDup = duplicateShortcutCodes.has(currentCode.toUpperCase());
                        return (
                          <tr key={srv.id} className="hover:bg-[var(--bg-surface-hover)]">
                            <td className="py-2.5 px-3 font-medium text-[var(--text-primary)]">
                              <div className="font-semibold">{srv.name}</div>
                              <div className="text-[10px] text-[var(--text-secondary)] font-mono">
                                {srv.id}
                              </div>
                            </td>
                            <td className="py-2.5 px-3">
                              <input
                                type="text"
                                id={`shortcut-input-${srv.id}`}
                                value={currentCode}
                                maxLength={6}
                                onChange={(e) =>
                                  handleServiceShortcutChange(srv.id, e.target.value)
                                }
                                aria-label={`Shortcut for ${srv.name}`}
                                className={`w-28 min-h-[44px] px-2.5 py-1 text-xs font-mono font-bold uppercase rounded-lg border bg-[var(--bg-surface-inset)] shadow-[var(--shadow-neu-inset)] text-[var(--text-primary)] focus:ring-2 focus:ring-blue-500 ${
                                  isDup
                                    ? 'border-amber-400 focus:ring-amber-500'
                                    : 'border-[var(--border)]'
                                }`}
                              />
                            </td>
                            <td className="py-2.5 px-3 text-center">
                              <span className="inline-block px-2.5 py-1 font-bold font-mono text-xs rounded bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300 border border-blue-200 dark:border-blue-800">
                                {currentCode || '—'}
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* ── Section B: Per-Weight Services (System-Generated Read-Only) ── */}
              <div
                data-testid="per-weight-services-section"
                className="pt-5 border-t border-[var(--border)]"
              >
                <div className="mb-3">
                  <h3 className="text-xs font-extrabold uppercase tracking-wider text-[var(--text-primary)]">
                    PER WEIGHT SERVICES
                  </h3>
                  <p className="text-[11px] text-[var(--text-secondary)] mt-0.5">
                    System-generated service identifiers for weight-based laundry tags.
                  </p>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead>
                      <tr className="border-b border-[var(--border)] text-[var(--text-secondary)]">
                        <th className="py-2 px-3 font-bold">Per-Weight Service</th>
                        <th className="py-2 px-3 font-bold">Mode</th>
                        <th className="py-2 px-3 font-bold text-center">Canonical Code</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border)]">
                      {PER_WEIGHT_TAG_SERVICES.map((srv) => {
                        const isWeightMode = isWeightBasedOrderItem({ isWeightBased: true });
                        const shortCode = resolvePerWeightServiceCode(srv.name);
                        const canonicalCode = resolveTagServiceCode({
                          serviceType: srv.serviceType,
                          serviceName: srv.name,
                          isWeightBased: isWeightMode,
                        });
                        return (
                          <tr key={srv.id} className="hover:bg-[var(--bg-surface-hover)]">
                            <td className="py-2.5 px-3 font-medium text-[var(--text-primary)]">
                              <div className="font-semibold">{srv.name}</div>
                              <div className="text-[10px] text-[var(--text-secondary)] font-mono">
                                {srv.id} ({shortCode || 'fallback'})
                              </div>
                            </td>
                            <td className="py-2.5 px-3">
                              <span className="inline-block px-2 py-0.5 text-[10px] font-semibold rounded-full bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300 border border-[var(--border)]">
                                System-generated
                              </span>
                            </td>
                            <td className="py-2.5 px-3 text-center">
                              <span
                                data-testid={`per-weight-code-${srv.id}`}
                                className="inline-block px-2.5 py-1 font-bold font-mono text-xs rounded bg-teal-100 text-teal-800 dark:bg-teal-950 dark:text-teal-300 border border-teal-200 dark:border-teal-800"
                              >
                                {canonicalCode}
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                <p className="text-[11px] text-[var(--text-secondary)] mt-2.5">
                  Per-weight codes are read-only and derived canonically from the selected catalog
                  service. Unknown or ineligible per-weight services safely fall back to{' '}
                  <code className="font-mono font-bold">W</code> (never{' '}
                  <code className="font-mono">W-DC</code> or <code className="font-mono">W-ST</code>
                  ).
                </p>
              </div>
            </div>
          </Card>

          {/* Card 2: Tag Field Configuration Table (Reference Image Section B & C) */}
          <Card className="p-4 sm:p-5 rounded-2xl border border-[var(--border)] bg-[var(--bg-surface)] shadow-[var(--shadow-neu-card)]">
            <div className="flex items-center justify-between pb-3 mb-4 border-b border-[var(--border)]">
              <div className="flex items-center gap-2">
                <Layers size={18} className="text-blue-600 dark:text-blue-400" />
                <h2 className="text-base font-bold text-[var(--text-primary)]">
                  Tag Field Configuration
                </h2>
              </div>
              <span className="text-xs text-[var(--text-secondary)] font-medium">
                {design.fields.length} Configurable Fields
              </span>
            </div>

            {/* Field Table Container */}
            <div className="space-y-3" id="tag-fields-table">
              {design.fields.map((fieldCfg, index) => {
                const isFirst = index === 0;
                const isLast = index === design.fields.length - 1;
                const isFixedKey = false;
                const supportsFont =
                  fieldCfg.field !== 'qrcode' &&
                  fieldCfg.field !== 'itemTotal' &&
                  fieldCfg.field !== 'colour';
                const supportsStyle =
                  fieldCfg.field !== 'barcode' &&
                  fieldCfg.field !== 'qrcode' &&
                  fieldCfg.field !== 'colour';

                return (
                  <div
                    key={fieldCfg.field}
                    id={`field-row-${fieldCfg.field}`}
                    className={`p-3.5 rounded-xl border transition-all ${
                      fieldCfg.enabled
                        ? 'bg-[var(--bg-surface)] border-[var(--border)] shadow-[var(--shadow-neu-card-sm)]'
                        : 'bg-[var(--bg-surface-inset)] border-[var(--border)] opacity-60'
                    }`}
                  >
                    {/* Header Row: Reorder, Name, Print Yes/No */}
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        {/* Move Up / Down Steppers */}
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            id={`move-up-btn-${fieldCfg.field}`}
                            onClick={() => handleMoveUp(index)}
                            disabled={isFirst}
                            aria-label={`Move ${fieldCfg.label || fieldCfg.field} up`}
                            className={`p-1.5 rounded-xl border min-h-[44px] min-w-[44px] flex items-center justify-center transition-all cursor-pointer ${
                              isFirst
                                ? 'opacity-30 cursor-not-allowed border-[var(--border)]'
                                : 'bg-[var(--bg-surface)] border-[var(--border)] shadow-[var(--shadow-neu-card-sm)] hover:border-blue-400 text-[var(--text-primary)]'
                            }`}
                          >
                            <ChevronUp size={18} />
                          </button>
                          <button
                            type="button"
                            id={`move-down-btn-${fieldCfg.field}`}
                            onClick={() => handleMoveDown(index)}
                            disabled={isLast}
                            aria-label={`Move ${fieldCfg.label || fieldCfg.field} down`}
                            className={`p-1.5 rounded-xl border min-h-[44px] min-w-[44px] flex items-center justify-center transition-all cursor-pointer ${
                              isLast
                                ? 'opacity-30 cursor-not-allowed border-[var(--border)]'
                                : 'bg-[var(--bg-surface)] border-[var(--border)] shadow-[var(--shadow-neu-card-sm)] hover:border-blue-400 text-[var(--text-primary)]'
                            }`}
                          >
                            <ChevronDown size={18} />
                          </button>
                        </div>

                        <div>
                          <span className="text-xs font-bold text-[var(--text-primary)] block">
                            {fieldCfg.label || fieldCfg.field}
                          </span>
                          <span className="text-[10px] font-mono text-[var(--text-secondary)]">
                            Key: {fieldCfg.field}
                          </span>
                        </div>
                      </div>

                      {/* Print Yes / No Button Toggle */}
                      <button
                        type="button"
                        id={`toggle-field-btn-${fieldCfg.field}`}
                        onClick={() => handleFieldToggle(index)}
                        disabled={isFixedKey}
                        aria-label={`Toggle Print for ${fieldCfg.label || fieldCfg.field}`}
                        className={`flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold rounded-full border min-h-[44px] transition-all cursor-pointer shadow-[var(--shadow-neu-card-sm)] ${
                          isFixedKey
                            ? 'bg-blue-50 text-blue-800 border-blue-200 dark:bg-blue-950 dark:text-blue-300 dark:border-blue-800 opacity-90 cursor-default'
                            : fieldCfg.enabled
                              ? 'bg-emerald-50 text-emerald-800 border-emerald-300 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800'
                              : 'bg-[var(--bg-surface-inset)] text-[var(--text-secondary)] border-[var(--border)]'
                        }`}
                      >
                        {fieldCfg.enabled ? <Eye size={16} /> : <EyeOff size={16} />}
                        <span>Print: {fieldCfg.enabled ? 'Yes' : 'No'}</span>
                      </button>
                    </div>

                    {/* Controls Row: Font, Align, Size, Style (Visible when enabled) */}
                    {fieldCfg.enabled && (
                      <div className="mt-3 pt-3 border-t border-[var(--border)] grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3 text-xs items-center">
                        {/* Font Family Dropdown */}
                        {supportsFont ? (
                          <div>
                            <span className="text-[10px] font-bold text-[var(--text-secondary)] block mb-1">
                              Font:
                            </span>
                            <select
                              id={`font-select-${fieldCfg.field}`}
                              value={fieldCfg.font || 'Arial'}
                              onChange={(e) => handleFieldFontChange(index, e.target.value)}
                              className="w-full min-h-[44px] px-2.5 py-1 text-xs rounded-xl border border-[var(--border)] bg-[var(--bg-surface-inset)] shadow-[var(--shadow-neu-inset)] text-[var(--text-primary)] font-medium"
                            >
                              {SUPPORTED_TAG_FONTS.map((font) => (
                                <option key={font} value={font}>
                                  {font}
                                </option>
                              ))}
                            </select>
                          </div>
                        ) : (
                          <div>
                            <span className="text-[10px] font-bold text-[var(--text-secondary)] block mb-1">
                              Renderer:
                            </span>
                            <span className="inline-block px-2 py-2 text-xs text-[var(--text-secondary)] font-mono">
                              Vector Engine
                            </span>
                          </div>
                        )}

                        {/* Alignment Selector */}
                        <div>
                          <span className="text-[10px] font-bold text-[var(--text-secondary)] block mb-1">
                            Align:
                          </span>
                          <div className="inline-flex p-0.5 rounded-xl bg-[var(--bg-surface-inset)] shadow-[var(--shadow-neu-inset)] border border-[var(--border)] w-full">
                            <button
                              type="button"
                              id={`align-left-btn-${fieldCfg.field}`}
                              onClick={() => handleFieldAlignmentChange(index, 'left')}
                              aria-label="Align left"
                              className={`flex-1 p-2 rounded-lg min-h-[44px] flex items-center justify-center transition-colors cursor-pointer ${
                                fieldCfg.alignment === 'left'
                                  ? 'bg-blue-600 text-white shadow-xs'
                                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                              }`}
                            >
                              <AlignLeft size={16} />
                            </button>
                            <button
                              type="button"
                              id={`align-center-btn-${fieldCfg.field}`}
                              onClick={() => handleFieldAlignmentChange(index, 'center')}
                              aria-label="Align center"
                              className={`flex-1 p-2 rounded-lg min-h-[44px] flex items-center justify-center transition-colors cursor-pointer ${
                                fieldCfg.alignment === 'center'
                                  ? 'bg-blue-600 text-white shadow-xs'
                                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                              }`}
                            >
                              <AlignCenter size={16} />
                            </button>
                            <button
                              type="button"
                              id={`align-right-btn-${fieldCfg.field}`}
                              onClick={() => handleFieldAlignmentChange(index, 'right')}
                              aria-label="Align right"
                              className={`flex-1 p-2 rounded-lg min-h-[44px] flex items-center justify-center transition-colors cursor-pointer ${
                                fieldCfg.alignment === 'right'
                                  ? 'bg-blue-600 text-white shadow-xs'
                                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                              }`}
                            >
                              <AlignRight size={16} />
                            </button>
                          </div>
                        </div>

                        {/* Font Size Stepper */}
                        <div>
                          <span className="text-[10px] font-bold text-[var(--text-secondary)] block mb-1">
                            Size:
                          </span>
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              id={`decrease-fontsize-btn-${fieldCfg.field}`}
                              onClick={() => handleFieldFontSizeChange(index, -1)}
                              disabled={fieldCfg.fontSize <= 6}
                              aria-label="Decrease font size"
                              className="px-2.5 py-1 rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] shadow-[var(--shadow-neu-card-sm)] min-h-[44px] min-w-[44px] flex items-center justify-center font-bold text-sm cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed text-[var(--text-primary)] hover:border-blue-400"
                            >
                              -
                            </button>
                            <span
                              id={`fontsize-display-${fieldCfg.field}`}
                              className="font-mono font-bold text-xs min-w-[36px] text-center text-[var(--text-primary)]"
                            >
                              {fieldCfg.fontSize}px
                            </span>
                            <button
                              type="button"
                              id={`increase-fontsize-btn-${fieldCfg.field}`}
                              onClick={() => handleFieldFontSizeChange(index, 1)}
                              disabled={fieldCfg.fontSize >= 28}
                              aria-label="Increase font size"
                              className="px-2.5 py-1 rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] shadow-[var(--shadow-neu-card-sm)] min-h-[44px] min-w-[44px] flex items-center justify-center font-bold text-sm cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed text-[var(--text-primary)] hover:border-blue-400"
                            >
                              +
                            </button>
                          </div>
                        </div>

                        {/* Style Checkboxes (Bold, Italic, Underline) */}
                        {supportsStyle ? (
                          <div>
                            <span className="text-[10px] font-bold text-[var(--text-secondary)] block mb-1">
                              Style:
                            </span>
                            <div className="flex items-center gap-1.5 p-0.5 rounded-xl bg-[var(--bg-surface-inset)] shadow-[var(--shadow-neu-inset)] border border-[var(--border)]">
                              {/* Bold */}
                              <button
                                type="button"
                                id={`bold-toggle-btn-${fieldCfg.field}`}
                                onClick={() => handleFieldStyleToggle(index, 'bold')}
                                aria-label="Toggle bold"
                                className={`flex-1 py-1 rounded-lg min-h-[44px] font-bold text-xs cursor-pointer transition-colors ${
                                  fieldCfg.isBold !== false
                                    ? 'bg-blue-600 text-white shadow-xs'
                                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                                }`}
                              >
                                B
                              </button>
                              {/* Italic */}
                              <button
                                type="button"
                                id={`italic-toggle-btn-${fieldCfg.field}`}
                                onClick={() => handleFieldStyleToggle(index, 'italic')}
                                aria-label="Toggle italic"
                                className={`flex-1 py-1 rounded-lg min-h-[44px] italic font-serif text-xs cursor-pointer transition-colors ${
                                  fieldCfg.isItalic
                                    ? 'bg-blue-600 text-white shadow-xs'
                                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                                }`}
                              >
                                I
                              </button>
                              {/* Underline */}
                              <button
                                type="button"
                                id={`underline-toggle-btn-${fieldCfg.field}`}
                                onClick={() => handleFieldStyleToggle(index, 'underline')}
                                aria-label="Toggle underline"
                                className={`flex-1 py-1 rounded-lg min-h-[44px] underline text-xs cursor-pointer transition-colors ${
                                  fieldCfg.isUnderline
                                    ? 'bg-blue-600 text-white shadow-xs'
                                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                                }`}
                              >
                                U
                              </button>
                            </div>
                          </div>
                        ) : (
                          <div>
                            <span className="text-[10px] font-bold text-[var(--text-secondary)] block mb-1">
                              Style:
                            </span>
                            <span className="text-[11px] text-[var(--text-secondary)]">
                              Auto-Formatted
                            </span>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Section D: Additional Reference Option (Bottom Checkbox & Input) */}
            <div className="mt-5 pt-4 border-t border-[var(--border)] bg-[var(--bg-surface-inset)] shadow-[var(--shadow-neu-inset)] p-3.5 rounded-xl border border-[var(--border)]">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <label className="flex items-start gap-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    id="workshop-prepone-checkbox"
                    checked={Boolean(design.preponeWorkshopDueDate)}
                    onChange={(e) => handleWorkshopPreponeToggle(e.target.checked)}
                    className="w-4 h-4 mt-0.5 rounded text-blue-600 border-gray-300 focus:ring-blue-500 cursor-pointer"
                  />
                  <div className="flex flex-col">
                    <span className="text-xs font-bold text-[var(--text-primary)]">
                      Select to bring forward/Prepone Due Date for Workshop tags only.
                    </span>
                    <span className="text-[11px] text-[var(--text-secondary)]">
                      Shifts the printed due date forward for factory/workshop processing without
                      altering stored customer order dates.
                    </span>
                  </div>
                </label>

                <div className="flex items-center gap-2 pl-6 sm:pl-0">
                  <span className="text-xs text-[var(--text-secondary)] font-medium whitespace-nowrap">
                    Prepone by:
                  </span>
                  <input
                    type="number"
                    id="workshop-prepone-days-input"
                    min={0}
                    max={14}
                    value={design.workshopPreponeDays ?? 1}
                    onChange={(e) => handleWorkshopDaysChange(parseInt(e.target.value, 10))}
                    disabled={!design.preponeWorkshopDueDate}
                    className="w-16 min-h-[44px] px-2.5 py-1 text-xs font-bold text-center rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] shadow-[var(--shadow-neu-inset)] text-[var(--text-primary)] disabled:opacity-40"
                  />
                  <span className="text-xs text-[var(--text-secondary)]">day(s)</span>
                </div>
              </div>
            </div>
          </Card>

          {/* Card 3: Boundary Inset Padding & Perimeter Guide */}
          <Card className="p-4 sm:p-5 rounded-2xl border border-[var(--border)] bg-[var(--bg-surface)] shadow-[var(--shadow-neu-card)]">
            <div className="flex items-center justify-between pb-3 mb-4 border-b border-[var(--border)]">
              <h2 className="text-base font-bold text-[var(--text-primary)] flex items-center gap-2">
                <Maximize2 size={18} className="text-blue-600 dark:text-blue-400" />
                Tag Padding & Boundary Guideline
              </h2>
              <span className="text-xs text-[var(--text-secondary)] font-medium">
                Physical Edge Margins
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-4">
              {(['top', 'right', 'bottom', 'left'] as const).map((side) => {
                const padVal = design.containerPaddingMm?.[side] ?? 2.5;
                return (
                  <div
                    key={side}
                    className="p-2.5 rounded-xl border border-[var(--border)] bg-[var(--bg-surface)] shadow-[var(--shadow-neu-card-sm)] flex flex-col items-center"
                  >
                    <span className="text-[10px] font-bold text-[var(--text-secondary)] uppercase">
                      {side}
                    </span>
                    <span
                      id={`padding-display-${side}`}
                      className="text-sm font-black text-[var(--text-primary)] my-1 font-mono"
                    >
                      {padVal} mm
                    </span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        id={`decrease-padding-btn-${side}`}
                        onClick={() => handlePaddingChange(side, -0.5)}
                        disabled={padVal <= 1.5}
                        aria-label={`Decrease ${side} padding`}
                        className="px-2 py-1 rounded-xl border border-[var(--border)] bg-[var(--bg-surface-inset)] shadow-[var(--shadow-neu-inset)] min-h-[44px] min-w-[44px] flex items-center justify-center font-bold text-xs disabled:opacity-30 cursor-pointer text-[var(--text-primary)] hover:border-blue-400"
                      >
                        -
                      </button>
                      <button
                        type="button"
                        id={`increase-padding-btn-${side}`}
                        onClick={() => handlePaddingChange(side, 0.5)}
                        disabled={padVal >= 4.0}
                        aria-label={`Increase ${side} padding`}
                        className="px-2 py-1 rounded-xl border border-[var(--border)] bg-[var(--bg-surface-inset)] shadow-[var(--shadow-neu-inset)] min-h-[44px] min-w-[44px] flex items-center justify-center font-bold text-xs disabled:opacity-30 cursor-pointer text-[var(--text-primary)] hover:border-blue-400"
                      >
                        +
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            <div>
              <span className="text-xs font-bold text-[var(--text-secondary)] block mb-2">
                Perimeter Guide Line:
              </span>
              <div className="inline-flex p-1 rounded-xl bg-[var(--bg-surface-inset)] shadow-[var(--shadow-neu-inset)] border border-[var(--border)]">
                {(['dashed', 'solid', 'none'] as const).map((style) => (
                  <button
                    key={style}
                    type="button"
                    id={`border-style-btn-${style}`}
                    onClick={() => handleBorderStyleChange(style)}
                    className={`px-4 py-2 text-xs font-semibold rounded-lg min-h-[44px] flex items-center gap-1.5 transition-colors cursor-pointer ${
                      design.borderStyle === style
                        ? 'bg-blue-600 text-white shadow-xs'
                        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <span className="capitalize">{style}</span>
                  </button>
                ))}
              </div>
            </div>
          </Card>
        </div>

        {/* ─── Right Column: Live Tag Preview (lg:col-span-5) ───────────── */}
        <div className="lg:col-span-5 space-y-4 lg:sticky lg:top-6">
          <Card className="p-4 sm:p-5 rounded-2xl border border-[var(--border)] bg-[var(--bg-surface)] shadow-[var(--shadow-neu-card)]">
            <div className="flex items-center justify-between pb-3 mb-4 border-b border-[var(--border)]">
              <div className="flex items-center gap-2">
                <Printer size={18} className="text-blue-600 dark:text-blue-400" />
                <h2 className="text-base font-bold text-[var(--text-primary)]">Live Tag Preview</h2>
              </div>
              <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 shadow-xs">
                Live Rendering
              </span>
            </div>

            {/* Preset Selector */}
            <div className="mb-4">
              <label
                htmlFor="preview-sample-select"
                className="block text-xs font-bold text-[var(--text-secondary)] mb-1"
              >
                Sample Data Scenario:
              </label>
              <select
                id="preview-sample-select"
                value={sampleIndex}
                onChange={(e) => setSampleIndex(Number(e.target.value))}
                className="w-full min-h-[44px] px-3 py-2 text-xs rounded-xl border border-[var(--border)] bg-[var(--bg-surface-inset)] shadow-[var(--shadow-neu-inset)] text-[var(--text-primary)] font-medium"
              >
                {SAMPLE_PRESETS.map((preset, idx) => (
                  <option key={preset.label} value={idx}>
                    {preset.label}
                  </option>
                ))}
              </select>
            </div>

            {/* Physical Tag Visual Sandbox */}
            <div className="bg-[var(--bg-surface-inset)] rounded-2xl p-6 flex flex-col items-center justify-center border border-dashed border-[var(--border)] shadow-[var(--shadow-neu-inset)] min-h-[260px] relative overflow-hidden">
              {/* Sample Data Watermark Notice */}
              <div className="absolute top-2 left-2 right-2 flex items-center justify-center gap-1.5 text-[10px] font-bold text-amber-800 dark:text-amber-300 bg-amber-50/90 dark:bg-amber-950/60 border border-amber-200 dark:border-amber-800/60 rounded-lg px-2 py-0.5 uppercase tracking-wider">
                <Info size={11} />
                <span>Preview Sample Data • Not real customer data</span>
              </div>

              {/* The Rendered Tag */}
              <div className="mt-5 p-2 bg-white shadow-xl rounded-sm">
                <PhysicalTag data={activeSample} design={design} />
              </div>

              {/* Tag Spec Badge */}
              <div className="mt-4 flex flex-wrap items-center justify-center gap-2 text-[11px] text-[var(--text-secondary)]">
                <span className="font-mono bg-[var(--bg-surface)] px-2.5 py-0.5 rounded-full border border-[var(--border)] shadow-xs">
                  Size: {design.width || '1.5 in'} × {design.height || '1.5 in'}
                </span>
                <span className="font-mono bg-[var(--bg-surface)] px-2.5 py-0.5 rounded-full border border-[var(--border)] shadow-xs">
                  Printer: {design.printer || 'TSC TE244'}
                </span>
                {design.preponeWorkshopDueDate && activeSample.isWorkshop && (
                  <span className="font-bold text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-950/80 px-2.5 py-0.5 rounded-full border border-blue-200 dark:border-blue-800 shadow-xs">
                    Workshop Preponed: -{design.workshopPreponeDays || 1} day(s)
                  </span>
                )}
              </div>
            </div>

            {/* Test Print Action */}
            <div className="mt-4 pt-3 border-t border-[var(--border)] space-y-2">
              {unresolvedJobs.length > 0 && (
                <div
                  role="alert"
                  data-testid="designer-uncertain-hold"
                  className="p-2.5 rounded-xl border border-amber-300 bg-amber-50 dark:bg-amber-950/50 text-amber-900 dark:text-amber-100 text-[11px] flex flex-wrap items-center justify-between gap-2"
                >
                  <span>
                    Uncertain submission hold active (Job{' '}
                    <code>{unresolvedJobs[unresolvedJobs.length - 1].jobId}</code>). Check Windows
                    queue and labels before clearing.
                  </span>
                  <button
                    type="button"
                    onClick={() => reconcileUnresolvedPrintJobs()}
                    className="font-bold underline cursor-pointer px-2 py-1"
                  >
                    Clear Hold
                  </button>
                </div>
              )}
              <Button
                id="designer-test-sample-print-btn"
                variant="outline"
                disabled={isSamplePrinting || submissionLocked || unresolvedJobs.length > 0}
                className="w-full min-h-[44px] text-xs font-semibold rounded-full shadow-[var(--shadow-neu-card-sm)] border border-[var(--border)]"
                icon={<Printer size={16} />}
                onClick={handleTestSamplePrint}
              >
                {isSamplePrinting || submissionLocked
                  ? 'Submitting Sample...'
                  : 'Test Print Sample Tag'}
              </Button>
            </div>
          </Card>
        </div>
      </div>

      {/* ─── Change History Audit Modal (Section 5) ───────────────────── */}
      {showHistoryModal && (
        <Modal
          open={showHistoryModal}
          onClose={() => setShowHistoryModal(false)}
          title="Tag Design Change History (Audit Log)"
          width="640px"
        >
          <div className="p-1 space-y-4">
            <p className="text-xs text-gray-600 dark:text-slate-400">
              Immutable audit record of all tag design modifications for this store. Accessible
              exclusively by Store Owners.
            </p>

            {isLoadingHistory ? (
              <div className="py-8 text-center text-xs text-gray-500">Loading audit history...</div>
            ) : auditList.length === 0 ? (
              <div className="py-8 text-center text-xs text-gray-500">
                No past design modifications recorded. You are currently on baseline version 1.
              </div>
            ) : (
              <div className="space-y-3 max-h-[400px] overflow-y-auto pr-1">
                {auditList.map((entry, idx) => (
                  <div
                    key={`${entry.version}-${idx}`}
                    className="p-3.5 rounded-lg border border-gray-200 dark:border-slate-800 bg-gray-50/50 dark:bg-slate-900/50 text-xs space-y-1.5"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-gray-900 dark:text-slate-100 flex items-center gap-1.5">
                        <span className="px-2 py-0.5 rounded bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300 font-mono text-[10px]">
                          v{entry.version}
                        </span>
                        <span>{entry.updatedByName}</span>
                      </span>
                      <span className="text-[11px] text-gray-500 font-mono">
                        {new Date(entry.updatedAt).toLocaleString()}
                      </span>
                    </div>
                    {entry.updatedByEmail && (
                      <div className="text-[11px] text-gray-500 font-mono">
                        Email: {entry.updatedByEmail}
                      </div>
                    )}
                    <div className="text-gray-700 dark:text-slate-300 bg-white dark:bg-slate-950 p-2 rounded border border-gray-200 dark:border-slate-850">
                      {entry.changesSummary || 'Updated tag layout configuration.'}
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="flex justify-end pt-3 border-t border-gray-200 dark:border-slate-800">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setShowHistoryModal(false)}
                className="min-h-[44px]"
              >
                Close
              </Button>
            </div>
          </div>
        </Modal>
      )}

      {/* ─── Portaled Print Container for Sample Tag Printing ────────── */}
      <TagPrintLayout
        tags={[activeSample]}
        design={design}
        copies={activePrinterSettings.copies}
        portalToBody={true}
      />
    </div>
  );
};

export default TagDesignerPage;
