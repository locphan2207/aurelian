import { useCallback, useEffect, useMemo, useRef, type PointerEvent as ReactPointerEvent } from 'react';
import type { GradeKey, GradeListing } from '@/types/listing';
import { fmtShortPrice, gradeWord, resolvePriceFlag, vsEstimatePct } from '@/lib/format';
import { AlertTriangleIcon, HeartIcon, InfoIcon } from '@/components/Icons';
import type {
  CityLabelPoint,
  GraticuleLines,
  MapCamera,
  MapProjection,
} from '@/components/map/projection';
import { screenToWorld, worldToScreen } from '@/components/map/projection';
import type { FloodVectorData, RoadsVectorData } from '@/components/map/layers';

export interface PlottedListing {
  listing: GradeListing;
  wx: number;
  wy: number;
  gKey: GradeKey;
  isBusyRoad: boolean;
  isFlood: boolean;
}

export interface MapCanvasProps {
  projection: MapProjection;
  plottedListings: PlottedListing[];
  cityLabels: CityLabelPoint[];
  graticule: GraticuleLines;
  roadsData: RoadsVectorData | null;
  floodData: FloodVectorData | null;
  showBusyRoads: boolean;
  showFloodZones: boolean;
  savedIds: Set<string>;
  selectedId: string | null;
  onSelect: (id: string) => void;
  camera: MapCamera;
  onCameraChange: (next: MapCamera | ((prev: MapCamera) => MapCamera)) => void;
  viewport: { width: number; height: number };
  fitScale: number;
  minZoom: number;
  maxZoom: number;
  isPhone: boolean;
}

interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

const DRAG_THRESHOLD_PX = 5;

const GRADE_ORDER: Record<GradeKey, number> = {
  unscored: 0,
  avoid: 1,
  weak: 2,
  fair: 3,
  good: 4,
  excellent: 5,
};

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function rectsOverlap(a: Rect, b: Rect): boolean {
  return !(a.right < b.left || a.left > b.right || a.bottom < b.top || a.top > b.bottom);
}

function dotRadius(gKey: GradeKey, isPhone: boolean): number {
  const boost = isPhone ? 1.15 : 1;
  switch (gKey) {
    case 'excellent':
      return 7.5 * boost;
    case 'good':
      return 6.5 * boost;
    case 'fair':
      return 5.5 * boost;
    case 'weak':
      return 5.5 * boost;
    case 'avoid':
      return 5.2 * boost;
    case 'unscored':
      return 4.5 * boost;
  }
}

function dotFillVar(gKey: GradeKey): string {
  switch (gKey) {
    case 'excellent':
      return 'var(--grade-excellent)';
    case 'good':
      return 'var(--grade-good)';
    case 'fair':
      return 'var(--grade-fair)';
    case 'weak':
      return 'var(--grade-weak)';
    case 'avoid':
    case 'unscored':
      return 'var(--page)';
  }
}

function dotStrokeVar(gKey: GradeKey): string {
  switch (gKey) {
    case 'avoid':
      return 'var(--grade-avoid)';
    case 'unscored':
      return 'var(--text-muted)';
    default:
      return 'var(--page)';
  }
}

