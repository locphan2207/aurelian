import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAppState } from '@/context/AppStateContext';
import type { GradeKey } from '@/types/listing';
import { filterAndSortListings } from '@/lib/filter';
import { gradeKey } from '@/lib/format';
import { DetailPanel } from '@/components/DetailPanel';
import { FilterPopover } from '@/components/allhomes/FilterPopover';
import {
  CORE_OC_CITIES,
  formatGradeFilterLabel,
  formatPriceRangeToken,
  MIN_SCORE_OPTIONS,
} from '@/components/allhomes/plainText';
import {
  AlertTriangleIcon,
  ArrowRightIcon,
  CloseIcon,
  MinusIcon,
  PlusIcon,
} from '@/components/Icons';
import { FloodIcon, ResetViewIcon, RoadIcon } from '@/components/map/MapIcons';
import { MapCanvas, type PlottedListing } from '@/components/map/MapCanvas';
import { PhoneMapOverlay } from '@/components/map/PhoneMapOverlay';
import {
  buildGraticule,
  buildProjection,
  computeCityLabels,
  getFitScale,
  isScreenPointInView,
  worldToScreen,
  type MapCamera,
  type ViewportPadding,
} from '@/components/map/projection';
import {
  fetchRawFloodPayload,
  fetchRawRoadsPayload,
  isBusyRoadListing,
  isFloodOrTsunamiListing,
  parseFloodPayload,
  parseRoadsPayload,
} from '@/components/map/layers';
import './MapView.css';

const MIN_ZOOM = 0.75;
const MAX_ZOOM = 14;
const ZOOM_STEP = 1.45;

const DESKTOP_PADDING: ViewportPadding = { top: 68, right: 64, bottom: 82, left: 32 };
const PHONE_PADDING: ViewportPadding = { top: 128, right: 56, bottom: 162, left: 20 };

const LEGEND_GRADES: ReadonlyArray<{ key: GradeKey; label: string }> = [
  { key: 'excellent', label: 'Excellent' },
  { key: 'good', label: 'Good' },
  { key: 'fair', label: 'Fair' },
  { key: 'weak', label: 'Weak' },
  { key: 'avoid', label: 'Avoid' },
];

function useIsPhone(): boolean {
  const [isPhone, setIsPhone] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return window.matchMedia('(max-width: 899px)').matches;
  });

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(max-width: 899px)');
    const onChange = (e: MediaQueryListEvent) => setIsPhone(e.matches);
    setIsPhone(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  return isPhone;
}

