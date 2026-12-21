import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { Storage } from '@google-cloud/storage';
import { getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
try {
  process.loadEnvFile?.(path.join(__dirname, '.env'));
} catch (err) {
  if (err?.code !== 'ENOENT') throw err;
}
try {
  process.loadEnvFile?.(path.resolve(__dirname, '..', '.env'));
} catch (err) {
  if (err?.code !== 'ENOENT') throw err;
}
const DIST_DIR = path.resolve(__dirname, 'dist');

const PORT = Number(process.env.PORT || 8080);
const HOST = process.env.HOST || '0.0.0.0';
const GCP_PROJECT = process.env.GCP_PROJECT || 'aurelian-house-grader';
const GCS_BUCKET = process.env.GCS_BUCKET || 'aurelian-house-grader-data';
const MARKET_ID = process.env.MARKET_ID || 'oc-west';
const CLOUD_RUN_REGION = process.env.CLOUD_RUN_REGION || 'us-west1';
const REFRESH_JOB_NAME = process.env.REFRESH_JOB_NAME || 'aurelian-refresh';
const ALLOWED_REFRESH_EMAILS = new Set(
  (process.env.ALLOWED_REFRESH_EMAILS || 'locphan2207@gmail.com')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean),
);

const ROADS_TTL_MS = 10 * 60 * 1000;
const FLOOD_TTL_MS = 30 * 60 * 1000;
const RUN_TIMEOUT_MS = 5 * 60 * 1000;
const MONTHLY_RENTCAST_CAP = 50;
const MAX_JSON_BODY_BYTES = 8 * 1024;
const HIGH_RISK_FLOOD_ZONES = new Set(['A', 'AE', 'AO', 'AH', 'V', 'VE']);
const VALID_REFRESH_MODES = new Set(['active', 'sold', 'all']);
const RUN_ID_PATTERN = /^[a-zA-Z0-9_-]{3,120}$/;
const PLACE_ID_PATTERN = /^[A-Za-z0-9_-]{1,256}$/;
const SESSION_TOKEN_PATTERN = /^[A-Za-z0-9_-]{8,128}$/;
const GMP_SOLUTION_ID = 'gmp_git_agentskills_v1';
const PLACES_RATE_WINDOW_MS = 60 * 1000;
const PLACES_RATE_MAX_PER_IP = 60;
const placesRateByIp = new Map();
const STREETVIEW_RATE_WINDOW_MS = 60 * 1000;
const STREETVIEW_RATE_MAX_PER_IP = 60;
const STREETVIEW_DEFAULT_SIZE = '640x360';
const STREETVIEW_MIN_DIM = 100;
const STREETVIEW_MAX_WIDTH = 640;
const STREETVIEW_MAX_HEIGHT = 480;
const STREETVIEW_SIZE_PATTERN = /^(\d{2,3})x(\d{2,3})$/;
const STREETVIEW_CACHE_CONTROL = 'private, max-age=3600';
const streetViewRateByIp = new Map();

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
};

const adminApp =
  getApps().length > 0 ? getApps()[0] : initializeApp({ projectId: GCP_PROJECT });
const adminAuth = getAuth(adminApp);
const db = getFirestore(adminApp);
const storage = new Storage({ projectId: GCP_PROJECT });
const bucket = storage.bucket(GCS_BUCKET);

function round5(n) {
  return Math.round(n * 1e5) / 1e5;
}

function pointSegmentDistSq(p, a, b) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  if (dx === 0 && dy === 0) {
    const px = p[0] - a[0];
    const py = p[1] - a[1];
    return px * px + py * py;
  }
  let t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy);
  if (t < 0) t = 0;
  else if (t > 1) t = 1;
  const cx = a[0] + t * dx;
  const cy = a[1] + t * dy;
  const px = p[0] - cx;
  const py = p[1] - cy;
  return px * px + py * py;
}

/** Iterative Douglas-Peucker polyline simplification (safe for huge polygons). */
function simplifyLine(points, tolSq) {
  const n = points.length;
  if (n <= 2) return points;
  const keep = new Uint8Array(n);
  keep[0] = 1;
  keep[n - 1] = 1;
  const stack = [[0, n - 1]];

  while (stack.length > 0) {
    const [first, last] = stack.pop();
    let maxDistSq = -1;
    let index = -1;
    const a = points[first];
    const b = points[last];
    for (let i = first + 1; i < last; i += 1) {
      const d = pointSegmentDistSq(points[i], a, b);
      if (d > maxDistSq) {
        maxDistSq = d;
        index = i;
      }
    }
    if (maxDistSq > tolSq && index > first) {
      keep[index] = 1;
      stack.push([first, index], [index, last]);
    }
  }

  const out = [];
  for (let i = 0; i < n; i += 1) {
    if (keep[i]) out.push(points[i]);
  }
  return out;
}

function simplifyRing(ring, tolDeg = 0.0002) {
  if (!Array.isArray(ring) || ring.length < 4) return null;
  const clean = [];
  for (const pt of ring) {
    if (!Array.isArray(pt) || pt.length < 2) continue;
    const lon = Number(pt[0]);
    const lat = Number(pt[1]);
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) continue;
    clean.push([lon, lat]);
  }
  if (clean.length < 4) return null;

  // Split closed ring at farthest point from start so Douglas-Peucker keeps polygon shape intact.
  const start = clean[0];
  let farIdx = 1;
  let farDist = -1;
  for (let i = 1; i < clean.length - 1; i += 1) {
    const dx = clean[i][0] - start[0];
    const dy = clean[i][1] - start[1];
    const d = dx * dx + dy * dy;
    if (d > farDist) {
      farDist = d;
      farIdx = i;
    }
  }

  const tolSq = tolDeg * tolDeg;
  const halfA = simplifyLine(clean.slice(0, farIdx + 1), tolSq);
  const halfB = simplifyLine(clean.slice(farIdx), tolSq);
  const merged = halfA.concat(halfB.slice(1)).map(([x, y]) => [round5(x), round5(y)]);

  if (merged.length < 4) return null;
  const first = merged[0];
  const last = merged[merged.length - 1];
  if (first[0] !== last[0] || first[1] !== last[1]) {
    merged.push([first[0], first[1]]);
  }
  return merged.length >= 4 ? merged : null;
}

