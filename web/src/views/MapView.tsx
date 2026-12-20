import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAppState } from '@/context/AppStateContext';
import { filterAndSortListings } from '@/lib/filter';
import { gradeKey } from '@/lib/format';
import { DetailPanel } from '@/components/DetailPanel';
import { AlertTriangleIcon, MinusIcon, PlusIcon } from '@/components/Icons';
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
  fetchFloodLayer,
  fetchRoadsLayer,
  isBusyRoadListing,
  isFloodOrTsunamiListing,
  type FloodVectorData,
  type RoadsVectorData,
} from '@/components/map/layers';
import './MapView.css';

const MIN_ZOOM = 0.75;
const MAX_ZOOM = 14;
const ZOOM_STEP = 1.45;

const DESKTOP_PADDING: ViewportPadding = { top: 68, right: 64, bottom: 82, left: 32 };
const PHONE_PADDING: ViewportPadding = { top: 128, right: 56, bottom: 162, left: 20 };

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
    loading,
    error,
    firebaseConfigured,
    filters,
    setFilters,
    resetFilters,
    sortBy,
    selectedId,
    setSelectedId,
    savedIds,
    toggleSave,
    setMapViewIds,
    setActiveTab,
  } = useAppState();

  const isPhone = useIsPhone();
  const frameRef = useRef<HTMLDivElement | null>(null);
  const [viewport, setViewport] = useState<{ width: number; height: number }>(() => ({
    width: isPhone ? 390 : 900,
    height: isPhone ? 766 : 720,
  }));

  const [showBusyRoads, setShowBusyRoads] = useState(false);
  const [showFloodZones, setShowFloodZones] = useState(false);
  const [roadsData, setRoadsData] = useState<RoadsVectorData | null>(null);
  const [floodData, setFloodData] = useState<FloodVectorData | null>(null);
  const [phoneDetailOpen, setPhoneDetailOpen] = useState(false);

  const roadsAttemptedRef = useRef(false);
  const floodAttemptedRef = useRef(false);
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

  // Build stable projection from all active listings (or explicit roads.json bbox).
  const projection = useMemo(
    () => buildProjection(listings, roadsData?.bbox ?? null),
    [listings, roadsData?.bbox],
  );

  const cityLabels = useMemo(
    () => computeCityLabels(listings, projection),
    [listings, projection],
  );

  const graticule = useMemo(() => buildGraticule(projection), [projection]);

  const [camera, setCamera] = useState<MapCamera>(() => ({
    cx: projection.w / 2,
    cy: projection.h / 2,
    zoom: 1,
  }));

  // Keep initial camera centered on the listings extent when data finishes loading.
  useEffect(() => {
    if (userMovedCameraRef.current) return;
    setCamera({ cx: projection.w / 2, cy: projection.h / 2, zoom: 1 });
  }, [projection.w, projection.h]);

  // Fetch optional roads.json once on mount so subtle streets render when served by backend (#14).
  useEffect(() => {
    if (roadsAttemptedRef.current) return;
    roadsAttemptedRef.current = true;
    const controller = new AbortController();
    void fetchRoadsLayer(projection, controller.signal).then((data) => {
      if (data) setRoadsData(data);
    });
    return () => controller.abort();
  }, [projection]);

  // Fetch optional flood.json lazily when Flood zones layer is turned on.
  useEffect(() => {
    if (!showFloodZones || floodAttemptedRef.current) return;
    floodAttemptedRef.current = true;
    const controller = new AbortController();
    void fetchFloodLayer(projection, controller.signal).then((data) => {
      if (data) setFloodData(data);
    });
    return () => controller.abort();
  }, [showFloodZones, projection]);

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
    setCamera({ cx: projection.w / 2, cy: projection.h / 2, zoom: 1 });
  }, [cancelAnimation, projection.w, projection.h]);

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

  const hasActiveFilters =
    filters.cities.length > 0 ||
    filters.types.length > 0 ||
    filters.grades.length > 0 ||
    filters.searchQuery.trim().length > 0 ||
    filters.minPrice != null ||
    filters.maxPrice != null ||
    filters.minBeds != null ||
    filters.minFreeYard != null ||
    !filters.includeUnscored ||
    filters.hideBusyRoad ||
    filters.hideFlood ||
    filters.hideTooCheap;

  const isDefaultView =
    Math.abs(camera.zoom - 1) < 0.02 &&
    Math.abs(camera.cx - projection.w / 2) < 2 &&
    Math.abs(camera.cy - projection.h / 2) < 2;

  return (
    <section className="map-view" aria-label="Map view">
      <div className="map-stage">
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

          {/* Plain-English layer status notes (desktop) */}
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

            <div className="map-legend" aria-label="Grade legend">
              <span className="map-legend-item">
                <i className="map-legend-dot is-excellent" aria-hidden="true" />
                Excellent
              </span>
              <span className="map-legend-item">
                <i className="map-legend-dot is-good" aria-hidden="true" />
                Good
              </span>
              <span className="map-legend-item">
                <i className="map-legend-dot is-fair" aria-hidden="true" />
                Fair
              </span>
              <span className="map-legend-item">
                <i className="map-legend-dot is-weak" aria-hidden="true" />
                Weak
              </span>
              <span className="map-legend-item">
                <i className="map-legend-dot is-avoid" aria-hidden="true" />
                Avoid
              </span>
              <span className="map-legend-item">
                <i className="map-legend-dot is-saved" aria-hidden="true" />
                Saved
              </span>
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
