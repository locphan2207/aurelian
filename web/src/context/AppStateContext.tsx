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
  INITIAL_FILTERS,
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
  waitForAuthReady,
} from '@/lib/firebase';
import { filterAndSortListings } from '@/lib/filter';
import { isNewToday } from '@/lib/format';

const SAVED_STORAGE_KEY = 'aurelian:savedIds:v1';
const SKIPPED_STORAGE_KEY = 'aurelian:skippedIds:v1';
const PROMPT_DISMISSED_KEY = 'aurelian:signInPromptDismissed:v1';
const ACTIVE_CHECK_STORAGE_KEY = 'aurelian:activeAddressCheck:v1';
const VALID_TABS: readonly TabId[] = ['list', 'map', 'saved'];
const CHECK_POLL_INTERVAL_MS = 2500;

export type AddressCheckStatus = 'starting' | 'running' | 'ok' | 'not_found' | 'error';
export type AddressCheckStage = 'starting' | 'fetching' | 'grading' | 'saving' | 'done';

export interface ActiveAddressCheck {
  runId: string;
  address: string;
  status: AddressCheckStatus;
  stage: AddressCheckStage;
  startedAt: string;
  finishedAt: string | null;
  errorMessage: string | null;
  rentcastCallsUsed: number;
  matchedListingId: string | null;
  matchedAddress: string | null;
  matchedCity: string | null;
  matchedScore: number | null;
  matchedLabel: string | null;
  matchedAsking: number | null;
}

export function isAddressCheckInFlight(check: ActiveAddressCheck | null): boolean {
  return check !== null && (check.status === 'starting' || check.status === 'running');
}

function readStoredActiveCheck(): ActiveAddressCheck | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(ACTIVE_CHECK_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ActiveAddressCheck>;
    if (
      !parsed ||
      typeof parsed.runId !== 'string' ||
      typeof parsed.address !== 'string' ||
      (parsed.status !== 'starting' && parsed.status !== 'running')
    ) {
      window.localStorage.removeItem(ACTIVE_CHECK_STORAGE_KEY);
      return null;
    }
    return {
      runId: parsed.runId,
      address: parsed.address,
      status: parsed.status,
      stage:
        parsed.stage === 'starting' ||
        parsed.stage === 'fetching' ||
        parsed.stage === 'grading' ||
        parsed.stage === 'saving' ||
        parsed.stage === 'done'
          ? parsed.stage
          : 'starting',
      startedAt: typeof parsed.startedAt === 'string' ? parsed.startedAt : new Date().toISOString(),
      finishedAt: null,
      errorMessage: null,
      rentcastCallsUsed:
        typeof parsed.rentcastCallsUsed === 'number' ? parsed.rentcastCallsUsed : 0,
      matchedListingId: null,
      matchedAddress: null,
      matchedCity: null,
      matchedScore: null,
      matchedLabel: null,
      matchedAsking: null,
    };
  } catch {
    return null;
  }
}