function extractCompactGeometry(geom, tolDeg) {
  if (!geom || typeof geom !== 'object') return null;

  // Support ArcGIS JSON { rings } as well as standard GeoJSON Polygon/MultiPolygon.
  if (Array.isArray(geom.rings)) {
    const rings = geom.rings.map((r) => simplifyRing(r, tolDeg)).filter(Boolean);
    return rings.length > 0 ? { type: 'Polygon', coordinates: rings } : null;
  }

  if (geom.type === 'Polygon' && Array.isArray(geom.coordinates)) {
    const rings = geom.coordinates.map((r) => simplifyRing(r, tolDeg)).filter(Boolean);
    return rings.length > 0 ? { type: 'Polygon', coordinates: rings } : null;
  }

  if (geom.type === 'MultiPolygon' && Array.isArray(geom.coordinates)) {
    const polys = [];
    for (const poly of geom.coordinates) {
      if (!Array.isArray(poly)) continue;
      const rings = poly.map((r) => simplifyRing(r, tolDeg)).filter(Boolean);
      if (rings.length > 0) polys.push(rings);
    }
    return polys.length > 0 ? { type: 'MultiPolygon', coordinates: polys } : null;
  }

  return null;
}

function buildCompactFloodGeoJson(floodRaw, tsunamiRaw) {
  const features = [];

  const floodFeatures = Array.isArray(floodRaw?.features) ? floodRaw.features : [];
  for (const feat of floodFeatures) {
    const props = feat?.properties || feat?.attributes || {};
    const zone = String(props.FLD_ZONE ?? props.fld_zone ?? props.zone ?? '')
      .trim()
      .toUpperCase();
    if (!HIGH_RISK_FLOOD_ZONES.has(zone)) continue;
    const geometry = extractCompactGeometry(feat.geometry, 0.00022);
    if (!geometry) continue;
    features.push({
      type: 'Feature',
      properties: { layer: 'high', zone },
      geometry,
    });
  }

  const tsunamiFeatures = Array.isArray(tsunamiRaw?.features) ? tsunamiRaw.features : [];
  for (const feat of tsunamiFeatures) {
    const props = feat?.properties || feat?.attributes || {};
    const evac = String(props.Evacuate ?? props.evacuate ?? '').trim().toLowerCase();
    if (!evac.startsWith('yes')) continue;
    const geometry = extractCompactGeometry(feat.geometry, 0.0003);
    if (!geometry) continue;
    features.push({
      type: 'Feature',
      properties: { layer: 'tsunami' },
      geometry,
    });
  }

  return { type: 'FeatureCollection', features };
}

class CachedBlob {
  constructor(ttlMs, loader) {
    this.ttlMs = ttlMs;
    this.loader = loader;
    this.entry = null;
    this.inflight = null;
  }

  async get() {
    const now = Date.now();
    if (this.entry && now < this.entry.expiresAt) {
      return this.entry;
    }
    if (!this.inflight) {
      this.inflight = this.loader()
        .then((buf) => {
          const gzip = gzipSync(buf, { level: 6 });
          this.entry = { buf, gzip, expiresAt: Date.now() + this.ttlMs };
          return this.entry;
        })
        .finally(() => {
          this.inflight = null;
        });
    }
    return this.inflight;
  }
}

async function downloadGcsJsonOrNull(objectPath) {
  const file = bucket.file(objectPath);
  const [exists] = await file.exists();
  if (!exists) return null;
  const [buf] = await file.download();
  return JSON.parse(buf.toString('utf8'));
}

const roadsCache = new CachedBlob(ROADS_TTL_MS, async () => {
  const file = bucket.file(`exports/${MARKET_ID}/latest/roads.json`);
  const [buf] = await file.download();
  return buf;
});

const floodCache = new CachedBlob(FLOOD_TTL_MS, async () => {
  const [floodRaw, tsunamiRaw] = await Promise.all([
    downloadGcsJsonOrNull(`geo/${MARKET_ID}/flood.json`),
    downloadGcsJsonOrNull(`geo/${MARKET_ID}/tsunami.json`).catch(() => null),
  ]);
  const fc = buildCompactFloodGeoJson(floodRaw, tsunamiRaw);
  return Buffer.from(JSON.stringify(fc), 'utf8');
});

async function getCloudAccessToken() {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1500);
    const res = await fetch(
      'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token',
      {
        headers: { 'Metadata-Flavor': 'Google' },
        signal: controller.signal,
      },
    );
    clearTimeout(timer);
    if (res.ok) {
      const data = await res.json();
      if (data?.access_token) return data.access_token;
    }
  } catch {
    // Fall back to ADC outside GCE/Cloud Run.
  }

  const token = await storage.authClient.getAccessToken();
  if (!token) {
    throw new Error('Could not obtain Google Cloud access token');
  }
  return token;
}

