import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import { createPortal } from 'react-dom';
import {
  isAddressCheckInFlight,
  useAppState,
  type ActiveAddressCheck,
  type AddressCheckStage,
} from '@/context/AppStateContext';
import { CORE_OC_CITIES } from '@/components/allhomes/plainText';
import {
  findMatchingListings,
  formatFullOcAddress,
  parseStructuredAddress,
} from '@/lib/addressMatch';
import { fmtFullPrice, fmtShortPrice, gradeKey, gradeWord } from '@/lib/format';
import {
  AlertTriangleIcon,
  ArrowRightIcon,
  CheckIcon,
  ChevronDownIcon,
  CloseIcon,
  LoaderIcon,
  MapPinIcon,
  SearchIcon,
  UserIcon,
} from '@/components/Icons';
import './CheckAddressModal.css';

interface RecentCheckItem {
  runId: string;
  target_address: string;
  status: string;
  stage: string;
  matched_score: number | null;
  matched_label: string | null;
  matched_listing_id: string | null;
  matched_address: string | null;
  matched_city: string | null;
  matched_asking: number | null;
  error_message: string | null;
  started_at: string | null;
  finished_at: string | null;
}

interface UsagePayload {
  callsUsedThisMonth: number;
  monthlyCap: number;
  recentChecks: RecentCheckItem[];
}

interface PlacePredictionItem {
  placeId: string;
  fullText: string;
  mainText: string;
  secondaryText: string;
}

interface PlaceDetailsResponse {
  id: string;
  street: string;
  city: string;
  state: string;
  zip: string;
  formattedAddress: string;
  rentcastAddress: string;
  error?: string;
}

interface ConfirmedPlaceAddress {
  placeId: string | null;
  street: string;
  city: string;
  state: string;
  zip: string;
  rentcastAddress: string;
}

const AUTOCOMPLETE_DEBOUNCE_MS = 280;

const PROGRESS_STEPS: ReadonlyArray<{
  id: 'starting' | 'fetching' | 'grading' | 'done';
  label: string;
}> = [
  { id: 'starting', label: 'Starting job' },
  { id: 'fetching', label: 'Fetching from RentCast' },
  { id: 'grading', label: 'Grading against nearby sales' },
  { id: 'done', label: 'Done' },
];

function stageToStepIndex(stage: AddressCheckStage): number {
  switch (stage) {
    case 'starting':
      return 0;
    case 'fetching':
      return 1;
    case 'grading':
    case 'saving':
      return 2;
    case 'done':
      return 3;
  }
}

function formatElapsed(startedAt: string, nowMs: number): string {
  const startMs = Date.parse(startedAt);
  if (!Number.isFinite(startMs)) return '0s';
  const secs = Math.max(0, Math.floor((nowMs - startMs) / 1000));
  if (secs < 60) return `${secs}s`;
  const mins = Math.floor(secs / 60);
  const rem = secs % 60;
  return `${mins}m ${rem}s`;
}

function createSessionToken(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `sess_${Date.now()}_${Math.random().toString(36).slice(2, 12)}`;
}

