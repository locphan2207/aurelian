import { initializeApp, getApps, type FirebaseApp, type FirebaseOptions } from 'firebase/app';
import {
  browserLocalPersistence,
  browserPopupRedirectResolver,
  browserSessionPersistence,
  getAuth,
  getRedirectResult,
  GoogleAuthProvider,
  indexedDBLocalPersistence,
  initializeAuth,
  onAuthStateChanged,
  setPersistence,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  type Auth,
  type Persistence,
  type User,
} from 'firebase/auth';
import {
  getFirestore,
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  serverTimestamp,
  query,
  where,
  type Firestore,
} from 'firebase/firestore';
import type {
  GradeListing,
  ListingCondition,
  NearbyResale,
  PriceFlag,
  PriceHistoryItem,
} from '@/types/listing';
import { sortListingsDefault } from '@/lib/filter';

export interface FirebaseAppletConfig extends FirebaseOptions {
  firestoreDatabaseId?: string;
}

export interface AuthStartupResult {
  user: User | null;
  redirectError: Error | null;
}

interface ConfigModule {
  default?: FirebaseAppletConfig;
}

// Prefer durable localStorage (same store that keeps saved/skipped lists across restarts),
// with IndexedDB second so @firebase/auth automatically migrates any prior IndexedDB
// sessions into localStorage on first load, and sessionStorage as a final browser fallback.
export const AUTH_PERSISTENCE_ORDER: Persistence[] = [
  browserLocalPersistence,
  indexedDBLocalPersistence,
  browserSessionPersistence,
];

const AUTH_STORAGE_PROBE_KEY = '__aurelian_auth_storage_probe__';
const IGNORED_REDIRECT_ERROR_CODES = new Set([
  'auth/popup-closed-by-user',
  'auth/cancelled-popup-request',
  'auth/no-auth-event',
]);

// Dynamically import firebase-applet-config.json if present at repo root (or web/)
// so the frontend builds cleanly both before and after issue #9 merges it.
const configModules = import.meta.glob<ConfigModule>(
  ['../../../firebase-applet-config.json', '../../firebase-applet-config.json'],
  { eager: true },
);

function resolveFirebaseConfig(): FirebaseAppletConfig | null {
  for (const mod of Object.values(configModules)) {
    const candidate = mod?.default ?? (mod as unknown as FirebaseAppletConfig);
    if (candidate && typeof candidate.apiKey === 'string' && candidate.projectId) {
      return candidate;
    }
  }

  const envApiKey = import.meta.env.VITE_FIREBASE_API_KEY;
  const envProjectId = import.meta.env.VITE_FIREBASE_PROJECT_ID;
  if (envApiKey && envProjectId) {
    return {
      apiKey: envApiKey,
      authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
      projectId: envProjectId,
      storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
      messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
      appId: import.meta.env.VITE_FIREBASE_APP_ID,
      firestoreDatabaseId: import.meta.env.VITE_FIREBASE_DATABASE_ID,
    };
  }

  return null;
}

export function canUseLocalStorage(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const storage = window.localStorage;
    if (!storage) return false;
    storage.setItem(AUTH_STORAGE_PROBE_KEY, '1');
    storage.removeItem(AUTH_STORAGE_PROBE_KEY);
    return true;
  } catch {
    return false;
  }
}

export function createFirebaseAuth(app: FirebaseApp): Auth {
  try {
    return initializeAuth(app, {
      persistence: AUTH_PERSISTENCE_ORDER,
      popupRedirectResolver: browserPopupRedirectResolver,
    });
  } catch (err: unknown) {
    const code = (err as { code?: string })?.code ?? '';
    if (code === 'auth/already-initialized') {
      return getAuth(app);
    }
    throw err;
  }
}

export async function ensureLocalAuthPersistence(targetAuth: Auth): Promise<void> {
  // Probe localStorage before calling setPersistence: @firebase/auth's setPersistence()
  // does not re-check _isAvailable(), so switching to localStorage while it is blocked
  // (e.g. strict private mode) would succeed silently and then throw during sign-in.
  if (!canUseLocalStorage()) return;
  try {
    await setPersistence(targetAuth, browserLocalPersistence);
  } catch {
    // Keep whichever fallback persistence initializeAuth selected.
  }
}

