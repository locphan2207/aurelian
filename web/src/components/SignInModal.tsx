import { useState } from 'react';
import { useAppState } from '@/context/AppStateContext';
import { CloseIcon, HeartIcon } from '@/components/Icons';
import './SignInModal.css';

export function SignInModal() {
  const { signInPromptOpen, dismissSignInPrompt, signInWithGoogle, authError } =
    useAppState();
  const [submitting, setSubmitting] = useState(false);

  if (!signInPromptOpen) return null;

  const handleSignIn = async () => {
    setSubmitting(true);
    try {
      await signInWithGoogle();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="signin-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="signin-modal-title"
      onClick={dismissSignInPrompt}
    >
      <div className="signin-dialog" onClick={(e) => e.stopPropagation()}>
        <div className="signin-header">
          <span className="signin-badge" aria-hidden="true">
            <HeartIcon size={18} filled />
          </span>
          <button
            type="button"
            className="signin-close"
            onClick={dismissSignInPrompt}
            aria-label="Close sign-in prompt"
          >
            <CloseIcon size={18} />
          </button>
        </div>

        <h2 id="signin-modal-title" className="signin-title">
          Keep your shortlist in sync
        </h2>
        <p className="signin-copy">
          Sign in with Google to keep your saved and skipped homes across your phone and laptop.
          Your current picks will be copied over automatically.
        </p>

        {authError && (
          <p className="signin-error" role="alert">
            {authError}
          </p>
        )}

        <div className="signin-actions">
          <button
            type="button"
            className="signin-primary"
            onClick={() => void handleSignIn()}
            disabled={submitting}
          >
            {submitting ? 'Signing in...' : 'Sign in with Google'}
          </button>
          <button
            type="button"
            className="signin-secondary"
            onClick={dismissSignInPrompt}
          >
            Not now, keep on this device
          </button>
        </div>
      </div>
    </div>
  );
}
