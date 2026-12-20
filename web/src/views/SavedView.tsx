import { useMemo } from 'react';
import { useAppState } from '@/context/AppStateContext';
import { fmtShortPrice, gradeKey, gradeWord } from '@/lib/format';
import { HeartIcon } from '@/components/Icons';
import './SavedView.css';

export function SavedView() {
  const {
    listings,
    savedIds,
    toggleSave,
    setSelectedId,
    setActiveTab,
    setShowCompare,
    user,
    firebaseConfigured,
    openSignInPrompt,
    signOutUser,
  } = useAppState();

  const savedListings = useMemo(
    () => listings.filter((item) => savedIds.has(item.id)),
    [listings, savedIds],
  );

  return (
    <section className="saved-view" aria-label="Saved homes">
      <div className="saved-header">
        <div>
          <h1>Saved homes</h1>
          <p>{savedListings.length} on your shortlist</p>
        </div>

        <div className="saved-header-actions">
          {savedListings.length >= 2 && (
            <button
              type="button"
              className="saved-compare-btn"
              onClick={() => setShowCompare(true)}
            >
              Compare these {Math.min(3, savedListings.length)}
            </button>
          )}
          {firebaseConfigured && (
            user ? (
              <button
                type="button"
                className="saved-auth-btn"
                onClick={() => void signOutUser()}
              >
                Sign out
              </button>
            ) : (
              <button
                type="button"
                className="saved-auth-btn"
                onClick={openSignInPrompt}
              >
                Sign in to sync
              </button>
            )
          )}
        </div>
      </div>

      {savedListings.length === 0 ? (
        <div className="saved-empty">
          <span className="saved-empty-icon" aria-hidden="true">
            <HeartIcon size={22} />
          </span>
          <h2>No saved homes yet</h2>
          <p>Tap the heart on any home to build your shortlist and compare top picks.</p>
          <button
            type="button"
            className="saved-browse-btn"
            onClick={() => setActiveTab('list')}
          >
            Explore All homes
          </button>
        </div>
      ) : (
        <ul className="saved-list">
          {savedListings.map((item) => {
            const gKey = gradeKey(item.score);
            return (
              <li
                key={item.id}
                className="saved-item"
                onClick={() => {
                  setSelectedId(item.id);
                  setActiveTab('list');
                }}
              >
                <span className={`saved-chip grade-fill-${gKey}`}>
                  {item.score != null ? item.score : '—'}
                </span>
                <div className="saved-meta">
                  <strong className="fit">{item.address}</strong>
                  <span className="fit">
                    {gradeWord(item.score)} · {item.city} · {fmtShortPrice(item.asking)}
                  </span>
                </div>
                <button
                  type="button"
                  className="saved-remove-btn"
                  onClick={(e) => {
                    e.stopPropagation();
                    toggleSave(item.id);
                  }}
                  aria-label={`Remove ${item.address} from saved`}
                >
                  <HeartIcon size={17} filled />
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