export async function settleAuthStartup(targetAuth: Auth): Promise<AuthStartupResult> {
  let redirectError: Error | null = null;
  let redirectUser: User | null = null;

  try {
    await targetAuth.authStateReady();
  } catch {
    // Continue to check redirect result and currentUser even if readiness rejects.
  }

  try {
    const redirectResult = await getRedirectResult(targetAuth);
    redirectUser = redirectResult?.user ?? null;
  } catch (err: unknown) {
    const code = (err as { code?: string })?.code ?? '';
    if (!IGNORED_REDIRECT_ERROR_CODES.has(code)) {
      redirectError =
        err instanceof Error ? err : new Error('Google sign-in could not be completed.');
    }
  }

  return {
    user: targetAuth.currentUser ?? redirectUser,
    redirectError,
  };
}

const resolvedConfig = resolveFirebaseConfig();

export const isFirebaseConfigured = Boolean(resolvedConfig);

let firebaseApp: FirebaseApp | null = null;
let firebaseAuth: Auth | null = null;
let firestoreDb: Firestore | null = null;
let authStartupPromise: Promise<AuthStartupResult> | null = null;

if (resolvedConfig) {
  firebaseApp = getApps().length > 0 ? getApps()[0] : initializeApp(resolvedConfig);
  firebaseAuth = createFirebaseAuth(firebaseApp);
  const databaseId = resolvedConfig.firestoreDatabaseId;
  firestoreDb =
    databaseId && databaseId !== '(default)'
      ? getFirestore(firebaseApp, databaseId)
      : getFirestore(firebaseApp);
}

export const auth = firebaseAuth;
export const db = firestoreDb;

const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export function waitForAuthReady(): Promise<AuthStartupResult> {
  if (!auth) {
    return Promise.resolve({ user: null, redirectError: null });
  }
  const activeAuth = auth;
  if (!authStartupPromise) {
    authStartupPromise = settleAuthStartup(activeAuth);
  }
  return authStartupPromise.then(({ redirectError }) => ({
    user: activeAuth.currentUser,
    redirectError,
  }));
}

export async function signInWithGooglePopupOrRedirect(): Promise<User | null> {
  if (!auth) {
    throw new Error('Sign-in is not configured yet for this build.');
  }
  await ensureLocalAuthPersistence(auth);
  try {
    const result = await signInWithPopup(auth, googleProvider);
    return result.user;
  } catch (err: unknown) {
    const code = (err as { code?: string })?.code ?? '';
    if (
      code === 'auth/popup-blocked' ||
      code === 'auth/operation-not-supported-in-this-environment'
    ) {
      await signInWithRedirect(auth, googleProvider);
      return null;
    }
    throw err;
  }
}

export async function signOutFirebase(): Promise<void> {
  if (!auth) return;
  await signOut(auth);
}

export function subscribeAuth(callback: (user: User | null) => void): () => void {
  if (!auth) {
    callback(null);
    return () => undefined;
  }
  return onAuthStateChanged(auth, callback);
}

function asNumber(value: unknown): number | null {
  return typeof value === 'number' && !Number.isNaN(value) ? value : null;
}