export function CheckAddressModal() {
  const {
    checkAddressOpen,
    closeCheckAddress,
    listings,
    openListingDetails,
    user,
    authError,
    signInWithGoogle,
    activeAddressCheck,
    setActiveAddressCheck,
    clearAddressCheck,
  } = useAppState();

  const [searchText, setSearchText] = useState('');
  const [confirmedAddr, setConfirmedAddr] = useState<ConfirmedPlaceAddress | null>(null);

  // Manual fallback fields (for unlisted / new-construction addresses or when Places API key is unset)
  const [manualOpen, setManualOpen] = useState(false);
  const [city, setCity] = useState<string>('');
  const [otherCityMode, setOtherCityMode] = useState(false);
  const [otherCity, setOtherCity] = useState('');
  const [stateCode, setStateCode] = useState('CA');
  const [zip, setZip] = useState('');

  // Google Places Autocomplete state
  const [placeSuggestions, setPlaceSuggestions] = useState<PlacePredictionItem[]>([]);
  const [placesLoading, setPlacesLoading] = useState(false);
  const [resolvingPlaceId, setResolvingPlaceId] = useState<string | null>(null);
  const [mapsError, setMapsError] = useState<string | null>(null);
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [activeOptionIdx, setActiveOptionIdx] = useState(-1);

  const [submitting, setSubmitting] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [usage, setUsage] = useState<UsagePayload | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  const inputRef = useRef<HTMLInputElement | null>(null);
  const sessionTokenRef = useRef<string | null>(null);
  const lastFetchedQueryRef = useRef<string>('');
  const latchedFailedQueryRef = useRef<string | null>(null);
  const mapsKeyMissingRef = useRef<boolean>(false);

  const inFlight = isAddressCheckInFlight(activeAddressCheck);
  const busy = submitting || signingIn || resolvingPlaceId !== null;
  const resolvedManualCity = otherCityMode ? otherCity.trim() : city;

  const effectiveStreet = confirmedAddr ? confirmedAddr.street : searchText.split(',')[0]?.trim() ?? '';
  const effectiveCity = confirmedAddr ? confirmedAddr.city : resolvedManualCity;
  const effectiveState = confirmedAddr ? confirmedAddr.state : stateCode || 'CA';
  const effectiveZip = confirmedAddr ? confirmedAddr.zip : zip;

  const formattedAddress = useMemo(() => {
    if (confirmedAddr) return confirmedAddr.rentcastAddress;
    return formatFullOcAddress(effectiveStreet, effectiveCity, effectiveZip, effectiveState);
  }, [confirmedAddr, effectiveCity, effectiveState, effectiveStreet, effectiveZip]);

  const localMatches = useMemo(
    () =>
      findMatchingListings(
        listings,
        confirmedAddr ? confirmedAddr.street : searchText,
        confirmedAddr ? confirmedAddr.city : effectiveCity || null,
        3,
      ),
    [confirmedAddr, effectiveCity, listings, searchText],
  );

  const listingById = useMemo(
    () => new Map(listings.map((item) => [item.id, item])),
    [listings],
  );

  // Elapsed timer while a check is running.
  useEffect(() => {
    if (!checkAddressOpen || !inFlight) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [checkAddressOpen, inFlight]);

  // Reset transient latches when modal opens fresh.
  useEffect(() => {
    if (!checkAddressOpen) return;
    latchedFailedQueryRef.current = null;
    mapsKeyMissingRef.current = false;
  }, [checkAddressOpen]);

  // Load monthly RentCast usage and recent checks when signed in and modal opens (or check finishes).
  const checkStatus = activeAddressCheck?.status ?? null;
  useEffect(() => {
    if (!checkAddressOpen || !user) return;
    let cancelled = false;

    const loadUsage = async () => {
      try {
        const idToken = await user.getIdToken();
        const res = await fetch('/api/refresh/usage', {
          headers: { Authorization: `Bearer ${idToken}` },
        });
        if (!res.ok || cancelled) return;
        const data = (await res.json()) as UsagePayload;
        if (!cancelled && typeof data.callsUsedThisMonth === 'number') {
          setUsage(data);
        }
      } catch {
        // Usage counter is helpful context; fail silently if offline.
      }
    };

    void loadUsage();
    return () => {
      cancelled = true;
    };
  }, [checkAddressOpen, checkStatus, user]);

  // Debounced (>= 250ms) & deduplicated Google Places Autocomplete (New) type-ahead.
  // Halts without automatic retries on HTTP 400, 403, 429, or 503.
  useEffect(() => {
    if (!checkAddressOpen || confirmedAddr || inFlight) {
      setPlacesLoading(false);
      return;
    }

    const q = searchText.trim();
    if (q.length < 3) {
      setPlaceSuggestions([]);
      setPlacesLoading(false);
      lastFetchedQueryRef.current = '';
      return;
    }

    if (mapsKeyMissingRef.current || latchedFailedQueryRef.current === q) {
      setPlacesLoading(false);
      return;
    }

    if (lastFetchedQueryRef.current === q) {
      return;
    }

    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setPlacesLoading(true);
      try {
        sessionTokenRef.current ??= createSessionToken();
        const res = await fetch('/api/places/autocomplete', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            input: q,
            sessionToken: sessionTokenRef.current,
          }),
          signal: controller.signal,
        });

        const data = (await res.json().catch(() => ({}))) as {
          suggestions?: PlacePredictionItem[];
          error?: string;
          code?: string;
        };

        if (controller.signal.aborted) return;

        if (!res.ok) {
          // Halt on 400 / 403 / 429 / 503 — latch failed key, surface error in role="alert", open manual fallback.
          latchedFailedQueryRef.current = q;
          if (data.code === 'MAPS_KEY_MISSING') {
            mapsKeyMissingRef.current = true;
          }
          setPlaceSuggestions([]);
          setMapsError(data.error || `Google Places Autocomplete error (${res.status}).`);
          setManualOpen(true);
          return;
        }

        lastFetchedQueryRef.current = q;
        setMapsError(null);
        const list = Array.isArray(data.suggestions) ? data.suggestions : [];
        setPlaceSuggestions(list);
        setDropdownOpen(true);
        setActiveOptionIdx(-1);
      } catch (err) {
        if (controller.signal.aborted) return;
        setPlaceSuggestions([]);
        setMapsError(
          err instanceof Error ? err.message : 'Could not reach address autocomplete service.',
        );
      } finally {
        if (!controller.signal.aborted) {
          setPlacesLoading(false);
        }
      }
    }, AUTOCOMPLETE_DEBOUNCE_MS);

    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [checkAddressOpen, confirmedAddr, inFlight, searchText]);

  // Escape key closes dropdown first, then closes modal.
  useEffect(() => {
    if (!checkAddressOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) {
        if (dropdownOpen) {
          e.preventDefault();
          setDropdownOpen(false);
          return;
        }
        setError(null);
        closeCheckAddress();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [busy, checkAddressOpen, closeCheckAddress, dropdownOpen]);

  const syncManualFieldsFromParts = useCallback(
    (parts: { street: string; city: string; state?: string; zip: string }) => {
      if (parts.city) {
        const matchedCore = CORE_OC_CITIES.find(
          (c) => c.toLowerCase() === parts.city.toLowerCase(),
        );
        if (matchedCore) {
          setOtherCityMode(false);
          setOtherCity('');
          setCity(matchedCore);
        } else {
          setOtherCityMode(true);
          setOtherCity(parts.city);
          setCity('');
        }
      }
      if (parts.state) {
        setStateCode(parts.state);
      }
      if (parts.zip) {
        setZip(parts.zip);
      }
    },
    [],
  );

  const handleSelectPlacePrediction = useCallback(
    async (prediction: PlacePredictionItem) => {
      setError(null);
      setResolvingPlaceId(prediction.placeId);

      const token = sessionTokenRef.current;
      sessionTokenRef.current = null;
      lastFetchedQueryRef.current = '';

      try {
        const qs = token ? `?sessionToken=${encodeURIComponent(token)}` : '';
        const res = await fetch(
          `/api/places/${encodeURIComponent(prediction.placeId)}${qs}`,
        );
        const data = (await res.json().catch(() => ({}))) as Partial<PlaceDetailsResponse>;

        if (!res.ok) {
          // Fall back to parsing the selected prediction's display string if Place Details errors, while surfacing role="alert".
          setMapsError(data.error || `Place Details error (${res.status}).`);
          const fallbackParsed = parseStructuredAddress(prediction.fullText);
          if (fallbackParsed && fallbackParsed.city) {
            const rentcastAddr = formatFullOcAddress(
              fallbackParsed.street,
              fallbackParsed.city,
              fallbackParsed.zip,
              fallbackParsed.state,
            );
            setConfirmedAddr({
              placeId: prediction.placeId,
              street: fallbackParsed.street,
              city: fallbackParsed.city,
              state: fallbackParsed.state,
              zip: fallbackParsed.zip,
              rentcastAddress: rentcastAddr,
            });
            setSearchText(rentcastAddr);
            syncManualFieldsFromParts(fallbackParsed);
          } else {
            setSearchText(prediction.fullText);
            setManualOpen(true);
          }
          setDropdownOpen(false);
          return;
        }

        setMapsError(null);
        const street = (data.street || prediction.mainText).trim();
        const resolvedCity = (data.city || '').trim();
        const resolvedState = (data.state || 'CA').trim().toUpperCase();
        const resolvedZip = (data.zip || '').trim();
        const rentcastAddress =
          (data.rentcastAddress || '').trim() ||
          formatFullOcAddress(street, resolvedCity, resolvedZip, resolvedState) ||
          prediction.fullText;

        if (resolvedCity) {
          setConfirmedAddr({
            placeId: prediction.placeId,
            street,
            city: resolvedCity,
            state: resolvedState,
            zip: resolvedZip,
            rentcastAddress,
          });
          setSearchText(rentcastAddress);
          syncManualFieldsFromParts({
            street,
            city: resolvedCity,
            state: resolvedState,
            zip: resolvedZip,
          });
        } else {
          // Street-only route prediction without a city/house number: populate input so user can add house number or city.
          setConfirmedAddr(null);
          setSearchText(street);
          setManualOpen(true);
        }
        setPlaceSuggestions([]);
        setDropdownOpen(false);
        setActiveOptionIdx(-1);
      } catch (err) {
        setMapsError(
          err instanceof Error ? err.message : 'Could not confirm selected Google Maps address.',
        );
        setManualOpen(true);
      } finally {
        setResolvingPlaceId(null);
      }
    },
    [syncManualFieldsFromParts],
  );

  if (!checkAddressOpen || typeof document === 'undefined') return null;

  const handleClose = () => {
    if (busy) return;
    setError(null);
    closeCheckAddress();
  };

  const applyParsedAddress = (raw: string): boolean => {
    const parsed = parseStructuredAddress(raw);
    if (!parsed) return false;
    setSearchText(parsed.street);
    syncManualFieldsFromParts(parsed);
    if (parsed.street.length >= 4 && parsed.city.length >= 2) {
      const full = formatFullOcAddress(parsed.street, parsed.city, parsed.zip, parsed.state);
      setConfirmedAddr({
        placeId: null,
        street: parsed.street,
        city: parsed.city,
        state: parsed.state,
        zip: parsed.zip,
        rentcastAddress: full,
      });
      setSearchText(full);
      setDropdownOpen(false);
    } else {
      setConfirmedAddr(null);
      setManualOpen(true);
    }
    setError(null);
    return true;
  };

  const handleSearchInputChange = (val: string) => {
    setError(null);
    if (confirmedAddr) {
      setConfirmedAddr(null);
    }
    setSearchText(val);
    setDropdownOpen(true);
    setActiveOptionIdx(-1);
  };

  const handleSearchPaste = (e: ClipboardEvent<HTMLInputElement>) => {
    const pasted = e.clipboardData.getData('text');
    if (pasted && pasted.includes(',')) {
      if (applyParsedAddress(pasted)) {
        e.preventDefault();
      }
    }
  };

  const handleClearSelection = () => {
    setConfirmedAddr(null);
    setSearchText('');
    setPlaceSuggestions([]);
    setDropdownOpen(false);
    setActiveOptionIdx(-1);
    setError(null);
    window.setTimeout(() => inputRef.current?.focus(), 0);
  };

  const handleEditConfirmed = () => {
    const prevText = confirmedAddr
      ? `${confirmedAddr.street}${confirmedAddr.city ? `, ${confirmedAddr.city}` : ''}`
      : searchText;
    setConfirmedAddr(null);
    setSearchText(prevText);
    lastFetchedQueryRef.current = '';
    setDropdownOpen(true);
    window.setTimeout(() => inputRef.current?.focus(), 0);
  };

  const handleOpenExistingHome = (listingId: string) => {
    setError(null);
    openListingDetails(listingId);
    closeCheckAddress();
  };

  const totalDropdownOptions = localMatches.length + placeSuggestions.length;
  const showDropdown =
    !confirmedAddr &&
    dropdownOpen &&
    searchText.trim().length >= 3 &&
    (totalDropdownOptions > 0 || placesLoading);

  const handleSearchKeyDown = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (!showDropdown || totalDropdownOptions === 0) return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveOptionIdx((prev) => (prev + 1) % totalDropdownOptions);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveOptionIdx((prev) => (prev <= 0 ? totalDropdownOptions - 1 : prev - 1));
    } else if (e.key === 'Enter' && activeOptionIdx >= 0) {
      e.preventDefault();
      if (activeOptionIdx < localMatches.length) {
        const match = localMatches[activeOptionIdx];
        if (match) handleOpenExistingHome(match.id);
      } else {
        const pred = placeSuggestions[activeOptionIdx - localMatches.length];
        if (pred) void handleSelectPlacePrediction(pred);
      }
    }
  };

  const handleSelectCoreCity = (cityName: string) => {
    setError(null);
    setOtherCityMode(false);
    setOtherCity('');
    setCity((prev) => (prev === cityName ? '' : cityName));
  };

  const handleToggleOtherCity = () => {
    setError(null);
    setOtherCityMode((prev) => {
      if (!prev) {
        setCity('');
        return true;
      }
      setOtherCity('');
      return false;
    });
  };

  const handleZipChange = (val: string) => {
    setError(null);
    const digits = val.replace(/\D/g, '').slice(0, 5);
    setZip(digits);
  };

  const handleSignIn = async () => {
    setSigningIn(true);
    setError(null);
    try {
      await signInWithGoogle();
    } finally {
      setSigningIn(false);
    }
  };

  const handleEditAndRetry = (previousAddress: string) => {
    setConfirmedAddr(null);
    if (!applyParsedAddress(previousAddress)) {
      setSearchText(previousAddress);
    }
    setError(null);
    clearAddressCheck();
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!user || inFlight || submitting) return;

    // If user typed a comma-separated full address without clicking a suggestion, parse it now.
    let queryAddress = formattedAddress;
    if (!confirmedAddr && searchText.includes(',')) {
      const parsed = parseStructuredAddress(searchText);
      if (parsed && parsed.street.length >= 4 && parsed.city.length >= 2) {
        queryAddress = formatFullOcAddress(
          parsed.street,
          parsed.city,
          parsed.zip,
          parsed.state,
        );
      }
    }

    if (!confirmedAddr && !queryAddress) {
      if (effectiveStreet.length < 4) {
        setError('Start typing a street address and select a match to confirm.');
        return;
      }
      if (!effectiveCity) {
        setManualOpen(true);
        setError('Select a matching address from the dropdown, or pick a city below.');
        return;
      }
    }

    if (!confirmedAddr && effectiveZip.trim() && !/^\d{5}$/.test(effectiveZip.trim())) {
      setError('ZIP code should be 5 digits, or leave it blank.');
      return;
    }

    if (!queryAddress || queryAddress.length < 6) {
      setError('Select an address from the list to confirm your search.');
      return;
    }

    setSubmitting(true);
    setError(null);

    try {
      const idToken = await user.getIdToken();
      const res = await fetch('/api/refresh', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({ address: queryAddress }),
      });

      const payload = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        runId?: string;
        error?: string;
      };

      if (!res.ok || !payload.runId) {
        setError(payload.error || 'Could not start the address check right now.');
        return;
      }

      const startedCheck: ActiveAddressCheck = {
        runId: payload.runId,
        address: queryAddress,
        status: 'starting',
        stage: 'starting',
        startedAt: new Date().toISOString(),
        finishedAt: null,
        errorMessage: null,
        rentcastCallsUsed: 0,
        matchedListingId: null,
        matchedAddress: null,
        matchedCity: null,
        matchedScore: null,
        matchedLabel: null,
        matchedAsking: null,
      };
      setActiveAddressCheck(startedCheck);
    } catch {
      setError('Could not reach the refresh service. Try again in a moment.');
    } finally {
      setSubmitting(false);
    }
  };

  const hasReadyManualAddress =
    effectiveStreet.length >= 4 &&
    effectiveCity.length >= 2 &&
    (effectiveZip.trim() === '' || /^\d{5}$/.test(effectiveZip.trim()));

  const hasParsedInlineAddress =
    !confirmedAddr &&
    searchText.includes(',') &&
    Boolean(parseStructuredAddress(searchText)?.city);

  const canSubmitRentCast =
    Boolean(user) &&
    !submitting &&
    !inFlight &&
    resolvingPlaceId === null &&
    (Boolean(confirmedAddr) || hasReadyManualAddress || hasParsedInlineAddress);

  const quotaNearLimit =
    usage !== null && usage.monthlyCap > 0 && usage.callsUsedThisMonth >= usage.monthlyCap - 5;

  const matchedListingForDone = activeAddressCheck?.matchedListingId
    ? listingById.get(activeAddressCheck.matchedListingId) ?? null
    : null;

  const doneScore = matchedListingForDone?.score ?? activeAddressCheck?.matchedScore ?? null;
  const doneAddress =
    matchedListingForDone?.address ??
    activeAddressCheck?.matchedAddress ??
    activeAddressCheck?.address ??
    '';
  const doneCity = matchedListingForDone?.city ?? activeAddressCheck?.matchedCity ?? '';
  const doneAsking = matchedListingForDone?.asking ?? activeAddressCheck?.matchedAsking ?? null;
  const doneListingId = matchedListingForDone?.id ?? activeAddressCheck?.matchedListingId ?? null;

  const currentStepIndex = activeAddressCheck ? stageToStepIndex(activeAddressCheck.stage) : 0;
  const recentChecksToShow = usage?.recentChecks.slice(0, 3) ?? [];

  return createPortal(
    <div
      className="check-addr-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="check-addr-title"
      onClick={handleClose}
    >
      <div className="check-addr-dialog" onClick={(e) => e.stopPropagation()}>
        <div className="check-addr-header">
          <div className="check-addr-header-left">
            <span className="check-addr-badge" aria-hidden="true">
              <SearchIcon size={18} />
            </span>
            {user && usage && (
              <span
                className={`check-addr-quota${quotaNearLimit ? ' is-warning' : ''}`}
                aria-label={`${usage.callsUsedThisMonth} of ${usage.monthlyCap} RentCast calls used this month`}
              >
                {usage.callsUsedThisMonth} / {usage.monthlyCap} calls used this month
              </span>
            )}
          </div>
          <button
            type="button"
            className="check-addr-close"
            onClick={handleClose}
            aria-label="Close check address"
            disabled={busy}
          >
            <CloseIcon size={18} />
          </button>
        </div>

        <h2 id="check-addr-title" className="check-addr-title">
          Check one address
        </h2>

        {activeAddressCheck ? (
          <div className="check-addr-tracker">
            <div className="check-addr-target-bar">
              <span className="check-addr-target-addr fit">{activeAddressCheck.address}</span>
              {inFlight && (
                <span className="check-addr-elapsed">
                  {formatElapsed(activeAddressCheck.startedAt, nowMs)}
                </span>
              )}
            </div>

            {inFlight && (
              <>
                <ol className="check-addr-steps" aria-label="Check progress">
                  {PROGRESS_STEPS.map((step, idx) => {
                    const isDone = idx < currentStepIndex;
                    const isActive = idx === currentStepIndex;
                    return (
                      <li
                        key={step.id}
                        className={`check-addr-step${isDone ? ' is-done' : ''}${isActive ? ' is-active' : ''}`}
                      >
                        <span className="check-addr-step-icon" aria-hidden="true">
                          {isDone ? (
                            <CheckIcon size={14} />
                          ) : isActive ? (
                            <LoaderIcon size={14} className="check-addr-spin" />
                          ) : (
                            <span className="check-addr-step-dot" />
                          )}
                        </span>
                        <span className="check-addr-step-label">{step.label}</span>
                      </li>
                    );
                  })}
                </ol>

                <p className="check-addr-note">
                  You can close this window — it will keep tracking in the background.
                </p>

                <div className="check-addr-actions">
                  <button
                    type="button"
                    className="check-addr-secondary"
                    onClick={handleClose}
                  >
                    Close (keeps tracking)
                  </button>
                </div>
              </>
            )}

            {activeAddressCheck.status === 'ok' && (
              <>
                <div className="check-addr-result-card" role="status">
                  <span className={`check-addr-chip grade-fill-${gradeKey(doneScore)}`}>
                    {doneScore != null ? doneScore : '—'}
                  </span>
                  <div className="check-addr-result-meta">
                    <div className="check-addr-result-top">
                      <strong>{gradeWord(doneScore)}</strong>
                      {doneAsking != null && (
                        <span className="check-addr-result-price">
                          {fmtFullPrice(doneAsking)}
                        </span>
                      )}
                    </div>
                    <span className="check-addr-result-addr fit">{doneAddress}</span>
                    {doneCity && <span className="check-addr-result-city">{doneCity}</span>}
                    {doneScore == null && (
                      <span className="check-addr-result-city">
                        Added to listings (not enough nearby sales to grade yet)
                      </span>
                    )}
                  </div>
                </div>

                <div className="check-addr-actions">
                  {doneListingId && (
                    <button
                      type="button"
                      className="check-addr-primary"
                      onClick={() => {
                        openListingDetails(doneListingId);
                        clearAddressCheck();
                        closeCheckAddress();
                      }}
                    >
                      <span>View home details</span>
                      <ArrowRightIcon size={16} />
                    </button>
                  )}
                  <button
                    type="button"
                    className="check-addr-secondary"
                    onClick={() => {
                      handleClearSelection();
                      clearAddressCheck();
                    }}
                  >
                    Check another address
                  </button>
                </div>
              </>
            )}

            {activeAddressCheck.status === 'not_found' && (
              <>
                <div className="check-addr-callout is-problem" role="alert">
                  <AlertTriangleIcon size={18} className="check-addr-callout-icon" />
                  <div className="check-addr-callout-body">
                    <strong>No active listing found on RentCast</strong>
                    <p>
                      {activeAddressCheck.errorMessage ||
                        'Check the spelling and city, or make sure the home is currently listed for sale.'}
                    </p>
                  </div>
                </div>

                <div className="check-addr-actions">
                  <button
                    type="button"
                    className="check-addr-primary"
                    onClick={() => handleEditAndRetry(activeAddressCheck.address)}
                  >
                    Edit &amp; try again
                  </button>
                  <button
                    type="button"
                    className="check-addr-secondary"
                    onClick={() => {
                      clearAddressCheck();
                      closeCheckAddress();
                    }}
                  >
                    Close
                  </button>
                </div>
              </>
            )}

            {activeAddressCheck.status === 'error' && (
              <>
                <div className="check-addr-callout is-problem" role="alert">
                  <AlertTriangleIcon size={18} className="check-addr-callout-icon" />
                  <div className="check-addr-callout-body">
                    <strong>Check could not finish</strong>
                    <p>
                      {activeAddressCheck.errorMessage ||
                        'Something went wrong while grading this address.'}
                    </p>
                  </div>
                </div>

                <div className="check-addr-actions">
                  <button
                    type="button"
                    className="check-addr-primary"
                    onClick={() => handleEditAndRetry(activeAddressCheck.address)}
                  >
                    Try again
                  </button>
                  <button
                    type="button"
                    className="check-addr-secondary"
                    onClick={() => {
                      clearAddressCheck();
                      closeCheckAddress();
                    }}
                  >
                    Close
                  </button>
                </div>
              </>
            )}
          </div>
        ) : (
          <>
            <p className="check-addr-copy">
              Type an address and pick a match to open an already-graded home for free (0 calls) or
              pull a new listing from RentCast (1 call).
            </p>

            <form className="check-addr-form" onSubmit={(e) => void handleSubmit(e)}>
              {!confirmedAddr ? (
                <div className="check-addr-combobox">
                  <label className="check-addr-label" htmlFor="check-addr-search">
                    Address search
                  </label>
                  <div className="check-addr-search-box">
                    <SearchIcon size={17} className="check-addr-search-icon" />
                    <input
                      ref={inputRef}
                      id="check-addr-search"
                      type="text"
                      role="combobox"
                      aria-expanded={showDropdown}
                      aria-controls="check-addr-suggestions"
                      aria-autocomplete="list"
                      className="check-addr-search-input"
                      value={searchText}
                      onChange={(e) => handleSearchInputChange(e.target.value)}
                      onFocus={() => setDropdownOpen(true)}
                      onPaste={handleSearchPaste}
                      onKeyDown={handleSearchKeyDown}
                      placeholder="Start typing a street address (e.g. 13631 Sutter Dr)…"
                      autoComplete="off"
                      maxLength={180}
                      disabled={submitting || resolvingPlaceId !== null}
                      autoFocus
                    />
                    {(placesLoading || resolvingPlaceId !== null) && (
                      <LoaderIcon size={16} className="check-addr-spin check-addr-search-loader" />
                    )}
                    {searchText && !placesLoading && resolvingPlaceId === null && (
                      <button
                        type="button"
                        className="check-addr-search-clear"
                        onClick={handleClearSelection}
                        aria-label="Clear address search"
                      >
                        <CloseIcon size={16} />
                      </button>
                    )}
                  </div>

                  {showDropdown && (
                    <div
                      id="check-addr-suggestions"
                      className="check-addr-dropdown"
                      role="listbox"
                      aria-label="Matching addresses"
                    >
                      {localMatches.length > 0 && (
                        <div className="check-addr-dropdown-group">
                          <div className="check-addr-dropdown-head">
                            <span>Already graded</span>
                            <span className="check-addr-free-pill">0 calls</span>
                          </div>
                          {localMatches.map((item, idx) => {
                            const gKey = gradeKey(item.score);
                            const gWord = gradeWord(item.score);
                            const isActive = activeOptionIdx === idx;
                            return (
                              <button
                                key={item.id}
                                type="button"
                                role="option"
                                aria-selected={isActive}
                                className={`check-addr-suggestion is-local${isActive ? ' is-active' : ''}`}
                                onClick={() => handleOpenExistingHome(item.id)}
                              >
                                <span className={`check-addr-mini-chip grade-fill-${gKey}`}>
                                  {item.score != null ? item.score : '—'}
                                </span>
                                <span className="check-addr-suggestion-text">
                                  <strong className="fit">{item.address}</strong>
                                  <span className="fit">
                                    {gWord} · {item.city} · {fmtShortPrice(item.asking)} · Open free
                                  </span>
                                </span>
                                <ArrowRightIcon size={15} className="check-addr-suggestion-arrow" />
                              </button>
                            );
                          })}
                        </div>
                      )}

                      {placeSuggestions.length > 0 && (
                        <div className="check-addr-dropdown-group">
                          <div className="check-addr-dropdown-head">
                            <span>Matching street addresses</span>
                          </div>
                          {placeSuggestions.map((pred, idx) => {
                            const optionIndex = localMatches.length + idx;
                            const isActive = activeOptionIdx === optionIndex;
                            const isResolving = resolvingPlaceId === pred.placeId;
                            return (
                              <button
                                key={pred.placeId}
                                type="button"
                                role="option"
                                aria-selected={isActive}
                                className={`check-addr-suggestion${isActive ? ' is-active' : ''}`}
                                onClick={() => void handleSelectPlacePrediction(pred)}
                                disabled={resolvingPlaceId !== null}
                              >
                                <span className="check-addr-pin-badge" aria-hidden="true">
                                  {isResolving ? (
                                    <LoaderIcon size={15} className="check-addr-spin" />
                                  ) : (
                                    <MapPinIcon size={15} />
                                  )}
                                </span>
                                <span className="check-addr-suggestion-text">
                                  <strong className="fit">{pred.mainText}</strong>
                                  {pred.secondaryText && (
                                    <span className="fit">{pred.secondaryText}</span>
                                  )}
                                </span>
                              </button>
                            );
                          })}
                          <div className="check-addr-google-attr" aria-label="Powered by Google">
                            Powered by Google
                          </div>
                        </div>
                      )}

                      {placesLoading && placeSuggestions.length === 0 && (
                        <div className="check-addr-dropdown-loading">
                          <LoaderIcon size={15} className="check-addr-spin" />
                          <span>Searching matching addresses…</span>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ) : (
                <div className="check-addr-confirmed" role="status">
                  <div className="check-addr-confirmed-main">
                    <span className="check-addr-confirmed-icon" aria-hidden="true">
                      <CheckIcon size={16} />
                    </span>
                    <div className="check-addr-confirmed-text">
                      <span className="check-addr-confirmed-label">Confirmed address</span>
                      <strong className="fit">{confirmedAddr.street}</strong>
                      <span className="fit">
                        {confirmedAddr.city}, {confirmedAddr.state}
                        {confirmedAddr.zip ? ` ${confirmedAddr.zip}` : ''}
                      </span>
                    </div>
                  </div>
                  <button
                    type="button"
                    className="check-addr-edit-btn"
                    onClick={handleEditConfirmed}
                    disabled={submitting}
                  >
                    Change
                  </button>
                </div>
              )}

              {confirmedAddr && localMatches.length > 0 && (
                <div className="check-addr-matches" role="region" aria-label="Already graded matches">
                  <div className="check-addr-matches-head">
                    <span>Already graded</span>
                    <span className="check-addr-free-pill">0 calls</span>
                  </div>
                  <ul className="check-addr-match-list">
                    {localMatches.map((item) => {
                      const gKey = gradeKey(item.score);
                      const gWord = gradeWord(item.score);
                      return (
                        <li key={item.id} className="check-addr-match-item">
                          <div className="check-addr-match-row">
                            <span className={`check-addr-chip grade-fill-${gKey}`}>
                              {item.score != null ? item.score : '—'}
                            </span>
                            <div className="check-addr-match-info">
                              <strong className="fit">{item.address}</strong>
                              <span className="fit">
                                {gWord} · {item.city} · {fmtShortPrice(item.asking)}
                              </span>
                            </div>
                          </div>
                          <button
                            type="button"
                            className="check-addr-open-btn"
                            onClick={() => handleOpenExistingHome(item.id)}
                          >
                            <span>Open home (0 calls)</span>
                            <ArrowRightIcon size={15} />
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}

              {mapsError && (
                <div className="check-addr-callout is-problem" role="alert">
                  <AlertTriangleIcon size={17} className="check-addr-callout-icon" />
                  <div className="check-addr-callout-body">
                    <strong>Google Maps Autocomplete unavailable</strong>
                    <p>{mapsError}</p>
                  </div>
                </div>
              )}

              {!confirmedAddr && (
                <div className="check-addr-manual-wrap">
                  <button
                    type="button"
                    className="check-addr-manual-toggle"
                    onClick={() => setManualOpen((prev) => !prev)}
                    aria-expanded={manualOpen}
                  >
                    <span>
                      {manualOpen ? 'Hide manual city & ZIP' : 'Address not in list? Enter city & ZIP manually'}
                    </span>
                    <ChevronDownIcon
                      size={14}
                      className={`check-addr-manual-chevron${manualOpen ? ' is-open' : ''}`}
                    />
                  </button>

                  {manualOpen && (
                    <div className="check-addr-manual-fields">
                      <div className="check-addr-field">
                        <span className="check-addr-label">City</span>
                        <div className="check-addr-city-pills" role="group" aria-label="City">
                          {CORE_OC_CITIES.map((c) => {
                            const active = !otherCityMode && city === c;
                            return (
                              <button
                                key={c}
                                type="button"
                                className={`check-addr-city-pill${active ? ' is-active' : ''}`}
                                aria-pressed={active}
                                onClick={() => handleSelectCoreCity(c)}
                                disabled={submitting}
                              >
                                {c}
                              </button>
                            );
                          })}
                          <button
                            type="button"
                            className={`check-addr-city-pill${otherCityMode ? ' is-active' : ''}`}
                            aria-pressed={otherCityMode}
                            onClick={handleToggleOtherCity}
                            disabled={submitting}
                          >
                            Other city
                          </button>
                        </div>

                        {otherCityMode && (
                          <input
                            id="check-addr-other-city"
                            type="text"
                            className="check-addr-input check-addr-other-input"
                            value={otherCity}
                            onChange={(e) => {
                              setError(null);
                              setOtherCity(e.target.value);
                            }}
                            placeholder="City name (e.g. Costa Mesa)"
                            aria-label="Other city name"
                            maxLength={60}
                            disabled={submitting}
                          />
                        )}
                      </div>

                      <div className="check-addr-row-split">
                        <div className="check-addr-field">
                          <label className="check-addr-label" htmlFor="check-addr-zip">
                            ZIP (optional)
                          </label>
                          <input
                            id="check-addr-zip"
                            type="text"
                            inputMode="numeric"
                            pattern="[0-9]*"
                            className="check-addr-input"
                            value={zip}
                            onChange={(e) => handleZipChange(e.target.value)}
                            placeholder="92683"
                            maxLength={5}
                            disabled={submitting}
                          />
                        </div>
                        <div className="check-addr-field check-addr-state-field">
                          <label className="check-addr-label" htmlFor="check-addr-state">
                            State
                          </label>
                          <input
                            id="check-addr-state"
                            type="text"
                            className="check-addr-input check-addr-state-input"
                            value={stateCode}
                            onChange={(e) =>
                              setStateCode(
                                e.target.value
                                  .replace(/[^a-zA-Z]/g, '')
                                  .toUpperCase()
                                  .slice(0, 2),
                              )
                            }
                            placeholder="CA"
                            maxLength={2}
                            disabled={submitting}
                          />
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {formattedAddress && !confirmedAddr && (
                <p className="check-addr-preview">
                  Will look up: <strong>{formattedAddress}</strong>
                </p>
              )}

              {(error || authError) && (
                <p className="check-addr-error" role="alert">
                  {error || authError}
                </p>
              )}

              <div className="check-addr-actions">
                {user ? (
                  <button
                    type="submit"
                    className={
                      confirmedAddr && localMatches.length > 0
                        ? 'check-addr-secondary'
                        : 'check-addr-primary'
                    }
                    disabled={!canSubmitRentCast}
                  >
                    {submitting
                      ? 'Starting check…'
                      : confirmedAddr && localMatches.length > 0
                        ? 'Refresh from RentCast anyway (1 call)'
                        : 'Check on RentCast (1 call)'}
                  </button>
                ) : (
                  <button
                    type="button"
                    className="check-addr-primary"
                    onClick={() => void handleSignIn()}
                    disabled={signingIn}
                  >
                    <UserIcon size={17} />
                    <span>
                      {signingIn ? 'Signing in…' : 'Sign in with Google to fetch new addresses'}
                    </span>
                  </button>
                )}

                <button
                  type="button"
                  className="check-addr-ghost"
                  onClick={handleClose}
                  disabled={busy}
                >
                  Close
                </button>
              </div>
            </form>

            {user && recentChecksToShow.length > 0 && (
              <div className="check-addr-recent" aria-label="Recent address checks">
                <h3 className="check-addr-recent-title">Recent checks</h3>
                <ul className="check-addr-recent-list">
                  {recentChecksToShow.map((item) => {
                    const hasListing =
                      Boolean(item.matched_listing_id) &&
                      listingById.has(item.matched_listing_id!);
                    const gKey = gradeKey(item.matched_score);
                    const statusLabel =
                      item.status === 'ok'
                        ? item.matched_score != null
                          ? `${item.matched_score} ${gradeWord(item.matched_score)}`
                          : 'Graded'
                        : item.status === 'not_found'
                          ? 'Not found'
                          : item.status === 'error'
                            ? 'Failed'
                            : 'Running';

                    const content = (
                      <>
                        <span className="check-addr-recent-addr fit">
                          {item.matched_address || item.target_address || 'Unknown address'}
                        </span>
                        <span
                          className={`check-addr-recent-status${
                            item.status === 'ok'
                              ? ` is-ok grade-fill-${gKey}`
                              : item.status === 'not_found' || item.status === 'error'
                                ? ' is-problem'
                                : ' is-running'
                          }`}
                        >
                          {statusLabel}
                        </span>
                      </>
                    );

                    return (
                      <li key={item.runId} className="check-addr-recent-item">
                        {hasListing && item.matched_listing_id ? (
                          <button
                            type="button"
                            className="check-addr-recent-btn"
                            onClick={() => handleOpenExistingHome(item.matched_listing_id!)}
                          >
                            {content}
                          </button>
                        ) : (
                          <div className="check-addr-recent-static">{content}</div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}
