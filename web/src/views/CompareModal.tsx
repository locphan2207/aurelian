import { useMemo } from 'react';
import { useAppState } from '@/context/AppStateContext';
import { fmtFullPrice, gradeWord } from '@/lib/format';
import { CloseIcon } from '@/components/Icons';
import './CompareModal.css';

export function CompareModal() {
  const { listings, compareIds, savedIds, showCompare, setShowCompare, clearCompare } =
    useAppState();

  const items = useMemo(() => {
    const ids = compareIds.length > 0 ? compareIds : [...savedIds].slice(0, 3);
    const byId = new Map(listings.map((item) => [item.id, item]));
    return ids
      .map((id) => byId.get(id))
      .filter((item): item is NonNullable<typeof item> => Boolean(item));
  }, [compareIds, listings, savedIds]);

  if (!showCompare) return null;

  return (
    <div
      className="compare-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="compare-modal-title"
      onClick={() => setShowCompare(false)}
    >
      <div className="compare-dialog" onClick={(e) => e.stopPropagation()}>
        <div className="compare-head">
          <h2 id="compare-modal-title">Compare homes</h2>
          <div className="compare-head-actions">
            {compareIds.length > 0 && (
              <button type="button" className="compare-clear" onClick={clearCompare}>
                Clear selection
              </button>
            )}
            <button
              type="button"
              className="compare-close"
              onClick={() => setShowCompare(false)}
              aria-label="Close compare view"
            >
              <CloseIcon size={18} />
            </button>
          </div>
        </div>

        {items.length === 0 ? (
          <p className="compare-empty">
            Save or pick 2 to 3 homes to compare their price, lot, and checks side by side.
          </p>
        ) : (
          <div className="compare-grid">
            {items.map((item) => (
              <div key={item.id} className="compare-col">
                <strong className="compare-score">
                  {item.score != null ? `${item.score} ${gradeWord(item.score)}` : 'No score'}
                </strong>
                <h3 className="fit">{item.address}</h3>
                <p className="compare-city">{item.city}</p>
                <p className="compare-price">{fmtFullPrice(item.asking)}</p>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