function writeStoredActiveCheck(check: ActiveAddressCheck | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (isAddressCheckInFlight(check)) {
      window.localStorage.setItem(ACTIVE_CHECK_STORAGE_KEY, JSON.stringify(check));
    } else {
      window.localStorage.removeItem(ACTIVE_CHECK_STORAGE_KEY);
    }
  } catch {
    // Ignore storage quota errors.
  }
}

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
  reloadListings: () => Promise<GradeListing[]>;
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
  openListingDetails: (listingId: string) => void;
  openListingOnMap: (listingId: string) => void;
  phoneDetailRequestId: number;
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
  howScoringOpen: boolean;
  openHowScoring: () => void;
  closeHowScoring: () => void;
  activeAddressCheck: ActiveAddressCheck | null;
  setActiveAddressCheck: (check: ActiveAddressCheck | null) => void;
  clearAddressCheck: () => void;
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
  const [phoneDetailRequestId, setPhoneDetailRequestId] = useState<number>(0);
  const [compareIds, setCompareIds] = useState<string[]>([]);
  const [showCompare, setShowCompare] = useState<boolean>(false);

  const [filters, setFilters] = useState<FilterState>(INITIAL_FILTERS);
  const [sortBy, setSortBy] = useState<SortOption>('score_desc');
  const [mapViewIds, setMapViewIds] = useState<Set<string> | null>(null);

  const [user, setUser] = useState<User | null>(null);
  const [authLoading, setAuthLoading] = useState<boolean>(isFirebaseConfigured);
  const [authError, setAuthError] = useState<string | null>(null);
  const [signInPromptOpen, setSignInPromptOpen] = useState<boolean>(false);
  const [checkAddressOpen, setCheckAddressOpen] = useState<boolean>(false);
  const [howScoringOpen, setHowScoringOpen] = useState<boolean>(false);
  const [activeAddressCheck, setActiveAddressCheckState] = useState<ActiveAddressCheck | null>(() =>
    readStoredActiveCheck(),
  );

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

  const reloadListings = useCallback(async (): Promise<GradeListing[]> => {
    if (!isFirebaseConfigured) return [];
    const rows = await fetchActiveGrades('oc-west');
    setListings(rows);
    setError(null);
    setSelectedId((prev) => {
      if (prev && rows.some((item) => item.id === prev)) return prev;
      return rows[0]?.id ?? null;
    });
    return rows;
  }, []);

  const setActiveAddressCheck = useCallback((check: ActiveAddressCheck | null) => {
    setActiveAddressCheckState(check);
    writeStoredActiveCheck(check);
  }, []);

  const clearAddressCheck = useCallback(() => {
    setActiveAddressCheckState(null);
    writeStoredActiveCheck(null);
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

  // Poll live status while an address check is in flight; auto-reload listings when done.
  const activeRunId = activeAddressCheck?.runId ?? null;
  const activeCheckInFlight = isAddressCheckInFlight(activeAddressCheck);

  useEffect(() => {
    if (!user || !activeRunId || !activeCheckInFlight) return;

    let cancelled = false;
    let timerId: number | null = null;
    let consecutiveFailures = 0;

    const scheduleNext = () => {
      if (cancelled) return;
      timerId = window.setTimeout(() => {
        void pollOnce();
      }, CHECK_POLL_INTERVAL_MS);
    };

    const pollOnce = async () => {
      try {
        const idToken = await user.getIdToken();
        const res = await fetch(
          `/api/refresh/status?runId=${encodeURIComponent(activeRunId)}`,
          {
            headers: {
              Authorization: `Bearer ${idToken}`,
            },
          },
        );

        if (cancelled) return;

        if (res.status === 404) {
          setActiveAddressCheckState((prev) => {
            if (!prev || prev.runId !== activeRunId) return prev;
            const next: ActiveAddressCheck = {
              ...prev,
              status: 'error',
              stage: 'done',
              errorMessage: 'Could not find this check run. Try again.',
              finishedAt: new Date().toISOString(),
            };
            writeStoredActiveCheck(next);
            return next;
          });
          return;
        }

        if (!res.ok) {
          consecutiveFailures += 1;
          if (consecutiveFailures >= 6) {
            setActiveAddressCheckState((prev) => {
              if (!prev || prev.runId !== activeRunId) return prev;
              const next: ActiveAddressCheck = {
                ...prev,
                status: 'error',
                stage: 'done',
                errorMessage: 'Lost connection while tracking this check. Try again.',
                finishedAt: new Date().toISOString(),
              };
              writeStoredActiveCheck(next);
              return next;
            });
            return;
          }
          scheduleNext();
          return;
        }

        consecutiveFailures = 0;
        const data = (await res.json()) as {
          runId?: string;
          status?: AddressCheckStatus;
          stage?: AddressCheckStage;
          target_address?: string | null;
          started_at?: string | null;
          finished_at?: string | null;
          error_message?: string | null;
          rentcast_calls_used?: number;
          matched_listing_id?: string | null;
          matched_address?: string | null;
          matched_city?: string | null;
          matched_score?: number | null;
          matched_label?: string | null;
          matched_asking?: number | null;
        };

        if (cancelled) return;

        const nextStatus: AddressCheckStatus =
          data.status === 'starting' ||
          data.status === 'running' ||
          data.status === 'ok' ||
          data.status === 'not_found' ||
          data.status === 'error'
            ? data.status
            : 'running';

        const nextStage: AddressCheckStage =
          data.stage === 'starting' ||
          data.stage === 'fetching' ||
          data.stage === 'grading' ||
          data.stage === 'saving' ||
          data.stage === 'done'
            ? data.stage
            : nextStatus === 'starting'
              ? 'starting'
              : nextStatus === 'running'
                ? 'fetching'
                : 'done';

        setActiveAddressCheckState((prev) => {
          if (!prev || prev.runId !== activeRunId) return prev;
          const next: ActiveAddressCheck = {
            runId: prev.runId,
            address: data.target_address || prev.address,
            status: nextStatus,
            stage: nextStage,
            startedAt: data.started_at || prev.startedAt,
            finishedAt: data.finished_at ?? prev.finishedAt,
            errorMessage: data.error_message ?? null,
            rentcastCallsUsed:
              typeof data.rentcast_calls_used === 'number'
                ? data.rentcast_calls_used
                : prev.rentcastCallsUsed,
            matchedListingId: data.matched_listing_id ?? prev.matchedListingId,
            matchedAddress: data.matched_address ?? prev.matchedAddress,
            matchedCity: data.matched_city ?? prev.matchedCity,
            matchedScore:
              typeof data.matched_score === 'number' ? data.matched_score : prev.matchedScore,
            matchedLabel: data.matched_label ?? prev.matchedLabel,
            matchedAsking:
              typeof data.matched_asking === 'number' ? data.matched_asking : prev.matchedAsking,
          };
          writeStoredActiveCheck(next);
          return next;
        });

        if (nextStatus === 'ok') {
          void reloadListings().catch(() => undefined);
          return;
        }

        if (nextStatus === 'starting' || nextStatus === 'running') {
          scheduleNext();
        }
      } catch {
        if (cancelled) return;
        consecutiveFailures += 1;
        if (consecutiveFailures < 6) {
          scheduleNext();
        }
      }
    };

    timerId = window.setTimeout(() => {
      void pollOnce();
    }, 1200);

    return () => {
      cancelled = true;
      if (timerId !== null) {
        window.clearTimeout(timerId);
      }
    };
  }, [activeCheckInFlight, activeRunId, reloadListings, user]);

  // Subscribe to Firebase Auth and merge local saved/skipped lists into Firestore on sign-in.
  useEffect(() => {
    if (!isFirebaseConfigured) {
      setAuthLoading(false);
      return;
    }

    let cancelled = false;
    let startupSettled = false;
    let lastSyncedUid: string | null = null;

    const syncUserLists = (nextUser: User) => {
      if (lastSyncedUid === nextUser.uid) return;
      lastSyncedUid = nextUser.uid;
      void mergeLocalListsToRemote(
        nextUser.uid,
        savedIdsRef.current,
        skippedIdsRef.current,
      )
        .then(({ saved, skipped }) => {
          if (cancelled || lastSyncedUid !== nextUser.uid) return;
          setSavedIds(saved);
          setSkippedIds(skipped);
          writeStoredSet(SAVED_STORAGE_KEY, saved);
          writeStoredSet(SKIPPED_STORAGE_KEY, skipped);
        })
        .catch(() => {
          // Keep local state usable even if Firestore user sync fails transiently.
        });
    };

    const handleAuthUser = (nextUser: User | null) => {
      if (cancelled) return;
      setUser(nextUser);
      if (nextUser) {
        setSignInPromptOpen(false);
        setAuthError(null);
        syncUserLists(nextUser);
      } else {
        lastSyncedUid = null;
      }
    };

    const unsubscribe = subscribeAuth((nextUser) => {
      handleAuthUser(nextUser);
      if (startupSettled && !cancelled) {
        setAuthLoading(false);
      }
    });

    void waitForAuthReady().then(({ user: initialUser, redirectError }) => {
      if (cancelled) return;
      startupSettled = true;
      handleAuthUser(initialUser);
      if (redirectError && !initialUser) {
        setAuthError(redirectError.message);
      }
      setAuthLoading(false);
    });

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, []);

  const maybePromptSignIn = useCallback(() => {
    if (!isFirebaseConfigured || authLoading || user || promptedOnceRef.current) return;
    promptedOnceRef.current = true;
    setSignInPromptOpen(true);
  }, [authLoading, user]);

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

  const openHowScoring = useCallback(() => {
    setHowScoringOpen(true);
  }, []);

  const closeHowScoring = useCallback(() => {
    setHowScoringOpen(false);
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

  const filteredListingsRef = useRef<GradeListing[]>(filteredListings);
  filteredListingsRef.current = filteredListings;

  const listingsRef = useRef<GradeListing[]>(listings);
  listingsRef.current = listings;

  const filtersRef = useRef<FilterState>(filters);
  filtersRef.current = filters;

  const sortByRef = useRef<SortOption>(sortBy);
  sortByRef.current = sortBy;

  const openListingDetails = useCallback(
    (listingId: string) => {
      if (!filteredListingsRef.current.some((item) => item.id === listingId)) {
        setFilters(DEFAULT_FILTERS);
        setMapViewIds(null);
      }
      setSelectedId(listingId);
      setActiveTab('list');
      setPhoneDetailRequestId((n) => n + 1);
    },
    [setActiveTab],
  );

  const openListingOnMap = useCallback(
    (listingId: string) => {
      const target = listingsRef.current.find((item) => item.id === listingId);
      if (
        target &&
        filterAndSortListings([target], filtersRef.current, sortByRef.current, null).length === 0
      ) {
        setFilters(DEFAULT_FILTERS);
        setMapViewIds(null);
      }
      setSelectedId(listingId);
      setActiveTab('map');
    },
    [setActiveTab],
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
      reloadListings,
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
      openListingDetails,
      openListingOnMap,
      phoneDetailRequestId,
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
      howScoringOpen,
      openHowScoring,
      closeHowScoring,
      activeAddressCheck,
      setActiveAddressCheck,
      clearAddressCheck,
      signInWithGoogle,
      signOutUser,
    }),
    [
      listings,
      loading,
      error,
      reloadListings,
      activeTab,
      setActiveTab,
      savedIds,
      skippedIds,
      toggleSave,
      skipListing,
      unskipListing,
      selectedId,
      openListingDetails,
      openListingOnMap,
      phoneDetailRequestId,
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
      howScoringOpen,
      openHowScoring,
      closeHowScoring,
      activeAddressCheck,
      setActiveAddressCheck,
      clearAddressCheck,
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
