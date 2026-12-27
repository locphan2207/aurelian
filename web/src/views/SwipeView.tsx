import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { useAppState } from '@/context/AppStateContext';
import type { GradeListing } from '@/types/listing';
import {
  fmtFullPrice,
  fmtMonthly,
  fmtShortPrice,
  gradeColorVar,
  gradeKey,
  gradeWord,
  isNewToday,
  listingSourceLabel,
  listingSourceShortLabel,
  PRICE_FLAG_COPY,
  resolvePriceFlag,
  vsEstimatePct,
} from '@/lib/format';
import { getConditionDisplay } from '@/lib/repairs';
import {
  AlertTriangleIcon,
  CloseIcon,
  ExpandIcon,
  ExternalLinkIcon,
  HeartIcon,
  InfoIcon,
  LayersIcon,
} from '@/components/Icons';
import {
  buildGraticule,
  buildProjection,
  type GraticuleLines,
  type MapProjection,
} from '@/components/map/projection';
import {
  fetchRawRoadsPayload,
  parseRoadsPayload,
  type RoadsVectorData,
} from '@/components/map/layers';
import {
  buildSwipeDeck,
  formatCardFacts,
  formatCardOpenYard,
  getListingTags,
  getPlainChecks,
  getVerdictText,
  SHORT_CHECK_LABELS,
  shortlistScoreColorVar,
} from '@/components/swipe/listingHelpers';
import {
  useStreetViewImage,
  type StreetViewState,
} from '@/components/swipe/useStreetViewImage';
import { SwipeDetailSheet } from '@/components/swipe/SwipeDetailSheet';
import { ScoreChecksSection } from '@/components/ScoreChecksSection';
import './SwipeView.css';

const SWIPE_EXIT_MS = 240;
const FLICK_VELOCITY_PX_PER_MS = 0.42;
const FLICK_MIN_DISTANCE_PX = 32;
const PHOTO_TAP_MAX_DIST_PX = 8;

type SwipeDirection = 'save' | 'skip';

interface DragSession {
  pointerId: number;
  startX: number;
  startY: number;
  lastX: number;
  lastTime: number;
  velocityX: number;
  cardWidth: number;
  startedInPhoto: boolean;
  maxDistSq: number;
}

interface CardMiniMapProps {
  listing: GradeListing;
  projection: MapProjection;
  roadsData: RoadsVectorData | null;
  graticule: GraticuleLines;
}

function CardMiniMap({ listing, projection, roadsData, graticule }: CardMiniMapProps) {
  const hasCoords =
    listing.lon != null &&
    listing.lat != null &&
    Number.isFinite(listing.lon) &&
    Number.isFinite(listing.lat);

  if (!hasCoords) {
    return <div className="swipe-art-glow" aria-hidden="true" />;
  }

  const { x: wx, y: wy } = projection.project(listing.lon!, listing.lat!);
  // ~1.15 miles tall by ~1.84 miles wide around the house in world coordinates
  const viewH = Math.max(24, (1.15 / 69) * projection.scale);
  const viewW = viewH * 1.6;
  // Place house marker at (56% across, 44% down) so it stays clear of the score and badge
  const vx = wx - viewW * 0.56;
  const vy = wy - viewH * 0.44;
  const unit = viewW / 320;

  const roadsScaleX = roadsData && roadsData.w > 0 ? projection.w / roadsData.w : 1;
  const roadsScaleY = roadsData && roadsData.h > 0 ? projection.h / roadsData.h : 1;

  return (
    <svg
      className="swipe-art-pattern"
      viewBox={`${vx} ${vy} ${viewW} ${viewH}`}
      preserveAspectRatio="xMidYMid slice"
      aria-hidden="true"
    >
      <g fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
        <g strokeOpacity={0.25}>
          {graticule.vertical.map((x, idx) => (
            <line
              key={`cv-${idx}`}
              x1={x}
              y1={vy - viewH}
              x2={x}
              y2={vy + viewH * 2}
              strokeWidth={1}
              vectorEffect="non-scaling-stroke"
            />
          ))}
          {graticule.horizontal.map((y, idx) => (
            <line
              key={`ch-${idx}`}
              x1={vx - viewW}
              y1={y}
              x2={vx + viewW * 2}
              y2={y}
              strokeWidth={1}
              vectorEffect="non-scaling-stroke"
            />
          ))}
        </g>

        {roadsData && (
          <g transform={`scale(${roadsScaleX} ${roadsScaleY})`}>
            {roadsData.roads.minor && (
              <path
                d={roadsData.roads.minor}
                strokeWidth={1.3}
                strokeOpacity={0.55}
                vectorEffect="non-scaling-stroke"
              />
            )}
            {roadsData.roads.major && (
              <path
                d={roadsData.roads.major}
                strokeWidth={2.2}
                strokeOpacity={0.85}
                vectorEffect="non-scaling-stroke"
              />
            )}
            {roadsData.roads.freeway && (
              <path
                d={roadsData.roads.freeway}
                strokeWidth={4.2}
                strokeOpacity={0.95}
                vectorEffect="non-scaling-stroke"
              />
            )}
          </g>
        )}

        <circle
          cx={wx}
          cy={wy}
          r={16 * unit}
          strokeWidth={1.8}
          vectorEffect="non-scaling-stroke"
        />
        <circle cx={wx} cy={wy} r={5.5 * unit} fill="currentColor" stroke="none" />
      </g>
    </svg>
  );
}