async function triggerRefreshJob({ address, mode, runId }) {
  const envOverrides = address
    ? [
        { name: 'TARGET_ADDRESS', value: address },
        { name: 'TRIGGER', value: 'adhoc_address' },
        { name: 'MAX_RENTCAST_CALLS', value: '1' },
      ]
    : [
        { name: 'TRIGGER', value: 'manual' },
        { name: 'FETCH_MODE', value: mode },
      ];
  if (runId) {
    envOverrides.push({ name: 'RUN_ID', value: runId });
  }

  const accessToken = await getCloudAccessToken();
  const url = `https://run.googleapis.com/v2/projects/${encodeURIComponent(
    GCP_PROJECT,
  )}/locations/${encodeURIComponent(CLOUD_RUN_REGION)}/jobs/${encodeURIComponent(
    REFRESH_JOB_NAME,
  )}:run`;

  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      overrides: {
        containerOverrides: [{ env: envOverrides }],
      },
    }),
  });

  const text = await res.text();
  let parsed = null;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = null;
  }

  if (!res.ok) {
    const detail = parsed?.error?.message || `Cloud Run Jobs API returned HTTP ${res.status}`;
    const err = new Error(detail);
    err.statusCode = 502;
    throw err;
  }

  const executionName = parsed?.metadata?.name || parsed?.name || null;
  return { executionName };
}

function sendJson(res, status, payload, extraHeaders = {}, headOnly = false) {
  const body = Buffer.from(JSON.stringify(payload), 'utf8');
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  if (headOnly) {
    res.end();
  } else {
    res.end(body);
  }
}

function sendCachedJson(req, res, entry, cacheControl) {
  const acceptsGzip = String(req.headers['accept-encoding'] || '').includes('gzip');
  const body = acceptsGzip ? entry.gzip : entry.buf;
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': cacheControl,
    Vary: 'Accept-Encoding',
  };
  if (acceptsGzip) {
    headers['Content-Encoding'] = 'gzip';
  }
  res.writeHead(200, headers);
  if (req.method === 'HEAD') {
    res.end();
  } else {
    res.end(body);
  }
}

async function readJsonBody(req) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > MAX_JSON_BODY_BYTES) {
      const err = new Error('Request body too large');
      err.statusCode = 413;
      throw err;
    }
    chunks.push(chunk);
  }
  if (total === 0) return {};
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      const err = new Error('Request body must be a JSON object');
      err.statusCode = 400;
      throw err;
    }
    return parsed;
  } catch (err) {
    if (err?.statusCode) throw err;
    const parseErr = new Error('Invalid JSON body');
    parseErr.statusCode = 400;
    throw parseErr;
  }
}

async function verifyRefreshAuth(req, res) {
  const authHeader = String(req.headers.authorization || '');
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match || !match[1].trim()) {
    sendJson(res, 401, { error: 'Missing Authorization Bearer token' });
    return null;
  }

  let decoded;
  try {
    decoded = await adminAuth.verifyIdToken(match[1].trim());
  } catch {
    sendJson(res, 401, { error: 'Invalid or expired auth token' });
    return null;
  }

  const email = typeof decoded.email === 'string' ? decoded.email.trim().toLowerCase() : '';
  if (decoded.email_verified !== true || !email || !ALLOWED_REFRESH_EMAILS.has(email)) {
    sendJson(res, 403, { error: 'Account is not authorized to trigger refreshes' });
    return null;
  }

  return { uid: decoded.uid, email };
}

