import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { Storage } from '@google-cloud/storage';
import { getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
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
const MAX_JSON_BODY_BYTES = 8 * 1024;
const HIGH_RISK_FLOOD_ZONES = new Set(['A', 'AE', 'AO', 'AH', 'V', 'VE']);
const VALID_REFRESH_MODES = new Set(['active', 'sold', 'all']);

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

async function triggerRefreshJob({ address, mode }) {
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

function sendJson(res, status, payload, extraHeaders = {}) {
  const body = Buffer.from(JSON.stringify(payload), 'utf8');
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(body);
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

async function handleRefresh(req, res) {
  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'Method not allowed' }, { Allow: 'POST' });
    return;
  }

  const authHeader = String(req.headers.authorization || '');
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match || !match[1].trim()) {
    sendJson(res, 401, { error: 'Missing Authorization Bearer token' });
    return;
  }

  let decoded;
  try {
    decoded = await adminAuth.verifyIdToken(match[1].trim());
  } catch {
    sendJson(res, 401, { error: 'Invalid or expired auth token' });
    return;
  }

  const email = typeof decoded.email === 'string' ? decoded.email.trim().toLowerCase() : '';
  if (decoded.email_verified !== true || !email || !ALLOWED_REFRESH_EMAILS.has(email)) {
    sendJson(res, 403, { error: 'Account is not authorized to trigger refreshes' });
    return;
  }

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

  try {
    const { executionName } = await triggerRefreshJob({ address, mode });
    sendJson(res, 202, {
      ok: true,
      executionName,
      mode,
      address,
    });
  } catch (err) {
    console.error('[api/refresh] failed to trigger Cloud Run Job:', err?.message || err);
    sendJson(res, err?.statusCode || 502, {
      error: err?.message || 'Failed to trigger refresh job',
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

    if (pathname === '/api/refresh') {
      await handleRefresh(req, res);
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

server.listen(PORT, HOST, () => {
  console.log(`aurelian-web listening on http://${HOST}:${PORT}`);
});

function shutdown(signal) {
  console.log(`aurelian-web received ${signal}, closing server`);
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(1), 5000).unref();
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
