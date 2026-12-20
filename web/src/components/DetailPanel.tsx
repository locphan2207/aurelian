import type { GradeListing } from '@/types/listing';
import { useAppState } from '@/context/AppStateContext';
import {
  fmtFullPrice,
  fmtMonthly,
  gradeKey,
  gradeWord,
  listingSourceLabel,
  vsEstimatePct,
} from '@/lib/format';
import { CloseIcon, ExternalLinkIcon, HeartIcon } from '@/components/Icons';
import './DetailPanel.css';

export interface DetailPanelProps {
  listing: GradeListing | null;
  onClose?: () => void;
}

export function DetailPanel({ listing, onClose }: DetailPanelProps) {
  const { savedIds, toggleSave, compareIds, toggleCompare, setShowCompare } = useAppState();

  if (!listing) {
    return (
      <aside className="detail-panel detail-panel-empty" aria-label="Home details">
        <p className="detail-empty-title">Select a home</p>
        <p className="detail-empty-copy">
          Pick any listing on the left to inspect its score, price check, and nearby sales.
        </p>
      </aside>
    );
  }

  const gKey = gradeKey(listing.score);
  const saved = savedIds.has(listing.id);
  const inCompare = compareIds.includes(listing.id);
  const vs = vsEstimatePct(listing.asking, listing.estimate);

  const facts = [
    listing.city,
    listing.type,
    listing.beds != null ? `${listing.beds} bd` : null,
    listing.baths != null ? `${listing.baths} ba` : null,
    listing.sqft != null ? `${listing.sqft.toLocaleString('en-US')} sq ft` : null,
    listing.built != null ? `built ${listing.built}` : null,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <aside className="detail-panel" aria-label={`Details for ${listing.address}`}>
      <div className={`detail-art grade-art-${gKey}`}>
        <div className="detail-score-block">
          <strong className="detail-score-number">
            {listing.score != null ? listing.score : '—'}
          </strong>
          <span className="detail-score-word">{gradeWord(listing.score)}</span>
        </div>

        <div className="detail-art-controls">
          <button
            type="button"
            className={`detail-icon-btn${saved ? ' is-saved' : ''}`}
            onClick={() => toggleSave(listing.id)}
            aria-label={saved ? 'Remove from saved' : 'Save home'}
            aria-pressed={saved}
          >
            <HeartIcon size={17} filled={saved} />
          </button>
          {onClose && (
            <button
              type="button"
              className="detail-icon-btn"
              onClick={onClose}
              aria-label="Close details"
            >
              <CloseIcon size={18} />
            </button>
          )}
        </div>
      </div>

      <div className="detail-body">
        <h3 className="detail-address">{listing.address}</h3>
        <p className="detail-facts">{facts}</p>

        {listing.score == null ? (
          <p className="detail-verdict">
            Not enough nearby sales to grade yet. Fewer than 3 similar recent sales within a mile.
          </p>
        ) : (
          <p className="detail-verdict">
            {vs
              ? `Asking is ${vs.label} what ${listing.comps_used} nearby sales say it is worth.`
              : listing.reasons}
          </p>
        )}

        <div className="detail-prices">
          <div className="detail-price-tile">
            <span>Asking</span>
            <strong>{fmtFullPrice(listing.asking)}</strong>
          </div>
          <div className="detail-price-tile">
            <span>Worth about</span>
            <strong>{fmtFullPrice(listing.estimate)}</strong>
          </div>
          <div className="detail-price-tile">
            <span>Offer about</span>
            <strong className="detail-price-offer">{fmtFullPrice(listing.offer)}</strong>
          </div>
        </div>

        {listing.monthly != null && (
          <p className="detail-monthly">
            About <strong>{fmtMonthly(listing.monthly)}</strong> to own: 20% down, 6% loan over 30
            years, tax and insurance.
          </p>
        )}

        <div className="detail-actions">
          {listing.url ? (
            <a
              className="detail-primary-btn"
              href={listing.url}
              target="_blank"
              rel="noreferrer"
            >
              <span>{listingSourceLabel(listing.url)}</span>
              <ExternalLinkIcon size={15} />
            </a>
          ) : (
            <button type="button" className="detail-primary-btn" disabled>
              Listing link unavailable
            </button>
          )}

          <button
            type="button"
            className="detail-compare-btn"
            onClick={() => {
              if (!inCompare) toggleCompare(listing.id);
              setShowCompare(true);
            }}
          >
            {inCompare ? 'Comparing' : 'Compare'}
          </button>
        </div>
      </div>
    </aside>
  );
}
