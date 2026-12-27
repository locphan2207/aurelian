import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { FilterState, GradeKey, GradeListing } from '@/types/listing';
import {
  fmtShortPrice,
  gradeKey,
  gradeWord,
  listingSourceLabel,
  listingSourceShortLabel,
  PRICE_FLAG_COPY,
  resolvePriceFlag,
  vsEstimatePct,
} from '@/lib/format';
import { DetailPanel } from '@/components/DetailPanel';
import { MIN_SCORE_OPTIONS } from '@/components/allhomes/plainText';
import {
  AlertTriangleIcon,
  CloseIcon,
  ExternalLinkIcon,
  HeartIcon,
  InfoIcon,
  LayersIcon,
  PlusIcon,
  SearchIcon,
} from '@/components/Icons';
import { FloodIcon, ListIcon, RoadIcon } from '@/components/map/MapIcons';
import { OC_WEST_CITIES } from '@/components/map/projection';

const PHONE_LEGEND_GRADES: ReadonlyArray<{ key: GradeKey; label: string }> = [
  { key: 'excellent', label: 'Excellent' },
  { key: 'good', label: 'Good' },
  { key: 'fair', label: 'Fair' },
  { key: 'weak', label: 'Weak' },
  { key: 'avoid', label: 'Avoid' },
];

export interface PhoneMapOverlayProps {
  cards: GradeListing[];
  visibleCount: number;
  selectedListing: GradeListing | null;
  savedIds: Set<string>;
  filters: FilterState;
  onUpdateFilters: (updater: (prev: FilterState) => FilterState) => void;
  onOpenFilters: () => void;
  hasActiveFilters: boolean;
  onSelectFromCard: (id: string) => void;
  onToggleSave: (id: string) => void;
  onShowAsList: () => void;
  showBusyRoads: boolean;
  showFloodZones: boolean;
  onToggleBusyRoads: () => void;
  onToggleFloodZones: () => void;
  busyRoadCount: number;
  floodCount: number;
  detailOpen: boolean;
  onOpenDetail: () => void;
  onCloseDetail: () => void;
}

