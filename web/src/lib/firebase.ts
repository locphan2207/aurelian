import { initializeApp, getApps, type FirebaseApp, type FirebaseOptions } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  onAuthStateChanged,
  getRedirectResult,
  type Auth,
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
import type { GradeListing, PriceHistoryItem } from '@/types/listing';
import { sortListingsDefault } from '@/lib/filter';

export interface FirebaseAppletConfig extends FirebaseOptions {
  firestoreDatabaseId?: string;
}

interface ConfigModule {
  default?: FirebaseAppletConfig;
}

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

const resolvedConfig = resolveFirebaseConfig();

export const isFirebaseConfigured = Boolean(resolvedConfig);

let firebaseApp: FirebaseApp | null = null;
let firebaseAuth: Auth | null = null;
let firestoreDb: Firestore | null = null;

if (resolvedConfig) {
  firebaseApp = getApps().length > 0 ? getApps()[0] : initializeApp(resolvedConfig);
  firebaseAuth = getAuth(firebaseApp);
  const databaseId = resolvedConfig.firestoreDatabaseId;
  firestoreDb =
    databaseId && databaseId !== '(default)'
      ? getFirestore(firebaseApp, databaseId)
      : getFirestore(firebaseApp);
  // Silently settle any pending redirect sign-in result.
  void getRedirectResult(firebaseAuth).catch(() => undefined);
}

export const auth = firebaseAuth;
export const db = firestoreDb;

const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export async function signInWithGooglePopupOrRedirect(): Promise<User | null> {
  if (!auth) {
    throw new Error('Sign-in is not configured yet for this build.');
  }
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

function mapGradeDoc(docId: string, raw: Record<string, unknown>): GradeListing {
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
    estimate_confidence: asString(raw.estimate_confidence) ?? 'none',
    comps_used: asNumber(raw.comps_used) ?? 0,
    comps: (raw.comps as GradeListing['comps']) ?? null,
    offer: asNumber(raw.offer),
    walk_away: asNumber(raw.walk_away),
    score: asNumber(raw.score),
    label: asString(raw.label) ?? 'No score yet',
    too_cheap: Boolean(raw.too_cheap),
    checks_with_data: asNumber(raw.checks_with_data) ?? 0,
    checks_total: asNumber(raw.checks_total) ?? 6,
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