async function handleRefresh(req, res) {
  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'Method not allowed' }, { Allow: 'POST' });
    return;
  }

  const caller = await verifyRefreshAuth(req, res);
  if (!caller) return;

  let body;
  try {
    body = await readJsonBody(req);
  } catch (err) {
    sendJson(res, err.statusCode || 400, { error: err.message || 'Bad request' });
    return;
  }

  let address = null;
  let mode = 'active';

  if (body.address !== undefined && body.address !== null && body.address !== '') {
    if (typeof body.address !== 'string') {
      sendJson(res, 400, { error: 'address must be a string' });
      return;
    }
    const trimmed = body.address.trim();
    if (trimmed.length < 5 || trimmed.length > 200) {
      sendJson(res, 400, { error: 'address must be between 5 and 200 characters' });
      return;
    }
    address = trimmed;
    mode = 'address';
  } else if (body.mode !== undefined && body.mode !== null && body.mode !== '') {
    if (typeof body.mode !== 'string' || !VALID_REFRESH_MODES.has(body.mode)) {
      sendJson(res, 400, { error: "mode must be 'active', 'sold', or 'all'" });
      return;
    }
    mode = body.mode;
  }

  const prefix = address ? 'adhoc' : 'manual';
  const runId = `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const startedAt = new Date().toISOString();
  const runRef = db.collection('runs').doc(runId);

  try {
    await runRef.set({
      market_id: MARKET_ID,
      trigger: address ? 'adhoc_address' : 'manual',
      fetch_mode: address ? 'address' : mode,
      target_address: address,
      status: 'starting',
      stage: 'starting',
      started_at: startedAt,
      rentcast_calls_used: 0,
    });
  } catch (err) {
    console.error('[api/refresh] failed to create Firestore run doc:', err?.message || err);
    sendJson(res, 503, { error: 'Could not initialize run tracking right now.' });
    return;
  }

  try {
    const { executionName } = await triggerRefreshJob({ address, mode, runId });
    await runRef
      .set({ execution_name: executionName }, { merge: true })
      .catch((err) => console.error('[api/refresh] failed to save execution_name:', err?.message || err));
    sendJson(res, 202, {
      ok: true,
      runId,
      executionName,
      mode,
      address,
    });
  } catch (err) {
    console.error('[api/refresh] failed to trigger Cloud Run Job:', err?.message || err);
    const errMsg = String(err?.message || 'Failed to trigger refresh job').slice(0, 300);
    await runRef
      .set(
        {
          status: 'error',
          stage: 'done',
          error_message: errMsg,
          finished_at: new Date().toISOString(),
        },
        { merge: true },
      )
      .catch(() => undefined);
    sendJson(res, err?.statusCode || 502, {
      error: errMsg,
    });
  }
}

async function handleRefreshStatus(req, res, url) {
  if (req.method !== 'GET') {
    sendJson(res, 405, { error: 'Method not allowed' }, { Allow: 'GET' });
    return;
  }

  const caller = await verifyRefreshAuth(req, res);
  if (!caller) return;

  const runId = String(url.searchParams.get('runId') || '').trim();
  if (!RUN_ID_PATTERN.test(runId)) {
    sendJson(res, 400, { error: 'Valid runId query parameter is required' });
    return;
  }

  try {
    const snap = await db.collection('runs').doc(runId).get();
    if (!snap.exists) {
      sendJson(res, 404, { error: 'Run not found' });
      return;
    }

    const data = snap.data() || {};
    let status = typeof data.status === 'string' ? data.status : 'running';
    let stage = typeof data.stage === 'string' ? data.stage : status;
    let errorMessage = typeof data.error_message === 'string' ? data.error_message : null;
    let finishedAt = typeof data.finished_at === 'string' ? data.finished_at : null;
    const startedMs = typeof data.started_at === 'string' ? Date.parse(data.started_at) : NaN;

    if (
      (status === 'starting' || status === 'running') &&
      Number.isFinite(startedMs) &&
      Date.now() - startedMs > RUN_TIMEOUT_MS
    ) {
      status = 'error';
      stage = 'done';
      errorMessage = 'The check timed out after 5 minutes. Try again later.';
      finishedAt = new Date().toISOString();
      await snap.ref
        .set(
          {
            status,
            stage,
            error_message: errorMessage,
            finished_at: finishedAt,
          },
          { merge: true },
        )
        .catch(() => undefined);
    }

    sendJson(res, 200, {
      runId,
      status,
      stage,
      target_address: typeof data.target_address === 'string' ? data.target_address : null,
      started_at: typeof data.started_at === 'string' ? data.started_at : null,
      finished_at: finishedAt,
      error_message: errorMessage,
      rentcast_calls_used:
        typeof data.rentcast_calls_used === 'number' && Number.isFinite(data.rentcast_calls_used)
          ? data.rentcast_calls_used
          : 0,
      matched_listing_id:
        typeof data.matched_listing_id === 'string' ? data.matched_listing_id : null,
      matched_address: typeof data.matched_address === 'string' ? data.matched_address : null,
      matched_city: typeof data.matched_city === 'string' ? data.matched_city : null,
      matched_score:
        typeof data.matched_score === 'number' && Number.isFinite(data.matched_score)
          ? data.matched_score
          : null,
      matched_label: typeof data.matched_label === 'string' ? data.matched_label : null,
      matched_asking:
        typeof data.matched_asking === 'number' && Number.isFinite(data.matched_asking)
          ? data.matched_asking
          : null,
    });
  } catch (err) {
    console.error('[api/refresh/status] Firestore read error:', err?.message || err);
    sendJson(res, 503, { error: 'Could not read check status right now.' });
  }
}

async function handleRefreshUsage(req, res) {
  if (req.method !== 'GET') {
    sendJson(res, 405, { error: 'Method not allowed' }, { Allow: 'GET' });
    return;
  }

  const caller = await verifyRefreshAuth(req, res);
  if (!caller) return;

  const now = new Date();
  const monthStartIso = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0),
  ).toISOString();

  try {
    const recentSnap = await db.collection('runs').orderBy('started_at', 'desc').limit(100).get();
    let docs = recentSnap.docs;

    // If all 100 most recent docs fall within this month, fetch the full month for exact totals.
    const oldestInBatch = docs.length === 100 ? docs[docs.length - 1].data()?.started_at : null;
    if (typeof oldestInBatch === 'string' && oldestInBatch >= monthStartIso) {
      const monthSnap = await db
        .collection('runs')
        .where('started_at', '>=', monthStartIso)
        .get();
      const byId = new Map();
      for (const d of docs) byId.set(d.id, d);
      for (const d of monthSnap.docs) byId.set(d.id, d);
      docs = [...byId.values()].sort((a, b) => {
        const sa = String(a.data()?.started_at || '');
        const sb = String(b.data()?.started_at || '');
        return sb.localeCompare(sa);
      });
    }

    let callsUsedThisMonth = 0;
    const recentChecks = [];

    for (const doc of docs) {
      const data = doc.data() || {};
      const startedAt = typeof data.started_at === 'string' ? data.started_at : '';
      const calls =
        typeof data.rentcast_calls_used === 'number' && Number.isFinite(data.rentcast_calls_used)
          ? data.rentcast_calls_used
          : 0;
      if (startedAt >= monthStartIso) {
        callsUsedThisMonth += calls;
      }

      if (data.trigger === 'adhoc_address' && recentChecks.length < 5) {
        recentChecks.push({
          runId: doc.id,
          target_address: typeof data.target_address === 'string' ? data.target_address : '',
          status: typeof data.status === 'string' ? data.status : 'running',
          stage: typeof data.stage === 'string' ? data.stage : 'done',
          matched_score:
            typeof data.matched_score === 'number' && Number.isFinite(data.matched_score)
              ? data.matched_score
              : null,
          matched_label: typeof data.matched_label === 'string' ? data.matched_label : null,
          matched_listing_id:
            typeof data.matched_listing_id === 'string' ? data.matched_listing_id : null,
          matched_address:
            typeof data.matched_address === 'string' ? data.matched_address : null,
          matched_city: typeof data.matched_city === 'string' ? data.matched_city : null,
          matched_asking:
            typeof data.matched_asking === 'number' && Number.isFinite(data.matched_asking)
              ? data.matched_asking
              : null,
          error_message: typeof data.error_message === 'string' ? data.error_message : null,
          started_at: startedAt || null,
          finished_at: typeof data.finished_at === 'string' ? data.finished_at : null,
        });
      }
    }

    sendJson(res, 200, {
      callsUsedThisMonth,
      monthlyCap: MONTHLY_RENTCAST_CAP,
      recentChecks,
    });
  } catch (err) {
    console.error('[api/refresh/usage] Firestore query error:', err?.message || err);
    sendJson(res, 503, { error: 'Could not load RentCast usage right now.' });
  }
}

function checkIpRateLimit(
  req,
  res,
  rateMap,
  { windowMs, maxPerIp, errorMessage, code = undefined },
) {
  const forwarded = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  const ip = forwarded || req.socket?.remoteAddress || 'unknown';
  const now = Date.now();

  if (rateMap.size > 500) {
    for (const [k, entry] of rateMap) {
      if (now >= entry.resetAt) rateMap.delete(k);
    }
  }

  let bucketEntry = rateMap.get(ip);
  if (!bucketEntry || now >= bucketEntry.resetAt) {
    bucketEntry = { count: 0, resetAt: now + windowMs };
    rateMap.set(ip, bucketEntry);
  }
  bucketEntry.count += 1;

  if (bucketEntry.count > maxPerIp) {
    const payload = code ? { error: errorMessage, code } : { error: errorMessage };
    sendJson(res, 429, payload, {}, req.method === 'HEAD');
    return false;
  }
  return true;
}

function checkPlacesRateLimit(req, res) {
  return checkIpRateLimit(req, res, placesRateByIp, {
    windowMs: PLACES_RATE_WINDOW_MS,
    maxPerIp: PLACES_RATE_MAX_PER_IP,
    errorMessage: 'Too many address search requests. Wait a moment and try again.',
  });
}

function extractStructuredPlaceAddress(data) {
  const components = Array.isArray(data?.addressComponents) ? data.addressComponents : [];
  const findComp = (type, useShort = false) => {
    const match = components.find(
      (c) => Array.isArray(c?.types) && c.types.includes(type),
    );
    if (!match) return '';
    const val = useShort
      ? (match.shortText ?? match.longText ?? '')
      : (match.longText ?? match.shortText ?? '');
    return typeof val === 'string' ? val.trim() : '';
  };

  const streetNumber = findComp('street_number', true);
  const route = findComp('route', true) || findComp('route', false);
  const subpremise = findComp('subpremise', true);
  const city =
    findComp('locality', false) ||
    findComp('sublocality_level_1', false) ||
    findComp('postal_town', false) ||
    findComp('administrative_area_level_3', false);
  const state = findComp('administrative_area_level_1', true) || 'CA';
  const rawZip = findComp('postal_code', true);
  const zipMatch = rawZip.match(/\b(\d{5})\b/);
  const zip = zipMatch ? zipMatch[1] : '';

  let street = [streetNumber, route].filter(Boolean).join(' ').trim();
  if (subpremise && street) {
    street = `${street} #${subpremise.replace(/^#/, '')}`;
  }

  const formattedAddress =
    typeof data?.formattedAddress === 'string' ? data.formattedAddress.trim() : '';
  if (!street && formattedAddress) {
    street = formattedAddress.split(',')[0]?.trim() || '';
  }

  const rentcastAddress =
    street && city
      ? zip
        ? `${street}, ${city}, ${state} ${zip}`
        : `${street}, ${city}, ${state}`
      : formattedAddress.replace(/,\s*USA$/i, '').trim();

  return {
    street,
    city,
    state,
    zip,
    formattedAddress,
    rentcastAddress,
  };
}

