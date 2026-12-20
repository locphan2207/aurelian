import { useEffect, useMemo, useState, type ClipboardEvent, type FormEvent } from 'react';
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
  CloseIcon,
  LoaderIcon,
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

const PROGRESS_STEPS: ReadonlyArray<{ id: 'starting' | 'fetching' | 'grading' | 'done'; label: string }> = [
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

  const [street, setStreet] = useState('');
  const [city, setCity] = useState<string>('');
  const [otherCityMode, setOtherCityMode] = useState(false);
  const [otherCity, setOtherCity] = useState('');
  const [zip, setZip] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [usage, setUsage] = useState<UsagePayload | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  const inFlight = isAddressCheckInFlight(activeAddressCheck);
  const busy = submitting || signingIn;
  const resolvedCity = otherCityMode ? otherCity.trim() : city;

  const formattedAddress = useMemo(
    () => formatFullOcAddress(street, resolvedCity, zip),
    [street, resolvedCity, zip],
  );

  const localMatches = useMemo(
    () => findMatchingListings(listings, street, resolvedCity || null, 3),
    [listings, street, resolvedCity],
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

  // Escape key closes the modal (even while a check runs in the background).
  useEffect(() => {
    if (!checkAddressOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) {
        setError(null);
        closeCheckAddress();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [busy, checkAddressOpen, closeCheckAddress]);

  if (!checkAddressOpen || typeof document === 'undefined') return null;

  const handleClose = () => {
    if (busy) return;
    setError(null);
    closeCheckAddress();
  };

  const applyParsedAddress = (raw: string): boolean => {
    const parsed = parseStructuredAddress(raw);
    if (!parsed) return false;
    setStreet(parsed.street);
    if (parsed.city) {
      if (parsed.isOtherCity) {
        setOtherCityMode(true);
        setOtherCity(parsed.city);
        setCity('');
      } else {
        setOtherCityMode(false);
        setOtherCity('');
        setCity(parsed.city);
      }
    }
    if (parsed.zip) {
      setZip(parsed.zip);
    }
    setError(null);
    return true;
  };

  const handleStreetChange = (val: string) => {
    setError(null);
    // Auto-split if the user enters a full comma-separated address with city/state/zip.
    if (val.includes(',') && /,\s*[a-zA-Z]{2,}/.test(val)) {
      const segments = val.split(',').map((s) => s.trim()).filter(Boolean);
      if (segments.length >= 3 || (segments.length === 2 && /\b(CA|California|\d{5})\b/i.test(segments[1]))) {
        if (applyParsedAddress(val)) return;
      }
    }
    setStreet(val);
  };

  const handleStreetPaste = (e: ClipboardEvent<HTMLInputElement>) => {
    const pasted = e.clipboardData.getData('text');
    if (pasted && pasted.includes(',')) {
      if (applyParsedAddress(pasted)) {
        e.preventDefault();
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

  const handleOpenExistingHome = (listingId: string) => {
    setError(null);
    openListingDetails(listingId);
    closeCheckAddress();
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
    if (!applyParsedAddress(previousAddress)) {
      setStreet(previousAddress);
    }
    setError(null);
    clearAddressCheck();
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!user || inFlight || submitting) return;

    const cleanStreet = street.trim();
    if (cleanStreet.length < 4) {
      setError('Enter a street number and name (for example, 13631 Sutter Dr).');
      return;
    }
    if (!resolvedCity) {
      setError('Pick a city so RentCast can find the exact property.');
      return;
    }
    if (zip.trim() && !/^\d{5}$/.test(zip.trim())) {
      setError('ZIP code should be 5 digits, or leave it blank.');
      return;
    }

    const queryAddress = formatFullOcAddress(cleanStreet, resolvedCity, zip);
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

  const canSubmitRentCast =
    Boolean(user) &&
    !submitting &&
    !inFlight &&
    street.trim().length >= 4 &&
    resolvedCity.length >= 2 &&
    (zip.trim() === '' || /^\d{5}$/.test(zip.trim()));

  const quotaNearLimit =
    usage !== null && usage.monthlyCap > 0 && usage.callsUsedThisMonth >= usage.monthlyCap - 5;

  const matchedListingForDone =
    activeAddressCheck?.matchedListingId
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
                      setStreet('');
                      setZip('');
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
              Start typing a street to check homes we already graded for free, or pull a new Orange
              County listing from RentCast (1 call).
            </p>

            <form className="check-addr-form" onSubmit={(e) => void handleSubmit(e)}>
              <div className="check-addr-field">
                <label className="check-addr-label" htmlFor="check-addr-street">
                  Street address
                </label>
                <input
                  id="check-addr-street"
                  type="text"
                  className="check-addr-input"
                  value={street}
                  onChange={(e) => handleStreetChange(e.target.value)}
                  onPaste={handleStreetPaste}
                  placeholder="13631 Sutter Dr"
                  autoComplete="street-address"
                  maxLength={140}
                  disabled={submitting}
                  autoFocus
                />
              </div>

              {localMatches.length > 0 && (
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

              <div className="check-addr-field">
                <span className="check-addr-label">City</span>
                <div className="check-addr-city-pills" role="group" aria-label="Orange County city">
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
                  <span className="check-addr-label">State</span>
                  <div className="check-addr-state-box" aria-label="State California">
                    CA
                  </div>
                </div>
              </div>

              {formattedAddress && (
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
                      localMatches.length > 0 ? 'check-addr-secondary' : 'check-addr-primary'
                    }
                    disabled={!canSubmitRentCast}
                  >
                    {submitting
                      ? 'Starting check…'
                      : localMatches.length > 0
                        ? 'Refresh from RentCast anyway (1 call)'
                        : 'Check on RentCast (1 call)'}
                  </button>
                ) : (
                  <button
                    type="button"
                    className={
                      localMatches.length > 0 ? 'check-addr-secondary' : 'check-addr-primary'
                    }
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
