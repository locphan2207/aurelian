import { useEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import type { GradeListing } from '@/types/listing';
import {
  computeFreeYard,
  fmtFullPrice,
  gradeKey,
  gradeWord,
  listingSourceLabel,
  parseComps,
  PRICE_FLAG_COPY,
  resolvePriceFlag,
  vsEstimatePct,
} from '@/lib/format';
import { computeRateInsights, formatMissPct } from '@/lib/rates';
import {
  AlertTriangleIcon,
  CloseIcon,
  CompareIcon,
  ExternalLinkIcon,
  HeartIcon,
  InfoIcon,
  MapIcon,
} from '@/components/Icons';
import { ConditionRepairsCard } from '@/components/ConditionRepairsCard';
import { RateBargainCard } from '@/components/RateBargainCard';
import { ScoreChecksSection } from '@/components/ScoreChecksSection';
import {
  formatFullFacts,
  getListingTags,
  getVerdictText,
} from './listingHelpers';
import './SwipeDetailSheet.css';

export interface SwipeDetailSheetProps {
  listing: GradeListing;
  saved: boolean;
  inCompare: boolean;
  onClose: () => void;
  onSave: () => void;
  onSkip: () => void;
  onCompare: () => void;
  onViewOnMap: () => void;
}

export function SwipeDetailSheet({
  listing,
  saved,
  inCompare,
  onClose,
  onSave,
  onSkip,
  onCompare,
  onViewOnMap,
}: SwipeDetailSheetProps) {
  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, []);

  const gKey = gradeKey(listing.score);
  const vs = vsEstimatePct(listing.asking, listing.estimate);
  const priceFlag = resolvePriceFlag(listing);
  const baseTags = getListingTags(listing);
  const tags =
    priceFlag === 'too_cheap'
      ? [{ label: PRICE_FLAG_COPY.too_cheap.heading, variant: 'warn' as const }, ...baseTags]
      : priceFlag === 'low'
        ? [{ label: PRICE_FLAG_COPY.low.heading, variant: 'caution' as const }, ...baseTags]
        : baseTags;
  const comps = parseComps(listing.comps);
  const freeYard = computeFreeYard(listing);
  const rateInsights = useMemo(() => computeRateInsights(listing), [listing]);
  const compsVerb = listing.comps_used === 1 ? 'sale says' : 'sales say';

  return createPortal(
    <div
      className="swipe-sheet-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="swipe-sheet-title"
      onClick={onClose}
    >
      <div className="swipe-sheet" onClick={(e) => e.stopPropagation()}>
        <div className={`swipe-sheet-art grade-art-${gKey}`}>
          <div className="swipe-sheet-score">
            {listing.score != null ? (
              <>
                <strong>{listing.score}</strong>
                <span>{gradeWord(listing.score)}</span>
              </>
            ) : (
              <span className="swipe-sheet-unscored">Not enough nearby sales to grade</span>
            )}
          </div>

          <div className="swipe-sheet-art-actions">
            {listing.url && (
              <a
                className="swipe-sheet-icon-btn"
                href={listing.url}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={listingSourceLabel(listing.url)}
                title={listingSourceLabel(listing.url)}
              >
                <ExternalLinkIcon size={17} />
              </a>
            )}
            <button
              type="button"
              className={`swipe-sheet-icon-btn swipe-sheet-icon-btn-compare${inCompare ? ' is-active' : ''}`}
              onClick={onCompare}
              aria-label={inCompare ? 'Comparing' : 'Compare'}
              aria-pressed={inCompare}
              title={inCompare ? 'Comparing' : 'Compare'}
            >
              <CompareIcon size={17} />
            </button>
            <button
              type="button"
              className={`swipe-sheet-icon-btn${saved ? ' is-saved' : ''}`}
              onClick={onSave}
              aria-label={saved ? 'Remove from saved' : 'Save home'}
              aria-pressed={saved}
            >
              <HeartIcon size={17} filled={saved} />
            </button>
            <button
              type="button"
              className="swipe-sheet-icon-btn"
              onClick={onClose}
              aria-label="Close details"
            >
              <CloseIcon size={18} />
            </button>
          </div>
        </div>

        <div className="swipe-sheet-body">
          <div className="swipe-sheet-head">
            <h2 id="swipe-sheet-title">{listing.address}</h2>
            <p className="swipe-sheet-facts">{formatFullFacts(listing)}</p>
          </div>

          {priceFlag === 'too_cheap' ? (
            <div className="swipe-sheet-price-flag-wrap">
              {vs && (
                <p className="swipe-sheet-verdict-problem">
                  <AlertTriangleIcon size={15} />
                  <span>
                    Asking is <strong>{vs.pct}% under</strong> what {listing.comps_used} nearby{' '}
                    {compsVerb} it&apos;s worth: too cheap?
                  </span>
                </p>
              )}
              <div className="swipe-sheet-warning" role="status">
                <AlertTriangleIcon size={18} />
                <div>
                  <strong>{PRICE_FLAG_COPY.too_cheap.heading}</strong>
                  <span>{PRICE_FLAG_COPY.too_cheap.body}</span>
                </div>
              </div>
            </div>
          ) : priceFlag === 'low' ? (
            <div className="swipe-sheet-price-flag-wrap">
              {vs && (
                <p className="swipe-sheet-verdict-caution">
                  <InfoIcon size={15} />
                  <span>
                    Asking is <strong>{vs.pct}% under</strong> what {listing.comps_used} nearby{' '}
                    {compsVerb} it&apos;s worth · priced low
                  </span>
                </p>
              )}
              <div className="swipe-sheet-warning is-caution" role="note">
                <InfoIcon size={18} />
                <div>
                  <strong>{PRICE_FLAG_COPY.low.heading}</strong>
                  <span>{PRICE_FLAG_COPY.low.body}</span>
                </div>
              </div>
            </div>
          ) : (
            <p className="swipe-sheet-verdict">{getVerdictText(listing)}</p>
          )}

          <div className="swipe-sheet-prices">
            <div className="swipe-sheet-price-tile">
              <span>Asking</span>
              <strong>{fmtFullPrice(listing.asking)}</strong>
            </div>
            <div className="swipe-sheet-price-tile">
              <span>Worth about</span>
              <strong>{fmtFullPrice(listing.estimate)}</strong>
              {listing.estimate != null && (
                <em className="swipe-sheet-price-sub">
                  Usually within ±{formatMissPct(rateInsights.missPct)}
                </em>
              )}
            </div>
            <div className="swipe-sheet-price-tile">
              <span>Offer about</span>
              <strong className="is-offer">{fmtFullPrice(listing.offer)}</strong>
              {listing.offer != null &&
                rateInsights.offerDiscountPct != null &&
                rateInsights.offerDiscountPct > 0 && (
                  <em className="swipe-sheet-price-sub">
                    {rateInsights.offerDiscountPct.toFixed(1)}% off asking
                  </em>
                )}
            </div>
          </div>

          <RateBargainCard listing={listing} />

          <ConditionRepairsCard listing={listing} />

          <div className="swipe-sheet-yard">
            <div className="swipe-sheet-yard-top">
              <span>Open yard</span>
              <strong>
                {freeYard != null ? `${Math.max(0, freeYard).toLocaleString('en-US')} sq ft` : 'Shared / none'}
              </strong>
            </div>
            <p>
              Open yard left after the house, in sq ft. 2,500+ leaves room for a backyard unit
              (ADU — a small second home you can rent out) or a big garden.
            </p>
          </div>

          {tags.length > 0 && (
            <div className="swipe-sheet-tags">
              {tags.map((tag) => (
                <span key={tag.label} className={`swipe-tag is-${tag.variant}`}>
                  {tag.label}
                </span>
              ))}
            </div>
          )}

          <ScoreChecksSection listing={listing} />

          {comps.length > 0 && (
            <div className="swipe-sheet-comps">
              <span className="swipe-sheet-comps-title">Sold nearby</span>
              {comps.slice(0, 3).map((comp) => (
                <div key={`${comp.address}-${comp.date}`} className="swipe-comp-row">
                  <strong className="fit">{comp.address}</strong>
                  <em>{comp.date}</em>
                  <span>{comp.priceText}</span>
                </div>
              ))}
            </div>
          )}

          <div className="swipe-sheet-footer">
            <div className="swipe-sheet-footer-row swipe-sheet-footer-primary-row">
              {listing.url ? (
                <a
                  className="swipe-sheet-btn-primary"
                  href={listing.url}
                  target="_blank"
                  rel="noreferrer"
                >
                  <span>{listingSourceLabel(listing.url)}</span>
                  <ExternalLinkIcon size={15} />
                </a>
              ) : (
                <button type="button" className="swipe-sheet-btn-primary" disabled>
                  Listing link unavailable
                </button>
              )}
              <button type="button" className="swipe-sheet-btn-outline" onClick={onCompare}>
                <CompareIcon size={16} />
                <span>{inCompare ? 'Comparing' : 'Compare'}</span>
              </button>
            </div>

            <div className="swipe-sheet-footer-row">
              <button type="button" className="swipe-sheet-btn-ghost" onClick={onSkip}>
                <CloseIcon size={16} />
                <span>Skip home</span>
              </button>
              <button type="button" className="swipe-sheet-btn-ghost" onClick={onViewOnMap}>
                <MapIcon size={16} />
                <span>View on map</span>
              </button>
              <button type="button" className="swipe-sheet-btn-save" onClick={onSave}>
                <HeartIcon size={16} filled={saved} />
                <span>{saved ? 'Saved' : 'Save home'}</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
