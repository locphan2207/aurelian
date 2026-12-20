import type { GradeListing } from '@/types/listing';
import { isHighFloodZone } from '@/lib/filter';
import type { MapProjection } from '@/components/map/projection';

export const ROADS_API_PATH = '/api/map/roads.json';
export const FLOOD_API_PATH = '/api/map/flood.json';

export interface RoadsVectorData {
  w: number;
  h: number;
  bbox?: readonly [number, number, number, number];
  roads: {
    freeway: string;
    major: string;
    minor: string;
  };
}

export interface FloodVectorData {
  w: number;
  h: number;
  bbox?: readonly [number, number, number, number];
  highPath: string;
  tsunamiPath: string;
}

interface RawRoadsV2 {
  w?: number;
  h?: number;
  bbox?: number[];
  roads?: {
    freeway?: string;
    major?: string;
    minor?: string;
  };
}

interface RawGeoJsonFeature {
  type?: string;
  properties?: Record<string, unknown>;
  geometry?: {
    type?: string;
    coordinates?: unknown;
  };
}

interface RawGeoJsonCollection {
  type?: string;
  features?: RawGeoJsonFeature[];
}

interface RawFloodV2 {
  w?: number;
  h?: number;
  bbox?: number[];
  paths?:
    | string
    | {
        high?: string;
        moderate?: string;
        tsunami?: string;
      };
  high?: string;
  tsunami?: string;
}

export function isBusyRoadListing(listing: GradeListing): boolean {
  const nearMajor = listing.busy_ft != null && listing.busy_ft <= 300;
  const nearFreeway = listing.freeway_ft != null && listing.freeway_ft <= 1000;
  return nearMajor || nearFreeway;
}

export function isFloodOrTsunamiListing(listing: GradeListing): boolean {
  if (isHighFloodZone(listing.flood)) return true;
  if (listing.tsunami === true) return true;
  if (typeof listing.tsunami === 'string') {
    const val = listing.tsunami.trim().toLowerCase();
    return val === 'true' || val === 'yes' || val === '1' || val.startsWith('yes');
  }
  return false;
}

function projectCoordLine(coords: unknown, proj: MapProjection, close = false): string {
  if (!Array.isArray(coords) || coords.length < 2) return '';
  const parts: string[] = [];
  for (const pt of coords) {
    if (!Array.isArray(pt) || pt.length < 2) continue;
    const lon = Number(pt[0]);
    const lat = Number(pt[1]);
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) continue;
    const { x, y } = proj.project(lon, lat);
    parts.push(`${x} ${y}`);
  }
  if (parts.length < 2) return '';
  return `M${parts.join('L')}${close ? 'Z' : ''}`;
}

function parseBbox(raw: unknown): readonly [number, number, number, number] | undefined {
  if (!Array.isArray(raw) || raw.length !== 4) return undefined;
  const nums = raw.map(Number);
  if (nums.some((n) => !Number.isFinite(n))) return undefined;
  return [nums[0], nums[1], nums[2], nums[3]];
}

export function parseRoadsPayload(
  payload: unknown,
  proj: MapProjection,
): RoadsVectorData | null {
  if (!payload || typeof payload !== 'object') return null;

  // Format 1: page/v2/build.py SVG paths format { w, h, roads: { freeway, major, minor } }
  const v2 = payload as RawRoadsV2;
  if (v2.roads && typeof v2.roads === 'object') {
    const w = typeof v2.w === 'number' && v2.w > 0 ? v2.w : proj.w;
    const h = typeof v2.h === 'number' && v2.h > 0 ? v2.h : proj.h;
    return {
      w,
      h,
      bbox: parseBbox(v2.bbox),
      roads: {
        freeway: typeof v2.roads.freeway === 'string' ? v2.roads.freeway : '',
        major: typeof v2.roads.major === 'string' ? v2.roads.major : '',
        minor: typeof v2.roads.minor === 'string' ? v2.roads.minor : '',
      },
    };
  }

  // Format 2: GeoJSON FeatureCollection of road LineStrings
  const fc = payload as RawGeoJsonCollection;
  if (fc.type === 'FeatureCollection' && Array.isArray(fc.features)) {
    const buckets = { freeway: [] as string[], major: [] as string[], minor: [] as string[] };
    for (const feat of fc.features) {
      const geom = feat.geometry;
      if (!geom?.type || !geom.coordinates) continue;
      const cls = String(feat.properties?.class ?? feat.properties?.kind ?? '').toLowerCase();
      const bucket: 'freeway' | 'major' | 'minor' =
        cls === 'motorway' || cls === 'freeway'
          ? 'freeway'
          : cls === 'primary' || cls === 'trunk' || cls === 'secondary' || cls === 'major'
            ? 'major'
            : 'minor';

      if (geom.type === 'LineString') {
        const d = projectCoordLine(geom.coordinates, proj, false);
        if (d) buckets[bucket].push(d);
      } else if (geom.type === 'MultiLineString' && Array.isArray(geom.coordinates)) {
        for (const line of geom.coordinates) {
          const d = projectCoordLine(line, proj, false);
          if (d) buckets[bucket].push(d);
        }
      }
    }
    return {
      w: proj.w,
      h: proj.h,
      roads: {
        freeway: buckets.freeway.join(''),
        major: buckets.major.join(''),
        minor: buckets.minor.join(''),
      },
    };
  }

  return null;
}