export function MapView() {
  const {
    listings,
    newTodayListings,
    loading,
    error,
    firebaseConfigured,
    filters,
    setFilters,
    resetFilters,
    sortBy,
    setSortBy,
    selectedId,
    setSelectedId,
    savedIds,
    toggleSave,
    setMapViewIds,
    setActiveTab,
  } = useAppState();

  const isPhone = useIsPhone();
  const defaultZoom = isPhone ? 1.45 : 1;
  const frameRef = useRef<HTMLDivElement | null>(null);
  const [viewport, setViewport] = useState<{ width: number; height: number }>(() => ({
    width: isPhone ? 390 : 900,
    height: isPhone ? 766 : 720,
  }));

  const [filterOpen, setFilterOpen] = useState(false);
  const [showBusyRoads, setShowBusyRoads] = useState(false);
  const [showFloodZones, setShowFloodZones] = useState(false);
  const [rawRoadsPayload, setRawRoadsPayload] = useState<unknown | null>(null);
  const [rawFloodPayload, setRawFloodPayload] = useState<unknown | null>(null);
  const [phoneDetailOpen, setPhoneDetailOpen] = useState(false);

  const userMovedCameraRef = useRef(false);
  const animFrameRef = useRef<number | null>(null);

  // Measure the map frame container so projection and viewport bounds stay exact.
  useEffect(() => {
    const el = frameRef.current;
    if (!el) return;

    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setViewport((prev) =>
          Math.abs(prev.width - rect.width) < 1 && Math.abs(prev.height - rect.height) < 1
            ? prev
            : { width: Math.round(rect.width), height: Math.round(rect.height) },
        );
      }
    };

    updateSize();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(updateSize);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Apply active filters (excluding mapViewIds so returning to Map always shows all matching homes).
  const mapListings = useMemo(
    () => filterAndSortListings(listings, filters, sortBy, null),
    [listings, filters, sortBy],
  );

  // Build stable projection from all active listings.
  const projection = useMemo(() => buildProjection(listings, null), [listings]);

  const roadsData = useMemo(
    () => (rawRoadsPayload ? parseRoadsPayload(rawRoadsPayload, projection) : null),
    [rawRoadsPayload, projection],
  );

  const floodData = useMemo(
    () => (rawFloodPayload ? parseFloodPayload(rawFloodPayload, projection) : null),
    [rawFloodPayload, projection],
  );

  const cityLabels = useMemo(
    () => computeCityLabels(listings, projection),
    [listings, projection],
  );

  const graticule = useMemo(() => buildGraticule(projection), [projection]);

  const [camera, setCamera] = useState<MapCamera>(() => ({
    cx: projection.w / 2,
    cy: projection.h / 2,
    zoom: defaultZoom,
  }));

  // Keep initial camera centered on the listings extent when data finishes loading.
  useEffect(() => {
    if (userMovedCameraRef.current) return;
    setCamera({ cx: projection.w / 2, cy: projection.h / 2, zoom: defaultZoom });
  }, [projection.w, projection.h, defaultZoom]);

  // Fetch optional roads.json once on mount so subtle streets render when served by backend (#14).
  useEffect(() => {
    let active = true;
    void fetchRawRoadsPayload().then((payload) => {
      if (active && payload) setRawRoadsPayload(payload);
    });
    return () => {
      active = false;
    };
  }, []);

  // Fetch optional flood.json lazily when Flood zones layer is turned on.
  useEffect(() => {
    if (!showFloodZones || rawFloodPayload) return;
    let active = true;
    void fetchRawFloodPayload().then((payload) => {
      if (active && payload) setRawFloodPayload(payload);
    });
    return () => {
      active = false;
    };
  }, [showFloodZones, rawFloodPayload]);

  const cancelAnimation = useCallback(() => {
    if (animFrameRef.current != null) {
      window.cancelAnimationFrame(animFrameRef.current);
      animFrameRef.current = null;
    }
  }, []);

  useEffect(() => cancelAnimation, [cancelAnimation]);

  const handleCameraChange = useCallback(
    (next: MapCamera | ((prev: MapCamera) => MapCamera)) => {
      cancelAnimation();
      userMovedCameraRef.current = true;
      setCamera(next);
    },
    [cancelAnimation],
  );

  const panSmoothlyTo = useCallback(
    (targetCx: number, targetCy: number) => {
      cancelAnimation();
      userMovedCameraRef.current = true;

      setCamera((startCam) => {
        const startTime = performance.now();
        const duration = 220;
        const fromCx = startCam.cx;
        const fromCy = startCam.cy;

        const step = (now: number) => {
          const t = Math.min(1, (now - startTime) / duration);
          const eased = 1 - (1 - t) * (1 - t);
          setCamera((cur) => ({
            ...cur,
            cx: fromCx + (targetCx - fromCx) * eased,
            cy: fromCy + (targetCy - fromCy) * eased,
          }));
          if (t < 1) {
            animFrameRef.current = window.requestAnimationFrame(step);
          } else {
            animFrameRef.current = null;
          }
        };

        animFrameRef.current = window.requestAnimationFrame(step);
        return startCam;
      });
    },
    [cancelAnimation],
  );

  const plottedListings = useMemo<PlottedListing[]>(() => {
    const out: PlottedListing[] = [];
    for (const item of mapListings) {
      if (
        item.lon == null ||
        item.lat == null ||
        !Number.isFinite(item.lon) ||
        !Number.isFinite(item.lat)
      ) {
        continue;
      }
      const pt = projection.project(item.lon, item.lat);
      out.push({
        listing: item,
        wx: pt.x,
        wy: pt.y,
        gKey: gradeKey(item.score),
        isBusyRoad: isBusyRoadListing(item),
        isFlood: isFloodOrTsunamiListing(item),
      });
    }
    return out;
  }, [mapListings, projection]);

  const padding = isPhone ? PHONE_PADDING : DESKTOP_PADDING;
  const fitScale = useMemo(
    () => getFitScale(projection, viewport.width, viewport.height, padding),
    [projection, viewport.width, viewport.height, padding],
  );

  // Exact subset of plotted listings currently inside the panned/zoomed map viewport.
  const visiblePlotted = useMemo(() => {
    return plottedListings.filter((item) => {
      const pt = worldToScreen(
        item.wx,
        item.wy,
        camera,
        viewport.width,
        viewport.height,
        fitScale,
      );
      return isScreenPointInView(pt.x, pt.y, viewport.width, viewport.height, 10);
    });
  }, [plottedListings, camera, viewport.width, viewport.height, fitScale]);

  const busyRoadCount = useMemo(
    () => visiblePlotted.filter((item) => item.isBusyRoad).length,
    [visiblePlotted],
  );

  const floodCount = useMemo(
    () => visiblePlotted.filter((item) => item.isFlood).length,
    [visiblePlotted],
  );

  const selectedListing = useMemo(() => {
    if (selectedId) {
      const match =
        plottedListings.find((p) => p.listing.id === selectedId)?.listing ??
        mapListings.find((item) => item.id === selectedId);
      if (match) return match;
    }
    return plottedListings[0]?.listing ?? mapListings[0] ?? null;
  }, [plottedListings, mapListings, selectedId]);

  const handleZoomIn = useCallback(() => {
    handleCameraChange((prev) => ({
      ...prev,
      zoom: Math.min(MAX_ZOOM, prev.zoom * ZOOM_STEP),
    }));
  }, [handleCameraChange]);

  const handleZoomOut = useCallback(() => {
    handleCameraChange((prev) => ({
      ...prev,
      zoom: Math.max(MIN_ZOOM, prev.zoom / ZOOM_STEP),
    }));
  }, [handleCameraChange]);

  const handleResetView = useCallback(() => {
    cancelAnimation();
    userMovedCameraRef.current = false;
    setCamera({ cx: projection.w / 2, cy: projection.h / 2, zoom: defaultZoom });
  }, [cancelAnimation, projection.w, projection.h, defaultZoom]);

  const handleShowAsList = useCallback(() => {
    setMapViewIds(new Set(visiblePlotted.map((p) => p.listing.id)));
    setActiveTab('list');
  }, [setActiveTab, setMapViewIds, visiblePlotted]);

  const handleSelectPin = useCallback(
    (id: string) => {
      setSelectedId(id);
    },
    [setSelectedId],
  );

  const handleSelectFromCard = useCallback(
    (id: string) => {
      setSelectedId(id);
      const match = plottedListings.find((p) => p.listing.id === id);
      if (match) {
        panSmoothlyTo(match.wx, match.wy);
      }
    },
    [panSmoothlyTo, plottedListings, setSelectedId],
  );

  // Cards for phone horizontal carousel: keep stable list order, capped sensibly if huge.
  const phoneCards = useMemo(() => {
    const base = visiblePlotted.length > 0 ? visiblePlotted : plottedListings;
    const list = base.map((p) => p.listing);
    if (selectedListing && !list.some((item) => item.id === selectedListing.id)) {
      return [selectedListing, ...list];
    }
    return list;
  }, [visiblePlotted, plottedListings, selectedListing]);

  const availableCities = useMemo(() => {
    const citySet = new Set<string>(CORE_OC_CITIES);
    for (const item of listings) {
      if (item.city) citySet.add(item.city);
    }
    return [...citySet].sort((a, b) => a.localeCompare(b));
  }, [listings]);

  const activeTokens = useMemo(() => {
    const tokens: Array<{ id: string; label: string; onRemove: () => void }> = [];
    for (const city of filters.cities) {
      tokens.push({
        id: `city-${city}`,
        label: city,
        onRemove: () =>
          setFilters((prev) => ({
            ...prev,
            cities: prev.cities.filter((c) => c !== city),
          })),
      });
    }
    for (const type of filters.types) {
      tokens.push({
        id: `type-${type}`,
        label: type,
        onRemove: () =>
          setFilters((prev) => ({
            ...prev,
            types: prev.types.filter((t) => t !== type),
          })),
      });
    }
    if (filters.minPrice != null || filters.maxPrice != null) {
      tokens.push({
        id: 'price-range',
        label: formatPriceRangeToken(filters.minPrice, filters.maxPrice),
        onRemove: () =>
          setFilters((prev) => ({ ...prev, minPrice: null, maxPrice: null })),
      });
    }
    if (filters.minBeds != null) {
      tokens.push({
        id: 'min-beds',
        label: `${filters.minBeds}+ beds`,
        onRemove: () => setFilters((prev) => ({ ...prev, minBeds: null })),
      });
    }
    if (filters.minFreeYard != null) {
      tokens.push({
        id: 'min-yard',
        label: `${filters.minFreeYard.toLocaleString('en-US')}+ sq ft yard`,
        onRemove: () => setFilters((prev) => ({ ...prev, minFreeYard: null })),
      });
    }
    for (const grade of filters.grades) {
      tokens.push({
        id: `grade-${grade}`,
        label: formatGradeFilterLabel(grade),
        onRemove: () =>
          setFilters((prev) => ({
            ...prev,
            grades: prev.grades.filter((g) => g !== grade),
          })),
      });
    }
    if (!filters.includeUnscored) {
      tokens.push({
        id: 'scored-only',
        label: 'Scored only',
        onRemove: () => setFilters((prev) => ({ ...prev, includeUnscored: true })),
      });
    }
    if (filters.hideBusyRoad) {
      tokens.push({
        id: 'quiet-street',
        label: 'Quiet street',
        onRemove: () => setFilters((prev) => ({ ...prev, hideBusyRoad: false })),
      });
    }
    if (filters.hideFlood) {
      tokens.push({
        id: 'no-flood',
        label: 'Low flood risk',
        onRemove: () => setFilters((prev) => ({ ...prev, hideFlood: false })),
      });
    }
    if (filters.hideTooCheap) {
      tokens.push({
        id: 'hide-too-cheap',
        label: 'Hide too-cheap flags',
        onRemove: () => setFilters((prev) => ({ ...prev, hideTooCheap: false })),
      });
    }
    if (filters.topSchoolsOnly) {
      tokens.push({
        id: 'top-schools-only',
        label: 'Top-rated schools (80+)',
        onRemove: () => setFilters((prev) => ({ ...prev, topSchoolsOnly: false })),
      });
    }
    if (filters.strongBargainOnly) {
      tokens.push({
        id: 'strong-bargain-only',
        label: 'Strong room to bargain',
        onRemove: () => setFilters((prev) => ({ ...prev, strongBargainOnly: false })),
      });
    }
    if (filters.hideRecentFlips) {
      tokens.push({
        id: 'hide-recent-flips',
        label: 'No quick markups',
        onRemove: () => setFilters((prev) => ({ ...prev, hideRecentFlips: false })),
      });
    }
    if (filters.hideNuisances) {
      tokens.push({
        id: 'hide-nuisances',
        label: 'No trains, towers, wells, or industrial',
        onRemove: () => setFilters((prev) => ({ ...prev, hideNuisances: false })),
      });
    }
    return tokens;
  }, [filters, setFilters]);

  const toggleGradeFilter = useCallback(
    (grade: GradeKey) => {
      setFilters((prev) => ({
        ...prev,
        grades: prev.grades.includes(grade)
          ? prev.grades.filter((g) => g !== grade)
          : [...prev.grades, grade],
      }));
    },
    [setFilters],
  );

  const hasActiveFilters =
    activeTokens.length > 0 ||
    filters.minScore != null ||
    filters.searchQuery.trim().length > 0;

  const isDefaultView =
    Math.abs(camera.zoom - defaultZoom) < 0.02 &&
    Math.abs(camera.cx - projection.w / 2) < 2 &&
    Math.abs(camera.cy - projection.h / 2) < 2;

  return (
    <section className="map-view" aria-label="Map view">
      <div className="map-stage">
        <div className="map-desktop-toolbar">
          <div className="map-score-bar" role="group" aria-label="Minimum score filter">
            <span className="map-score-label">Score</span>
            {MIN_SCORE_OPTIONS.map((score) => {
              const active = filters.minScore === score;
              return (
                <button
                  key={score ?? 'all'}
                  type="button"
                  className={`map-score-pill${active ? ' is-active' : ''}`}
                  aria-pressed={active}
                  onClick={() =>
                    setFilters((prev) => ({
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

          <div className="all-homes-filters-anchor">
            <div className="all-homes-filters">
              {activeTokens.map((tok) => (
                <span key={tok.id} className="all-homes-token">
                  <span className="all-homes-token-label">{tok.label}</span>
                  <button
                    type="button"
                    className="all-homes-token-remove"
                    onClick={tok.onRemove}
                    aria-label={`Remove ${tok.label} filter`}
                  >
                    <CloseIcon size={13} />
                  </button>
                </span>
              ))}

              <button
                type="button"
                data-filter-trigger="true"
                className={`all-homes-add-filter${filterOpen ? ' is-open' : ''}`}
                onClick={() => setFilterOpen((prev) => !prev)}
                aria-expanded={filterOpen}
              >
                <PlusIcon size={14} />
                <span>Filter</span>
              </button>
            </div>

            <FilterPopover
              open={filterOpen}
              onClose={() => setFilterOpen(false)}
              filters={filters}
              setFilters={setFilters}
              onReset={resetFilters}
              availableCities={availableCities}
              matchCount={mapListings.length}
              hasActiveFilters={hasActiveFilters}
            />
          </div>

          {newTodayListings.length > 0 && (
            <button
              type="button"
              className="all-homes-new-pill"
              onClick={() => {
                setSortBy('newest');
                setActiveTab('list');
              }}
            >
              <span>{newTodayListings.length} new today · </span>
              <strong>see newest</strong>
              <ArrowRightIcon size={14} />
            </button>
          )}
        </div>

        <div ref={frameRef} className="map-frame">
          <MapCanvas
            projection={projection}
            plottedListings={plottedListings}
            cityLabels={cityLabels}
            graticule={graticule}
            roadsData={roadsData}
            floodData={floodData}
            showBusyRoads={showBusyRoads}
            showFloodZones={showFloodZones}
            savedIds={savedIds}
            selectedId={selectedListing?.id ?? null}
            onSelect={handleSelectPin}
            camera={camera}
            onCameraChange={handleCameraChange}
            viewport={viewport}
            fitScale={fitScale}
            minZoom={MIN_ZOOM}
            maxZoom={MAX_ZOOM}
            isPhone={isPhone}
          />

          {/* Top-left floating pill (desktop) */}
          <div className="map-top-left" data-map-control="true">
            <button
              type="button"
              className="map-in-view-pill"
              onClick={handleShowAsList}
            >
              <span>
                {visiblePlotted.length}{' '}
                {visiblePlotted.length === 1 ? 'home' : 'homes'} in view ·{' '}
              </span>
              <strong>show as list</strong>
            </button>

            {hasActiveFilters && (
              <button
                type="button"
                className="map-clear-filters-pill"
                onClick={resetFilters}
              >
                Clear filters
              </button>
            )}
          </div>

          {/* Top-right floating zoom controls (desktop + phone) */}
          <div
            className="map-zoom-controls"
            role="group"
            aria-label="Map zoom controls"
            data-map-control="true"
          >
            <button
              type="button"
              className="map-zoom-btn"
              onClick={handleZoomIn}
              disabled={camera.zoom >= MAX_ZOOM - 0.01}
              aria-label="Zoom in"
            >
              <PlusIcon size={16} />
            </button>
            <button
              type="button"
              className="map-zoom-btn"
              onClick={handleZoomOut}
              disabled={camera.zoom <= MIN_ZOOM + 0.01}
              aria-label="Zoom out"
            >
              <MinusIcon size={16} />
            </button>
            <button
              type="button"
              className="map-zoom-btn"
              onClick={handleResetView}
              disabled={isDefaultView}
              aria-label="Reset map view"
            >
              <ResetViewIcon size={16} />
            </button>
          </div>

          {/* Desktop bottom dock: hazard status notes stacked above floating bar */}
          <div className="map-bottom-dock">
            {(showBusyRoads || showFloodZones) && (
              <div className="map-layer-status-stack" data-map-control="true" role="status">
                {showBusyRoads && (
                  <div className="map-layer-status-pill is-road">
                    <RoadIcon size={14} />
                    <span>
                      Highlighting {busyRoadCount}{' '}
                      {busyRoadCount === 1 ? 'home' : 'homes'} near busy roads or freeways
                    </span>
                  </div>
                )}
                {showFloodZones && (
                  <div className="map-layer-status-pill is-flood">
                    <FloodIcon size={14} />
                    <span>
                      {floodCount} {floodCount === 1 ? 'home' : 'homes'} in flood or tsunami
                      areas
                    </span>
                  </div>
                )}
              </div>
            )}

            {/* Desktop bottom floating bar: layer toggles + grade legend */}
            <div className="map-bottom-bar" data-map-control="true">
              <div className="map-layer-group" role="group" aria-label="Map overlays">
                <button
                  type="button"
                  className={`map-layer-btn${showBusyRoads ? ' is-active' : ''}`}
                  onClick={() => setShowBusyRoads((prev) => !prev)}
                  aria-pressed={showBusyRoads}
                >
                  <RoadIcon size={15} />
                  <span>Busy roads</span>
                </button>

                <button
                  type="button"
                  className={`map-layer-btn${showFloodZones ? ' is-active' : ''}`}
                  onClick={() => setShowFloodZones((prev) => !prev)}
                  aria-pressed={showFloodZones}
                >
                  <FloodIcon size={15} />
                  <span>Flood zones</span>
                </button>
              </div>

              <div className="map-legend" role="group" aria-label="Filter by grade">
                {LEGEND_GRADES.map(({ key, label }) => {
                  const active = filters.grades.includes(key);
                  const dimmed = filters.grades.length > 0 && !active;
                  return (
                    <button
                      key={key}
                      type="button"
                      className={`map-legend-btn${active ? ' is-active' : ''}${dimmed ? ' is-dimmed' : ''}`}
                      aria-pressed={active}
                      onClick={() => toggleGradeFilter(key)}
                      title={`Filter by ${label}`}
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
          </div>

          {/* Phone overlays (search, pills, layers popover, sliding cards, detail sheet) */}
          <PhoneMapOverlay
            cards={phoneCards}
            visibleCount={visiblePlotted.length}
            selectedListing={selectedListing}
            savedIds={savedIds}
            filters={filters}
            onUpdateFilters={setFilters}
            onOpenFilters={() => setFilterOpen(true)}
            hasActiveFilters={hasActiveFilters}
            onSelectFromCard={handleSelectFromCard}
            onToggleSave={toggleSave}
            onShowAsList={handleShowAsList}
            showBusyRoads={showBusyRoads}
            showFloodZones={showFloodZones}
            onToggleBusyRoads={() => setShowBusyRoads((prev) => !prev)}
            onToggleFloodZones={() => setShowFloodZones((prev) => !prev)}
            busyRoadCount={busyRoadCount}
            floodCount={floodCount}
            detailOpen={phoneDetailOpen}
            onOpenDetail={() => setPhoneDetailOpen(true)}
            onCloseDetail={() => setPhoneDetailOpen(false)}
          />

          {/* Loading / config / error / empty state overlay */}
          {!firebaseConfigured ? (
            <div className="map-state-banner" data-map-control="true">
              <strong>Waiting for Firebase config</strong>
              <span>
                Add firebase-applet-config.json to load live OC listings on the map.
              </span>
            </div>
          ) : loading && listings.length === 0 ? (
            <div className="map-state-banner" data-map-control="true">
              <strong>Loading OC homes...</strong>
              <span>Plotting active listings in West Orange County.</span>
            </div>
          ) : error ? (
            <div
              className="map-state-banner is-error"
              role="alert"
              data-map-control="true"
            >
              <AlertTriangleIcon size={18} />
              <div>
                <strong>Could not load listings</strong>
                <span>{error}</span>
              </div>
            </div>
          ) : plottedListings.length === 0 ? (
            <div className="map-state-banner" data-map-control="true">
              <strong>
                {hasActiveFilters
                  ? 'No homes match these filters'
                  : 'No active homes to show yet'}
              </strong>
              {hasActiveFilters && (
                <button
                  type="button"
                  className="map-state-reset-btn"
                  onClick={resetFilters}
                >
                  Reset filters
                </button>
              )}
            </div>
          ) : null}
        </div>
      </div>

      <div className="map-detail-slot">
        <DetailPanel listing={selectedListing} />
      </div>
    </section>
  );
}
