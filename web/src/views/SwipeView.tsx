import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import { useAppState } from '@/context/AppStateContext';
import type { GradeListing } from '@/types/listing';
import {
  fmtFullPrice,
  fmtShortPrice,
  gradeColorVar,
  gradeKey,
  gradeWord,
  isNewToday,
  vsEstimatePct,
} from '@/lib/format';
import {
  AlertTriangleIcon,
  CloseIcon,
  HeartIcon,
  InfoIcon,
  LayersIcon,
} from '@/components/Icons';
import {
  buildSwipeDeck,
  formatCardFacts,
  getListingTags,
  getPlainChecks,
  getVerdictText,
  shortlistScoreColorVar,
} from '@/components/swipe/listingHelpers';
import { SwipeDetailSheet } from '@/components/swipe/SwipeDetailSheet';
import './SwipeView.css';

const DRAG_THRESHOLD_PX = 105;

function CardArtPattern() {
  return (
    <svg
      className="swipe-art-pattern"
      viewBox="0 0 320 200"
      preserveAspectRatio="xMidYMid slice"
      aria-hidden="true"
    >
      <g fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round">
        <path d="M-10 46 H330 M-10 112 H330 M-10 162 H330" />
        <path d="M58 -10 V210 M142 -10 V210 M236 -10 V210" />
        <path d="M18 205 L128 84 L214 58 L328 18" strokeWidth="2.8" />
        <circle cx="176" cy="96" r="6" fill="currentColor" stroke="none" />
        <circle cx="176" cy="96" r="16" strokeWidth="1.6" />
      </g>
    </svg>
  );
}

interface SwipeCardProps {
  listing: GradeListing;
  layer: 'top' | 'b1' | 'b2';
  dragX?: number;
  isDragging?: boolean;
  onPointerDown?: (e: PointerEvent<HTMLElement>) => void;
  onPointerMove?: (e: PointerEvent<HTMLElement>) => void;
  onPointerUp?: (e: PointerEvent<HTMLElement>) => void;
  onPointerCancel?: (e: PointerEvent<HTMLElement>) => void;
}

function SwipeCard({
  listing,
  layer,
  dragX = 0,
  isDragging = false,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onPointerCancel,
}: SwipeCardProps) {
  const gKey = gradeKey(listing.score);
  const vs = vsEstimatePct(listing.asking, listing.estimate);
  const tags = getListingTags(listing).slice(0, 3);
  const newFlag = isNewToday(listing);

  const badgeLabel = newFlag
    ? 'New today'
    : listing.score == null
      ? 'Unscored'
      : listing.days_listed != null
        ? `${listing.days_listed}d on market`
        : null;

  const isTop = layer === 'top';
  const dragStyle =
    isTop && dragX !== 0
      ? {
          transform: `translate3d(${dragX}px, ${Math.abs(dragX) * 0.04}px, 0) rotate(${dragX * 0.04}deg)`,
        }
      : undefined;

  const dragIntent =
    isTop && dragX > 36 ? 'save' : isTop && dragX < -36 ? 'skip' : null;

  return (
    <article
      className={`swipe-card is-${layer}${isDragging ? ' is-dragging' : ''}`}
      style={dragStyle}
      aria-hidden={!isTop}
      onPointerDown={isTop ? onPointerDown : undefined}
      onPointerMove={isTop ? onPointerMove : undefined}
      onPointerUp={isTop ? onPointerUp : undefined}
      onPointerCancel={isTop ? onPointerCancel : undefined}
    >
      <div className={`swipe-card-art grade-art-${gKey}`}>
        <CardArtPattern />

        {badgeLabel && <span className="swipe-card-badge">{badgeLabel}</span>}

        {dragIntent && (
          <span className={`swipe-drag-stamp is-${dragIntent}`}>
            {dragIntent === 'save' ? 'Save' : 'Skip'}
          </span>
        )}

        <div className="swipe-card-score">
          {listing.score != null ? (
            <>
              <strong>{listing.score}</strong>
              <span>{gradeWord(listing.score)}</span>
            </>
          ) : (
            <div className="swipe-card-unscored">
              <strong>—</strong>
              <span>Not enough nearby sales to grade</span>
            </div>
          )}
        </div>
      </div>

      <div className="swipe-card-body">
        <h3 className="swipe-card-address fit">{listing.address}</h3>
        <p className="swipe-card-facts fit">{formatCardFacts(listing)}</p>

        <div className="swipe-card-price-row">
          <strong className="swipe-card-price">{fmtFullPrice(listing.asking)}</strong>
          {vs && listing.too_cheap ? (
            <span className="swipe-card-vs is-problem">
              <AlertTriangleIcon size={15} />
              <span>{vs.pct}% under: too cheap?</span>
            </span>
          ) : vs && vs.direction === 'under' ? (
            <span className="swipe-card-vs is-under">{vs.pct}% under estimate</span>
          ) : vs && vs.direction === 'over' ? (
            <span className="swipe-card-vs is-problem">{vs.pct}% over estimate</span>
          ) : vs ? (
            <span className="swipe-card-vs is-neutral">At estimate</span>
          ) : null}
        </div>

        {tags.length > 0 && (
          <div className="swipe-card-tags">
            {tags.map((tag) => (
              <span key={tag.label} className={`swipe-tag is-${tag.variant}`}>
                {tag.label}
              </span>
            ))}
          </div>
        )}

        {listing.too_cheap ? (
          <div className="swipe-too-cheap-box" role="status">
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
          <p className="swipe-card-verdict">{getVerdictText(listing)}</p>
        )}
      </div>
    </article>
  );
}

