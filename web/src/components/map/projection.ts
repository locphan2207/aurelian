import type { GradeListing } from '@/types/listing';

/** [minLon, minLat, maxLon, maxLat] from config/markets.json (all Orange County) */
export const OC_WEST_BBOX: readonly [number, number, number, number] = [
  -118.12, 33.38, -117.41, 33.95,
];

export const OC_WEST_CITIES: readonly string[] = [
  'Aliso Viejo',
  'Anaheim',
  'Brea',
  'Buena Park',
  'Costa Mesa',
  'Cypress',
  'Dana Point',
  'Fountain Valley',
  'Fullerton',
  'Garden Grove',
  'Huntington Beach',
  'Irvine',
  'La Habra',
  'La Palma',
  'Laguna Beach',
  'Laguna Hills',
  'Laguna Niguel',
  'Laguna Woods',
  'Lake Forest',
  'Los Alamitos',
  'Mission Viejo',
  'Newport Beach',
  'Orange',
  'Placentia',
  'Rancho Santa Margarita',
  'San Clemente',
  'San Juan Capistrano',
  'Santa Ana',
  'Seal Beach',
  'Stanton',
  'Tustin',
  'Villa Park',
  'Westminster',
  'Yorba Linda',
];

const CITY_FALLBACK_CENTROIDS: Record<string, readonly [number, number]> = {
  Anaheim: [-117.9143, 33.8366],
  'Costa Mesa': [-117.9187, 33.6411],
  'Fountain Valley': [-117.9537, 33.7092],
  Fullerton: [-117.9243, 33.8704],
  'Garden Grove': [-117.9414, 33.7739],
  'Huntington Beach': [-117.9992, 33.6783],
  Irvine: [-117.8265, 33.6846],
  'Laguna Beach': [-117.7854, 33.5427],
  'Mission Viejo': [-117.672, 33.600],
  'Newport Beach': [-117.9298, 33.6189],
  Orange: [-117.8531, 33.7879],
  'San Clemente': [-117.612, 33.427],
  'Santa Ana': [-117.8677, 33.7455],
  Westminster: [-117.9939, 33.7513],
};

export interface MapProjection {
  /** [minLon, minLat, maxLon, maxLat] */
  bbox: readonly [number, number, number, number];
  /** World width (1000, matching page/v2/build.py) */
  w: number;
  /** World height derived from cos(midLat) equirectangular scaling */
  h: number;
  cosMidLat: number;
  scale: number;
  project: (lon: number, lat: number) => { x: number; y: number };
}

export interface MapCamera {
  /** World-space X at viewport center */
  cx: number;
  /** World-space Y at viewport center */
  cy: number;
  /** Multiplier on top of fitScale (1 = full map fits viewport) */
  zoom: number;
}

