import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { GradeListing } from '@/types/listing';
import { useAppState } from '@/context/AppStateContext';
import {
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
import { useStreetViewImage } from '@/lib/useStreetViewImage';
import {
  AlertTriangleIcon,
  CloseIcon,
  CompareIcon,
  ExpandIcon,
  ExternalLinkIcon,
  HeartIcon,
  InfoIcon,
} from '@/components/Icons';
import { buildDetailTags, sanitizePlainReason } from '@/components/allhomes/plainText';
import { ConditionRepairsCard } from '@/components/ConditionRepairsCard';
import { RateBargainCard } from '@/components/RateBargainCard';
import { ScoreChecksSection } from '@/components/ScoreChecksSection';
import './DetailPanel.css';

const SHORT_MONTHS = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
] as const;

function fmtMonthYear(isoDate: string): string {
  const m = /^(\d{4})-(\d{2})/.exec(isoDate.trim());
  if (!m) return isoDate;
  const monthIdx = Number.parseInt(m[2], 10) - 1;
  const mon = SHORT_MONTHS[monthIdx];
  return mon ? `${mon} ${m[1]}` : isoDate;
}

function fmtSignedPrice(amount: number): string {
  const absText = fmtFullPrice(Math.abs(amount));
  if (amount > 0) return `+${absText}`;
  if (amount < 0) return `−${absText}`;
  return absText;
}

interface DetailPhotoLightboxProps {
  listing: GradeListing;
  photoUrl: string;
  onClose: () => void;
}

