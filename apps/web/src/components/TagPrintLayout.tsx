import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { PhysicalTag, PhysicalTagData } from './PhysicalTag';
import { TagCalibrationCard } from './TagCalibrationCard';
import { resolveTagDimensionsMm, type TagDesignConfig } from '@growfast/shared-types';

export interface TagPrintLayoutProps {
  tags?: PhysicalTagData[];
  isCalibration?: boolean;
  id?: string;
  design?: TagDesignConfig;
  /**
   * When true, portals #printable-tags directly onto document.body so parent
   * .no-print / .no-print-card / overflow-hidden / Modal transforms never hide or clip print output.
   */
  portalToBody?: boolean;
  copies?: number;
}

/**
 * Print-only DOM container for physical thermal garment tags (default 40×40 mm).
 * Targeted by `@media print` via `#printable-tags`.
 * Sorts tags deterministically by unitNumber ascending and repeats per configured copies.
 */
export const TagPrintLayout: React.FC<TagPrintLayoutProps> = ({
  tags = [],
  isCalibration = false,
  id = 'printable-tags',
  design,
  portalToBody = false,
  copies = 1,
}) => {
  const { widthMm, heightMm } = resolveTagDimensionsMm(design);
  const widthCss = `${widthMm}mm`;
  const heightCss = `${heightMm}mm`;
  const copyCount = Math.min(Math.max(Math.round(copies || 1), 1), 10);

  useEffect(() => {
    if (!portalToBody || typeof document === 'undefined') return;
    const prevTarget = document.body.getAttribute('data-print-target');
    document.body.setAttribute('data-print-target', 'tags');

    const styleId = 'growfast-dynamic-tag-page-style';
    let styleEl = document.getElementById(styleId) as HTMLStyleElement | null;
    if (!styleEl) {
      styleEl = document.createElement('style');
      styleEl.id = styleId;
      document.head.appendChild(styleEl);
    }
    styleEl.textContent = `@media print { @page { size: ${widthMm}mm ${heightMm}mm; margin: 0; } }`;

    return () => {
      if (prevTarget) {
        document.body.setAttribute('data-print-target', prevTarget);
      } else {
        document.body.removeAttribute('data-print-target');
      }
      styleEl?.remove();
    };
  }, [portalToBody, widthMm, heightMm]);

  let content: React.ReactNode;

  if (isCalibration) {
    content = (
      <div id={id} className="printable-tags-container" data-testid="printable-tags-container">
        <div
          className="printable-tag-wrapper"
          style={{
            pageBreakInside: 'avoid',
            breakInside: 'avoid',
            pageBreakAfter: 'avoid',
            breakAfter: 'avoid',
            margin: '0 auto',
            width: widthCss,
            height: heightCss,
          }}
        >
          <TagCalibrationCard isPrintMode={true} widthMm={widthMm} heightMm={heightMm} />
        </div>
      </div>
    );
  } else {
    const printableTags = tags.filter((t) => !t.isCancelled);
    const hasDuplicateUnitNumbers = printableTags.some(
      (t, i) => printableTags.findIndex((other) => other.unitNumber === t.unitNumber) !== i,
    );

    const sortedTags = [...printableTags].sort((a, b) => {
      if (hasDuplicateUnitNumbers && a.garmentName !== b.garmentName) {
        return (a.garmentName || '').localeCompare(b.garmentName || '');
      }
      return a.unitNumber - b.unitNumber;
    });

    const expandedTags: PhysicalTagData[] = [];
    for (const tag of sortedTags) {
      for (let c = 0; c < copyCount; c++) {
        expandedTags.push(tag);
      }
    }

    content = (
      <div id={id} className="printable-tags-container" data-testid="printable-tags-container">
        {expandedTags.map((tag, idx) => (
          <div
            key={`${tag.tagId || 'tag'}-${tag.garmentCategory || tag.garmentName || 'garment'}-${tag.unitNumber}-${idx}`}
            className="printable-tag-wrapper"
            style={{
              pageBreakInside: 'avoid',
              breakInside: 'avoid',
              pageBreakAfter: idx === expandedTags.length - 1 ? 'avoid' : 'always',
              breakAfter: idx === expandedTags.length - 1 ? 'avoid' : 'page',
              margin: '0 auto',
              width: widthCss,
              height: heightCss,
            }}
          >
            <PhysicalTag data={tag} isPrintMode={true} design={design} />
          </div>
        ))}
      </div>
    );
  }

  if (portalToBody && typeof document !== 'undefined' && document.body) {
    return createPortal(content, document.body);
  }

  return <>{content}</>;
};