function asString(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function asBoolean(value: unknown): boolean | null {
  return typeof value === 'boolean' ? value : null;
}

function asPriceHistory(value: unknown): PriceHistoryItem[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter(
      (item): item is PriceHistoryItem =>
        Boolean(item) &&
        typeof (item as PriceHistoryItem).date === 'string' &&
        typeof (item as PriceHistoryItem).price === 'number',
    )
    .map((item) => ({ date: item.date, price: item.price }));
}

function asNearbyResales(value: unknown): NearbyResale[] {
  if (!Array.isArray(value)) return [];
  const out: NearbyResale[] = [];
  for (const item of value) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    const address = asString(r.address);
    const buyDate = asString(r.buy_date);
    const sellDate = asString(r.sell_date);
    const buyPrice = asNumber(r.buy_price);
    const sellPrice = asNumber(r.sell_price);
    const distMi = asNumber(r.dist_mi);
    const daysBetween = asNumber(r.days_between);
    const gap = asNumber(r.gap);
    const leftAfterCosts = asNumber(r.left_after_costs);
    if (
      !address ||
      !buyDate ||
      !sellDate ||
      buyPrice == null ||
      sellPrice == null ||
      distMi == null ||
      daysBetween == null ||
      gap == null ||
      leftAfterCosts == null
    ) {
      continue;
    }
    out.push({
      address,
      city: asString(r.city) ?? '',
      dist_mi: distMi,
      buy_date: buyDate,
      buy_price: buyPrice,
      sell_date: sellDate,
      sell_price: sellPrice,
      days_between: daysBetween,
      gap,
      left_after_costs: leftAfterCosts,
      sqft: asNumber(r.sqft),
      beds: asNumber(r.beds),
      baths: asNumber(r.baths),
    });
  }
  return out;
}

function asCondition(value: unknown): ListingCondition {
  if (value === 'fixer' || value === 'remodeled' || value === 'unknown') {
    return value;
  }
  return 'unknown';
}

function asPriceFlag(raw: Record<string, unknown>): PriceFlag {
  if (raw.price_flag === 'low' || raw.price_flag === 'too_cheap') {
    return raw.price_flag;
  }
  if (raw.price_flag === undefined) {
    return raw.too_cheap ? 'too_cheap' : null;
  }
  return null;
}