function DetailPhotoLightbox({ listing, photoUrl, onClose }: DetailPhotoLightboxProps) {
  const dialogRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    dialogRef.current?.focus();

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);

    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      document.body.style.overflow = prevOverflow;
    };
  }, [onClose]);

  if (typeof document === 'undefined') return null;

  const gKey = gradeKey(listing.score);
  const subtitle = [listing.city, fmtFullPrice(listing.asking)].filter(Boolean).join(' · ');

  return createPortal(
    <div
      className="detail-lightbox-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="detail-lightbox-title"
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        className="detail-lightbox"
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="detail-lightbox-media">
          <img
            className="detail-lightbox-img"
            src={photoUrl}
            alt={`Street View exterior of ${listing.address}`}
            draggable={false}
          />
          <span className="detail-lightbox-badge">Street View</span>
          <button
            type="button"
            className="detail-lightbox-close"
            onClick={onClose}
            aria-label="Close photo"
          >
            <CloseIcon size={20} />
          </button>
        </div>

        <div className="detail-lightbox-caption">
          <div className="detail-lightbox-meta">
            <span className={`detail-lightbox-score grade-fill-${gKey}`}>
              {listing.score != null
                ? `${listing.score} · ${gradeWord(listing.score)}`
                : 'Unscored'}
            </span>
            <div className="detail-lightbox-text">
              <h2 id="detail-lightbox-title" className="fit">
                {listing.address}
              </h2>
              <p className="fit">{subtitle}</p>
            </div>
          </div>

          {listing.url && (
            <a
              className="detail-lightbox-source"
              href={listing.url}
              target="_blank"
              rel="noopener noreferrer"
            >
              <span>{listingSourceLabel(listing.url)}</span>
              <ExternalLinkIcon size={15} />
            </a>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}

export interface DetailPanelProps {
  listing: GradeListing | null;
  onClose?: () => void;
}

export function DetailPanel({ listing, onClose }: DetailPanelProps) {
  const { savedIds, toggleSave, compareIds, toggleCompare, setShowCompare } = useAppState();
  const panelRef = useRef<HTMLElement | null>(null);
  const [isPanelVisible, setIsPanelVisible] = useState<boolean>(() => {
    if (onClose) return true;
    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      return window.matchMedia('(min-width: 900px)').matches;
    }
    return true;
  });
  const [lightboxOpen, setLightboxOpen] = useState(false);

  const hasListing = Boolean(listing);
  const isModalSheet = Boolean(onClose);

  useEffect(() => {
    if (isModalSheet) {
      setIsPanelVisible(true);
      return;
    }
    const el = panelRef.current;
    if (!el) return;

    const measure = () => {
      const visible = el.getBoundingClientRect().width > 0;
      setIsPanelVisible((prev) => (prev === visible ? prev : visible));
    };
    measure();

    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [hasListing, isModalSheet]);

  const streetView = useStreetViewImage(listing, isPanelVisible);

  useEffect(() => {
    setLightboxOpen(false);
  }, [listing?.id]);

  useEffect(() => {
    if (streetView.status !== 'loaded') {
      setLightboxOpen(false);
    }
  }, [streetView.status]);

  const tags = useMemo(() => (listing ? buildDetailTags(listing) : []), [listing]);
  const comps = useMemo(
    () => (listing ? parseComps(listing.comps).slice(0, 3) : []),
    [listing],
  );
  const nearbyResales = useMemo(
    () => (listing?.nearby_resales ? listing.nearby_resales.slice(0, 5) : []),
    [listing],
  );
  const rateInsights = useMemo(
    () => (listing ? computeRateInsights(listing) : null),
    [listing],
  );

  if (!listing) {
    return (
      <aside ref={panelRef} className="detail-panel detail-panel-empty" aria-label="Home details">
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
  const priceFlag = resolvePriceFlag(listing);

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
    <aside ref={panelRef} className="detail-panel" aria-label={`Details for ${listing.address}`}>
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
          {listing.url && (
            <a
              className="detail-icon-btn"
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
            className={`detail-icon-btn detail-icon-btn-compare${inCompare ? ' is-active' : ''}`}
            onClick={handleCompareClick}
            aria-label={compareLabel}
            aria-pressed={inCompare}
            title={compareLabel}
          >
            <CompareIcon size={17} />
          </button>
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

          {streetView.status === 'loading' ? (
            <div
              className="detail-streetview-skeleton"
              role="status"
              aria-label="Loading Street View photo"
            >
              <span className="detail-streetview-badge">Street View</span>
              <span className="detail-streetview-loading-label">Loading exterior photo…</span>
            </div>
          ) : streetView.status === 'loaded' && streetView.objectUrl ? (
            <figure className="detail-streetview-figure">
              <button
                type="button"
                className="detail-streetview-btn"
                onClick={() => setLightboxOpen(true)}
                aria-label={`Expand Street View photo of ${listing.address}`}
              >
                <img
                  className="detail-streetview-img"
                  src={streetView.objectUrl}
                  alt={`Street View exterior of ${listing.address}`}
                  draggable={false}
                />
                <span className="detail-streetview-badge">Street View</span>
                <span className="detail-streetview-expand" aria-hidden="true">
                  <ExpandIcon size={16} />
                </span>
              </button>
            </figure>
          ) : streetView.status === 'error' ? (
            <div className="detail-streetview-alert" role="alert">
              <AlertTriangleIcon size={15} />
              <span>{streetView.errorMessage || 'Street View photo unavailable right now.'}</span>
            </div>
          ) : null}

          {isUnscored ? (
            <div className="detail-unscored-box">
              <p className="detail-unscored-title">Not enough nearby sales to grade</p>
              <p className="detail-unscored-copy">
                Fewer than 3 normal nearby home sales (skipping foreclosures and family hand-offs)
                closed within 1 mile in the last 365 days, so we cannot estimate a fair price or
                assign a score yet.
              </p>
            </div>
          ) : priceFlag === 'too_cheap' ? (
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
                  <strong>{PRICE_FLAG_COPY.too_cheap.heading}.</strong>
                  <span>{PRICE_FLAG_COPY.too_cheap.body}</span>
                </div>
              </div>
            </div>
          ) : priceFlag === 'low' ? (
            <div className="detail-too-cheap-wrap">
              {vs && (
                <p className="detail-verdict detail-verdict-caution">
                  <InfoIcon size={15} />
                  <span>
                    Asking is <strong>{vs.pct}% under</strong> what {listing.comps_used} nearby{' '}
                    {compsVerb} it&apos;s worth · priced low
                  </span>
                </p>
              )}
              <div className="detail-too-cheap-box is-caution" role="note">
                <InfoIcon size={18} className="detail-too-cheap-icon" />
                <div className="detail-too-cheap-copy">
                  <strong>{PRICE_FLAG_COPY.low.heading}.</strong>
                  <span>{PRICE_FLAG_COPY.low.body}</span>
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
                sanitizePlainReason(listing.reasons)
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
              {listing.estimate != null && rateInsights && (
                <span className="detail-price-sub">
                  Usually within ±{formatMissPct(rateInsights.missPct)}
                </span>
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
              {listing.offer != null &&
                rateInsights?.offerDiscountPct != null &&
                rateInsights.offerDiscountPct > 0 && (
                  <span className="detail-price-sub">
                    {rateInsights.offerDiscountPct.toFixed(1)}% off asking
                  </span>
                )}
            </div>
          </div>

          <RateBargainCard listing={listing} />

          <ConditionRepairsCard listing={listing} />

          <ScoreChecksSection listing={listing} />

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
            {listing.recent_sales_gap && (
              <p className="detail-sales-gap-note" role="note">
                <InfoIcon size={14} />
                <span>
                  Recent sales may be missing — county records for {listing.city || 'this city'} can
                  lag 2–4 months.
                </span>
              </p>
            )}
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

          <section className="detail-resales" aria-label="Nearby homes resold within 12 months">
            <span className="detail-comps-title">Nearby homes resold within 12 months</span>
            {nearbyResales.length > 0 ? (
              <ul className="detail-resales-list">
                {nearbyResales.map((resale) => (
                  <li
                    key={`${resale.address}-${resale.buy_date}-${resale.sell_date}`}
                    className="detail-resale-item"
                  >
                    <div className="detail-resale-head">
                      <strong className="fit">{resale.address}</strong>
                      <span className="detail-resale-dist">
                        {resale.dist_mi.toFixed(1)} mi away
                      </span>
                    </div>
                    <p className="detail-resale-prices">
                      Bought {fmtFullPrice(resale.buy_price)} in {fmtMonthYear(resale.buy_date)} →
                      Resold {fmtFullPrice(resale.sell_price)} in {fmtMonthYear(resale.sell_date)}
                    </p>
                    <p className="detail-resale-gap">
                      Gap: <strong>{fmtSignedPrice(resale.gap)}</strong> ·{' '}
                      {resale.left_after_costs >= 0
                        ? `~${fmtFullPrice(resale.left_after_costs)} left after ~8.5% typical buying & selling costs — to cover any remodel, loan payments, and profit`
                        : `~${fmtFullPrice(Math.abs(resale.left_after_costs))} short after ~8.5% typical buying & selling costs — before any remodel or loan payments`}
                    </p>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="detail-comps-empty">
                No nearby homes bought and resold within 12 months in our public sales records yet.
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

      {lightboxOpen && streetView.objectUrl && (
        <DetailPhotoLightbox
          listing={listing}
          photoUrl={streetView.objectUrl}
          onClose={() => setLightboxOpen(false)}
        />
      )}
    </aside>
  );
}
