import React, { useState, useMemo, useRef, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { Shirt, Plus, ChevronDown, Star } from 'lucide-react';
import {
  GarmentCategory,
  Role,
  filterServicesForCategory,
  resolveCatalogSelectionOnCategoryChange,
  resolveCatalogSelectionOnServiceChange,
  resolveCatalogSelectionOnServiceSelect,
  isCategoryAllowedInWorkflow,
  isServiceAllowedInWorkflow,
  isDryCleanService,
  isStarchingService,
} from '@growfast/shared-types';
import type { OrderWorkflowType } from '@growfast/shared-types';
import { useAuth } from '../contexts/AuthContext';
import {
  CatalogNavFilter,
  DEFAULT_CATEGORIES,
  DEFAULT_CATEGORY_LABELS,
  CATEGORY_FREQUENTLY_USED,
  CATALOG_SORT_OPTIONS,
  sortCatalogGarments,
} from './CatalogNavFilter';
import { renderStitchGarmentIcon } from './GarmentIcon';

const GARMENT_SUBTITLES: Record<string, string> = {
  Achkan: 'Traditional Wear',
  Capri: 'Casual Wear',
  Coat: 'Formal Blazer',
  Dhoti: 'Silk / Cotton',
  'Jacket Full Sleeves': 'Outerwear',
  'Jacket Half Sleeves': 'Sleeveless / Vest',
  'Jacket With Hood': 'Winter Parka',
  Jeans: 'Denim Trousers',
  Kurta: 'Standard Ethnic',
  'Kurta (Men)': 'Standard Ethnic',
  'Kurta Heavy': 'Embroidered / Zari',
  'Leather Jacket': 'Special Care DC',
  'Long Coat': 'Overcoat / Trench',
  'Long Pullover': 'Wool Knit',
  pant: 'formal',
  Pants: 'Formal Trousers',
  Pyjama: 'Cotton Lounge',
  'Safari Suit Coat': 'Top Piece',
  'Safari Suit Pant': 'Matching Bottom',
  Sherwani: 'Wedding Heavy',
  Shirt: 'Regular Formal',
  'Shirt Woolen': 'Warm Blend',
  Shorts: 'Bermuda / Sports',
  'Suede Leather Jacket': 'Delicate Finish',
  'Suit (2 Piece)': 'Coat + Trouser',
  'Sweat Pants': 'Fleece Trackpants',
  'Sweat Shirt': 'Casual Fleece',
  'Sweat Shirt With Hood': 'Hooded Fleece',
  'Sweater Full Sleeves Heavy': 'Cable Knit Wool',
  'Sweater Full Heavy': 'Cable Knit Wool',
  'Sweater Full Sleeves Plain': 'Fine Merino / Cashmere',
  'Sweater Full Plain': 'Fine Merino / Cashmere',
  'Swimming Costume': 'Active / Swim',
  'T Shirt': 'Casual Cotton',
  'Track Pant': 'Athletic / Gym',
  'Under Wear': 'Inner Wear',
  Vest: 'Inner / Casual',
  'Waist Coat': 'Formal Layer',
  'Shirt Silk': 'Pure Silk',
  'Sweater Half': 'Knitted Vest',
  'Sweater Half Sleeves Heavy': 'Heavy Knit Vest',
  Saree: 'Traditional Silk / Georgette',
  'Women Dress': 'Evening Wear',
  Blouse: 'Designer / Silk',
  Salwar: 'Cotton / Silk',
  Kameez: 'Ethnic Top',
  Kurti: 'Daily Casual',
  Skirt: 'Flared / Pleated',
  Leggings: 'Stretch Cotton',
  Dupatta: 'Chiffon / Zari',
  Shawl: 'Pashmina / Wool',
  Lehenga: 'Bridal / Heavy',
  Churidar: 'Traditional Bottom',
};

interface ItemSelectorProps {
  garments: any[];
  services: any[];
  prices: any[];
  favorites?: string[];
  onGarmentSelect: (garment: any, serviceId: string, price: number) => void;
  selectedGarmentId?: string;
  onBack?: () => void;
  workflow?: OrderWorkflowType;
  onManageFavorites?: () => void;
}

const CATEGORIES = DEFAULT_CATEGORIES;
const CATEGORY_LABELS = DEFAULT_CATEGORY_LABELS;

export const ItemSelector: React.FC<ItemSelectorProps> = ({
  garments,
  services,
  prices,
  favorites = [],
  onGarmentSelect,
  selectedGarmentId,
  workflow,
  onManageFavorites,
}) => {
  const navigate = useNavigate();
  const { employee } = useAuth();
  const isOwner = employee?.role === Role.OWNER;
  const searchInputRef = useRef<HTMLInputElement>(null);
  const activeServices = useMemo(() => services.filter((s) => s.isActive), [services]);
  const activeGarments = useMemo(() => garments.filter((g) => g.isActive), [garments]);
  const favoriteSet = useMemo(() => new Set(favorites), [favorites]);

  // Fast O(1) price lookup map: `${garmentId}:${serviceId}` -> unitPrice
  const priceMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const p of prices) {
      if (p.garmentCatalogId && p.serviceTypeId) {
        map.set(`${p.garmentCatalogId}:${p.serviceTypeId}`, p.price);
      }
    }
    return map;
  }, [prices]);

  // Allowed categories based on workflow (e.g. Dry Cleaning excludes WEIGHT_BASED)
  const workflowCategories = useMemo(() => {
    return CATEGORIES.filter((c) => !workflow || isCategoryAllowedInWorkflow(c, workflow));
  }, [workflow]);

  const [selectedCategory, setSelectedCategory] = useState<string>(() => {
    return workflowCategories.includes(GarmentCategory.MEN)
      ? GarmentCategory.MEN
      : workflowCategories[0] || CATEGORIES[0];
  });

  // Visible services based on current category and workflow
  const visibleServices = useMemo(() => {
    return filterServicesForCategory(activeServices, selectedCategory, workflow);
  }, [activeServices, selectedCategory, workflow]);

  // Preferred service resolver: ensures workflow opens with primary intuitive service
  const getPreferredServiceId = (serviceList: typeof visibleServices, wf?: OrderWorkflowType) => {
    if (serviceList.length === 0) return '';
    if (wf === 'DRY_CLEANING') {
      const dc = serviceList.find((s) => isDryCleanService(s.name) || s.category === 'DRY_CLEAN');
      if (dc) return dc.id;
      return serviceList[0]?.id || '';
    }
    if (selectedCategory === GarmentCategory.WEIGHT_BASED || selectedCategory === 'WEIGHT_BASED') {
      const preferred = [
        'wash and steam iron',
        'wash + steam iron',
        'standard wash',
        'wash and fold',
        'premium laundry',
      ];
      const laundrySvc = serviceList.find((s) => preferred.includes(s.name.trim().toLowerCase()));
      if (laundrySvc) return laundrySvc.id;
    }
    const preferred = [
      'wash and steam iron',
      'wash + steam iron',
      'standard wash',
      'wash and fold',
      'premium laundry',
    ];
    const laundrySvc = serviceList.find((s) => preferred.includes(s.name.trim().toLowerCase()));
    if (laundrySvc) return laundrySvc.id;
    return serviceList[0]?.id || '';
  };

  const [selectedServiceId, setSelectedServiceId] = useState<string>(
    () => getPreferredServiceId(visibleServices, workflow) || activeServices[0]?.id || '',
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState<string>('name-asc');
  const [activeOnly, setActiveOnly] = useState<boolean>(true);

  // Sync selected category if current category becomes disallowed in workflow
  useEffect(() => {
    if (workflow && !isCategoryAllowedInWorkflow(selectedCategory, workflow)) {
      setSelectedCategory(workflowCategories[0] || GarmentCategory.MEN);
    }
  }, [workflow, selectedCategory, workflowCategories]);

  // Sync selected service if current service becomes disallowed in visibleServices
  useEffect(() => {
    if (visibleServices.length > 0 && !visibleServices.some((s) => s.id === selectedServiceId)) {
      const preferred = getPreferredServiceId(visibleServices, workflow);
      setSelectedServiceId(preferred || visibleServices[0].id);
    }
  }, [visibleServices, selectedServiceId, workflow]);

  // Keep preferred active service selected when loaded initially
  useEffect(() => {
    if (!selectedServiceId && visibleServices.length > 0) {
      const preferred = getPreferredServiceId(visibleServices, workflow);
      setSelectedServiceId(preferred || visibleServices[0].id);
    }
  }, [visibleServices, selectedServiceId, workflow]);

  // Keyboard shortcut: F2 focuses search
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'F2') {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const handleCategorySelect = (category: string) => {
    setSelectedCategory(category);
    const newServiceId = resolveCatalogSelectionOnCategoryChange(
      category,
      selectedServiceId,
      activeServices,
      workflow,
    );
    if (newServiceId !== selectedServiceId) {
      setSelectedServiceId(newServiceId);
    }
  };

  const handleServiceSelect = (serviceId: string) => {
    const result = resolveCatalogSelectionOnServiceSelect(
      serviceId,
      selectedCategory,
      activeServices,
      workflow,
    );
    setSelectedServiceId(result.serviceId);
    if (result.category !== selectedCategory) {
      setSelectedCategory(result.category as string);
    }
  };

  const filteredGarments = useMemo(() => {
    const sourceList = activeOnly ? activeGarments : garments;
    const isDryCleanWeightCategory =
      workflow === 'DRY_CLEANING' &&
      (selectedCategory === 'WEIGHT_BASED' || selectedCategory === GarmentCategory.WEIGHT_BASED);

    // CHANGE 5: In Per Pieces (DRY_CLEANING) workflow under WEIGHT_BASED category, display EXACTLY ONE card
    if (isDryCleanWeightCategory) {
      const existing =
        sourceList.find(
          (g) =>
            (g.category === 'WEIGHT_BASED' || g.category === GarmentCategory.WEIGHT_BASED) &&
            (g.id === 'g-wb-1' || g.name === 'Weight Based'),
        ) ||
        sourceList.find(
          (g) => g.category === 'WEIGHT_BASED' || g.category === GarmentCategory.WEIGHT_BASED,
        );
      const singleItem = {
        id: existing?.id || 'g-wb-1',
        name: 'Weight Based',
        category: 'WEIGHT_BASED',
        section: 'Per Piece Exception',
        isActive: existing ? existing.isActive : true,
      };

      const q = searchQuery.toLowerCase().trim();
      if (
        q &&
        !singleItem.name.toLowerCase().includes(q) &&
        !singleItem.section.toLowerCase().includes(q) &&
        !'weight based'.includes(q)
      ) {
        return [];
      }
      return [singleItem];
    }

    const isFrequentlyUsedCategory =
      selectedCategory === 'FREQUENTLY_USED' || selectedCategory === CATEGORY_FREQUENTLY_USED;

    const list = sourceList.filter((g) => {
      if (isFrequentlyUsedCategory) {
        if (!favoriteSet.has(g.id)) return false;

        // Workflow / service compatibility:
        // 1. If starching service is active, only Men, Women, Kids garments are allowed
        if (isStarchingService(selectedServiceId, activeServices)) {
          const allowedStarching = [
            GarmentCategory.MEN,
            GarmentCategory.WOMEN,
            GarmentCategory.KIDS,
          ].map((c) => String(c).toUpperCase());
          if (!allowedStarching.includes(String(g.category).toUpperCase())) return false;
        }

        // 2. In Per Piece (DRY_CLEANING) mode, weight-based category items are not piece items
        if (
          workflow === 'DRY_CLEANING' &&
          (g.category === 'WEIGHT_BASED' || g.category === GarmentCategory.WEIGHT_BASED)
        ) {
          return false;
        }

        // 3. Must have a price configured for the active service
        const price = priceMap.get(`${g.id}:${selectedServiceId}`);
        if (price === undefined || price === null) {
          return false;
        }
      } else {
        if (g.category !== selectedCategory) return false;
      }

      const matchesSearch =
        !searchQuery ||
        g.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
        (CATEGORY_LABELS[g.category] || g.category)
          .toLowerCase()
          .includes(searchQuery.toLowerCase());
      return matchesSearch;
    });

    return sortCatalogGarments(list, sortBy, (garmentId) => {
      return priceMap.get(`${garmentId}:${selectedServiceId}`) ?? 0;
    });
  }, [
    activeGarments,
    garments,
    activeOnly,
    selectedCategory,
    searchQuery,
    sortBy,
    priceMap,
    selectedServiceId,
    workflow,
    favoriteSet,
    activeServices,
  ]);

  const handleGarmentClick = (garment: any) => {
    const serviceIdToUse = selectedServiceId || visibleServices[0]?.id || activeServices[0]?.id;
    if (!serviceIdToUse) return;

    const isWeightPieceException =
      workflow === 'DRY_CLEANING' &&
      (garment.category === 'WEIGHT_BASED' ||
        garment.category === GarmentCategory.WEIGHT_BASED ||
        selectedCategory === 'WEIGHT_BASED' ||
        selectedCategory === GarmentCategory.WEIGHT_BASED);

    const rawPrice = priceMap.get(`${garment.id}:${serviceIdToUse}`);
    const isStarching = isStarchingService(serviceIdToUse, activeServices);
    const unitPrice = isWeightPieceException
      ? (rawPrice ?? 40)
      : isStarching
        ? (rawPrice ?? 40)
        : (rawPrice ?? 0);
    onGarmentSelect(garment, serviceIdToUse, unitPrice);
  };

  return (
    <div
      className="flex flex-col h-full min-h-0 select-none overflow-hidden"
      style={{ background: 'var(--bg-surface-inset)' }}
    >
      {/* ─── CATALOG NAV & FILTERS (SERVICE + CATEGORY + SEARCH) ── */}
      <div
        className="shrink-0"
        style={{
          padding: '8px 12px 6px 12px',
          display: 'flex',
          flexDirection: 'column',
          gap: '6px',
        }}
      >
        <CatalogNavFilter
          services={activeServices}
          workflow={workflow}
          activeServiceId={selectedServiceId}
          onServiceChange={handleServiceSelect}
          categories={workflowCategories}
          categoryLabels={CATEGORY_LABELS}
          activeCategory={selectedCategory}
          onCategoryChange={handleCategorySelect}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          searchRef={searchInputRef}
          showStepNumbers={true}
          searchPlaceholder={`Search in ${CATEGORY_LABELS[selectedCategory] || selectedCategory} by name, SKU or barcode (e.g. Kurta, Coat, Dhoti)...`}
          rightToolbarContent={
            <div className="flex items-center gap-3">
              {/* Sort: Dropdown */}
              <div className="flex items-center gap-1.5">
                <span style={{ fontSize: '12px', color: 'var(--text-secondary)', fontWeight: 500 }}>
                  Sort:
                </span>
                <div style={{ position: 'relative' }}>
                  <select
                    value={sortBy}
                    onChange={(e) => setSortBy(e.target.value)}
                    aria-label="Sort garments"
                    style={{
                      appearance: 'none',
                      background: 'var(--bg-surface)',
                      border: '1px solid var(--border)',
                      borderRadius: '6px',
                      padding: '5px 24px 5px 8px',
                      fontSize: '12px',
                      fontWeight: 500,
                      color: 'var(--text-primary)',
                      cursor: 'pointer',
                      boxShadow: '0 1px 2px 0 rgba(0,0,0,0.03)',
                      outline: 'none',
                    }}
                  >
                    {CATALOG_SORT_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                  <ChevronDown
                    size={13}
                    style={{
                      position: 'absolute',
                      right: '7px',
                      top: '50%',
                      transform: 'translateY(-50%)',
                      color: 'var(--text-secondary)',
                      pointerEvents: 'none',
                    }}
                  />
                </div>
              </div>

              {/* Active Only Checkbox */}
              <label
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px',
                  fontSize: '12px',
                  fontWeight: 600,
                  color: 'var(--text-primary)',
                  cursor: 'pointer',
                  userSelect: 'none',
                }}
              >
                <input
                  type="checkbox"
                  checked={activeOnly}
                  onChange={(e) => setActiveOnly(e.target.checked)}
                  style={{
                    width: '14px',
                    height: '14px',
                    borderRadius: '3px',
                    accentColor: '#2563eb',
                    cursor: 'pointer',
                  }}
                />
                <span>Active Only</span>
              </label>
            </div>
          }
        />
      </div>

      {/* ─── GARMENT GRID CONTAINER (SCROLLABLE) ─── */}
      <div className="flex-1 overflow-y-auto px-2 pb-2.5 pt-0.5 min-h-0">
        <style>{`
          .order-garment-grid {
            display: grid;
            grid-template-columns: repeat(2, minmax(0, 1fr));
            gap: 8px;
          }
          @media (min-width: 480px) {
            .order-garment-grid {
              grid-template-columns: repeat(3, minmax(0, 1fr));
              gap: 8px;
            }
          }
          @media (min-width: 640px) {
            .order-garment-grid {
              grid-template-columns: repeat(4, minmax(0, 1fr));
              gap: 8px;
            }
          }
          @media (min-width: 768px) {
            .order-garment-grid {
              grid-template-columns: repeat(5, minmax(0, 1fr));
              gap: 8px;
            }
          }
          @media (min-width: 1024px) {
            .order-garment-grid {
              grid-template-columns: repeat(5, minmax(0, 1fr));
              gap: 8px;
            }
          }
          @media (min-width: 1280px) {
            .order-garment-grid {
              grid-template-columns: repeat(6, minmax(0, 1fr));
              gap: 8px;
            }
          }
          @media (min-width: 1536px) {
            .order-garment-grid {
              grid-template-columns: repeat(7, minmax(0, 1fr));
              gap: 8px;
            }
          }
          @media (min-width: 1800px) {
            .order-garment-grid {
              grid-template-columns: repeat(8, minmax(0, 1fr));
              gap: 8px;
            }
          }
        `}</style>

        <div className="order-garment-grid w-full">
          {filteredGarments.map((garment, idx) => {
            const isWeightPieceException =
              workflow === 'DRY_CLEANING' &&
              (garment.category === 'WEIGHT_BASED' ||
                garment.category === GarmentCategory.WEIGHT_BASED ||
                selectedCategory === 'WEIGHT_BASED' ||
                selectedCategory === GarmentCategory.WEIGHT_BASED);

            const rawPrice = priceMap.get(`${garment.id}:${selectedServiceId}`);
            const isStarching = isStarchingService(selectedServiceId, activeServices);
            const unitPrice = isWeightPieceException
              ? (rawPrice ?? 40)
              : isStarching
                ? (rawPrice ?? 40)
                : rawPrice;
            const hasPrice = unitPrice !== undefined;
            const price = hasPrice ? unitPrice : null;
            const isSelected = selectedGarmentId === garment.id;

            const categoryPrefix = (CATEGORY_LABELS[garment.category] || garment.category)
              .substring(0, 3)
              .toUpperCase();
            const sku = isWeightPieceException
              ? 'WEI-01'
              : `${categoryPrefix}-${String(idx + 1).padStart(2, '0')}`;
            const subtitle =
              GARMENT_SUBTITLES[garment.name] ||
              garment.section ||
              garment.description ||
              'Standard Wear';

            return (
              <div
                key={garment.id}
                data-testid={`garment-card-${garment.id}`}
                data-garment-name={garment.name}
                onClick={() => handleGarmentClick(garment)}
                className={`flex flex-col justify-between group transition-all cursor-pointer ${
                  isSelected ? 'ring-2 ring-blue-500 shadow-md scale-[1.01]' : 'hover:scale-[1.01]'
                }`}
                style={{
                  background: 'var(--bg-surface)',
                  border: isSelected ? '1.5px solid #2563eb' : '1px solid var(--border)',
                  borderRadius: '16px',
                  padding: '12px 10px',
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'space-between',
                  minHeight: '200px',
                  boxShadow: isSelected
                    ? '0 4px 14px rgba(37, 99, 235, 0.25)'
                    : 'var(--shadow-neu-card-sm)',
                  transition: 'all 0.2s cubic-bezier(0.4, 0, 0.2, 1)',
                }}
              >
                {/* Top Row: SKU + Price Badge */}
                <div
                  className="flex items-center justify-between w-full mb-1"
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    width: '100%',
                    marginBottom: '4px',
                  }}
                >
                  <span
                    className="text-[10px] font-mono font-semibold tracking-wide select-none"
                    style={{
                      fontSize: '10px',
                      fontFamily: 'monospace',
                      color: 'var(--text-muted)',
                      fontWeight: 600,
                      userSelect: 'none',
                    }}
                  >
                    {sku}
                  </span>
                  <div
                    className="flex items-center gap-1 shrink-0"
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '4px',
                      flexShrink: 0,
                    }}
                  >
                    {hasPrice ? (
                      <span
                        className="font-bold whitespace-nowrap shrink-0"
                        style={{
                          background: 'rgba(37, 99, 235, 0.1)',
                          color: '#2563eb',
                          fontWeight: 700,
                          fontSize: '11px',
                          padding: '2px 8px',
                          borderRadius: '9999px',
                          border: '1px solid rgba(37, 99, 235, 0.25)',
                          whiteSpace: 'nowrap',
                          flexShrink: 0,
                        }}
                      >
                        ₹{Number(price).toFixed(0)}
                        {isWeightPieceException
                          ? ' / pc'
                          : garment.category === 'WEIGHT_BASED' ||
                              selectedCategory === 'WEIGHT_BASED'
                            ? '/kg'
                            : ''}
                      </span>
                    ) : (
                      <span
                        className="text-[10px] font-medium whitespace-nowrap shrink-0"
                        style={{
                          background: 'var(--bg-surface-inset)',
                          color: 'var(--text-muted)',
                          fontSize: '10px',
                          fontWeight: 500,
                          padding: '2px 7px',
                          borderRadius: '9999px',
                          border: '1px solid var(--border)',
                          whiteSpace: 'nowrap',
                          flexShrink: 0,
                        }}
                      >
                        No Price
                      </span>
                    )}
                  </div>
                </div>

                {/* Center Icon Box */}
                <div
                  className="w-12 h-12 min-w-[48px] min-h-[48px] mx-auto flex items-center justify-center group-hover:text-blue-600 transition-colors my-1.5 shrink-0"
                  style={{
                    width: '48px',
                    height: '48px',
                    borderRadius: '12px',
                    background: 'var(--bg-surface-inset)',
                    border: '1px solid var(--border)',
                    boxShadow: 'var(--shadow-neu-inset)',
                    color: 'var(--text-secondary)',
                  }}
                >
                  {renderStitchGarmentIcon(garment.name)}
                </div>

                {/* Garment Title & Subtitle */}
                <div
                  className="text-center w-full mb-1"
                  style={{ textAlign: 'center', width: '100%', marginBottom: '4px' }}
                >
                  <h3
                    className="text-xs font-bold truncate leading-tight"
                    style={{
                      fontSize: '12px',
                      fontWeight: 700,
                      color: 'var(--text-primary)',
                      lineHeight: 1.25,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                    title={garment.name}
                  >
                    {garment.name}
                  </h3>
                  <p
                    className="text-[10.5px] truncate mt-0.5"
                    style={{
                      fontSize: '10.5px',
                      color: 'var(--text-muted)',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                      marginTop: '1px',
                    }}
                    title={subtitle}
                  >
                    {subtitle}
                  </p>
                </div>

                {/* Bottom Action: + Add */}
                <button
                  type="button"
                  data-testid={`add-garment-${garment.id}`}
                  data-garment-name={garment.name}
                  onClick={(e) => {
                    e.stopPropagation();
                    handleGarmentClick(garment);
                  }}
                  className="w-full mt-1 py-1 px-2 font-semibold transition-all flex items-center justify-center gap-1 cursor-pointer active:scale-[0.98]"
                  style={{
                    height: '30px',
                    minHeight: '30px',
                    borderRadius: '9999px',
                    fontSize: '11.5px',
                    fontWeight: 600,
                    border: '1px solid rgba(37, 99, 235, 0.3)',
                    background: 'rgba(37, 99, 235, 0.08)',
                    color: '#2563eb',
                    boxShadow: 'var(--shadow-neu-card-sm)',
                  }}
                >
                  <Plus size={12} strokeWidth={2.5} />
                  <span>Add</span>
                </button>
              </div>
            );
          })}
        </div>

        {filteredGarments.length === 0 && (
          <div
            className="flex flex-col items-center justify-center p-8 rounded-2xl border text-sm text-center my-6"
            style={{
              background: 'var(--bg-surface-inset)',
              borderColor: 'var(--border)',
              color: 'var(--text-secondary)',
            }}
          >
            {selectedCategory === 'FREQUENTLY_USED' ||
            selectedCategory === CATEGORY_FREQUENTLY_USED ? (
              searchQuery ? (
                <>
                  <Star
                    size={36}
                    className="mb-2 text-amber-400 fill-amber-100 dark:fill-amber-950/40"
                  />
                  <p className="font-semibold text-sm" style={{ color: 'var(--text-primary)' }}>
                    No frequently used garments matching "{searchQuery}"
                  </p>
                  <p className="text-xs text-[var(--text-muted)] mt-1">
                    Try searching in another category or clear the search query.
                  </p>
                </>
              ) : isOwner ? (
                <>
                  <div className="w-12 h-12 rounded-2xl flex items-center justify-center mb-3 bg-amber-50 dark:bg-amber-950/40 text-amber-600 dark:text-amber-400 border border-amber-200 dark:border-amber-800">
                    <Star size={24} className="fill-amber-400 text-amber-500" />
                  </div>
                  <p className="font-bold text-sm" style={{ color: 'var(--text-primary)' }}>
                    No frequently used garments configured for this branch
                  </p>
                  <p className="text-xs text-[var(--text-muted)] mt-1 max-w-sm">
                    Configure your high-volume garments (e.g. Shirts, Trousers, Sarees) in Catalog
                    Settings for one-click access during counter order entry.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      if (onManageFavorites) onManageFavorites();
                      else navigate('/catalog');
                    }}
                    className="mt-4 px-4 py-2.5 rounded-xl font-bold text-xs bg-blue-600 text-white hover:bg-blue-700 shadow-md transition-all active:scale-95 cursor-pointer"
                    style={{ minHeight: '44px' }}
                  >
                    Manage Frequently Used in Catalog Settings
                  </button>
                </>
              ) : (
                <>
                  <div className="w-12 h-12 rounded-2xl flex items-center justify-center mb-3 bg-slate-100 dark:bg-slate-800 text-slate-400 border border-slate-200 dark:border-slate-700">
                    <Star size={24} className="text-slate-400" />
                  </div>
                  <p className="font-bold text-sm" style={{ color: 'var(--text-primary)' }}>
                    No frequently used garments configured for this branch
                  </p>
                  <p className="text-xs text-[var(--text-muted)] mt-1 max-w-sm">
                    Quick-access favorites have not been set up for this store yet. Contact your
                    store owner to configure favorites in Catalog Settings.
                  </p>
                </>
              )
            ) : (
              <>
                <Shirt size={40} strokeWidth={1} className="mb-2 opacity-40" />
                <p className="font-medium" style={{ color: 'var(--text-primary)' }}>
                  {searchQuery
                    ? `No garments matching "${searchQuery}"`
                    : 'No garments found in this category.'}
                </p>
                <p className="text-xs mt-1" style={{ color: 'var(--text-muted)' }}>
                  Try another category or clear your search.
                </p>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