export function MapCanvas({
  projection,
  plottedListings,
  cityLabels,
  graticule,
  roadsData,
  floodData,
  showBusyRoads,
  showFloodZones,
  savedIds,
  selectedId,
  onSelect,
  camera,
  onCameraChange,
  viewport,
  fitScale,
  minZoom,
  maxZoom,
  isPhone,
}: MapCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const cameraRef = useRef<MapCamera>(camera);
  cameraRef.current = camera;

  const viewportRef = useRef(viewport);
  viewportRef.current = viewport;

  const fitScaleRef = useRef(fitScale);
  fitScaleRef.current = fitScale;

  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const gestureRef = useRef<{
    mode: 'none' | 'pan' | 'pinch';
    startX: number;
    startY: number;
    startCx: number;
    startCy: number;
    moved: boolean;
    pinchStartDist: number;
    pinchStartZoom: number;
    pinchWorldX: number;
    pinchWorldY: number;
  }>({
    mode: 'none',
    startX: 0,
    startY: 0,
    startCx: 0,
    startCy: 0,
    moved: false,
    pinchStartDist: 0,
    pinchStartZoom: 1,
    pinchWorldX: 0,
    pinchWorldY: 0,
  });

  const suppressClickUntilRef = useRef<number>(0);

  // Wheel zoom centered on pointer position (non-passive so page does not scroll).
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const handleWheel = (e: WheelEvent) => {
      if ((e.target as HTMLElement | null)?.closest('[data-map-control="true"]')) {
        return;
      }
      e.preventDefault();

      const rect = el.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      const curCam = cameraRef.current;
      const vp = viewportRef.current;
      const fs = fitScaleRef.current;

      const worldBefore = screenToWorld(mx, my, curCam, vp.width, vp.height, fs);
      const factor = Math.exp(-e.deltaY * 0.0018);
      const nextZoom = clamp(curCam.zoom * factor, minZoom, maxZoom);
      if (Math.abs(nextZoom - curCam.zoom) < 0.0001) return;

      const nextScale = fs * nextZoom;
      const nextCx = worldBefore.x - (mx - vp.width / 2) / nextScale;
      const nextCy = worldBefore.y - (my - vp.height / 2) / nextScale;

      onCameraChange({ cx: nextCx, cy: nextCy, zoom: nextZoom });
    };

    el.addEventListener('wheel', handleWheel, { passive: false });
    return () => {
      el.removeEventListener('wheel', handleWheel);
    };
  }, [maxZoom, minZoom, onCameraChange]);

  const handlePointerDown = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      if ((e.target as HTMLElement | null)?.closest('[data-map-control="true"]')) {
        return;
      }

      const el = containerRef.current;
      if (!el) return;

      pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (pointersRef.current.size === 1) {
        gestureRef.current = {
          mode: 'pan',
          startX: e.clientX,
          startY: e.clientY,
          startCx: cameraRef.current.cx,
          startCy: cameraRef.current.cy,
          moved: false,
          pinchStartDist: 0,
          pinchStartZoom: cameraRef.current.zoom,
          pinchWorldX: 0,
          pinchWorldY: 0,
        };
      } else if (pointersRef.current.size === 2) {
        const pts = [...pointersRef.current.values()];
        const rect = el.getBoundingClientRect();
        const midX = (pts[0].x + pts[1].x) / 2 - rect.left;
        const midY = (pts[0].y + pts[1].y) / 2 - rect.top;
        const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        const worldMid = screenToWorld(
          midX,
          midY,
          cameraRef.current,
          viewportRef.current.width,
          viewportRef.current.height,
          fitScaleRef.current,
        );
        gestureRef.current = {
          mode: 'pinch',
          startX: midX,
          startY: midY,
          startCx: cameraRef.current.cx,
          startCy: cameraRef.current.cy,
          moved: true,
          pinchStartDist: Math.max(10, dist),
          pinchStartZoom: cameraRef.current.zoom,
          pinchWorldX: worldMid.x,
          pinchWorldY: worldMid.y,
        };
      }
    },
    [],
  );

  const handlePointerMove = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      if (!pointersRef.current.has(e.pointerId)) return;
      pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

      const g = gestureRef.current;
      const el = containerRef.current;
      if (!el) return;

      if (g.mode === 'pan' && pointersRef.current.size === 1) {
        const dx = e.clientX - g.startX;
        const dy = e.clientY - g.startY;
        if (!g.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) {
          return;
        }
        if (!g.moved) {
          g.moved = true;
          try {
            el.setPointerCapture(e.pointerId);
          } catch {
            // Ignore pointer capture errors on synthetic events.
          }
        }
        const scale = fitScaleRef.current * cameraRef.current.zoom;
        onCameraChange((prev) => ({
          ...prev,
          cx: g.startCx - dx / scale,
          cy: g.startCy - dy / scale,
        }));
      } else if (g.mode === 'pinch' && pointersRef.current.size >= 2) {
        const pts = [...pointersRef.current.values()];
        const rect = el.getBoundingClientRect();
        const midX = (pts[0].x + pts[1].x) / 2 - rect.left;
        const midY = (pts[0].y + pts[1].y) / 2 - rect.top;
        const dist = Math.max(10, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
        const nextZoom = clamp(
          g.pinchStartZoom * (dist / g.pinchStartDist),
          minZoom,
          maxZoom,
        );
        const nextScale = fitScaleRef.current * nextZoom;
        const vp = viewportRef.current;
        const nextCx = g.pinchWorldX - (midX - vp.width / 2) / nextScale;
        const nextCy = g.pinchWorldY - (midY - vp.height / 2) / nextScale;
        onCameraChange({ cx: nextCx, cy: nextCy, zoom: nextZoom });
      }
    },
    [maxZoom, minZoom, onCameraChange],
  );

  const handlePointerUpOrCancel = useCallback((e: ReactPointerEvent<HTMLDivElement>) => {
    const g = gestureRef.current;
    if (g.moved) {
      suppressClickUntilRef.current = performance.now() + 180;
    }
    pointersRef.current.delete(e.pointerId);

    if (pointersRef.current.size === 0) {
      g.mode = 'none';
      g.moved = false;
    } else if (pointersRef.current.size === 1) {
      const remaining = [...pointersRef.current.values()][0];
      g.mode = 'pan';
      g.startX = remaining.x;
      g.startY = remaining.y;
      g.startCx = cameraRef.current.cx;
      g.startCy = cameraRef.current.cy;
    }
  }, []);

  const handlePinSelect = useCallback(
    (id: string) => {
      if (performance.now() < suppressClickUntilRef.current) return;
      onSelect(id);
    },
    [onSelect],
  );

  const scale = fitScale * camera.zoom;
  const tx = viewport.width / 2 - camera.cx * scale;
  const ty = viewport.height / 2 - camera.cy * scale;

  // Screen positions + sorted rendering order (higher grades and saved pins on top).
  const screenPins = useMemo(() => {
    const items = plottedListings.map((item) => {
      const pt = worldToScreen(item.wx, item.wy, camera, viewport.width, viewport.height, fitScale);
      const isSaved = savedIds.has(item.listing.id);
      const isSelected = item.listing.id === selectedId;
      return { ...item, sx: pt.x, sy: pt.y, isSaved, isSelected };
    });

    items.sort((a, b) => {
      if (a.isSelected !== b.isSelected) return a.isSelected ? 1 : -1;
      if (a.isSaved !== b.isSaved) return a.isSaved ? 1 : -1;
      const gDiff = GRADE_ORDER[a.gKey] - GRADE_ORDER[b.gKey];
      if (gDiff !== 0) return gDiff;
      return (a.listing.score ?? -1) - (b.listing.score ?? -1);
    });

    return items;
  }, [plottedListings, camera, viewport.width, viewport.height, fitScale, savedIds, selectedId]);

  const selectedPin = useMemo(
    () => screenPins.find((p) => p.isSelected) ?? null,
    [screenPins],
  );

  // Collision-culled price tags: selected first, then saved violet tags, then top graded pins.
  const priceTagPins = useMemo(() => {
    const topSafe = isPhone ? 132 : 68;
    const bottomSafe = isPhone ? 156 : 74;
    const sideSafe = 38;

    const occupied: Rect[] = [];

    // Reserve floating UI control zones so price tags never tuck behind controls.
    if (isPhone) {
      occupied.push({
        left: viewport.width - 70,
        top: 110,
        right: viewport.width,
        bottom: 290,
      });
    } else {
      occupied.push({ left: 0, top: 0, right: 280, bottom: 78 });
      occupied.push({
        left: viewport.width - 78,
        top: 0,
        right: viewport.width,
        bottom: 172,
      });
    }

    if (selectedPin) {
      // Reserve space around the selected callout tag so regular pills never collide with it.
      occupied.push({
        left: selectedPin.sx - 110,
        top: selectedPin.sy - 72,
        right: selectedPin.sx + 110,
        bottom: selectedPin.sy + 20,
      });
    }

    // Priority list: saved homes first, then highest score, then lowest asking price.
    const candidates = [...screenPins]
      .filter(
        (p) =>
          !p.isSelected &&
          p.sx >= sideSafe &&
          p.sx <= viewport.width - sideSafe &&
          p.sy >= topSafe &&
          p.sy <= viewport.height - bottomSafe,
      )
      .sort((a, b) => {
        if (a.isSaved !== b.isSaved) return a.isSaved ? -1 : 1;
        const gDiff = GRADE_ORDER[b.gKey] - GRADE_ORDER[a.gKey];
        if (gDiff !== 0) return gDiff;
        const sDiff = (b.listing.score ?? -1) - (a.listing.score ?? -1);
        if (sDiff !== 0) return sDiff;
        return a.listing.asking - b.listing.asking;
      });

    const maxTags = isPhone
      ? Math.min(24, Math.round(6 + camera.zoom * 5))
      : Math.min(48, Math.round(12 + camera.zoom * 10));

    const placed: typeof candidates = [];
    for (const item of candidates) {
      if (!item.isSaved && placed.length >= maxTags) break;
      const halfW = item.isSaved ? 42 : 40;
      const rect: Rect = {
        left: item.sx - halfW,
        top: item.sy - 44,
        right: item.sx + halfW,
        bottom: item.sy - 8,
      };
      if (occupied.some((occ) => rectsOverlap(occ, rect))) {
        continue;
      }
      occupied.push({
        left: rect.left - 4,
        top: rect.top - 4,
        right: rect.right + 4,
        bottom: rect.bottom + 4,
      });
      placed.push(item);
    }

    return placed;
  }, [screenPins, selectedPin, viewport.width, viewport.height, camera.zoom, isPhone]);

  // Compute optional scale transform if loaded roads.json/flood.json has different (w, h).
  const roadsScaleX = roadsData && roadsData.w > 0 ? projection.w / roadsData.w : 1;
  const roadsScaleY = roadsData && roadsData.h > 0 ? projection.h / roadsData.h : 1;

  const floodScaleX = floodData && floodData.w > 0 ? projection.w / floodData.w : 1;
  const floodScaleY = floodData && floodData.h > 0 ? projection.h / floodData.h : 1;

  const selectedVs = selectedPin
    ? vsEstimatePct(selectedPin.listing.asking, selectedPin.listing.estimate)
    : null;
  const selectedPriceFlag = selectedPin ? resolvePriceFlag(selectedPin.listing) : null;

  const selectedTagX = selectedPin
    ? clamp(selectedPin.sx, 118, Math.max(118, viewport.width - 118))
    : 0;
  const selectedTagY = selectedPin
    ? clamp(selectedPin.sy - 54, isPhone ? 120 : 62, Math.max(62, viewport.height - 120))
    : 0;

  return (
    <div
      ref={containerRef}
      className="map-canvas"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUpOrCancel}
      onPointerCancel={handlePointerUpOrCancel}
      role="application"
      aria-label="Interactive Orange County home map"
    >
      <svg
        className="map-svg"
        width={viewport.width}
        height={viewport.height}
        viewBox={`0 0 ${Math.max(1, viewport.width)} ${Math.max(1, viewport.height)}`}
      >
        {/* World-space vector layers */}
        <g transform={`translate(${tx} ${ty}) scale(${scale})`}>
          {/* Geographic 1-mile graticule grid */}
          <g className="map-graticule" aria-hidden="true">
            {graticule.vertical.map((x, idx) => (
              <line
                key={`gv-${idx}`}
                x1={x}
                y1={-projection.h * 0.5}
                x2={x}
                y2={projection.h * 1.5}
                stroke="var(--map-street)"
                strokeWidth={1}
                vectorEffect="non-scaling-stroke"
              />
            ))}
            {graticule.horizontal.map((y, idx) => (
              <line
                key={`gh-${idx}`}
                x1={-projection.w * 0.5}
                y1={y}
                x2={projection.w * 1.5}
                y2={y}
                stroke="var(--map-street)"
                strokeWidth={1}
                vectorEffect="non-scaling-stroke"
              />
            ))}
          </g>

          {/* Optional Flood Zones vector polygons when /api/map/flood.json is present */}
          {showFloodZones && floodData && (
            <g
              className="map-flood-vectors"
              transform={`scale(${floodScaleX} ${floodScaleY})`}
              aria-hidden="true"
            >
              {floodData.highPath && (
                <path
                  d={floodData.highPath}
                  fill="var(--grade-fair)"
                  fillOpacity={0.22}
                  stroke="var(--grade-fair)"
                  strokeWidth={1.2}
                  vectorEffect="non-scaling-stroke"
                />
              )}
              {floodData.tsunamiPath && (
                <path
                  d={floodData.tsunamiPath}
                  fill="var(--problem-bg)"
                  stroke="var(--problem)"
                  strokeWidth={1.2}
                  strokeDasharray="4 3"
                  vectorEffect="non-scaling-stroke"
                />
              )}
            </g>
          )}

          {/* Optional Overture Roads vector network when /api/map/roads.json is present */}
          {roadsData && (
            <g
              className="map-roads-vectors"
              transform={`scale(${roadsScaleX} ${roadsScaleY})`}
              aria-hidden="true"
            >
              {roadsData.roads.minor && (
                <path
                  d={roadsData.roads.minor}
                  fill="none"
                  stroke="var(--map-street)"
                  strokeWidth={1.2}
                  vectorEffect="non-scaling-stroke"
                />
              )}
              {roadsData.roads.major && (
                <path
                  d={roadsData.roads.major}
                  fill="none"
                  stroke={showBusyRoads ? 'var(--problem)' : 'var(--map-road)'}
                  strokeOpacity={showBusyRoads ? 0.65 : 1}
                  strokeWidth={showBusyRoads ? 2.6 : 1.9}
                  vectorEffect="non-scaling-stroke"
                />
              )}
              {roadsData.roads.freeway && (
                <path
                  d={roadsData.roads.freeway}
                  fill="none"
                  stroke={showBusyRoads ? 'var(--problem)' : 'var(--map-road)'}
                  strokeOpacity={showBusyRoads ? 0.9 : 1}
                  strokeWidth={showBusyRoads ? 5 : 4.2}
                  strokeLinecap="round"
                  vectorEffect="non-scaling-stroke"
                />
              )}
            </g>
          )}
        </g>

        {/* Screen-space city orientation labels */}
        <g className="map-city-labels" aria-hidden="true">
          {cityLabels.map((label) => {
            const pt = worldToScreen(
              label.x,
              label.y,
              camera,
              viewport.width,
              viewport.height,
              fitScale,
            );
            if (
              pt.x < -80 ||
              pt.x > viewport.width + 80 ||
              pt.y < -40 ||
              pt.y > viewport.height + 40
            ) {
              return null;
            }
            return (
              <text
                key={label.name}
                x={pt.x}
                y={pt.y}
                textAnchor="middle"
                className="map-city-label"
              >
                {label.name}
              </text>
            );
          })}
        </g>

        {/* Screen-space listing dots + hazard rings */}
        <g className="map-dots-layer">
          {screenPins.map((pin) => {
            if (
              pin.sx < -24 ||
              pin.sx > viewport.width + 24 ||
              pin.sy < -24 ||
              pin.sy > viewport.height + 24
            ) {
              return null;
            }
            const r = dotRadius(pin.gKey, isPhone);
            const showRoadHalo = showBusyRoads && pin.isBusyRoad;
            const showFloodHalo = showFloodZones && pin.isFlood;

            return (
              <g
                key={pin.listing.id}
                className="map-dot-group"
                transform={`translate(${pin.sx} ${pin.sy})`}
                onClick={() => handlePinSelect(pin.listing.id)}
              >
                {showRoadHalo && (
                  <circle
                    r={r + 6}
                    fill="var(--problem-bg)"
                    stroke="var(--problem)"
                    strokeWidth={1.6}
                    pointerEvents="none"
                  />
                )}
                {showFloodHalo && (
                  <circle
                    r={showRoadHalo ? r + 10 : r + 6}
                    fill="var(--problem-bg)"
                    stroke="var(--grade-fair)"
                    strokeWidth={1.8}
                    strokeDasharray="4 2"
                    pointerEvents="none"
                  />
                )}
                {/* Invisible generous hit target for crisp clicking */}
                <circle r={Math.max(14, r + 6)} fill="transparent" />
                <circle
                  r={r}
                  fill={pin.isSaved ? 'var(--action)' : dotFillVar(pin.gKey)}
                  stroke={pin.isSaved ? 'var(--page)' : dotStrokeVar(pin.gKey)}
                  strokeWidth={pin.gKey === 'avoid' && !pin.isSaved ? 2.2 : 1.6}
                />
                <title>
                  {`${pin.listing.address} · ${fmtShortPrice(pin.listing.asking)} · ${
                    pin.listing.score != null ? `${pin.listing.score} ${gradeWord(pin.listing.score)}` : 'No score'
                  }`}
                </title>
              </g>
            );
          })}
        </g>
      </svg>

      {/* HTML overlay for crisp collision-free price tags and active selection callout */}
      <div className="map-pins-overlay">
        {priceTagPins.map((pin) => {
          const hazardHighlight =
            (showBusyRoads && pin.isBusyRoad) || (showFloodZones && pin.isFlood);

          return (
            <button
              key={pin.listing.id}
              type="button"
              className={`map-pin-tag${pin.isSaved ? ' is-saved' : ''}${
                hazardHighlight ? ' is-hazard' : ''
              }`}
              style={{ left: `${pin.sx}px`, top: `${pin.sy}px` }}
              onClick={() => handlePinSelect(pin.listing.id)}
              aria-label={`${pin.listing.address}, ${fmtShortPrice(pin.listing.asking)}, ${
                pin.listing.score != null
                  ? `score ${pin.listing.score} ${gradeWord(pin.listing.score)}`
                  : 'not scored yet'
              }${pin.isSaved ? ', saved' : ''}`}
            >
              {pin.isSaved ? (
                <HeartIcon size={12} filled />
              ) : (
                <span className={`map-pin-dot is-${pin.gKey}`} aria-hidden="true" />
              )}
              <span>{fmtShortPrice(pin.listing.asking)}</span>
            </button>
          );
        })}

        {selectedPin &&
          selectedPin.sx >= -40 &&
          selectedPin.sx <= viewport.width + 40 &&
          selectedPin.sy >= -40 &&
          selectedPin.sy <= viewport.height + 40 && (
            <>
              <span
                className="map-sel-ring"
                style={{ left: `${selectedPin.sx}px`, top: `${selectedPin.sy}px` }}
                aria-hidden="true"
              >
                <span className="map-sel-halo" />
                <span className="map-sel-core" />
              </span>

              <button
                type="button"
                className="map-sel-tag"
                style={{ left: `${selectedTagX}px`, top: `${selectedTagY}px` }}
                onClick={() => handlePinSelect(selectedPin.listing.id)}
                aria-label={`Selected home ${selectedPin.listing.address}`}
              >
                <span className={`map-sel-score is-${selectedPin.gKey}`}>
                  {selectedPin.listing.score != null ? selectedPin.listing.score : '—'}
                </span>
                <span className="map-sel-text">
                  {fmtShortPrice(selectedPin.listing.asking)}
                  {' · '}
                  {selectedPriceFlag === 'too_cheap' && (
                    <AlertTriangleIcon size={13} className="map-sel-warn-icon" />
                  )}
                  {selectedPriceFlag === 'low' && (
                    <InfoIcon size={13} className="map-sel-warn-icon" />
                  )}
                  {selectedPin.listing.score == null
                    ? 'No score'
                    : selectedVs
                      ? selectedPriceFlag === 'low'
                        ? `${selectedVs.label} · priced low`
                        : selectedVs.label
                      : gradeWord(selectedPin.listing.score)}
                </span>
              </button>
            </>
          )}
      </div>
    </div>
  );
}