async function handlePlacesAutocomplete(req, res) {
  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'Method not allowed' }, { Allow: 'POST' });
    return;
  }
  if (!checkPlacesRateLimit(req, res)) return;

  const apiKey = String(process.env.GOOGLE_MAPS_API_KEY || '').trim();
  if (!apiKey) {
    sendJson(res, 503, {
      error:
        'Google Maps Places Autocomplete is not configured yet (missing GOOGLE_MAPS_API_KEY on server).',
      code: 'MAPS_KEY_MISSING',
    });
    return;
  }

  let body;
  try {
    body = await readJsonBody(req);
  } catch (err) {
    sendJson(res, err.statusCode || 400, { error: err.message || 'Bad request' });
    return;
  }

  const input = typeof body.input === 'string' ? body.input.trim() : '';
  if (input.length < 2 || input.length > 200) {
    sendJson(res, 400, { error: 'input (2-200 chars) is required.' });
    return;
  }

  const sessionToken =
    typeof body.sessionToken === 'string' && SESSION_TOKEN_PATTERN.test(body.sessionToken)
      ? body.sessionToken
      : undefined;

  const upstreamBody = {
    input,
    includedRegionCodes: ['us'],
    includedPrimaryTypes: ['street_address', 'premise', 'subpremise', 'route'],
    locationBias: {
      circle: {
        center: { latitude: 33.74, longitude: -117.98 },
        radius: 45000.0,
      },
    },
    languageCode: 'en',
    regionCode: 'us',
    ...(sessionToken ? { sessionToken } : {}),
  };

  try {
    const upstream = await fetch('https://places.googleapis.com/v1/places:autocomplete', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': apiKey,
        'X-Goog-Maps-Solution-ID': GMP_SOLUTION_ID,
        'X-Goog-FieldMask':
          'suggestions.placePrediction.placeId,suggestions.placePrediction.text.text,suggestions.placePrediction.structuredFormat.mainText.text,suggestions.placePrediction.structuredFormat.secondaryText.text',
      },
      body: JSON.stringify(upstreamBody),
    });

    const data = await upstream.json().catch(() => ({}));
    if (!upstream.ok) {
      const msg = data?.error?.message || `Google Places API error (${upstream.status}).`;
      sendJson(res, upstream.status, { error: msg });
      return;
    }

    const rawSuggestions = Array.isArray(data?.suggestions) ? data.suggestions : [];
    const suggestions = [];
    for (const item of rawSuggestions) {
      const pred = item?.placePrediction;
      const placeId = typeof pred?.placeId === 'string' ? pred.placeId.trim() : '';
      const fullText = typeof pred?.text?.text === 'string' ? pred.text.text.trim() : '';
      if (!placeId || !PLACE_ID_PATTERN.test(placeId) || !fullText) continue;
      const mainText =
        typeof pred?.structuredFormat?.mainText?.text === 'string'
          ? pred.structuredFormat.mainText.text.trim()
          : fullText.split(',')[0]?.trim() || fullText;
      const secondaryText =
        typeof pred?.structuredFormat?.secondaryText?.text === 'string'
          ? pred.structuredFormat.secondaryText.text.trim().replace(/,\s*USA$/i, '')
          : fullText.split(',').slice(1).join(',').trim().replace(/,?\s*USA$/i, '');
      suggestions.push({
        placeId,
        fullText: fullText.replace(/,\s*USA$/i, ''),
        mainText,
        secondaryText,
      });
    }

    sendJson(res, 200, { suggestions });
  } catch (err) {
    console.error('[api/places/autocomplete] fetch error:', err?.message || err);
    sendJson(res, 502, { error: 'Failed to reach Google Places API.' });
  }
}