export function parseFloodPayload(
  payload: unknown,
  proj: MapProjection,
): FloodVectorData | null {
  if (!payload || typeof payload !== 'object') return null;

  // Format 1: Pre-projected SVG paths
  const v2 = payload as RawFloodV2;
  if (v2.paths || typeof v2.high === 'string' || typeof v2.tsunami === 'string') {
    const w = typeof v2.w === 'number' && v2.w > 0 ? v2.w : proj.w;
    const h = typeof v2.h === 'number' && v2.h > 0 ? v2.h : proj.h;
    const highPath =
      typeof v2.paths === 'string'
        ? v2.paths
        : typeof v2.paths?.high === 'string'
          ? v2.paths.high
          : typeof v2.high === 'string'
            ? v2.high
            : '';
    const tsunamiPath =
      typeof v2.paths === 'object' && v2.paths && typeof v2.paths.tsunami === 'string'
        ? v2.paths.tsunami
        : typeof v2.tsunami === 'string'
          ? v2.tsunami
          : '';
    if (!highPath && !tsunamiPath) return null;
    return { w, h, bbox: parseBbox(v2.bbox), highPath, tsunamiPath };
  }

  // Format 2: GeoJSON FeatureCollection of Polygon / MultiPolygon
  const fc = payload as RawGeoJsonCollection;
  if (fc.type === 'FeatureCollection' && Array.isArray(fc.features)) {
    const high: string[] = [];
    const tsunami: string[] = [];

    for (const feat of fc.features) {
      const geom = feat.geometry;
      if (!geom?.type || !geom.coordinates) continue;
      const kind = String(
        feat.properties?.layer ?? feat.properties?.kind ?? feat.properties?.zone ?? '',
      ).toLowerCase();
      const target = kind.includes('tsunami') ? tsunami : high;

      if (geom.type === 'Polygon' && Array.isArray(geom.coordinates)) {
        for (const ring of geom.coordinates) {
          const d = projectCoordLine(ring, proj, true);
          if (d) target.push(d);
        }
      } else if (geom.type === 'MultiPolygon' && Array.isArray(geom.coordinates)) {
        for (const poly of geom.coordinates) {
          if (!Array.isArray(poly)) continue;
          for (const ring of poly) {
            const d = projectCoordLine(ring, proj, true);
            if (d) target.push(d);
          }
        }
      }
    }

    if (high.length === 0 && tsunami.length === 0) return null;
    return {
      w: proj.w,
      h: proj.h,
      highPath: high.join(''),
      tsunamiPath: tsunami.join(''),
    };
  }

  return null;
}

async function fetchJsonGracefully(url: string, signal?: AbortSignal): Promise<unknown | null> {
  try {
    const res = await fetch(url, {
      signal,
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return null;
    const contentType = res.headers.get('content-type') ?? '';
    if (!contentType.toLowerCase().includes('json')) return null;
    return (await res.json()) as unknown;
  } catch {
    return null;
  }
}

export function getRoadsUrl(): string {
  const custom = import.meta.env.VITE_ROADS_JSON_URL as string | undefined;
  return custom && custom.trim().length > 0 ? custom.trim() : ROADS_API_PATH;
}

export function getFloodUrl(): string {
  const custom = import.meta.env.VITE_FLOOD_JSON_URL as string | undefined;
  return custom && custom.trim().length > 0 ? custom.trim() : FLOOD_API_PATH;
}

let rawRoadsPromise: Promise<unknown | null> | null = null;
let rawFloodPromise: Promise<unknown | null> | null = null;

export async function fetchRawRoadsPayload(): Promise<unknown | null> {
  if (!rawRoadsPromise) {
    rawRoadsPromise = fetchJsonGracefully(getRoadsUrl()).then((payload) => {
      if (!payload) rawRoadsPromise = null;
      return payload;
    });
  }
  return rawRoadsPromise;
}

export async function fetchRawFloodPayload(): Promise<unknown | null> {
  if (!rawFloodPromise) {
    rawFloodPromise = fetchJsonGracefully(getFloodUrl()).then((payload) => {
      if (!payload) rawFloodPromise = null;
      return payload;
    });
  }
  return rawFloodPromise;
}

export async function fetchRoadsLayer(
  proj: MapProjection,
  signal?: AbortSignal,
): Promise<RoadsVectorData | null> {
  const payload = await fetchRawRoadsPayload();
  if (signal?.aborted || !payload) return null;
  return parseRoadsPayload(payload, proj);
}

export async function fetchFloodLayer(
  proj: MapProjection,
  signal?: AbortSignal,
): Promise<FloodVectorData | null> {
  const payload = await fetchRawFloodPayload();
  if (signal?.aborted || !payload) return null;
  return parseFloodPayload(payload, proj);
}
