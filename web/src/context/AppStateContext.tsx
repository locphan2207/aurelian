import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from 'react';
import type { User } from 'firebase/auth';
import {
  DEFAULT_FILTERS,
  type FilterState,
  type GradeListing,
  type SortOption,
  type TabId,
} from '@/types/listing';
import {
  fetchActiveGrades,
  isFirebaseConfigured,
  mergeLocalListsToRemote,
  removeSavedListingRemote,
  removeSkippedListingRemote,
  saveListingRemote,
  signInWithGooglePopupOrRedirect,
  signOutFirebase,
  skipListingRemote,
  subscribeAuth,
} from '@/lib/firebase';
import { filterAndSortListings } from '@/lib/filter';
import { isNewToday } from '@/lib/format';

const SAVED_STORAGE_KEY = 'aurelian:savedIds:v1';
const SKIPPED_STORAGE_KEY = 'aurelian:skippedIds:v1';
const PROMPT_DISMISSED_KEY = 'aurelian:signInPromptDismissed:v1';
const VALID_TABS: readonly TabId[] = ['swipe', 'list', 'map', 'saved'];

function readInitialTab(): TabId {
  if (typeof window === 'undefined') return 'list';
  const param = new URLSearchParams(window.location.search).get('screen');
  if (param && (VALID_TABS as readonly string[]).includes(param)) {
    return param as TabId;
  }
  return 'list';
}

function readStoredSet(key: string): Set<string> {
  if (typeof window === 'undefined') return new Set();
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return new Set(parsed.filter((v): v is string => typeof v === 'string'));
    }
  } catch {
    // Ignore corrupt localStorage entries.
  }
  return new Set();
}

function writeStoredSet(key: string, values: Set<string>): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(key, JSON.stringify([...values]));
  } catch {
    // Ignore storage quota errors.
  }
}

function readPromptDismissed(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.sessionStorage.getItem(PROMPT_DISMISSED_KEY) === '1';
  } catch {
    return false;
  }
}

export interface AppStateContextValue {
  listings: GradeListing[];
  loading: boolean;
  error: string | null;
  firebaseConfigured: boolean;
  activeTab: TabId;
  setActiveTab: (tab: TabId) => void;
  savedIds: Set<string>;
  skippedIds: Set<string>;
  toggleSave: (listingId: string) => void;
  skipListing: (listingId: string) => void;
  unskipListing: (listingId: string) => void;
  selectedId: string | null;
  setSelectedId: (id: string | null) => void;
  compareIds: string[];
  toggleCompare: (listingId: string) => void;
  clearCompare: () => void;
  showCompare: boolean;
  setShowCompare: (open: boolean) => void;
  filters: FilterState;
  setFilters: Dispatch<SetStateAction<FilterState>>;
  resetFilters: () => void;
  sortBy: SortOption;
  setSortBy: (sort: SortOption) => void;
  mapViewIds: Set<string> | null;
  setMapViewIds: (ids: Set<string> | null) => void;
  filteredListings: GradeListing[];
  newTodayListings: GradeListing[];
  user: User | null;
  authLoading: boolean;
  authError: string | null;
  signInPromptOpen: boolean;
  openSignInPrompt: () => void;
  dismissSignInPrompt: () => void;
  checkAddressOpen: boolean;
  openCheckAddress: () => void;
  closeCheckAddress: () => void;
  signInWithGoogle: () => Promise<void>;
  signOutUser: () => Promise<void>;
}

const AppStateContext = createContext<AppStateContextValue | null>(null);

