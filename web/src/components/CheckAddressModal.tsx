import { useEffect, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { useAppState } from '@/context/AppStateContext';
import { CloseIcon, SearchIcon, UserIcon } from '@/components/Icons';
import './CheckAddressModal.css';

export function CheckAddressModal() {
  const {
    checkAddressOpen,
    closeCheckAddress,
    user,
    authError,
    signInWithGoogle,
  } = useAppState();
  const [address, setAddress] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const busy = submitting || signingIn;

  useEffect(() => {
    if (!checkAddressOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) {
        setError(null);
        setSuccess(null);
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
    setSuccess(null);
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

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!user) return;

    const trimmed = address.trim();
    if (trimmed.length < 5) {
      setError(
        'Enter a full street address, city, and ZIP (for example, 13631 Sutter Dr, Westminster, CA 92683).',
      );
      return;
    }

    setSubmitting(true);
    setError(null);
    setSuccess(null);

    try {
      const idToken = await user.getIdToken();
      const res = await fetch('/api/refresh', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({ address: trimmed }),
      });

      const payload = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
      };

      if (!res.ok) {
        setError(payload.error || 'Could not start the address check right now.');
        return;
      }

      setSuccess(
        'Checking address — takes ~1 min, uses 1 RentCast call. Reload in a minute to see the grade.',
      );
      setAddress('');
    } catch {
      setError('Could not reach the refresh service. Try again in a moment.');
    } finally {
      setSubmitting(false);
    }
  };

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
          <span className="check-addr-badge" aria-hidden="true">
            <SearchIcon size={18} />
          </span>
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

        {!user ? (
          <>
            <p className="check-addr-copy">
              Enter any Orange County address to fetch its latest listing and grade it against
              nearby sales. Takes about 1 minute and uses 1 RentCast call. Sign in with Google
              first to use this.
            </p>

            {authError && (
              <p className="check-addr-error" role="alert">
                {authError}
              </p>
            )}

            <div className="check-addr-actions">
              <button
                type="button"
                className="check-addr-primary"
                onClick={() => void handleSignIn()}
                disabled={signingIn}
              >
                <UserIcon size={17} />
                <span>{signingIn ? 'Signing in...' : 'Sign in with Google'}</span>
              </button>
              <button
                type="button"
                className="check-addr-secondary"
                onClick={handleClose}
                disabled={signingIn}
              >
                Close
              </button>
            </div>
          </>
        ) : (
          <>
            <p className="check-addr-copy">
              Pull fresh listing details for a house in Orange County and grade it against nearby
              sales. Takes about 1 minute and uses 1 RentCast call.
            </p>

            <form className="check-addr-form" onSubmit={(e) => void handleSubmit(e)}>
              <label className="check-addr-label" htmlFor="check-addr-input">
                Street address, city, state, ZIP
              </label>
              <input
                id="check-addr-input"
                type="text"
                className="check-addr-input"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="13631 Sutter Dr, Westminster, CA 92683"
                autoComplete="street-address"
                maxLength={200}
                disabled={submitting}
                autoFocus
              />

              {error && (
                <p className="check-addr-error" role="alert">
                  {error}
                </p>
              )}

              {success && (
                <p className="check-addr-success" role="status">
                  {success}
                </p>
              )}

              <div className="check-addr-actions">
                <button
                  type="submit"
                  className="check-addr-primary"
                  disabled={submitting || address.trim().length < 5}
                >
                  {submitting ? 'Starting check...' : 'Check address'}
                </button>
                <button
                  type="button"
                  className="check-addr-secondary"
                  onClick={handleClose}
                  disabled={submitting}
                >
                  Close
                </button>
              </div>
            </form>
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}