function mapGradeDoc(docId: string, raw: Record<string, unknown>): GradeListing {
  const priceFlag = asPriceFlag(raw);
  return {
    id: docId,
    address: asString(raw.address) ?? 'Unknown address',
    city: asString(raw.city) ?? '',
    state: asString(raw.state) ?? 'CA',
    zip: asString(raw.zip),
    type: asString(raw.type) ?? 'House',
    beds: asNumber(raw.beds),
    baths: asNumber(raw.baths),
    sqft: asNumber(raw.sqft),
    lot: asNumber(raw.lot),
    built: asNumber(raw.built),
    hoa: asNumber(raw.hoa),
    asking: asNumber(raw.asking) ?? 0,
    days_listed: asNumber(raw.days_listed),
    url: asString(raw.url),
    source: asString(raw.source),
    lat: asNumber(raw.lat),
    lon: asNumber(raw.lon),
    estimate: asNumber(raw.estimate),
    estimate_low: asNumber(raw.estimate_low),
    estimate_high: asNumber(raw.estimate_high),
    estimate_confidence: asString(raw.estimate_confidence) ?? 'none',
    comps_used: asNumber(raw.comps_used) ?? 0,
    comps: (raw.comps as GradeListing['comps']) ?? null,
    nearby_resales: asNearbyResales(raw.nearby_resales),
    recent_sales_gap: asBoolean(raw.recent_sales_gap),
    condition: asCondition(raw.condition),
    condition_quote: asString(raw.condition_quote),
    repair_light_low: asNumber(raw.repair_light_low),
    repair_light_high: asNumber(raw.repair_light_high),
    repair_mid_low: asNumber(raw.repair_mid_low),
    repair_mid_high: asNumber(raw.repair_mid_high),
    offer: asNumber(raw.offer),
    score: asNumber(raw.score),
    label: asString(raw.label) ?? 'No score yet',
    too_cheap: Boolean(priceFlag === 'too_cheap' || (raw.price_flag === undefined && raw.too_cheap)),
    price_flag: priceFlag,
    checks_with_data: asNumber(raw.checks_with_data) ?? 0,
    checks_total: asNumber(raw.checks_total) ?? (raw.p_schools != null ? 7 : 6),
    flags: asString(raw.flags),
    busy_ft: asNumber(raw.busy_ft),
    freeway_ft: asNumber(raw.freeway_ft),
    well_ft: asNumber(raw.well_ft),
    flood: asString(raw.flood),
    tsunami:
      typeof raw.tsunami === 'boolean' || typeof raw.tsunami === 'string'
        ? raw.tsunami
        : null,
    monthly: asNumber(raw.monthly),
    per_sqft: asNumber(raw.per_sqft),
    per_lot_sqft: asNumber(raw.per_lot_sqft),
    per_sqft_vs_city: asNumber(raw.per_sqft_vs_city),
    per_lot_vs_city: asNumber(raw.per_lot_vs_city),
    free_yard: asNumber(raw.free_yard),
    p_price: asNumber(raw.p_price),
    why_price: asString(raw.why_price),
    p_lot: asNumber(raw.p_lot),
    why_lot: asString(raw.why_lot),
    p_bones: asNumber(raw.p_bones),
    why_bones: asString(raw.why_bones),
    p_hazards: asNumber(raw.p_hazards),
    why_hazards: asString(raw.why_hazards),
    p_road: asNumber(raw.p_road),
    why_road: asString(raw.why_road),
    p_resale: asNumber(raw.p_resale),
    why_resale: asString(raw.why_resale),
    reasons: asString(raw.reasons) ?? '',
    first_seen_at: asString(raw.first_seen_at),
    graded_at: asString(raw.graded_at),
    price_history: asPriceHistory(raw.price_history),
    active: raw.active !== false,
    market_id: asString(raw.market_id) ?? 'oc-west',
    raw_score: asNumber(raw.raw_score),
    cap_reason: asString(raw.cap_reason),
    miss_pct: asNumber(raw.miss_pct),
    ceiling_estimate: asNumber(raw.ceiling_estimate),
    offer_discount_pct: asNumber(raw.offer_discount_pct),
    recent_flip: asBoolean(raw.recent_flip),
    rail_ft: asNumber(raw.rail_ft),
    hv_power_ft: asNumber(raw.hv_power_ft),
    active_well_ft: asNumber(raw.active_well_ft),
    corner_lot: asBoolean(raw.corner_lot),
    cul_de_sac: asBoolean(raw.cul_de_sac),
    detached_struct_sqft: asNumber(raw.detached_struct_sqft),
    shared_building: asBoolean(raw.shared_building),
    flood_ins_mo: asNumber(raw.flood_ins_mo),
    rate_now: asNumber(raw.rate_now),
    rate_low: asNumber(raw.rate_low),
    comp_rate: asNumber(raw.comp_rate),
    monthly_low_rate: asNumber(raw.monthly_low_rate),
    monthly_offer: asNumber(raw.monthly_offer),
    buydown_credit: asNumber(raw.buydown_credit),
    buydown_rate: asNumber(raw.buydown_rate),
    monthly_buydown: asNumber(raw.monthly_buydown),
    buy_now_refi_win_mo: asNumber(raw.buy_now_refi_win_mo),
    prop13_annual_save: asNumber(raw.prop13_annual_save),
    bargain_leverage: asString(raw.bargain_leverage),
    bargain_note: asString(raw.bargain_note),
    rent_house: asNumber(raw.rent_house),
    rent_house_low: asNumber(raw.rent_house_low),
    rent_house_high: asNumber(raw.rent_house_high),
    rent_source: asString(raw.rent_source),
    rent_is_rough_guess: asBoolean(raw.rent_is_rough_guess),
    rent_adu: asNumber(raw.rent_adu),
    adu_build_cost: asNumber(raw.adu_build_cost),
    adu_loan_monthly: asNumber(raw.adu_loan_monthly),
    net_monthly_with_adu: asNumber(raw.net_monthly_with_adu),
    breakeven_rate: asNumber(raw.breakeven_rate),
    zip_rent_growth_pct: asNumber(raw.zip_rent_growth_pct),
    p_schools: asNumber(raw.p_schools),
    why_schools: asString(raw.why_schools),
    school_score: asNumber(raw.school_score),
    elem_school: asString(raw.elem_school),
    mid_school: asString(raw.mid_school),
    high_school: asString(raw.high_school),
    school_district: asString(raw.school_district),
    tract_owner_pct: asNumber(raw.tract_owner_pct),
    tract_vacancy_pct: asNumber(raw.tract_vacancy_pct),
    park_ft: asNumber(raw.park_ft),
    park_name: asString(raw.park_name),
    grocery_mi: asNumber(raw.grocery_mi),
    grocery_name: asString(raw.grocery_name),
    groceries_1mi: asNumber(raw.groceries_1mi),
    mall_mi: asNumber(raw.mall_mi),
    mall_name: asString(raw.mall_name),
    dining_half_mi: asNumber(raw.dining_half_mi),
    retail_adj_ft: asNumber(raw.retail_adj_ft),
    industrial_ft: asNumber(raw.industrial_ft),
  };
}