export function AppStateProvider({ children }: { children: ReactNode }) {
  const [listings, setListings] = useState<GradeListing[]>([]);
  const [loading, setLoading] = useState<boolean>(isFirebaseConfigured);
  const [error, setError] = useState<string | null>(null);

  const [activeTab, setActiveTabState] = useState<TabId>(readInitialTab);
  const [savedIds, setSavedIds] = useState<Set<string>>(() => readStoredSet(SAVED_STORAGE_KEY));
  const [skippedIds, setSkippedIds] = useState<Set<string>>(() =>
    readStoredSet(SKIPPED_STORAGE_KEY),
  );

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [compareIds, setCompareIds] = useState<string[]>([]);
  const [showCompare, setShowCompare] = useState<boolean>(false);

  const [filters, setFilters] = useState<FilterState>(DEFAULT_FILTERS);
  const [sortBy, setSortBy] = useState<SortOption>('score_desc');
  const [mapViewIds, setMapViewIds] = useState<Set<string> | null>(null);

  const [user, setUser] = useState<User | null>(null);
  const [authLoading, setAuthLoading] = useState<boolean>(isFirebaseConfigured);
  const [authError, setAuthError] = useState<string | null>(null);
  const [signInPromptOpen, setSignInPromptOpen] = useState<boolean>(false);
  const [checkAddressOpen, setCheckAddressOpen] = useState<boolean>(false);

  const promptedOnceRef = useRef<boolean>(readPromptDismissed());
  const savedIdsRef = useRef<Set<string>>(savedIds);
  const skippedIdsRef = useRef<Set<string>>(skippedIds);
  savedIdsRef.current = savedIds;
  skippedIdsRef.current = skippedIds;

  // Keep ?screen= synced so direct links and compare.js screenshots work predictably.
  const setActiveTab = useCallback((tab: TabId) => {
    setActiveTabState(tab);
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      url.searchParams.set('screen', tab);
      window.history.replaceState({}, '', url.toString());
    }
  }, []);

  // Load active grades once on startup.
  useEffect(() => {
    if (!isFirebaseConfigured) {
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError(null);

    fetchActiveGrades('oc-west')
      .then((rows) => {
        if (cancelled) return;
        setListings(rows);
        setSelectedId((prev) => prev ?? rows[0]?.id ?? null);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        const message =
          err instanceof Error ? err.message : 'Could not load graded listings.';
        setError(message);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  // Subscribe to Firebase Auth and merge local saved/skipped lists into Firestore on sign-in.
  useEffect(() => {
    if (!isFirebaseConfigured) {
      setAuthLoading(false);
      return;
    }

    const unsubscribe = subscribeAuth((nextUser) => {
      setUser(nextUser);
      setAuthLoading(false);

      if (nextUser) {
        setSignInPromptOpen(false);
        setAuthError(null);
        void mergeLocalListsToRemote(
          nextUser.uid,
          savedIdsRef.current,
          skippedIdsRef.current,
        )
          .then(({ saved, skipped }) => {
            setSavedIds(saved);
            setSkippedIds(skipped);
            writeStoredSet(SAVED_STORAGE_KEY, saved);
            writeStoredSet(SKIPPED_STORAGE_KEY, skipped);
          })
          .catch(() => {
            // Keep local state usable even if Firestore user sync fails transiently.
          });
      }
    });

    return unsubscribe;
  }, []);

  const maybePromptSignIn = useCallback(() => {
    if (!isFirebaseConfigured || user || promptedOnceRef.current) return;
    promptedOnceRef.current = true;
    setSignInPromptOpen(true);
  }, [user]);

  const toggleSave = useCallback(
    (listingId: string) => {
      const currentlySaved = savedIdsRef.current.has(listingId);
      const nextSaved = new Set(savedIdsRef.current);
      const nextSkipped = new Set(skippedIdsRef.current);

      if (currentlySaved) {
        nextSaved.delete(listingId);
      } else {
        nextSaved.add(listingId);
        nextSkipped.delete(listingId);
      }

      setSavedIds(nextSaved);
      writeStoredSet(SAVED_STORAGE_KEY, nextSaved);

      if (!currentlySaved && skippedIdsRef.current.has(listingId)) {
        setSkippedIds(nextSkipped);
        writeStoredSet(SKIPPED_STORAGE_KEY, nextSkipped);
      }

      if (user) {
        if (currentlySaved) {
          void removeSavedListingRemote(user.uid, listingId).catch(() => undefined);
        } else {
          void saveListingRemote(user.uid, listingId).catch(() => undefined);
          if (skippedIdsRef.current.has(listingId)) {
            void removeSkippedListingRemote(user.uid, listingId).catch(() => undefined);
          }
        }
      } else if (!currentlySaved) {
        maybePromptSignIn();
      }
    },
    [maybePromptSignIn, user],
  );

  const skipListing = useCallback(
    (listingId: string) => {
      const nextSkipped = new Set(skippedIdsRef.current);
      nextSkipped.add(listingId);
      setSkippedIds(nextSkipped);
      writeStoredSet(SKIPPED_STORAGE_KEY, nextSkipped);

      const wasSaved = savedIdsRef.current.has(listingId);
      if (wasSaved) {
        const nextSaved = new Set(savedIdsRef.current);
        nextSaved.delete(listingId);
        setSavedIds(nextSaved);
        writeStoredSet(SAVED_STORAGE_KEY, nextSaved);
      }

      if (user) {
        void skipListingRemote(user.uid, listingId).catch(() => undefined);
        if (wasSaved) {
          void removeSavedListingRemote(user.uid, listingId).catch(() => undefined);
        }
      } else {
        maybePromptSignIn();
      }
    },
    [maybePromptSignIn, user],
  );

  const unskipListing = useCallback(
    (listingId: string) => {
      if (!skippedIdsRef.current.has(listingId)) return;
      const nextSkipped = new Set(skippedIdsRef.current);
      nextSkipped.delete(listingId);
      setSkippedIds(nextSkipped);
      writeStoredSet(SKIPPED_STORAGE_KEY, nextSkipped);

      if (user) {
        void removeSkippedListingRemote(user.uid, listingId).catch(() => undefined);
      }
    },
    [user],
  );

  const toggleCompare = useCallback((listingId: string) => {
    setCompareIds((prev) => {
      if (prev.includes(listingId)) {
        return prev.filter((id) => id !== listingId);
      }
      if (prev.length >= 3) {
        return [...prev.slice(1), listingId];
      }
      return [...prev, listingId];
    });
  }, []);

  const clearCompare = useCallback(() => {
    setCompareIds([]);
    setShowCompare(false);
  }, []);

  const resetFilters = useCallback(() => {
    setFilters(DEFAULT_FILTERS);
    setMapViewIds(null);
  }, []);

  const openSignInPrompt = useCallback(() => {
    setAuthError(null);
    setSignInPromptOpen(true);
  }, []);

  const dismissSignInPrompt = useCallback(() => {
    setSignInPromptOpen(false);
    promptedOnceRef.current = true;
    try {
      window.sessionStorage.setItem(PROMPT_DISMISSED_KEY, '1');
    } catch {
      // Ignore storage errors.
    }
  }, []);

  const openCheckAddress = useCallback(() => {
    setAuthError(null);
    setCheckAddressOpen(true);
  }, []);

  const closeCheckAddress = useCallback(() => {
    setCheckAddressOpen(false);
  }, []);

  const signInWithGoogle = useCallback(async () => {
    setAuthError(null);
    try {
      await signInWithGooglePopupOrRedirect();
      setSignInPromptOpen(false);
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code ?? '';
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        return;
      }
      setAuthError(
        err instanceof Error ? err.message : 'Google sign-in could not be completed.',
      );
    }
  }, []);

  const signOutUser = useCallback(async () => {
    setAuthError(null);
    await signOutFirebase();
  }, []);

  const filteredListings = useMemo(
    () => filterAndSortListings(listings, filters, sortBy, mapViewIds),
    [listings, filters, sortBy, mapViewIds],
  );

  const newTodayListings = useMemo(
    () => listings.filter((item) => isNewToday(item)),
    [listings],
  );

  const value = useMemo<AppStateContextValue>(
    () => ({
      listings,
      loading,
      error,
      firebaseConfigured: isFirebaseConfigured,
      activeTab,
      setActiveTab,
      savedIds,
      skippedIds,
      toggleSave,
      skipListing,
      unskipListing,
      selectedId,
      setSelectedId,
      compareIds,
      toggleCompare,
      clearCompare,
      showCompare,
      setShowCompare,
      filters,
      setFilters,
      resetFilters,
      sortBy,
      setSortBy,
      mapViewIds,
      setMapViewIds,
      filteredListings,
      newTodayListings,
      user,
      authLoading,
      authError,
      signInPromptOpen,
      openSignInPrompt,
      dismissSignInPrompt,
      checkAddressOpen,
      openCheckAddress,
      closeCheckAddress,
      signInWithGoogle,
      signOutUser,
    }),
    [
      listings,
      loading,
      error,
      activeTab,
      setActiveTab,
      savedIds,
      skippedIds,
      toggleSave,
      skipListing,
      unskipListing,
      selectedId,
      compareIds,
      toggleCompare,
      clearCompare,
      showCompare,
      filters,
      resetFilters,
      sortBy,
      mapViewIds,
      filteredListings,
      newTodayListings,
      user,
      authLoading,
      authError,
      signInPromptOpen,
      openSignInPrompt,
      dismissSignInPrompt,
      checkAddressOpen,
      openCheckAddress,
      closeCheckAddress,
      signInWithGoogle,
      signOutUser,
    ],
  );

  return <AppStateContext.Provider value={value}>{children}</AppStateContext.Provider>;
}

export function useAppState(): AppStateContextValue {
  const ctx = useContext(AppStateContext);
  if (!ctx) {
    throw new Error('useAppState must be used within AppStateProvider');
  }
  return ctx;
}
