import type { ReactNode } from 'react';
import { useAppState } from '@/context/AppStateContext';
import type { TabId } from '@/types/listing';
import {
  AlertTriangleIcon,
  CheckIcon,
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
import { SignInModal } from '@/components/SignInModal';
import { CheckAddressModal } from '@/components/CheckAddressModal';
import { HowGradingWorksModal } from '@/components/HowGradingWorksModal';
import './Shell.css';

interface ShellProps {
  children: ReactNode;
}

const DESKTOP_TABS: ReadonlyArray<{ id: TabId; label: string }> = [
  { id: 'swipe', label: 'New for you' },
  { id: 'list', label: 'All homes' },
  { id: 'map', label: 'Map' },
];

export function Shell({ children }: ShellProps) {
  const {
    activeTab,
    setActiveTab,
    savedIds,
    user,
    authLoading,
    firebaseConfigured,
    openSignInPrompt,
    openCheckAddress,
    openHowScoring,
    activeAddressCheck,
    signOutUser,
  } = useAppState();

  const savedCount = savedIds.size;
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

  return (
    <div className="shell" data-tab={activeTab}>
      <header className="shell-header">
        <div className="shell-brand-slot">
          <button
            type="button"
            className="shell-logo"
            onClick={() => setActiveTab('list')}
            aria-label="Aurelian home"
          >
            <span className="shell-logo-mark" aria-hidden="true">
              A
            </span>
            <span>Aurelian</span>
          </button>
        </div>

        <nav className="shell-tabs" aria-label="Primary views">
          {DESKTOP_TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              className={`shell-tab${activeTab === tab.id ? ' is-active' : ''}`}
              aria-current={activeTab === tab.id ? 'page' : undefined}
              onClick={() => setActiveTab(tab.id)}
            >
              {tab.label}
            </button>
          ))}
        </nav>

        <div className="shell-actions">
          <button
            type="button"
            className="shell-guide-btn"
            onClick={openHowScoring}
          >
            <InfoIcon size={15} />
            <span>How scores work</span>
          </button>

          {firebaseConfigured && (
            <button
              type="button"
              className={`shell-check-btn${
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
                <LoaderIcon size={15} className="shell-check-spin" />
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

          <button
            type="button"
            className={`shell-saved-btn${activeTab === 'saved' ? ' is-active' : ''}`}
            aria-current={activeTab === 'saved' ? 'page' : undefined}
            onClick={() => setActiveTab(activeTab === 'saved' ? 'list' : 'saved')}
          >
            <HeartIcon size={15} filled={activeTab === 'saved' || savedCount > 0} />
            <span>Saved {savedCount}</span>
          </button>

          {firebaseConfigured && !authLoading && (
            user ? (
              <div className="shell-user-chip">
                {user.photoURL ? (
                  <img
                    className="shell-user-avatar"
                    src={user.photoURL}
                    alt=""
                    referrerPolicy="no-referrer"
                  />
                ) : (
                  <span className="shell-user-initial" aria-hidden="true">
                    {firstName.slice(0, 1).toUpperCase()}
                  </span>
                )}
                <span className="shell-user-name fit">{firstName}</span>
                <button
                  type="button"
                  className="shell-signout-btn"
                  onClick={() => void signOutUser()}
                  aria-label="Sign out"
                  title="Sign out"
                >
                  <LogOutIcon size={16} />
                </button>
              </div>
            ) : (
              <button
                type="button"
                className="shell-signin-btn"
                onClick={openSignInPrompt}
              >
                <UserIcon size={16} />
                <span>Sign in</span>
              </button>
            )
          )}
        </div>
      </header>

      <main className="shell-main">{children}</main>

      <nav className="shell-tabbar" aria-label="Mobile views">
        <button
          type="button"
          className={`shell-tabbar-btn${activeTab === 'swipe' ? ' is-active' : ''}`}
          aria-current={activeTab === 'swipe' ? 'page' : undefined}
          onClick={() => setActiveTab('swipe')}
        >
          <LayersIcon size={20} />
          <span>New</span>
        </button>

        <button
          type="button"
          className={`shell-tabbar-btn${activeTab === 'list' ? ' is-active' : ''}`}
          aria-current={activeTab === 'list' ? 'page' : undefined}
          onClick={() => setActiveTab('list')}
        >
          <HomeIcon size={20} />
          <span>All</span>
        </button>

        <button
          type="button"
          className={`shell-tabbar-btn${activeTab === 'map' ? ' is-active' : ''}`}
          aria-current={activeTab === 'map' ? 'page' : undefined}
          onClick={() => setActiveTab('map')}
        >
          <MapIcon size={20} />
          <span>Map</span>
        </button>

        <button
          type="button"
          className={`shell-tabbar-btn${activeTab === 'saved' ? ' is-active' : ''}`}
          aria-current={activeTab === 'saved' ? 'page' : undefined}
          onClick={() => setActiveTab('saved')}
        >
          <HeartIcon size={20} filled={activeTab === 'saved'} />
          <span>Saved</span>
          {savedCount > 0 && (
            <span className="shell-tabbar-badge" aria-label={`${savedCount} saved`}>
              {savedCount}
            </span>
          )}
        </button>
      </nav>

      <SignInModal />
      <CheckAddressModal />
      <HowGradingWorksModal />
    </div>
  );
}
