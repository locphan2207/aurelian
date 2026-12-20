import { useAppState } from '@/context/AppStateContext';
import { LayersIcon } from '@/components/Icons';
import './SwipeView.css';

export function SwipeView() {
  const { listings, newTodayListings, savedIds, skippedIds, loading, setActiveTab } =
    useAppState();

  const remaining = listings.filter((h) => !savedIds.has(h.id) && !skippedIds.has(h.id));

  return (
    <section className="swipe-view" aria-label="New for you">
      <div className="swipe-phone-head">
        <h1>New for you</h1>
        <span>{remaining.length} left</span>
      </div>

      <div className="swipe-stub-card">
        <span className="swipe-stub-icon" aria-hidden="true">
          <LayersIcon size={24} />
        </span>
        <h2>New for you deck</h2>
        <p>
          {loading
            ? 'Loading active OC listings...'
            : `${newTodayListings.length} new today · ${remaining.length} homes ready to review.`}
        </p>
        <button
          type="button"
          className="swipe-stub-btn"
          onClick={() => setActiveTab('list')}
        >
          Browse All homes
        </button>
      </div>
    </section>
  );
}