interface SwipePhotoLightboxProps {
  listing: GradeListing;
  photoUrl: string;
  onClose: () => void;
}

function SwipePhotoLightbox({ listing, photoUrl, onClose }: SwipePhotoLightboxProps) {
  const dialogRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    dialogRef.current?.focus();
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, []);

  const gKey = gradeKey(listing.score);

  return createPortal(
    <div
      className="swipe-lightbox-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="swipe-lightbox-title"
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        className="swipe-lightbox"
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="swipe-lightbox-media">
          <img
            className="swipe-lightbox-img"
            src={photoUrl}
            alt={`Street view of ${listing.address}`}
            draggable={false}
          />
          <button
            type="button"
            className="swipe-lightbox-close"
            onClick={onClose}
            aria-label="Close photo"
          >
            <CloseIcon size={20} />
          </button>
        </div>

        <div className="swipe-lightbox-caption">
          <div className="swipe-lightbox-meta">
            <span className={`swipe-lightbox-score grade-fill-${gKey}`}>
              {listing.score != null
                ? `${listing.score} · ${gradeWord(listing.score)}`
                : 'Unscored'}
            </span>
            <div className="swipe-lightbox-text">
              <h2 id="swipe-lightbox-title" className="fit">
                {listing.address}
              </h2>
              <p className="fit">
                {listing.city} · {fmtFullPrice(listing.asking)}
              </p>
            </div>
          </div>

          {listing.url && (
            <a
              className="swipe-lightbox-source"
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

interface SwipeCardProps {
  listing: GradeListing;
  layer: 'top' | 'b1' | 'b2';
  projection: MapProjection;
  roadsData: RoadsVectorData | null;
  graticule: GraticuleLines;
  streetView?: StreetViewState;
  dragX?: number;
  isDragging?: boolean;
  exitDirection?: SwipeDirection | null;
  onOpenPhoto?: () => void;
  onPointerDown?: (e: PointerEvent<HTMLElement>) => void;
  onPointerMove?: (e: PointerEvent<HTMLElement>) => void;
  onPointerUp?: (e: PointerEvent<HTMLElement>) => void;
  onPointerCancel?: (e: PointerEvent<HTMLElement>) => void;
}

function SwipeCard({
  listing,
  layer,
  projection,
  roadsData,
  graticule,
  streetView,
  dragX = 0,
  isDragging = false,
  exitDirection = null,
  onOpenPhoto,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onPointerCancel,
}: SwipeCardProps) {
  const isTop = layer === 'top';
  const [photoReady, setPhotoReady] = useState(false);

  useEffect(() => {
    setPhotoReady(false);
  }, [streetView?.objectUrl]);

  const gKey = gradeKey(listing.score);
  const vs = vsEstimatePct(listing.asking, listing.estimate);
  const priceFlag = resolvePriceFlag(listing);
  const condition = getConditionDisplay(listing);
  const conditionTag = {
    label: condition.label,
    variant:
      condition.status === 'fixer'
        ? ('caution' as const)
        : condition.status === 'remodeled'
          ? ('good' as const)
          : ('neutral' as const),
  };
  const tags = [...getListingTags(listing).slice(0, 2), conditionTag];
  const checks = useMemo(() => getPlainChecks(listing), [listing]);
  const openYardText = formatCardOpenYard(listing);
  const newFlag = isNewToday(listing);
  const hasPhoto = isTop && Boolean(streetView?.objectUrl) && photoReady;

  const badgeLabel = newFlag
    ? 'New today'
    : listing.score == null
      ? 'Unscored'
      : listing.days_listed != null
        ? `${listing.days_listed}d on market`
        : null;

  const dragStyle =
    isTop && !exitDirection && dragX !== 0
      ? {
          transform: `translate3d(${dragX}px, ${Math.abs(dragX) * 0.04}px, 0) rotate(${dragX * 0.04}deg)`,
        }
      : undefined;

  const dragIntent: SwipeDirection | null = isTop
    ? exitDirection ?? (dragX > 32 ? 'save' : dragX < -32 ? 'skip' : null)
    : null;

  const cardClasses = [
    'swipe-card',
    `is-${layer}`,
    isDragging ? 'is-dragging' : '',
    isTop && exitDirection ? `is-exiting is-exiting-${exitDirection}` : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <article
      className={cardClasses}
      style={dragStyle}
      aria-hidden={!isTop}
      onPointerDown={isTop ? onPointerDown : undefined}
      onPointerMove={isTop ? onPointerMove : undefined}
      onPointerUp={isTop ? onPointerUp : undefined}
      onPointerCancel={isTop ? onPointerCancel : undefined}
      onLostPointerCapture={isTop ? onPointerUp : undefined}
    >
      <div className={`swipe-card-art grade-art-${gKey}${hasPhoto ? ' has-photo' : ''}`}>
        <CardMiniMap
          listing={listing}
          projection={projection}
          roadsData={roadsData}
          graticule={graticule}
        />

        {isTop && streetView?.objectUrl && (
          <img
            className={`swipe-card-photo${photoReady ? ' is-ready' : ''}`}
            src={streetView.objectUrl}
            alt={`Street view of ${listing.address}`}
            draggable={false}
            onLoad={() => setPhotoReady(true)}
          />
        )}

        <div className="swipe-card-art-top">
          <div className="swipe-card-art-left">
            {dragIntent ? (
              <span className={`swipe-drag-stamp is-${dragIntent}`}>
                {dragIntent === 'save' ? 'Save' : 'Skip'}
              </span>
            ) : isTop && streetView?.status === 'error' && streetView.errorMessage ? (
              <div className="swipe-photo-alert" role="alert">
                <InfoIcon size={13} />
                <span>{streetView.errorMessage}</span>
              </div>
            ) : null}
          </div>

          {badgeLabel && <span className="swipe-card-badge">{badgeLabel}</span>}
        </div>

        <div className={`swipe-card-score${hasPhoto ? ' is-photo-pill' : ''}`}>
          {listing.score != null ? (
            hasPhoto ? (
              <div className="swipe-score-pill">
                <span className={`swipe-score-pill-num grade-fill-${gKey}`}>
                  {listing.score}
                </span>
                <span className="swipe-score-pill-word">{gradeWord(listing.score)}</span>
              </div>
            ) : (
              <>
                <strong>{listing.score}</strong>
                <span>{gradeWord(listing.score)}</span>
              </>
            )
          ) : (
            <div className="swipe-card-unscored">
              <strong>—</strong>
              <span>Not enough nearby sales to grade</span>
            </div>
          )}
        </div>

        {hasPhoto && onOpenPhoto && (
          <button
            type="button"
            className="swipe-photo-expand-btn"
            aria-label={`View larger photo of ${listing.address}`}
            title="View larger photo"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={onOpenPhoto}
          >
            <ExpandIcon size={17} />
          </button>
        )}
      </div>

      <div className="swipe-card-body">
        <div className="swipe-card-head">
          <h3 className="swipe-card-address fit">{listing.address}</h3>
          <p className="swipe-card-facts fit">{formatCardFacts(listing)}</p>
        </div>

        <div className="swipe-card-price-row">
          <strong className="swipe-card-price">{fmtFullPrice(listing.asking)}</strong>
          {vs && priceFlag === 'too_cheap' ? (
            <span className="swipe-card-vs is-problem">
              <AlertTriangleIcon size={15} />
              <span>{vs.pct}% under: too cheap?</span>
            </span>
          ) : vs && priceFlag === 'low' ? (
            <span className="swipe-card-vs is-caution">
              <InfoIcon size={15} />
              <span>{vs.pct}% under · priced low</span>
            </span>
          ) : vs && vs.direction === 'under' ? (
            <span className="swipe-card-vs is-under">{vs.pct}% under estimate</span>
          ) : vs && vs.direction === 'over' ? (
            <span className="swipe-card-vs is-problem">{vs.pct}% over estimate</span>
          ) : vs ? (
            <span className="swipe-card-vs is-neutral">At estimate</span>
          ) : null}
        </div>

        <div className="swipe-card-metrics" aria-label="Key home numbers">
          <div className="swipe-metric-tile">
            <span>Worth about</span>
            <strong>{fmtFullPrice(listing.estimate)}</strong>
          </div>
          <div className="swipe-metric-tile">
            <span>Offer about</span>
            <strong className={listing.offer != null ? 'is-offer' : undefined}>
              {fmtFullPrice(listing.offer)}
            </strong>
          </div>
          <div className="swipe-metric-tile">
            <span>Est. payment</span>
            <strong>{fmtMonthly(listing.monthly)}</strong>
          </div>
          <div className="swipe-metric-tile">
            <span>Open yard</span>
            <strong>{openYardText}</strong>
          </div>
        </div>

        <div className="swipe-card-checks" aria-label="Score checks summary">
          {checks.map((check) => (
            <span
              key={check.key}
              className="swipe-mini-check"
              title={`${check.label} (${check.weight}): ${
                check.score != null ? `${check.score}/100` : 'No data'
              } — ${check.reason}`}
            >
              <span
                className="swipe-mini-check-dot"
                style={{ backgroundColor: gradeColorVar(check.score) }}
                aria-hidden="true"
              />
              <span className="swipe-mini-check-label">{SHORT_CHECK_LABELS[check.key]}</span>
              <strong className="swipe-mini-check-val">
                {check.score != null ? check.score : '—'}
              </strong>
            </span>
          ))}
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

        {priceFlag === 'too_cheap' ? (
          <div className="swipe-too-cheap-box" role="status">
            <AlertTriangleIcon size={18} />
            <div>
              <strong>{PRICE_FLAG_COPY.too_cheap.heading}</strong>
              <span>{PRICE_FLAG_COPY.too_cheap.body}</span>
            </div>
          </div>
        ) : priceFlag === 'low' ? (
          <div className="swipe-too-cheap-box is-caution" role="note">
            <InfoIcon size={18} />
            <div>
              <strong>{PRICE_FLAG_COPY.low.heading}</strong>
              <span>{PRICE_FLAG_COPY.low.body}</span>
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
    checkAddressOpen,
    howScoringOpen,
    openHowScoring,
  } = useAppState();

  const [focusedId, setFocusedId] = useState<string | null>(null);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [photoLightboxOpen, setPhotoLightboxOpen] = useState(false);
  const [showSkippedPanel, setShowSkippedPanel] = useState(false);
  const [dragX, setDragX] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const [exitState, setExitState] = useState<{ id: string; direction: SwipeDirection } | null>(
    null,
  );
  const [rawRoadsPayload, setRawRoadsPayload] = useState<unknown | null>(null);

  const dragSessionRef = useRef<DragSession | null>(null);
  const exitTimerRef = useRef<number | null>(null);
  const pendingExitRef = useRef<{
    id: string;
    direction: SwipeDirection;
    nextId: string | null;
  } | null>(null);

  useEffect(() => {
    let active = true;
    void fetchRawRoadsPayload().then((payload) => {
      if (active && payload) setRawRoadsPayload(payload);
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    return () => {
      if (exitTimerRef.current != null) {
        window.clearTimeout(exitTimerRef.current);
      }
    };
  }, []);

  const projection = useMemo(() => buildProjection(listings, null), [listings]);
  const graticule = useMemo(() => buildGraticule(projection), [projection]);
  const roadsData = useMemo(
    () => (rawRoadsPayload ? parseRoadsPayload(rawRoadsPayload, projection) : null),
    [rawRoadsPayload, projection],
  );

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

  const topStreetView = useStreetViewImage(current, Boolean(current));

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

  // Close inline details sheet if the current listing disappears.
  useEffect(() => {
    if (!current && detailsOpen) {
      setDetailsOpen(false);
    }
  }, [current, detailsOpen]);

  // Close photo lightbox when the top listing or its loaded photo changes.
  useEffect(() => {
    setPhotoLightboxOpen(false);
  }, [current?.id, topStreetView.objectUrl]);

  const flushPendingExit = useCallback(() => {
    if (exitTimerRef.current != null) {
      window.clearTimeout(exitTimerRef.current);
      exitTimerRef.current = null;
    }
    const pending = pendingExitRef.current;
    if (!pending) return;
    pendingExitRef.current = null;
    setExitState(null);
    setDragX(0);
    setIsDragging(false);
    setFocusedId(pending.nextId);
    if (pending.direction === 'save') {
      toggleSave(pending.id);
    } else {
      skipListing(pending.id);
    }
  }, [skipListing, toggleSave]);

  const triggerSwipeExit = useCallback(
    (direction: SwipeDirection) => {
      if (!current || pendingExitRef.current) return;
      const targetId = current.id;
      const nextId = orderedDeck[1]?.id ?? null;
      dragSessionRef.current = null;
      setDetailsOpen(false);
      setPhotoLightboxOpen(false);
      setIsDragging(false);
      pendingExitRef.current = { id: targetId, direction, nextId };
      setExitState({ id: targetId, direction });
      exitTimerRef.current = window.setTimeout(() => {
        flushPendingExit();
      }, SWIPE_EXIT_MS);
    },
    [current, flushPendingExit, orderedDeck],
  );

  const handleSaveCurrent = useCallback(() => {
    triggerSwipeExit('save');
  }, [triggerSwipeExit]);

  const handleSkipCurrent = useCallback(() => {
    triggerSwipeExit('skip');
  }, [triggerSwipeExit]);

  const handleToggleDetails = useCallback(() => {
    if (!current || pendingExitRef.current) return;
    setDetailsOpen((prev) => !prev);
  }, [current]);

  const handleOpenPhotoLightbox = useCallback(() => {
    if (!current || !topStreetView.objectUrl || pendingExitRef.current) return;
    setPhotoLightboxOpen(true);
  }, [current, topStreetView.objectUrl]);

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

  // Keyboard shortcuts: ← skip, → save, ↑ details, ↓/Escape closes details or photo lightbox.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (showCompare || signInPromptOpen || checkAddressOpen || howScoringOpen) return;
      if (event.metaKey || event.ctrlKey || event.altKey || event.repeat) return;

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
        if (photoLightboxOpen) {
          event.preventDefault();
          setPhotoLightboxOpen(false);
          return;
        }
        if (detailsOpen) {
          event.preventDefault();
          setDetailsOpen(false);
        }
        return;
      }

      if (photoLightboxOpen) return;

      if (event.key === 'ArrowDown' && detailsOpen) {
        event.preventDefault();
        setDetailsOpen(false);
        return;
      }

      if (!current) return;

      if (event.key === 'ArrowUp') {
        event.preventDefault();
        setDetailsOpen((prev) => !prev);
        return;
      }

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
    checkAddressOpen,
    current,
    detailsOpen,
    handleSaveCurrent,
    handleSkipCurrent,
    howScoringOpen,
    photoLightboxOpen,
    showCompare,
    signInPromptOpen,
  ]);

  const handlePointerDown = (event: PointerEvent<HTMLElement>) => {
    if (pendingExitRef.current) return;
    if (event.button !== 0 && event.pointerType === 'mouse') return;
    const targetEl = event.target as HTMLElement | null;
    const startedInPhoto = Boolean(targetEl?.closest('.swipe-card-art.has-photo'));
    const rect = event.currentTarget.getBoundingClientRect();
    dragSessionRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      lastX: event.clientX,
      lastTime: performance.now(),
      velocityX: 0,
      cardWidth: rect.width > 0 ? rect.width : 360,
      startedInPhoto,
      maxDistSq: 0,
    };
    setIsDragging(true);
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Ignore synthetic pointer events without active pointerId.
    }
  };

  const handlePointerMove = (event: PointerEvent<HTMLElement>) => {
    const session = dragSessionRef.current;
    if (!session || session.pointerId !== event.pointerId) return;
    const now = performance.now();
    const dt = now - session.lastTime;
    if (dt > 0) {
      const instVx = (event.clientX - session.lastX) / dt;
      session.velocityX = session.velocityX * 0.35 + instVx * 0.65;
      session.lastX = event.clientX;
      session.lastTime = now;
    }
    const dx = event.clientX - session.startX;
    const dy = event.clientY - session.startY;
    const distSq = dx * dx + dy * dy;
    if (distSq > session.maxDistSq) {
      session.maxDistSq = distSq;
    }
    setDragX(dx);
  };

  const finishDrag = (event: PointerEvent<HTMLElement>) => {
    const session = dragSessionRef.current;
    if (!session || session.pointerId !== event.pointerId) return;
    dragSessionRef.current = null;

    try {
      if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
    } catch {
      // Ignore pointer capture release errors.
    }

    // pointercancel can report clientX = 0 on mobile browsers; use last tracked X in that case.
    const endX =
      event.type === 'pointercancel' && event.clientX === 0 ? session.lastX : event.clientX;
    const endY =
      event.type === 'pointercancel' && event.clientY === 0 ? session.startY : event.clientY;
    const finalDx = endX - session.startX;
    const finalDy = endY - session.startY;
    const finalDistSq = Math.max(session.maxDistSq, finalDx * finalDx + finalDy * finalDy);
    const distThreshold = Math.min(105, Math.max(58, session.cardWidth * 0.22));
    const shouldSave =
      finalDx >= distThreshold ||
      (finalDx >= FLICK_MIN_DISTANCE_PX && session.velocityX >= FLICK_VELOCITY_PX_PER_MS);
    const shouldSkip =
      finalDx <= -distThreshold ||
      (finalDx <= -FLICK_MIN_DISTANCE_PX && session.velocityX <= -FLICK_VELOCITY_PX_PER_MS);

    setIsDragging(false);

    if (shouldSave) {
      triggerSwipeExit('save');
    } else if (shouldSkip) {
      triggerSwipeExit('skip');
    } else {
      setDragX(0);
      if (
        event.type === 'pointerup' &&
        session.startedInPhoto &&
        finalDistSq < PHOTO_TAP_MAX_DIST_PX * PHOTO_TAP_MAX_DIST_PX
      ) {
        handleOpenPhotoLightbox();
      }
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

  const renderPhoneHead = (countText: string) => (
    <div className="swipe-phone-head">
      <h1>New for you</h1>
      <div className="swipe-phone-head-meta">
        <span>{countText}</span>
        <button
          type="button"
          className="swipe-phone-guide-btn"
          onClick={openHowScoring}
          aria-label="How scores work"
        >
          <InfoIcon size={18} />
        </button>
      </div>
    </div>
  );

  if (loading) {
    return (
      <section className="swipe-view" aria-label="New for you">
        {renderPhoneHead('Loading...')}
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
        {renderPhoneHead('Offline')}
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
        {renderPhoneHead('0 left')}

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
      {renderPhoneHead(`${orderedDeck.length} left`)}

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

        {/* Center column: Card stack + controls + keyboard/click shortcuts */}
        <div className="swipe-center">
          <div
            className={`swipe-stack${exitState ? ' is-exiting' : ''}`}
            aria-live="polite"
          >
            {peek2 && (
              <SwipeCard
                key={peek2.id}
                listing={peek2}
                layer="b2"
                projection={projection}
                roadsData={roadsData}
                graticule={graticule}
              />
            )}
            {peek1 && (
              <SwipeCard
                key={peek1.id}
                listing={peek1}
                layer="b1"
                projection={projection}
                roadsData={roadsData}
                graticule={graticule}
              />
            )}
            <SwipeCard
              key={current.id}
              listing={current}
              layer="top"
              projection={projection}
              roadsData={roadsData}
              graticule={graticule}
              streetView={topStreetView}
              dragX={dragX}
              isDragging={isDragging}
              exitDirection={exitState?.id === current.id ? exitState.direction : null}
              onOpenPhoto={handleOpenPhotoLightbox}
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
              disabled={Boolean(exitState)}
              aria-label={`Skip ${current.address}`}
              title="Skip (Left arrow)"
            >
              <CloseIcon size={22} />
            </button>

            <button
              type="button"
              className="swipe-btn-info"
              onClick={handleToggleDetails}
              disabled={Boolean(exitState)}
              aria-expanded={detailsOpen}
              aria-label={`Details for ${current.address}`}
              title="Details (Up arrow)"
            >
              <InfoIcon size={20} />
            </button>

            {current.url && (
              <a
                className="swipe-btn-source"
                href={current.url}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={listingSourceLabel(current.url)}
                title={listingSourceLabel(current.url)}
                onPointerDown={(e) => e.stopPropagation()}
              >
                <span>{listingSourceShortLabel(current.url)}</span>
                <ExternalLinkIcon size={15} />
              </a>
            )}

            <button
              type="button"
              className="swipe-btn-save"
              onClick={handleSaveCurrent}
              disabled={Boolean(exitState)}
              aria-label={`Save ${current.address}`}
              title="Save (Right arrow)"
            >
              <HeartIcon size={26} />
            </button>
          </div>

          <div className="swipe-footer-bar">
            {current.url ? (
              <a
                className="swipe-source-btn"
                href={current.url}
                target="_blank"
                rel="noopener noreferrer"
                onPointerDown={(e) => e.stopPropagation()}
              >
                <span>{listingSourceLabel(current.url)}</span>
                <ExternalLinkIcon size={15} />
              </a>
            ) : (
              <button
                type="button"
                className="swipe-source-btn"
                disabled
                aria-label="Listing link unavailable"
              >
                <span>Listing link unavailable</span>
              </button>
            )}

            <div className="swipe-keys" role="group" aria-label="Arrow shortcuts">
              <button
                type="button"
                className="swipe-key-btn"
                onClick={handleSkipCurrent}
                disabled={Boolean(exitState)}
                aria-label={`Skip ${current.address} (Left arrow)`}
              >
                <kbd>←</kbd>
                <span>skip</span>
              </button>
              <span className="swipe-keys-dot" aria-hidden="true">
                ·
              </span>
              <button
                type="button"
                className="swipe-key-btn"
                onClick={handleSaveCurrent}
                disabled={Boolean(exitState)}
                aria-label={`Save ${current.address} (Right arrow)`}
              >
                <kbd>→</kbd>
                <span>save</span>
              </button>
              <span className="swipe-keys-dot" aria-hidden="true">
                ·
              </span>
              <button
                type="button"
                className={`swipe-key-btn${detailsOpen ? ' is-active' : ''}`}
                onClick={handleToggleDetails}
                disabled={Boolean(exitState)}
                aria-expanded={detailsOpen}
                aria-label={`Details for ${current.address} (Up arrow)`}
              >
                <kbd>↑</kbd>
                <span>details</span>
              </button>
            </div>
          </div>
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
            <ScoreChecksSection listing={current} compact />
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

      {photoLightboxOpen && topStreetView.objectUrl && (
        <SwipePhotoLightbox
          listing={current}
          photoUrl={topStreetView.objectUrl}
          onClose={() => setPhotoLightboxOpen(false)}
        />
      )}
    </section>
  );
}
