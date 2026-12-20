import { AppStateProvider, useAppState } from '@/context/AppStateContext';
import { Shell } from '@/components/Shell';
import { AllHomesView } from '@/views/AllHomesView';
import { SwipeView } from '@/views/SwipeView';
import { MapView } from '@/views/MapView';
import { SavedView } from '@/views/SavedView';
import { CompareModal } from '@/views/CompareModal';

function ActiveView() {
  const { activeTab } = useAppState();

  switch (activeTab) {
    case 'swipe':
      return <SwipeView />;
    case 'map':
      return <MapView />;
    case 'saved':
      return <SavedView />;
    case 'list':
    default:
      return <AllHomesView />;
  }
}

export function App() {
  return (
    <AppStateProvider>
      <Shell>
        <ActiveView />
      </Shell>
      <CompareModal />
    </AppStateProvider>
  );
}

export default App;
