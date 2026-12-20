import { useMemo } from 'react';
import { useAppState } from '@/context/AppStateContext';
import { DetailPanel } from '@/components/DetailPanel';
import { MapIcon } from '@/components/Icons';
import './MapView.css';

export function MapView() {
  const { filteredListings, loading, selectedId, setActiveTab } = useAppState();

  const selectedListing = useMemo(
    () => filteredListings.find((item) => item.id === selectedId) ?? filteredListings[0] ?? null,
    [filteredListings, selectedId],
  );

  const mappableCount = useMemo(
    () => filteredListings.filter((item) => item.lat != null && item.lon != null).length,
    [filteredListings],
  );

  return (
    <section className="map-view" aria-label="Map view">
      <div className="map-stage">
        <div className="map-frame">
          <div className="map-stub-body">
            <span className="map-stub-icon" aria-hidden="true">
              <MapIcon size={24} />
            </span>
            <h1>Map view</h1>
            <p>
              {loading
                ? 'Loading active OC listings...'
                : `${mappableCount} homes ready to plot with road and flood layers.`}
            </p>
            <button
              type="button"
              className="map-stub-btn"
              onClick={() => setActiveTab('list')}
            >
              Show as list
            </button>
          </div>
        </div>
      </div>

      <div className="map-detail-slot">
        <DetailPanel listing={selectedListing} />
      </div>
    </section>
  );
}