export function SwipeView() {
  const {
    listings,
    loading,
    error,
    savedIds,
    skippedIds,
    toggleSave,
    skipListing,
    unskipListing,
    setSelectedId,
    setActiveTab,
    compareIds,
    toggleCompare,
    showCompare,
    setShowCompare,
    signInPromptOpen,
  } = useAppState();

  const [focusedId, setFocusedId] = useState<string | null>(null);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [showSkippedPanel, setShowSkippedPanel] = useState(false);
  const [dragX, setDragX] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const dragStartRef = useRef<{ x: number; y: number; pointerId: number } | null>(null);

  const deck = useMemo(
    () => buildSwipeDeck(listings, savedIds, skippedIds),
    [listings, savedIds, skippedIds],
  );

  const orderedDeck = useMemo(() => {
    if (deck.length === 0) return [];
    if (!focusedId) return deck;
    const idx = deck.findIndex((item) => item.id === focusedId);
    if (idx <= 0) return deck;
    return [...deck.slice(idx), ...deck.slice(0, idx)];
  }, [deck, focusedId]);

  const current = orderedDeck[0] ?? null;
  const peek1 = orderedDeck[1] ?? null;
  const peek2 = orderedDeck[2] ?? null;
  const upNext = orderedDeck.slice(0, 7);

  const savedListings = useMemo(() => {
    const byId = new Map(listings.map((item) => [item.id, item]));
    return [...savedIds]
      .reverse()
      .map((id) => byId.get(id))
      .filter((item): item is GradeListing => Boolean(item));
  }, [listings, savedIds]);

  const skippedListings = useMemo(() => {
    const byId = new Map(listings.map((item) => [item.id, item]));
    return [...skippedIds]
      .reverse()
      .map((id) => byId.get(id))
      .filter((item): item is GradeListing => Boolean(item));
  }, [listings, skippedIds]);

  const currentChecks = useMemo(
    () => (current ? getPlainChecks(current) : []),
    [current],
  );

  // Close inline details sheet if the current listing disappears.
  useEffect(() => {
    if (!current && detailsOpen) {
      setDetailsOpen(false);
    }
  }, [current, detailsOpen]);

  const advanceToNext = useCallback(() => {
    setFocusedId(orderedDeck[1]?.id ?? null);
    setDragX(0);
    setIsDragging(false);
  }, [orderedDeck]);

  const handleSaveCurrent = useCallback(() => {
    if (!current) return;
    setDetailsOpen(false);
    advanceToNext();
    toggleSave(current.id);
  }, [advanceToNext, current, toggleSave]);

  const handleSkipCurrent = useCallback(() => {
    if (!current) return;
    setDetailsOpen(false);
    advanceToNext();
    skipListing(current.id);
  }, [advanceToNext, current, skipListing]);

  const handleCompareShortlist = useCallback(() => {
    const targetIds = savedListings.slice(0, 3).map((item) => item.id);
    if (targetIds.length < 2) return;
    for (const id of compareIds) {
      if (!targetIds.includes(id)) {
        toggleCompare(id);
      }
    }
    for (const id of targetIds) {
      if (!compareIds.includes(id)) {
        toggleCompare(id);
      }
    }
    setShowCompare(true);
  }, [compareIds, savedListings, setShowCompare, toggleCompare]);

  // Keyboard shortcuts: ← skip, → save, ↑ details, Escape closes details.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (showCompare || signInPromptOpen) return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;

      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      if (event.key === 'Escape') {
        if (detailsOpen) {
          event.preventDefault();
          setDetailsOpen(false);
        }
        return;
      }

      if (!current) return;

      if (event.key === 'ArrowUp') {
        event.preventDefault();
        setDetailsOpen((prev) => !prev);
        return;
      }

      if (detailsOpen) return;

      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        handleSkipCurrent();
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        handleSaveCurrent();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    current,
    detailsOpen,
    handleSaveCurrent,
    handleSkipCurrent,
    showCompare,
    signInPromptOpen,
  ]);

  const handlePointerDown = (event: PointerEvent<HTMLElement>) => {
    if (event.button !== 0 && event.pointerType === 'mouse') return;
    dragStartRef.current = {
      x: event.clientX,
      y: event.clientY,
      pointerId: event.pointerId,
    };
    setIsDragging(true);
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const handlePointerMove = (event: PointerEvent<HTMLElement>) => {
    const start = dragStartRef.current;
    if (!start || start.pointerId !== event.pointerId) return;
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    // Ignore predominantly vertical scrolling gestures.
    if (Math.abs(dy) > Math.abs(dx) * 1.4 && Math.abs(dx) < 24) {
      return;
    }
    setDragX(dx);
  };

  const finishDrag = (event: PointerEvent<HTMLElement>) => {
    const start = dragStartRef.current;
    if (!start || start.pointerId !== event.pointerId) return;
    const finalDx = event.clientX - start.x;
    dragStartRef.current = null;
    setIsDragging(false);

    if (finalDx >= DRAG_THRESHOLD_PX) {
      handleSaveCurrent();
    } else if (finalDx <= -DRAG_THRESHOLD_PX) {
      handleSkipCurrent();
    } else {
      setDragX(0);
    }
  };

  const handleRestoreAllSkipped = () => {
    const firstRestored = skippedListings[0]?.id ?? null;
    for (const item of skippedListings) {
      unskipListing(item.id);
    }
    setShowSkippedPanel(false);
    if (firstRestored) {
      setFocusedId(firstRestored);
    }
  };

  if (loading) {
    return (
      <section className="swipe-view" aria-label="New for you">
        <div className="swipe-phone-head">
          <h1>New for you</h1>
          <span>Loading...</span>
        </div>
        <div className="swipe-state-card">
          <span className="swipe-state-icon" aria-hidden="true">
            <LayersIcon size={22} />
          </span>
          <h2>Loading your homes</h2>
          <p>Fetching graded OC listings and preparing your swipe deck.</p>
        </div>
      </section>
    );
  }

  if (error) {
    return (
      <section className="swipe-view" aria-label="New for you">
        <div className="swipe-phone-head">
          <h1>New for you</h1>
          <span>Offline</span>
        </div>
        <div className="swipe-state-card">
          <span className="swipe-state-icon is-warn" aria-hidden="true">
            <AlertTriangleIcon size={22} />
          </span>
          <h2>Could not load listings</h2>
          <p>{error}</p>
          <button
            type="button"
            className="swipe-primary-pill"
            onClick={() => setActiveTab('list')}
          >
            Go to All homes
          </button>
        </div>
      </section>
    );
  }

  if (!current) {
    return (
      <section className="swipe-view" aria-label="New for you">
        <div className="swipe-phone-head">
          <h1>New for you</h1>
          <span>0 left</span>
        </div>

        <div className="swipe-state-card">
          <span className="swipe-state-icon" aria-hidden="true">
            <LayersIcon size={22} />
          </span>
          <h2>{listings.length === 0 ? 'No active listings yet' : 'All caught up'}</h2>
          <p>
            {listings.length === 0
              ? 'Check back once active OC listings are graded.'
              : `You reviewed all ${listings.length} active homes · ${savedListings.length} saved · ${skippedListings.length} skipped.`}
          </p>

          <div className="swipe-state-actions">
            {skippedListings.length > 0 && (
              <button
                type="button"
                className="swipe-primary-pill"
                onClick={() => setShowSkippedPanel((prev) => !prev)}
              >
                {showSkippedPanel
                  ? 'Hide skipped homes'
                  : `Review skipped (${skippedListings.length})`}
              </button>
            )}
            <button
              type="button"
              className="swipe-outline-pill"
              onClick={() => setActiveTab('list')}
            >
              Browse All homes
            </button>
            {savedListings.length >= 2 && (
              <button
                type="button"
                className="swipe-neutral-pill"
                onClick={handleCompareShortlist}
              >
                Compare saved ({Math.min(3, savedListings.length)})
              </button>
            )}
          </div>

          {showSkippedPanel && skippedListings.length > 0 && (
            <div className="swipe-skipped-list">
              <div className="swipe-skipped-head">
                <span>Skipped homes</span>
                <button
                  type="button"
                  className="swipe-restore-all"
                  onClick={handleRestoreAllSkipped}
                >
                  Restore all to deck
                </button>
              </div>
              {skippedListings.map((item) => {
                const gKey = gradeKey(item.score);
                return (
                  <div key={item.id} className="swipe-skipped-row">
                    <span className={`swipe-mini-chip grade-fill-${gKey}`}>
                      {item.score != null ? item.score : '—'}
                    </span>
                    <div className="swipe-skipped-meta">
                      <strong className="fit">{item.address}</strong>
                      <span className="fit">
                        {item.city} · {fmtShortPrice(item.asking)}
                      </span>
                    </div>
                    <button
                      type="button"
                      className="swipe-restore-btn"
                      onClick={() => {
                        unskipListing(item.id);
                        setFocusedId(item.id);
                      }}
                    >
                      Restore
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>
    );
  }

  return (
    <section className="swipe-view" aria-label="New for you">
      <div className="swipe-phone-head">
        <h1>New for you</h1>
        <span>{orderedDeck.length} left</span>
      </div>

      <div className="swipe-layout">
        {/* Left column: Up next queue (desktop) */}
        <aside className="swipe-queue-panel" aria-label="Up next queue">
          <div className="swipe-panel-head">
            <h2>Up next</h2>
            <span className="swipe-panel-count">{orderedDeck.length} left</span>
          </div>

          <ul className="swipe-queue-list">
            {upNext.map((item, idx) => {
              const gKey = gradeKey(item.score);
              const isCurrent = idx === 0;
              return (
                <li key={item.id}>
                  <button
                    type="button"
                    className={`swipe-queue-item${isCurrent ? ' is-current' : ''}`}
                    aria-current={isCurrent ? 'true' : undefined}
                    onClick={() => setFocusedId(item.id)}
                  >
                    <span className={`swipe-mini-chip grade-fill-${gKey}`}>
                      {item.score != null ? item.score : '—'}
                    </span>
                    <span className="swipe-queue-text">
                      <strong className="fit">{item.address}</strong>
                      <em className="fit">{item.city}</em>
                    </span>
                    <span className="swipe-queue-price">{fmtShortPrice(item.asking)}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </aside>

        {/* Center column: Card stack + controls + keyboard hints */}
        <div className="swipe-center">
          <div className="swipe-stack" aria-live="polite">
            {peek2 && <SwipeCard listing={peek2} layer="b2" />}
            {peek1 && <SwipeCard listing={peek1} layer="b1" />}
            <SwipeCard
              listing={current}
              layer="top"
              dragX={dragX}
              isDragging={isDragging}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={finishDrag}
              onPointerCancel={finishDrag}
            />
          </div>

          <div className="swipe-controls" role="group" aria-label="Swipe actions">
            <button
              type="button"
              className="swipe-btn-skip"
              onClick={handleSkipCurrent}
              aria-label={`Skip ${current.address}`}
              title="Skip (Left arrow)"
            >
              <CloseIcon size={22} />
            </button>

            <button
              type="button"
              className="swipe-btn-info"
              onClick={() => setDetailsOpen(true)}
              aria-label={`Details for ${current.address}`}
              title="Details (Up arrow)"
            >
              <InfoIcon size={20} />
            </button>

            <button
              type="button"
              className="swipe-btn-save"
              onClick={handleSaveCurrent}
              aria-label={`Save ${current.address}`}
              title="Save (Right arrow)"
            >
              <HeartIcon size={26} />
            </button>
          </div>

          <p className="swipe-keys" aria-hidden="true">
            <kbd>←</kbd> skip · <kbd>→</kbd> save · <kbd>↑</kbd> details
          </p>
        </div>

        {/* Right column: Your shortlist + Why <score>? (desktop) */}
        <div className="swipe-right-col">
          <aside className="swipe-side-panel" aria-label="Your shortlist">
            <div className="swipe-panel-head">
              <h2>Your shortlist</h2>
              {savedListings.length > 0 && (
                <button
                  type="button"
                  className="swipe-panel-link"
                  onClick={() => setActiveTab('saved')}
                >
                  All {savedListings.length}
                </button>
              )}
            </div>

            {savedListings.length === 0 ? (
              <p className="swipe-shortlist-empty">
                Save homes you like and compare your top 2 or 3 side by side.
              </p>
            ) : (
              <>
                <ul className="swipe-shortlist-items">
                  {savedListings.slice(0, 4).map((item) => (
                    <li key={item.id} className="swipe-shortlist-row">
                      <button
                        type="button"
                        className="swipe-shortlist-main"
                        onClick={() => {
                          setSelectedId(item.id);
                          setActiveTab('list');
                        }}
                      >
                        <strong
                          className="swipe-shortlist-score"
                          style={{ color: shortlistScoreColorVar(item.score) }}
                        >
                          {item.score != null ? item.score : '—'}
                        </strong>
                        <span className="swipe-shortlist-meta">
                          <span className="swipe-shortlist-addr fit">{item.address}</span>
                          <span className="swipe-shortlist-sub">
                            <em className="fit">{item.city}</em>
                            <span>· {fmtShortPrice(item.asking)}</span>
                          </span>
                        </span>
                      </button>

                      <button
                        type="button"
                        className="swipe-shortlist-remove"
                        onClick={() => toggleSave(item.id)}
                        aria-label={`Remove ${item.address} from shortlist`}
                      >
                        <CloseIcon size={15} />
                      </button>
                    </li>
                  ))}
                </ul>

                {savedListings.length >= 2 && (
                  <button
                    type="button"
                    className="swipe-compare-btn"
                    onClick={handleCompareShortlist}
                  >
                    Compare these {Math.min(3, savedListings.length)}
                  </button>
                )}
              </>
            )}
          </aside>

          <aside className="swipe-side-panel" aria-label="Score breakdown">
            <h2>{current.score != null ? `Why ${current.score}?` : 'Why no score?'}</h2>
            <p className="swipe-why-sub">
              {current.score != null
                ? 'Six checks, each out of 100. Price counts most.'
                : 'Fewer than 3 similar recent sales within a mile.'}
            </p>

            <div className="swipe-why-list">
              {currentChecks.map((check) => (
                <div key={check.key} className="swipe-check-row">
                  <span className="swipe-check-name">
                    {check.label} <em>{check.weight}</em>
                  </span>
                  <span className="swipe-check-bar" aria-hidden="true">
                    <span
                      style={{
                        width:
                          check.score != null
                            ? `${Math.max(0, Math.min(100, check.score))}%`
                            : '0%',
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
          </aside>
        </div>
      </div>

      {detailsOpen && (
        <SwipeDetailSheet
          listing={current}
          saved={savedIds.has(current.id)}
          inCompare={compareIds.includes(current.id)}
          onClose={() => setDetailsOpen(false)}
          onSave={handleSaveCurrent}
          onSkip={handleSkipCurrent}
          onCompare={() => {
            if (!compareIds.includes(current.id)) {
              toggleCompare(current.id);
            }
            setDetailsOpen(false);
            setShowCompare(true);
          }}
          onViewOnMap={() => {
            setDetailsOpen(false);
            setSelectedId(current.id);
            setActiveTab('map');
          }}
        />
      )}
    </section>
  );
}
