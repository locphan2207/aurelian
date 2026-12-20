import { useMemo } from 'react';
import type { GradeListing } from '@/types/listing';
import { useAppState } from '@/context/AppStateContext';
import {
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
  ExternalLinkIcon,
  HeartIcon,
} from '@/components/Icons';
import { buildCheckRows, buildDetailTags } from '@/components/allhomes/plainText';
import './DetailPanel.css';

export interface DetailPanelProps {
  listing: GradeListing | null;
  onClose?: () => void;
}

export function DetailPanel({ listing, onClose }: DetailPanelProps) {
  const { savedIds, toggleSave, compareIds, toggleCompare, setShowCompare } = useAppState();

  const checks = useMemo(() => (listing ? buildCheckRows(listing) : []), [listing]);
  const tags = useMemo(() => (listing ? buildDetailTags(listing) : []), [listing]);
  const comps = useMemo(
    () => (listing ? parseComps(listing.comps).slice(0, 3) : []),
    [listing],
  );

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
  const isUnscored = listing.score == null;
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

  const handleCompareClick = () => {
    if (!inCompare) {
      toggleCompare(listing.id);
      if (compareIds.length + 1 >= 2) {
        setShowCompare(true);
      }
      return;
    }
    if (compareIds.length >= 2) {
      setShowCompare(true);
    } else {
      toggleCompare(listing.id);
    }
  };

  const compareLabel = !inCompare
    ? 'Compare'
    : compareIds.length >= 2
      ? `Compare (${compareIds.length})`
      : 'In compare';

  const compsVerb = listing.comps_used === 1 ? 'sale says' : 'sales say';

  return (
    <aside className="detail-panel" aria-label={`Details for ${listing.address}`}>
      <div className={`detail-art grade-art-${gKey}`}>
        <svg
          className="detail-art-pattern"
          viewBox="0 0 428 190"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <path
            d="M-20 140 L120 40 L260 118 L450 -10"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
          />
          <path
            d="M40 205 L190 88 L325 158 L460 64"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
          />
          <circle
            cx="330"
            cy="52"
            r="68"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
          />
        </svg>

        <div className={`detail-score-block${isUnscored ? ' is-unscored' : ''}`}>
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

      <div className="detail-scroll">
        <div className="detail-body">
          <div className="detail-heading">
            <h3 className="detail-address">{listing.address}</h3>
            <p className="detail-facts">{facts}</p>
          </div>

          {isUnscored ? (
            <div className="detail-unscored-box">
              <p className="detail-unscored-title">Not enough nearby sales to grade</p>
              <p className="detail-unscored-copy">
                Fewer than 3 similar homes sold within 1 mile in the last 365 days, so we cannot
                estimate a fair price or assign a score yet.
              </p>
            </div>
          ) : listing.too_cheap ? (
            <div className="detail-too-cheap-wrap">
              {vs && (
                <p className="detail-verdict detail-verdict-problem">
                  <AlertTriangleIcon size={15} />
                  <span>
                    Asking is <strong>{vs.pct}% under</strong> what {listing.comps_used} nearby{' '}
                    {compsVerb} it&apos;s worth: too cheap?
                  </span>
                </p>
              )}
              <div className="detail-too-cheap-box" role="note">
                <AlertTriangleIcon size={18} className="detail-too-cheap-icon" />
                <div className="detail-too-cheap-copy">
                  <strong>Too cheap to trust.</strong>
                  <span>
                    Big discounts usually hide a catch. Ask the agent why: damage, a tenant, a
                    bank sale?
                  </span>
                </div>
              </div>
            </div>
          ) : (
            <p className="detail-verdict">
              {vs ? (
                vs.direction === 'under' ? (
                  <>
                    Asking is <strong className="is-under">{vs.pct}% under</strong> what{' '}
                    {listing.comps_used} nearby {compsVerb} it&apos;s worth.
                  </>
                ) : vs.direction === 'over' ? (
                  <>
                    Asking is <strong className="is-problem">{vs.pct}% over</strong> what{' '}
                    {listing.comps_used} nearby {compsVerb} it&apos;s worth.
                  </>
                ) : (
                  <>
                    Asking matches what {listing.comps_used} nearby {compsVerb} it&apos;s worth.
                  </>
                )
              ) : (
                listing.reasons
              )}
            </p>
          )}

          <div className="detail-prices">
            <div className="detail-price-tile">
              <span className="detail-price-label">Asking</span>
              <strong className="detail-price-value">{fmtFullPrice(listing.asking)}</strong>
            </div>
            <div className="detail-price-tile">
              <span className="detail-price-label">Worth about</span>
              <strong className="detail-price-value">{fmtFullPrice(listing.estimate)}</strong>
              {listing.estimate != null && (
                <span className="detail-price-sub">Typical miss ±7%</span>
              )}
            </div>
            <div className="detail-price-tile">
              <span className="detail-price-label">Offer about</span>
              <strong
                className={`detail-price-value${
                  listing.offer != null ? ' detail-price-offer' : ''
                }`}
              >
                {fmtFullPrice(listing.offer)}
              </strong>
            </div>
          </div>

          {listing.monthly != null && (
            <p className="detail-monthly">
              About <strong>{fmtMonthly(listing.monthly)}</strong> to own: 20% down, 6% loan over
              30 years, tax and insurance
              {listing.hoa != null && listing.hoa > 0
                ? `, and $${Math.round(listing.hoa).toLocaleString('en-US')}/mo HOA`
                : ''}
              .
            </p>
          )}

          <section className="detail-checks" aria-label="Score checks">
            <div className="detail-section-head">
              <span>{isUnscored ? 'Available checks' : `Why ${listing.score}?`}</span>
              <span>Score</span>
            </div>
            <ul className="detail-checks-list">
              {checks.map((check) => {
                const fillWidth = check.score != null ? Math.max(0, Math.min(100, check.score)) : 0;
                return (
                  <li key={check.key} className="detail-check-row">
                    <div className="detail-check-top">
                      <span className="detail-check-name">
                        {check.label}
                        <em>{check.weight}</em>
                      </span>
                      <span className="detail-check-track" aria-hidden="true">
                        <span
                          className="detail-check-fill"
                          style={{
                            width: `${fillWidth}%`,
                            backgroundColor: gradeColorVar(check.score),
                          }}
                        />
                      </span>
                      <strong className="detail-check-score">
                        {check.score != null ? check.score : '—'}
                      </strong>
                    </div>
                    <p className="detail-check-reason">{check.reason}</p>
                  </li>
                );
              })}
            </ul>
          </section>

          {tags.length > 0 && (
            <div className="detail-tags" aria-label="Home highlights and flags">
              {tags.map((tag) => (
                <span key={tag.label} className={`detail-tag is-${tag.tone}`}>
                  {tag.label}
                </span>
              ))}
            </div>
          )}

          <section className="detail-comps" aria-label="Sold nearby">
            <span className="detail-comps-title">Sold nearby</span>
            {comps.length > 0 ? (
              <ul className="detail-comps-list">
                {comps.map((comp) => (
                  <li key={`${comp.address}-${comp.date}-${comp.priceText}`} className="detail-comp-row">
                    <strong className="fit">{comp.address}</strong>
                    <span className="detail-comp-date">{comp.date || 'Recent'}</span>
                    <span className="detail-comp-price">
                      {comp.priceText || fmtFullPrice(comp.price)}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="detail-comps-empty">
                No similar nearby sales found within 1 mile in the last 365 days.
              </p>
            )}
          </section>
        </div>
      </div>

      <div className="detail-actions">
        {listing.url ? (
          <a
            className="detail-primary-btn"
            href={listing.url}
            target="_blank"
            rel="noopener noreferrer"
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
          className={`detail-compare-btn${inCompare ? ' is-active' : ''}`}
          onClick={handleCompareClick}
          aria-pressed={inCompare}
        >
          {compareLabel}
        </button>
      </div>
    </aside>
  );
}