export interface ViewportPadding {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface CityLabelPoint {
  name: string;
  x: number;
  y: number;
}

export interface GraticuleLines {
  vertical: number[];
  horizontal: number[];
}

const PAD_DEG = 0.006;
const MIN_SPAN_DEG = 0.025;
const WORLD_WIDTH = 1000;

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

/**
 * Deterministic flat equirectangular projection matching page/v2/build.py:
 *   x0, x1 = min(lon) - 0.006, max(lon) + 0.006
 *   y0, y1 = min(lat) - 0.006, max(lat) + 0.006
 *   K = cos(radians((y0 + y1) / 2))
 *   W = 1000; S = W / ((x1 - x0) * K); H = round((y1 - y0) * S)
 *   px(lon, lat) = (round((lon - x0) * K * S, 1), round((y1 - lat) * S, 1))
 */
export function buildProjection(
  listings: readonly GradeListing[],
  explicitBbox?: readonly [number, number, number, number] | null,
): MapProjection {
  let x0: number;
  let y0: number;
  let x1: number;
  let y1: number;

  if (explicitBbox && explicitBbox.length === 4) {
    [x0, y0, x1, y1] = explicitBbox;
  } else {
    let minLon = Infinity;
    let maxLon = -Infinity;
    let minLat = Infinity;
    let maxLat = -Infinity;
    let count = 0;

    for (const item of listings) {
      if (
        item.lon != null &&
        item.lat != null &&
        Number.isFinite(item.lon) &&
        Number.isFinite(item.lat)
      ) {
        if (item.lon < minLon) minLon = item.lon;
        if (item.lon > maxLon) maxLon = item.lon;
        if (item.lat < minLat) minLat = item.lat;
        if (item.lat > maxLat) maxLat = item.lat;
        count += 1;
      }
    }

    if (count > 0) {
      x0 = minLon - PAD_DEG;
      x1 = maxLon + PAD_DEG;
      y0 = minLat - PAD_DEG;
      y1 = maxLat + PAD_DEG;

      if (x1 - x0 < MIN_SPAN_DEG) {
        const midX = (x0 + x1) / 2;
        x0 = midX - MIN_SPAN_DEG / 2;
        x1 = midX + MIN_SPAN_DEG / 2;
      }
      if (y1 - y0 < MIN_SPAN_DEG) {
        const midY = (y0 + y1) / 2;
        y0 = midY - MIN_SPAN_DEG / 2;
        y1 = midY + MIN_SPAN_DEG / 2;
      }
    } else {
      [x0, y0, x1, y1] = OC_WEST_BBOX;
    }
  }

  const midLat = (y0 + y1) / 2;
  const cosMidLat = Math.cos((midLat * Math.PI) / 180);
  const scale = WORLD_WIDTH / ((x1 - x0) * cosMidLat);
  const h = Math.max(1, Math.round((y1 - y0) * scale));

  const project = (lon: number, lat: number) => ({
    x: round1((lon - x0) * cosMidLat * scale),
    y: round1((y1 - lat) * scale),
  });

  return {
    bbox: [x0, y0, x1, y1],
    w: WORLD_WIDTH,
    h,
    cosMidLat,
    scale,
    project,
  };
}

export function computeCityLabels(
  listings: readonly GradeListing[],
  proj: MapProjection,
): CityLabelPoint[] {
  const accum = new Map<string, { lonSum: number; latSum: number; count: number }>();

  for (const item of listings) {
    if (!item.city || item.lon == null || item.lat == null) continue;
    const entry = accum.get(item.city) ?? { lonSum: 0, latSum: 0, count: 0 };
    entry.lonSum += item.lon;
    entry.latSum += item.lat;
    entry.count += 1;
    accum.set(item.city, entry);
  }

  const cityNames = new Set<string>(OC_WEST_CITIES);
  for (const name of accum.keys()) {
    cityNames.add(name);
  }

  const labels: CityLabelPoint[] = [];
  for (const name of cityNames) {
    const entry = accum.get(name);
    let lon: number;
    let lat: number;
    if (entry && entry.count > 0) {
      lon = entry.lonSum / entry.count;
      lat = entry.latSum / entry.count;
    } else {
      const fallback = CITY_FALLBACK_CENTROIDS[name];
      if (!fallback) continue;
      [lon, lat] = fallback;
    }

    const pt = proj.project(lon, lat);
    if (pt.x >= -100 && pt.x <= proj.w + 100 && pt.y >= -100 && pt.y <= proj.h + 100) {
      labels.push({ name, x: pt.x, y: pt.y });
    }
  }

  return labels;
}

/**
 * Geographic ~1-mile graticule grid lines derived from real lat/lon degrees
 * so the dark-vector map stays geographically grounded even before roads.json loads.
 */
export function buildGraticule(proj: MapProjection): GraticuleLines {
  const [x0, y0, x1, y1] = proj.bbox;
  // ~1 mile is roughly 0.0145 deg latitude and ~0.0175 deg longitude at 33.7N
  const stepLat = 0.015;
  const stepLon = 0.018;

  const vertical: number[] = [];
  const startLon = Math.ceil(x0 / stepLon) * stepLon;
  for (let lon = startLon; lon <= x1; lon += stepLon) {
    vertical.push(proj.project(lon, y0).x);
  }

  const horizontal: number[] = [];
  const startLat = Math.ceil(y0 / stepLat) * stepLat;
  for (let lat = startLat; lat <= y1; lat += stepLat) {
    horizontal.push(proj.project(x0, lat).y);
  }

  return { vertical, horizontal };
}

export function getFitScale(
  proj: MapProjection,
  viewportW: number,
  viewportH: number,
  padding: ViewportPadding,
): number {
  const availW = Math.max(120, viewportW - padding.left - padding.right);
  const availH = Math.max(120, viewportH - padding.top - padding.bottom);
  return Math.min(availW / proj.w, availH / proj.h);
}

export function worldToScreen(
  wx: number,
  wy: number,
  camera: MapCamera,
  viewportW: number,
  viewportH: number,
  fitScale: number,
): { x: number; y: number } {
  const scale = fitScale * camera.zoom;
  return {
    x: (wx - camera.cx) * scale + viewportW / 2,
    y: (wy - camera.cy) * scale + viewportH / 2,
  };
}

export function screenToWorld(
  sx: number,
  sy: number,
  camera: MapCamera,
  viewportW: number,
  viewportH: number,
  fitScale: number,
): { x: number; y: number } {
  const scale = fitScale * camera.zoom;
  return {
    x: (sx - viewportW / 2) / scale + camera.cx,
    y: (sy - viewportH / 2) / scale + camera.cy,
  };
}

export function isScreenPointInView(
  sx: number,
  sy: number,
  viewportW: number,
  viewportH: number,
  margin = 10,
): boolean {
  return (
    sx >= -margin &&
    sx <= viewportW + margin &&
    sy >= -margin &&
    sy <= viewportH + margin
  );
}