async function handlePlaceDetails(req, res, url, rawPlaceId) {
  if (req.method !== 'GET') {
    sendJson(res, 405, { error: 'Method not allowed' }, { Allow: 'GET' });
    return;
  }
  if (!checkPlacesRateLimit(req, res)) return;

  const apiKey = String(process.env.GOOGLE_MAPS_API_KEY || '').trim();
  if (!apiKey) {
    sendJson(res, 503, {
      error:
        'Google Maps Places API is not configured yet (missing GOOGLE_MAPS_API_KEY on server).',
      code: 'MAPS_KEY_MISSING',
    });
    return;
  }

  let decodedId = '';
  try {
    decodedId = decodeURIComponent(rawPlaceId).replace(/^places\//, '').trim();
  } catch {
    decodedId = '';
  }
  if (!PLACE_ID_PATTERN.test(decodedId)) {
    sendJson(res, 400, { error: 'Invalid placeId.' });
    return;
  }

  const upstreamUrl = new URL(
    `https://places.googleapis.com/v1/places/${encodeURIComponent(decodedId)}`,
  );
  upstreamUrl.searchParams.set('languageCode', 'en');
  upstreamUrl.searchParams.set('regionCode', 'us');
  const sessionToken = url.searchParams.get('sessionToken') || '';
  if (sessionToken && SESSION_TOKEN_PATTERN.test(sessionToken)) {
    upstreamUrl.searchParams.set('sessionToken', sessionToken);
  }

  try {
    const upstream = await fetch(upstreamUrl.toString(), {
      method: 'GET',
      headers: {
        'X-Goog-Api-Key': apiKey,
        'X-Goog-Maps-Solution-ID': GMP_SOLUTION_ID,
        // Strictly Place Details Essentials SKU fields
        'X-Goog-FieldMask':
          'id,formattedAddress,shortFormattedAddress,addressComponents,location',
      },
    });

    const data = await upstream.json().catch(() => ({}));
    if (!upstream.ok) {
      const msg = data?.error?.message || `Google Place Details error (${upstream.status}).`;
      sendJson(res, upstream.status, { error: msg });
      return;
    }

    const parsed = extractStructuredPlaceAddress(data);
    const lat = data?.location?.latitude;
    const lng = data?.location?.longitude;
    const location =
      typeof lat === 'number' && Number.isFinite(lat) && typeof lng === 'number' && Number.isFinite(lng)
        ? { lat, lng }
        : null;

    sendJson(res, 200, {
      id: typeof data?.id === 'string' ? data.id : decodedId,
      ...parsed,
      location,
    });
  } catch (err) {
    console.error('[api/places/:placeId] fetch error:', err?.message || err);
    sendJson(res, 502, { error: 'Failed to reach Google Place Details API.' });
  }
}

export function parseStreetViewQuery(url) {
  const rawSize = (url.searchParams.get('size') || '').trim();
  let size = STREETVIEW_DEFAULT_SIZE;
  if (rawSize) {
    const m = rawSize.match(STREETVIEW_SIZE_PATTERN);
    if (!m) {
      return {
        error: `size must be WxH between ${STREETVIEW_MIN_DIM}x${STREETVIEW_MIN_DIM} and ${STREETVIEW_MAX_WIDTH}x${STREETVIEW_MAX_HEIGHT}.`,
      };
    }
    const w = Number(m[1]);
    const h = Number(m[2]);
    if (
      w < STREETVIEW_MIN_DIM ||
      w > STREETVIEW_MAX_WIDTH ||
      h < STREETVIEW_MIN_DIM ||
      h > STREETVIEW_MAX_HEIGHT
    ) {
      return {
        error: `size must be WxH between ${STREETVIEW_MIN_DIM}x${STREETVIEW_MIN_DIM} and ${STREETVIEW_MAX_WIDTH}x${STREETVIEW_MAX_HEIGHT}.`,
      };
    }
    size = `${w}x${h}`;
  }

  const rawLocation = (url.searchParams.get('location') || '').trim();
  if (rawLocation) {
    if (/[\x00-\x1f\x7f]/.test(rawLocation) || rawLocation.length < 2 || rawLocation.length > 200) {
      return { error: 'location must be between 2 and 200 printable characters.' };
    }
    return { location: rawLocation, size };
  }

  const rawLat = url.searchParams.get('lat');
  const rawLon = url.searchParams.get('lon');
  if (rawLat !== null && rawLat.trim() !== '' && rawLon !== null && rawLon.trim() !== '') {
    const lat = Number(rawLat);
    const lon = Number(rawLon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
      return { error: 'lat must be in [-90, 90] and lon must be in [-180, 180].' };
    }
    return { location: `${lat.toFixed(6)},${lon.toFixed(6)}`, size };
  }

  return { error: 'A valid location or lat/lon pair is required.' };
}

/**
 * Proxies Google Street View Static API using the server-side GOOGLE_MAPS_API_KEY.
 * Strictly transient (never writes Street View imagery to GCS, Firestore, or disk).
 * Queries the free metadata endpoint first so missing imagery never incurs paid image loads.
 */
export async function handleStreetView(req, res, url, options = {}) {
  const headOnly = req.method === 'HEAD';
  if (req.method !== 'GET' && !headOnly) {
    sendJson(res, 405, { error: 'Method not allowed' }, { Allow: 'GET, HEAD' });
    return;
  }

  const rateMap = options.rateMap || streetViewRateByIp;
  const maxPerIp = options.maxPerIp ?? STREETVIEW_RATE_MAX_PER_IP;
  const windowMs = options.windowMs ?? STREETVIEW_RATE_WINDOW_MS;
  if (
    !checkIpRateLimit(req, res, rateMap, {
      windowMs,
      maxPerIp,
      errorMessage: 'Too many Street View photo requests. Wait a moment and try again.',
      code: 'STREETVIEW_UNAVAILABLE',
    })
  ) {
    return;
  }

  const apiKey = String(
    options.apiKey !== undefined ? options.apiKey : process.env.GOOGLE_MAPS_API_KEY || '',
  ).trim();
  if (!apiKey) {
    sendJson(
      res,
      503,
      {
        error: 'Google Street View is not configured on server.',
        code: 'MAPS_KEY_MISSING',
      },
      {},
      headOnly,
    );
    return;
  }

  const parsed = parseStreetViewQuery(url);
  if (parsed.error) {
    sendJson(res, 400, { error: parsed.error, code: 'INVALID_PARAMS' }, {}, headOnly);
    return;
  }

  const fetchFn = options.fetchFn || fetch;
  const metaUrl = new URL('https://maps.googleapis.com/maps/api/streetview/metadata');
  metaUrl.searchParams.set('location', parsed.location);
  metaUrl.searchParams.set('source', 'outdoor');
  metaUrl.searchParams.set('key', apiKey);
  metaUrl.searchParams.set('solution_id', GMP_SOLUTION_ID);

  let metaData;
  try {
    const metaRes = await fetchFn(metaUrl.toString(), {
      method: 'GET',
      headers: {
        'X-Goog-Maps-Solution-ID': GMP_SOLUTION_ID,
      },
      signal: AbortSignal.timeout(8000),
    });

    if (!metaRes.ok) {
      const status = metaRes.status === 429 ? 429 : 502;
      sendJson(
        res,
        status,
        {
          error: 'Street View imagery is temporarily unavailable.',
          code: 'STREETVIEW_UNAVAILABLE',
        },
        {},
        headOnly,
      );
      return;
    }

    metaData = await metaRes.json().catch(() => null);
  } catch (err) {
    console.error('[api/streetview] metadata fetch error:', err?.message || 'unknown error');
    sendJson(
      res,
      502,
      {
        error: 'Failed to reach Google Street View.',
        code: 'STREETVIEW_UNAVAILABLE',
      },
      {},
      headOnly,
    );
    return;
  }

  const metaStatus = typeof metaData?.status === 'string' ? metaData.status.toUpperCase() : '';
  if (metaStatus === 'ZERO_RESULTS' || metaStatus === 'NOT_FOUND') {
    sendJson(
      res,
      404,
      {
        error: 'No Street View imagery available for this address.',
        code: 'NO_IMAGERY',
      },
      {},
      headOnly,
    );
    return;
  }

  if (metaStatus === 'OVER_QUERY_LIMIT') {
    sendJson(
      res,
      429,
      {
        error: 'Street View photo limit reached for now.',
        code: 'STREETVIEW_UNAVAILABLE',
      },
      {},
      headOnly,
    );
    return;
  }

  if (metaStatus === 'INVALID_REQUEST') {
    sendJson(
      res,
      400,
      {
        error: 'Invalid Street View location request.',
        code: 'INVALID_PARAMS',
      },
      {},
      headOnly,
    );
    return;
  }

  if (metaStatus !== 'OK') {
    sendJson(
      res,
      503,
      {
        error: 'Street View imagery is temporarily unavailable.',
        code: 'STREETVIEW_UNAVAILABLE',
      },
      {},
      headOnly,
    );
    return;
  }

  if (headOnly) {
    res.writeHead(200, {
      'Content-Type': 'image/jpeg',
      'Cache-Control': STREETVIEW_CACHE_CONTROL,
      'X-Content-Type-Options': 'nosniff',
    });
    res.end();
    return;
  }

  // Pass location (not pano) and omit heading so Google auto-aims the camera toward the house front.
  const imageUrl = new URL('https://maps.googleapis.com/maps/api/streetview');
  imageUrl.searchParams.set('location', parsed.location);
  imageUrl.searchParams.set('size', parsed.size);
  imageUrl.searchParams.set('source', 'outdoor');
  imageUrl.searchParams.set('return_error_code', 'true');
  imageUrl.searchParams.set('key', apiKey);
  imageUrl.searchParams.set('solution_id', GMP_SOLUTION_ID);

  try {
    const imgRes = await fetchFn(imageUrl.toString(), {
      method: 'GET',
      headers: {
        'X-Goog-Maps-Solution-ID': GMP_SOLUTION_ID,
      },
      signal: AbortSignal.timeout(10000),
    });

    if (imgRes.status === 404) {
      sendJson(res, 404, {
        error: 'No Street View imagery available for this address.',
        code: 'NO_IMAGERY',
      });
      return;
    }
    if (imgRes.status === 403) {
      sendJson(res, 503, {
        error: 'Street View imagery is temporarily unavailable.',
        code: 'STREETVIEW_UNAVAILABLE',
      });
      return;
    }
    if (imgRes.status === 429) {
      sendJson(res, 429, {
        error: 'Street View photo limit reached for now.',
        code: 'STREETVIEW_UNAVAILABLE',
      });
      return;
    }
    if (!imgRes.ok) {
      sendJson(res, 502, {
        error: 'Street View imagery is temporarily unavailable.',
        code: 'STREETVIEW_UNAVAILABLE',
      });
      return;
    }

    const rawContentType = String(imgRes.headers.get('content-type') || 'image/jpeg');
    const contentType = rawContentType.split(';')[0].trim().toLowerCase();
    if (!contentType.startsWith('image/')) {
      sendJson(res, 502, {
        error: 'Unexpected Street View response.',
        code: 'STREETVIEW_UNAVAILABLE',
      });
      return;
    }

    const buf = Buffer.from(await imgRes.arrayBuffer());
    res.writeHead(200, {
      'Content-Type': contentType,
      'Content-Length': buf.length,
      'Cache-Control': STREETVIEW_CACHE_CONTROL,
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(buf);
  } catch (err) {
    console.error('[api/streetview] image fetch error:', err?.message || 'unknown error');
    sendJson(res, 502, {
      error: 'Failed to reach Google Street View.',
      code: 'STREETVIEW_UNAVAILABLE',
    });
  }
}

async function serveStaticFile(req, res, filePath, cacheControl) {
  const data = await fs.readFile(filePath);
  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';
  res.writeHead(200, {
    'Content-Type': contentType,
    'Content-Length': data.length,
    'Cache-Control': cacheControl,
  });
  if (req.method === 'HEAD') {
    res.end();
  } else {
    res.end(data);
  }
}

async function handleStatic(req, res, pathname) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { Allow: 'GET, HEAD' });
    res.end();
    return;
  }

  let decodedPath;
  try {
    decodedPath = decodeURIComponent(pathname);
  } catch {
    res.writeHead(400);
    res.end('Bad Request');
    return;
  }

  const rel = decodedPath.replace(/^\/+/, '');
  const candidate = path.resolve(DIST_DIR, rel || 'index.html');
  if (candidate !== DIST_DIR && !candidate.startsWith(DIST_DIR + path.sep)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  try {
    const st = await fs.stat(candidate);
    if (st.isFile()) {
      const isImmutableAsset = decodedPath.startsWith('/assets/');
      await serveStaticFile(
        req,
        res,
        candidate,
        isImmutableAsset ? 'public, max-age=31536000, immutable' : 'no-cache',
      );
      return;
    }
  } catch {
    // Fall through to SPA fallback.
  }

  // Missing asset path should 404 instead of returning HTML.
  if (decodedPath.startsWith('/assets/')) {
    res.writeHead(404);
    res.end('Not Found');
    return;
  }

  const indexPath = path.join(DIST_DIR, 'index.html');
  try {
    await serveStaticFile(req, res, indexPath, 'no-cache');
  } catch {
    res.writeHead(500);
    res.end('Build output missing');
  }
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const { pathname } = url;

    if (pathname === '/healthz' || pathname === '/api/health') {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        sendJson(res, 405, { error: 'Method not allowed' }, { Allow: 'GET, HEAD' });
        return;
      }
      if (req.method === 'HEAD') {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end();
        return;
      }
      sendJson(res, 200, { ok: true });
      return;
    }

    if (pathname === '/api/map/roads.json') {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        sendJson(res, 405, { error: 'Method not allowed' }, { Allow: 'GET, HEAD' });
        return;
      }
      try {
        const entry = await roadsCache.get();
        sendCachedJson(req, res, entry, 'public, max-age=300');
      } catch (err) {
        console.error('[api/map/roads.json] GCS load error:', err?.message || err);
        sendJson(res, 503, { error: 'Roads map layer temporarily unavailable' });
      }
      return;
    }

    if (pathname === '/api/map/flood.json') {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        sendJson(res, 405, { error: 'Method not allowed' }, { Allow: 'GET, HEAD' });
        return;
      }
      try {
        const entry = await floodCache.get();
        sendCachedJson(req, res, entry, 'public, max-age=900');
      } catch (err) {
        console.error('[api/map/flood.json] GCS load error:', err?.message || err);
        sendJson(res, 503, { error: 'Flood map layer temporarily unavailable' });
      }
      return;
    }

    if (pathname === '/api/streetview') {
      await handleStreetView(req, res, url);
      return;
    }

    if (pathname === '/api/places/autocomplete') {
      await handlePlacesAutocomplete(req, res);
      return;
    }

    if (pathname.startsWith('/api/places/')) {
      const rawPlaceId = pathname.slice('/api/places/'.length);
      await handlePlaceDetails(req, res, url, rawPlaceId);
      return;
    }

    if (pathname === '/api/refresh') {
      await handleRefresh(req, res);
      return;
    }

    if (pathname === '/api/refresh/status') {
      await handleRefreshStatus(req, res, url);
      return;
    }

    if (pathname === '/api/refresh/usage') {
      await handleRefreshUsage(req, res);
      return;
    }

    if (pathname.startsWith('/api/')) {
      sendJson(res, 404, { error: 'API route not found' });
      return;
    }

    await handleStatic(req, res, pathname);
  } catch (err) {
    console.error('[server] unhandled error:', err);
    if (!res.headersSent) {
      sendJson(res, 500, { error: 'Internal server error' });
    }
  }
});

function shutdown(signal) {
  console.log(`aurelian-web received ${signal}, closing server`);
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(1), 5000).unref();
}

const isMain =
  Boolean(process.argv[1]) && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  server.listen(PORT, HOST, () => {
    console.log(`aurelian-web listening on http://${HOST}:${PORT}`);
  });

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}
