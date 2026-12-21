import { useMemo, useState } from 'react';
import { useAppState } from '@/context/AppStateContext';
import type { GradeListing } from '@/types/listing';
import {
  computeFreeYard,
  fmtFullPrice,
  fmtShortPrice,
  gradeKey,
  gradeWord,
  listingSourceLabel,
  PRICE_FLAG_COPY,
  resolvePriceFlag,
  vsEstimatePct,
} from '@/lib/format';
import {
  AlertTriangleIcon,
  CheckIcon,
  ChevronDownIcon,
  CompareIcon,
  ExternalLinkIcon,
  HeartIcon,
  HomeIcon,
  InfoIcon,
  LayersIcon,
  LoaderIcon,
  LogOutIcon,
  MapIcon,
  SearchIcon,
  UserIcon,
} from '@/components/Icons';
import { formatCardFacts } from '@/components/swipe/listingHelpers';
import './SavedView.css';

export function SavedView() {
  const {
    listings,
    savedIds,
    skippedIds,
    toggleSave,
    unskipListing,
    setSelectedId,
    setActiveTab,
    compareIds,
    toggleCompare,
    clearCompare,
    setShowCompare,
    user,
    authLoading,
    firebaseConfigured,
    openSignInPrompt,
    openCheckAddress,
    activeAddressCheck,
    signOutUser,
  } = useAppState();

  const [skippedOpen, setSkippedOpen] = useState(false);
  const firstName = user?.displayName?.split(' ')[0] ?? user?.email?.split('@')[0] ?? 'Account';

  const checkStatus = activeAddressCheck?.status ?? null;
  const isChecking = checkStatus === 'starting' || checkStatus === 'running';
  const isCheckReady = checkStatus === 'ok';
  const isCheckProblem = checkStatus === 'not_found' || checkStatus === 'error';
  const checkBtnLabel = isChecking
    ? 'Checking…'
    : isCheckReady
      ? 'Check ready'
      : isCheckProblem
        ? 'Check failed'
        : 'Check address';

  const savedListings = useMemo(() => {
    const byId = new Map(listings.map((item) => [item.id, item]));
    return [...savedIds]
      .reverse()
      .map((id) => byId.get(id))
      .filter((item): item is GradeListing => Boolean(item));
  }, [listings, savedIds]);

  const skippedListings = useMemo(() => {
    const byId = new Map(listings.map((item) => [item.id, item]));
    return [...skippedIds]
      .reverse()
      .map((id) => byId.get(id))
      .filter((item): item is GradeListing => Boolean(item));
  }, [listings, skippedIds]);

  const selectedSavedCompareCount = useMemo(
    () => compareIds.filter((id) => savedIds.has(id)).length,
    [compareIds, savedIds],
  );

  const handleOpenCompare = () => {
    if (compareIds.length >= 2) {
      setShowCompare(true);
      return;
    }
    const targetIds = savedListings.slice(0, 3).map((item) => item.id);
    for (const id of compareIds) {
      if (!targetIds.includes(id)) {
        toggleCompare(id);
      }
    }
    for (const id of targetIds) {
      if (!compareIds.includes(id)) {
        toggleCompare(id);
      }
    }
    setShowCompare(true);
  };

  const handleRestoreAllSkipped = () => {
    for (const item of skippedListings) {
      unskipListing(item.id);
    }
    setSkippedOpen(false);
  };

  const compareLabelCount =
    selectedSavedCompareCount >= 2
      ? selectedSavedCompareCount
      : Math.min(3, savedListings.length);

  return (
    <section className="saved-view" aria-label="Saved homes">
      <div className="saved-header">
        <div className="saved-title-group">
          <h1>Saved homes</h1>
          <p>
            {savedListings.length === 1
              ? '1 home on your shortlist'
              : `${savedListings.length} homes on your shortlist`}
          </p>
        </div>

        <div className="saved-header-actions">
          {compareIds.length > 0 && (
            <button type="button" className="saved-outline-btn" onClick={clearCompare}>
              Clear compare ({compareIds.length})
            </button>
          )}

          {savedListings.length >= 2 && (
            <button
              type="button"
              className="saved-compare-btn"
              onClick={handleOpenCompare}
            >
              <CompareIcon size={16} />
              <span>Compare these {compareLabelCount}</span>
            </button>
          )}

          {firebaseConfigured && (
            <button
              type="button"
              className={`saved-check-mobile-btn${
                isChecking
                  ? ' is-checking'
                  : isCheckReady
                    ? ' is-ready'
                    : isCheckProblem
                      ? ' is-problem'
                      : ''
              }`}
              onClick={openCheckAddress}
            >
              {isChecking ? (
                <LoaderIcon size={15} className="saved-check-spin" />
              ) : isCheckReady ? (
                <CheckIcon size={15} />
              ) : isCheckProblem ? (
                <AlertTriangleIcon size={15} />
              ) : (
                <SearchIcon size={15} />
              )}
              <span>{checkBtnLabel}</span>
            </button>
          )}

          {firebaseConfigured && !authLoading && (
            user ? (
              <div className="saved-user-mobile-chip">
                {user.photoURL ? (
                  <img
                    className="saved-user-mobile-avatar"
                    src={user.photoURL}
                    alt=""
                    referrerPolicy="no-referrer"
                  />
                ) : (
                  <span className="saved-user-mobile-initial" aria-hidden="true">
                    {firstName.slice(0, 1).toUpperCase()}
                  </span>
                )}
                <span className="saved-user-mobile-name fit">{firstName}</span>
                <button
                  type="button"
                  className="saved-signout-mobile-btn"
                  onClick={() => void signOutUser()}
                  aria-label="Sign out"
                  title="Sign out"
                >
                  <LogOutIcon size={16} />
                  <span>Sign out</span>
                </button>
              </div>
            ) : (
              <button
                type="button"
                className="saved-auth-mobile-btn"
                onClick={openSignInPrompt}
              >
                <UserIcon size={16} />
                <span>Sign in</span>
              </button>
            )
          )}
        </div>
      </div>

      {firebaseConfigured && !authLoading && !user && savedListings.length > 0 && (
        <div className="saved-sync-banner" role="status">
          <div className="saved-sync-copy">
            <strong>Saved on this device</strong>
            <span>Sign in with Google to sync your saved and skipped homes across devices.</span>
          </div>
          <button
            type="button"
            className="saved-sync-btn"
            onClick={openSignInPrompt}
          >
            <UserIcon size={16} />
            <span>Sign in with Google</span>
          </button>
        </div>
      )}

      {savedListings.length === 0 ? (
        <div className="saved-empty">
          <span className="saved-empty-icon" aria-hidden="true">
            <HeartIcon size={22} />
          </span>
          <h2>No saved homes yet</h2>
          <p>
            Swipe right in New for you or tap the heart on any home to build your shortlist and
            compare top picks side by side.
          </p>
          <div className="saved-empty-actions">
            <button
              type="button"
              className="saved-primary-btn"
              onClick={() => setActiveTab('swipe')}
            >
              <LayersIcon size={17} />
              <span>Swipe New for you</span>
            </button>
            <button
              type="button"
              className="saved-outline-btn"
              onClick={() => setActiveTab('list')}
            >
              <HomeIcon size={17} />
              <span>Browse All homes</span>
            </button>
          </div>
        </div>
      ) : (
        <ul className="saved-list">
          {savedListings.map((item) => {
            const gKey = gradeKey(item.score);
            const vs = vsEstimatePct(item.asking, item.estimate);
            const priceFlag = resolvePriceFlag(item);
            const freeYard = computeFreeYard(item);
            const isComparing = compareIds.includes(item.id);

            return (
              <li
                key={item.id}
                className={`saved-card${isComparing ? ' is-comparing' : ''}`}
              >
                <div className="saved-card-top">
                  <div className="saved-grade-group">
                    <span className={`saved-chip grade-fill-${gKey}`}>
                      {item.score != null ? item.score : '—'}
                    </span>
                    <span className="saved-grade-word">{gradeWord(item.score)}</span>
                  </div>

                  <div className="saved-info">
                    <button
                      type="button"
                      className="saved-address-btn"
                      onClick={() => {
                        setSelectedId(item.id);
                        setActiveTab('list');
                      }}
                    >
                      <strong className="fit">{item.address}</strong>
                      <span className="fit">
                        <em className="saved-grade-inline">{gradeWord(item.score)} · </em>
                        {formatCardFacts(item)}
                      </span>
                    </button>
                  </div>

                  <div className="saved-pricing">
                    <strong className="saved-price-full">{fmtFullPrice(item.asking)}</strong>
                    <strong className="saved-price-short">{fmtShortPrice(item.asking)}</strong>
                    {vs && priceFlag === 'too_cheap' ? (
                      <span className="saved-vs is-problem" title={PRICE_FLAG_COPY.too_cheap.heading}>
                        <AlertTriangleIcon size={13} />
                        <span>{vs.pct}% under</span>
                      </span>
                    ) : vs && priceFlag === 'low' ? (
                      <span className="saved-vs is-caution" title={PRICE_FLAG_COPY.low.heading}>
                        <InfoIcon size={13} />
                        <span>{vs.label}</span>
                      </span>
                    ) : vs && vs.direction === 'under' ? (
                      <span className="saved-vs is-under">{vs.label}</span>
                    ) : vs && vs.direction === 'over' ? (
                      <span className="saved-vs is-problem">{vs.label}</span>
                    ) : vs ? (
                      <span className="saved-vs is-neutral">At estimate</span>
                    ) : null}
                  </div>

                  <div className="saved-yard">
                    <span className="saved-yard-label">Free yard</span>
                    <strong>
                      {freeYard != null
                        ? `${Math.max(0, freeYard).toLocaleString('en-US')} sq ft`
                        : '—'}
                    </strong>
                  </div>

                  <button
                    type="button"
                    className="saved-remove-btn"
                    onClick={() => toggleSave(item.id)}
                    aria-label={`Remove ${item.address} from saved`}
                    title="Remove from saved"
                  >
                    <HeartIcon size={17} filled />
                  </button>
                </div>

                <div className="saved-card-actions">
                  <button
                    type="button"
                    className={`saved-action-chip${isComparing ? ' is-selected' : ''}`}
                    aria-pressed={isComparing}
                    onClick={() => toggleCompare(item.id)}
                  >
                    <CompareIcon size={15} />
                    <span>{isComparing ? 'Selected to compare' : 'Compare'}</span>
                  </button>

                  <button
                    type="button"
                    className="saved-action-chip"
                    onClick={() => {
                      setSelectedId(item.id);
                      setActiveTab('list');
                    }}
                  >
                    <HomeIcon size={15} />
                    <span>Inspect</span>
                  </button>

                  <button
                    type="button"
                    className="saved-action-chip"
                    onClick={() => {
                      setSelectedId(item.id);
                      setActiveTab('map');
                    }}
                  >
                    <MapIcon size={15} />
                    <span>View on map</span>
                  </button>

                  {item.url && (
                    <a
                      className="saved-action-chip"
                      href={item.url}
                      target="_blank"
                      rel="noreferrer"
                    >
                      <span>{listingSourceLabel(item.url)}</span>
                      <ExternalLinkIcon size={14} />
                    </a>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {skippedListings.length > 0 && (
        <section className="saved-skipped" aria-label="Skipped homes">
          <div className="saved-skipped-bar">
            <button
              type="button"
              className="saved-skipped-toggle"
              aria-expanded={skippedOpen}
              onClick={() => setSkippedOpen((prev) => !prev)}
            >
              <span>Skipped ({skippedListings.length})</span>
              <span className={`saved-chevron${skippedOpen ? ' is-open' : ''}`}>
                <ChevronDownIcon size={16} />
              </span>
            </button>

            {skippedOpen && (
              <button
                type="button"
                className="saved-restore-all-btn"
                onClick={handleRestoreAllSkipped}
              >
                Restore all
              </button>
            )}
          </div>

          {skippedOpen && (
            <ul className="saved-skipped-list">
              {skippedListings.map((item) => {
                const gKey = gradeKey(item.score);
                return (
                  <li key={item.id} className="saved-skipped-item">
                    <span className={`saved-chip grade-fill-${gKey}`}>
                      {item.score != null ? item.score : '—'}
                    </span>
                    <div className="saved-skipped-meta">
                      <strong className="fit">{item.address}</strong>
                      <span className="fit">
                        {gradeWord(item.score)} · {item.city} · {fmtShortPrice(item.asking)}
                      </span>
                    </div>
                    <div className="saved-skipped-actions">
                      <button
                        type="button"
                        className="saved-outline-small"
                        onClick={() => unskipListing(item.id)}
                      >
                        Restore
                      </button>
                      <button
                        type="button"
                        className="saved-heart-small"
                        onClick={() => toggleSave(item.id)}
                        aria-label={`Save ${item.address}`}
                        title="Save home"
                      >
                        <HeartIcon size={17} />
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}
    </section>
  );
}
