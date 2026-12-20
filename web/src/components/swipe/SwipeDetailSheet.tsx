import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import type { GradeListing } from '@/types/listing';
import {
  computeFreeYard,
  fmtFullPrice,
  fmtMonthly,
  gradeColorVar,
  gradeKey,
  gradeWord,
  listingSourceLabel,
  parseComps,
  vsEstimatePct,
} from '@/lib/format';
import {
  AlertTriangleIcon,
  CloseIcon,
  CompareIcon,
  ExternalLinkIcon,
  HeartIcon,
  MapIcon,
} from '@/components/Icons';
import {
  formatFullFacts,
  getListingTags,
  getPlainChecks,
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
  const checks = getPlainChecks(listing);
  const tags = getListingTags(listing);
  const comps = parseComps(listing.comps);
  const freeYard = computeFreeYard(listing);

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

          {listing.too_cheap && vs ? (
            <div className="swipe-sheet-warning" role="status">
              <AlertTriangleIcon size={18} />
              <div>
                <strong>Too cheap to trust</strong>
                <span>
                  Big discounts usually hide a catch. Ask the agent why: damage, a tenant, a bank
                  sale?
                </span>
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
            </div>
            <div className="swipe-sheet-price-tile">
              <span>Offer about</span>
              <strong className="is-offer">{fmtFullPrice(listing.offer)}</strong>
            </div>
          </div>

          {listing.monthly != null && (
            <p className="swipe-sheet-monthly">
              About <strong>{fmtMonthly(listing.monthly)}</strong> to own: 20% down, 6% loan over
              30 years, tax and insurance{listing.hoa ? `, plus $${listing.hoa}/mo HOA` : ''}.
            </p>
          )}

          <div className="swipe-sheet-yard">
            <div className="swipe-sheet-yard-top">
              <span>Free yard</span>
              <strong>
                {freeYard != null ? `${Math.max(0, freeYard).toLocaleString('en-US')} sq ft` : 'Shared / none'}
              </strong>
            </div>
            <p>
              Lot left after the house, in sq ft. 2,500+ leaves room for an ADU (a small second
              home) or a big garden.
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

          <div className="swipe-sheet-checks">
            <h3>{listing.score != null ? `Why ${listing.score}?` : 'Score checks'}</h3>
            <p className="swipe-sheet-checks-sub">
              Six checks, each out of 100. Price counts most.
            </p>
            <div className="swipe-sheet-check-list">
              {checks.map((check) => (
                <div key={check.key} className="swipe-check-row">
                  <span className="swipe-check-name">
                    {check.label} <em>{check.weight}</em>
                  </span>
                  <span className="swipe-check-bar" aria-hidden="true">
                    <span
                      style={{
                        width: check.score != null ? `${Math.max(0, Math.min(100, check.score))}%` : '0%',
                        backgroundColor: gradeColorVar(check.score),
                      }}
                    />
                  </span>
                  <strong className="swipe-check-val">
                    {check.score != null ? check.score : '—'}
                  </strong>
                  <p className="swipe-check-reason">{check.reason}</p>
                </div>
              ))}
            </div>
          </div>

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
            <div className="swipe-sheet-footer-row">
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