export async function fetchActiveGrades(marketId = 'oc-west'): Promise<GradeListing[]> {
  if (!db) return [];
  const gradesQuery = query(
    collection(db, 'grades'),
    where('market_id', '==', marketId),
    where('active', '==', true),
  );
  const snapshot = await getDocs(gradesQuery);
  const items = snapshot.docs.map((snapDoc) =>
    mapGradeDoc(snapDoc.id, snapDoc.data() as Record<string, unknown>),
  );
  return sortListingsDefault(items);
}

export async function fetchUserLists(
  uid: string,
): Promise<{ saved: string[]; skipped: string[] }> {
  if (!db) return { saved: [], skipped: [] };
  const [savedSnap, skippedSnap] = await Promise.all([
    getDocs(collection(db, 'users', uid, 'saved')),
    getDocs(collection(db, 'users', uid, 'skipped')),
  ]);
  return {
    saved: savedSnap.docs.map((d) => d.id),
    skipped: skippedSnap.docs.map((d) => d.id),
  };
}

export async function saveListingRemote(uid: string, listingId: string): Promise<void> {
  if (!db || !listingId || listingId.length > 150) return;
  const ref = doc(db, 'users', uid, 'saved', listingId);
  const existing = await getDoc(ref);
  if (existing.exists()) {
    // listingId and savedAt are immutable in firestore.rules; touch updatedAt only.
    await updateDoc(ref, { updatedAt: serverTimestamp() });
    return;
  }
  await setDoc(ref, {
    listingId,
    savedAt: serverTimestamp(),
  });
}

export async function removeSavedListingRemote(
  uid: string,
  listingId: string,
): Promise<void> {
  if (!db || !listingId) return;
  await deleteDoc(doc(db, 'users', uid, 'saved', listingId));
}

export async function skipListingRemote(uid: string, listingId: string): Promise<void> {
  if (!db || !listingId || listingId.length > 150) return;
  const ref = doc(db, 'users', uid, 'skipped', listingId);
  const existing = await getDoc(ref);
  if (existing.exists()) {
    // listingId and skippedAt are immutable in firestore.rules.
    return;
  }
  await setDoc(ref, {
    listingId,
    skippedAt: serverTimestamp(),
  });
}

export async function removeSkippedListingRemote(
  uid: string,
  listingId: string,
): Promise<void> {
  if (!db || !listingId) return;
  await deleteDoc(doc(db, 'users', uid, 'skipped', listingId));
}

export async function mergeLocalListsToRemote(
  uid: string,
  localSaved: Set<string>,
  localSkipped: Set<string>,
): Promise<{ saved: Set<string>; skipped: Set<string> }> {
  const remote = await fetchUserLists(uid);
  const remoteSavedSet = new Set(remote.saved);
  const remoteSkippedSet = new Set(remote.skipped);

  const mergedSaved = new Set<string>([...remoteSavedSet, ...localSaved]);
  const mergedSkipped = new Set<string>([...remoteSkippedSet, ...localSkipped]);
  // A saved home is never simultaneously skipped.
  for (const id of mergedSaved) {
    mergedSkipped.delete(id);
  }

  const uploads: Promise<void>[] = [];
  for (const id of mergedSaved) {
    if (!remoteSavedSet.has(id)) {
      uploads.push(saveListingRemote(uid, id));
    }
    if (remoteSkippedSet.has(id)) {
      uploads.push(removeSkippedListingRemote(uid, id));
    }
  }
  for (const id of mergedSkipped) {
    if (!remoteSkippedSet.has(id)) {
      uploads.push(skipListingRemote(uid, id));
    }
  }
  await Promise.all(uploads);

  return { saved: mergedSaved, skipped: mergedSkipped };
}