export function PhoneMapOverlay({
  cards,
  visibleCount,
  selectedListing,
  savedIds,
  filters,
  onUpdateFilters,
  onOpenFilters,
  hasActiveFilters,
  onSelectFromCard,
  onToggleSave,
  onShowAsList,
  showBusyRoads,
  showFloodZones,
  onToggleBusyRoads,
  onToggleFloodZones,
  busyRoadCount,
  floodCount,
  detailOpen,
  onOpenDetail,
  onCloseDetail,
}: PhoneMapOverlayProps) {
  const [layersOpen, setLayersOpen] = useState(false);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const cardRefs = useRef<Map<string, HTMLElement>>(new Map());
  const programmaticScrollRef = useRef<number>(0);
  const scrollTimerRef = useRef<number | null>(null);

  const selectedId = selectedListing?.id ?? null;

  // Scroll matching card into view when a pin is tapped on the map.
  useEffect(() => {
    if (!selectedId) return;
    const cardEl = cardRefs.current.get(selectedId);
    const trackEl = trackRef.current;
    if (!cardEl || !trackEl) return;

    const targetLeft =
      cardEl.offsetLeft - Math.max(0, (trackEl.clientWidth - cardEl.clientWidth) / 2);
    if (Math.abs(trackEl.scrollLeft - targetLeft) < 6) return;

    programmaticScrollRef.current = performance.now() + 450;
    trackEl.scrollTo({ left: Math.max(0, targetLeft), behavior: 'smooth' });
  }, [selectedId]);

  // Detect snapped card after user scrolls the horizontal carousel.
  const handleTrackScroll = useCallback(() => {
    if (performance.now() < programmaticScrollRef.current) return;
    if (scrollTimerRef.current != null) {
      window.clearTimeout(scrollTimerRef.current);
    }

    scrollTimerRef.current = window.setTimeout(() => {
      const trackEl = trackRef.current;
      if (!trackEl) return;
      const centerX = trackEl.scrollLeft + trackEl.clientWidth / 2;

      let closestId: string | null = null;
      let closestDist = Infinity;

      for (const item of cards) {
        const el = cardRefs.current.get(item.id);
        if (!el) continue;
        const elCenter = el.offsetLeft + el.clientWidth / 2;
        const dist = Math.abs(elCenter - centerX);
        if (dist < closestDist) {
          closestDist = dist;
          closestId = item.id;
        }
      }

      if (closestId && closestId !== selectedId) {
        onSelectFromCard(closestId);
      }
    }, 110);
  }, [cards, onSelectFromCard, selectedId]);

  useEffect(() => {
    return () => {
      if (scrollTimerRef.current != null) {
        window.clearTimeout(scrollTimerRef.current);
      }
    };
  }, []);

  // Close phone detail sheet on Escape.
  useEffect(() => {
    if (!detailOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseDetail();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [detailOpen, onCloseDetail]);

  const houseOnly = filters.types.length === 1 && filters.types[0] === 'House';

  const activeLayerCount = (showBusyRoads ? 1 : 0) + (showFloodZones ? 1 : 0);

  const toggleGrade = (grade: GradeKey) => {
    onUpdateFilters((prev) => ({
      ...prev,
      grades: prev.grades.includes(grade)
        ? prev.grades.filter((g) => g !== grade)
        : [...prev.grades, grade],
    }));
  };

  return (
    <>
      <div className="map-phone-top" data-map-control="true">
        <div className="map-phone-search">
          <SearchIcon size={16} className="map-phone-search-icon" />
          <input
            type="search"
            value={filters.searchQuery}
            onChange={(e) =>
              onUpdateFilters((prev) => ({ ...prev, searchQuery: e.target.value }))
            }
            placeholder="Search address, city, or ZIP"
            aria-label="Search homes on map"
          />
          {filters.searchQuery && (
            <button
              type="button"
              className="map-phone-search-clear"
              onClick={() => onUpdateFilters((prev) => ({ ...prev, searchQuery: '' }))}
              aria-label="Clear search"
            >
              <CloseIcon size={15} />
            </button>
          )}
        </div>

        <div className="map-phone-pills" role="toolbar" aria-label="Map filters and actions">
          <div className="map-phone-score-bar" role="group" aria-label="Minimum score filter">
            <span className="map-phone-score-label">Score</span>
            {MIN_SCORE_OPTIONS.map((score) => {
              const active = filters.minScore === score;
              return (
                <button
                  key={score ?? 'all'}
                  type="button"
                  className={`map-phone-score-btn${active ? ' is-active' : ''}`}
                  aria-pressed={active}
                  onClick={() =>
                    onUpdateFilters((prev) => ({
                      ...prev,
                      minScore: score != null && prev.minScore === score ? null : score,
                    }))
                  }
                >
                  {score == null ? 'All' : `${score}+`}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            data-filter-trigger="true"
            className={`map-phone-pill${hasActiveFilters ? ' is-active' : ''}`}
            onClick={onOpenFilters}
          >
            <PlusIcon size={13} />
            <span>Filter</span>
          </button>

          <button
            type="button"
            className="map-phone-pill is-list"
            onClick={onShowAsList}
          >
            <ListIcon size={14} />
            <span>
              <strong>{visibleCount}</strong> in view · list
            </span>
          </button>

          <button
            type="button"
            className={`map-phone-pill${layersOpen || activeLayerCount > 0 ? ' is-active' : ''}`}
            onClick={() => setLayersOpen((open) => !open)}
            aria-expanded={layersOpen}
          >
            <LayersIcon size={14} />
            <span>
              Layers{activeLayerCount > 0 ? ` (${activeLayerCount})` : ''}
            </span>
          </button>

          <button
            type="button"
            className={`map-phone-pill${houseOnly ? ' is-active' : ''}`}
            onClick={() =>
              onUpdateFilters((prev) => ({
                ...prev,
                types: houseOnly ? [] : ['House'],
              }))
            }
            aria-pressed={houseOnly}
          >
            <span>House</span>
          </button>

          {OC_WEST_CITIES.map((city) => {
            const active = filters.cities.includes(city);
            return (
              <button
                key={city}
                type="button"
                className={`map-phone-pill${active ? ' is-active' : ''}`}
                onClick={() =>
                  onUpdateFilters((prev) => ({
                    ...prev,
                    cities: active
                      ? prev.cities.filter((c) => c !== city)
                      : [...prev.cities, city],
                  }))
                }
                aria-pressed={active}
              >
                <span>{city}</span>
              </button>
            );
          })}
        </div>

        {layersOpen && (
          <div
            className="map-phone-layers-popover"
            role="dialog"
            aria-label="Map layers and grade key"
          >
            <div className="map-phone-popover-head">
              <strong>Layers and grade filter</strong>
              <button
                type="button"
                className="map-phone-popover-close"
                onClick={() => setLayersOpen(false)}
                aria-label="Close layers menu"
              >
                <CloseIcon size={16} />
              </button>
            </div>

            <div className="map-phone-layer-toggles">
              <button
                type="button"
                className={`map-layer-btn${showBusyRoads ? ' is-active' : ''}`}
                onClick={onToggleBusyRoads}
                aria-pressed={showBusyRoads}
              >
                <RoadIcon size={15} />
                <span>Busy roads</span>
              </button>
              <button
                type="button"
                className={`map-layer-btn${showFloodZones ? ' is-active' : ''}`}
                onClick={onToggleFloodZones}
                aria-pressed={showFloodZones}
              >
                <FloodIcon size={15} />
                <span>Flood zones</span>
              </button>
            </div>

            {(showBusyRoads || showFloodZones) && (
              <div className="map-phone-layer-notes">
                {showBusyRoads && (
                  <p>
                    Highlighting {busyRoadCount}{' '}
                    {busyRoadCount === 1 ? 'home' : 'homes'} near busy roads or freeways.
                  </p>
                )}
                {showFloodZones && (
                  <p>
                    {floodCount} {floodCount === 1 ? 'home' : 'homes'} in flood or tsunami
                    areas.
                  </p>
                )}
              </div>
            )}

            <div className="map-phone-legend" role="group" aria-label="Filter by grade">
              {PHONE_LEGEND_GRADES.map(({ key, label }) => {
                const active = filters.grades.includes(key);
                const dimmed = filters.grades.length > 0 && !active;
                return (
                  <button
                    key={key}
                    type="button"
                    className={`map-legend-btn${active ? ' is-active' : ''}${dimmed ? ' is-dimmed' : ''}`}
                    aria-pressed={active}
                    onClick={() => toggleGrade(key)}
                  >
                    <i className={`map-legend-dot is-${key}`} aria-hidden="true" />
                    <span>{label}</span>
                  </button>
                );
              })}
              <span className="map-legend-item">
                <i className="map-legend-dot is-saved" aria-hidden="true" />
                Saved
              </span>
            </div>
          </div>
        )}
      </div>

      {/* Bottom horizontal sliding home cards */}
      {cards.length > 0 && (
        <div
          ref={trackRef}
          className="map-phone-cards"
          onScroll={handleTrackScroll}
          data-map-control="true"
          aria-label="Homes in view"
        >
          {cards.map((item) => {
            const gKey = gradeKey(item.score);
            const vs = vsEstimatePct(item.asking, item.estimate);
            const priceFlag = resolvePriceFlag(item);
            const saved = savedIds.has(item.id);
            const isSelected = item.id === selectedId;
            const subtitle = [
              gradeWord(item.score),
              item.beds != null ? `${item.beds} bd` : null,
            ]
              .filter(Boolean)
              .join(' · ');

            return (
              <article
                key={item.id}
                ref={(el) => {
                  if (el) cardRefs.current.set(item.id, el);
                  else cardRefs.current.delete(item.id);
                }}
                className={`map-phone-card${isSelected ? ' is-selected' : ''}`}
                onClick={() => {
                  if (isSelected) {
                    onOpenDetail();
                  } else {
                    onSelectFromCard(item.id);
                  }
                }}
              >
                <div className="map-phone-card-top">
                  <div className={`map-phone-card-chip grade-fill-${gKey}`}>
                    {item.score != null ? item.score : '—'}
                  </div>

                  <div className="map-phone-card-info">
                    <strong className="fit map-phone-card-addr">{item.address}</strong>
                    <span className="fit map-phone-card-sub">{subtitle}</span>
                    <div className="map-phone-card-price-row">
                      <span className="map-phone-card-price">
                        {fmtShortPrice(item.asking)}
                      </span>
                      {vs ? (
                        <span
                          className={`map-phone-card-vs ${
                            priceFlag === 'too_cheap' || vs.direction === 'over'
                              ? 'is-problem'
                              : priceFlag === 'low'
                                ? 'is-caution'
                                : vs.direction === 'under'
                                  ? 'is-under'
                                  : 'is-neutral'
                          }`}
                          title={
                            priceFlag === 'too_cheap'
                              ? PRICE_FLAG_COPY.too_cheap.heading
                              : priceFlag === 'low'
                                ? PRICE_FLAG_COPY.low.heading
                                : undefined
                          }
                        >
                          {priceFlag === 'too_cheap' && <AlertTriangleIcon size={12} />}
                          {priceFlag === 'low' && <InfoIcon size={12} />}
                          <span>{vs.label}</span>
                        </span>
                      ) : (
                        <span className="map-phone-card-muted">No estimate</span>
                      )}
                    </div>
                  </div>

                  <button
                    type="button"
                    className={`map-phone-card-heart${saved ? ' is-saved' : ''}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onToggleSave(item.id);
                    }}
                    aria-label={saved ? `Unsave ${item.address}` : `Save ${item.address}`}
                    aria-pressed={saved}
                  >
                    <HeartIcon size={17} filled={saved} />
                  </button>
                </div>

                <div className="map-phone-card-actions">
                  <button
                    type="button"
                    className="map-phone-card-details-btn"
                    onClick={(e) => {
                      e.stopPropagation();
                      if (!isSelected) onSelectFromCard(item.id);
                      onOpenDetail();
                    }}
                  >
                    Details
                  </button>
                  {item.url && (
                    <a
                      className="map-phone-card-source-btn"
                      href={item.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={(e) => e.stopPropagation()}
                      aria-label={listingSourceLabel(item.url)}
                      title={listingSourceLabel(item.url)}
                    >
                      <span>{listingSourceShortLabel(item.url)}</span>
                      <ExternalLinkIcon size={14} />
                    </a>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Slide-over DetailPanel sheet on phone (portaled above bottom tab bar) */}
      {detailOpen &&
        selectedListing &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="map-phone-sheet-backdrop"
            role="dialog"
            aria-modal="true"
            aria-label={`Details for ${selectedListing.address}`}
            data-map-control="true"
            onClick={onCloseDetail}
          >
            <div
              className="map-phone-sheet-content"
              onClick={(e) => e.stopPropagation()}
            >
              <DetailPanel listing={selectedListing} onClose={onCloseDetail} />
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
