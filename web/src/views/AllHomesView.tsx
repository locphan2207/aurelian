import { useMemo } from 'react';
import { useAppState } from '@/context/AppStateContext';
import { fmtShortPrice, gradeKey, gradeWord, vsEstimatePct } from '@/lib/format';
import { DetailPanel } from '@/components/DetailPanel';
import { AlertTriangleIcon, HeartIcon } from '@/components/Icons';
import './AllHomesView.css';

export function AllHomesView() {
  const {
    filteredListings,
    listings,
    loading,
    error,
    firebaseConfigured,
    selectedId,
    setSelectedId,
    savedIds,
    toggleSave,
    newTodayListings,
    setActiveTab,
  } = useAppState();

  const selectedListing = useMemo(
    () => filteredListings.find((item) => item.id === selectedId) ?? filteredListings[0] ?? null,
    [filteredListings, selectedId],
  );

  return (
    <section className="all-homes" aria-label="All homes">
      <div className="all-homes-left">
        <div className="all-homes-phone-head">
          <h1>All homes</h1>
          <span>{listings.length} active</span>
        </div>

        <div className="all-homes-toolbar">
          <span className="all-homes-count">
            {loading
              ? 'Loading OC listings...'
              : `${filteredListings.length} of ${listings.length} active homes`}
          </span>

          {newTodayListings.length > 0 && (
            <button
              type="button"
              className="all-homes-new-pill"
              onClick={() => setActiveTab('swipe')}
            >
              <span>{newTodayListings.length} new today · </span>
              <strong>swipe them</strong>
            </button>
          )}
        </div>

        <div className="all-homes-frame">
          {!firebaseConfigured ? (
            <div className="all-homes-state">
              <p className="all-homes-state-title">Waiting for Firebase config</p>
              <p className="all-homes-state-copy">
                Add firebase-applet-config.json at the repository root (or VITE_FIREBASE_* env
                vars) to load live graded OC listings from Firestore.
              </p>
            </div>
          ) : loading ? (
            <div className="all-homes-state">
              <p className="all-homes-state-title">Loading graded homes...</p>
              <p className="all-homes-state-copy">
                Fetching active listings in oc-west from Firestore.
              </p>
            </div>
          ) : error ? (
            <div className="all-homes-state all-homes-state-error" role="alert">
              <AlertTriangleIcon size={18} />
              <div>
                <p className="all-homes-state-title">Could not load listings</p>
                <p className="all-homes-state-copy">{error}</p>
              </div>
            </div>
          ) : filteredListings.length === 0 ? (
            <div className="all-homes-state">
              <p className="all-homes-state-title">No homes found</p>
              <p className="all-homes-state-copy">
                No active graded listings matched the current view.
              </p>
            </div>
          ) : (
            <ul className="all-homes-list">
              {filteredListings.map((item) => {
                const gKey = gradeKey(item.score);
                const vs = vsEstimatePct(item.asking, item.estimate);
                const saved = savedIds.has(item.id);
                const isSelected = selectedListing?.id === item.id;

                return (
                  <li
                    key={item.id}
                    className={`all-homes-row${isSelected ? ' is-selected' : ''}`}
                    onClick={() => setSelectedId(item.id)}
                  >
                    <span className="all-homes-grade">
                      <span className={`all-homes-chip grade-fill-${gKey}`}>
                        {item.score != null ? item.score : '—'}
                      </span>
                      <span className="all-homes-grade-word">{gradeWord(item.score)}</span>
                    </span>

                    <div className="all-homes-addr">
                      <strong className="fit">{item.address}</strong>
                      <span className="fit">{item.city}</span>
                    </div>

                    <span className="all-homes-price">{fmtShortPrice(item.asking)}</span>

                    <span className="all-homes-vs-slot">
                      {vs ? (
                        <span
                          className={`all-homes-vs ${
                            item.too_cheap || vs.direction === 'over'
                              ? 'is-problem'
                              : 'is-under'
                          }`}
                        >
                          {item.too_cheap && <AlertTriangleIcon size={13} />}
                          <span>{vs.label}</span>
                        </span>
                      ) : (
                        <span className="all-homes-muted">No estimate</span>
                      )}
                    </span>

                    <button
                      type="button"
                      className={`all-homes-heart${saved ? ' is-saved' : ''}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleSave(item.id);
                      }}
                      aria-label={saved ? `Unsave ${item.address}` : `Save ${item.address}`}
                      aria-pressed={saved}
                    >
                      <HeartIcon size={17} filled={saved} />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>

      <div className="all-homes-detail-slot">
        <DetailPanel listing={selectedListing} />
      </div>
    </section>
  );
}
