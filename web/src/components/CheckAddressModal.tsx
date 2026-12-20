import { useState, type FormEvent } from 'react';
import { useAppState } from '@/context/AppStateContext';
import { CloseIcon, SearchIcon } from '@/components/Icons';
import './CheckAddressModal.css';

interface CheckAddressModalProps {
  open: boolean;
  onClose: () => void;
}

export function CheckAddressModal({ open, onClose }: CheckAddressModalProps) {
  const { user } = useAppState();
  const [address, setAddress] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  if (!open || !user) return null;

  const handleClose = () => {
    if (submitting) return;
    setError(null);
    setSuccess(null);
    onClose();
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = address.trim();
    if (trimmed.length < 5) {
      setError('Enter a full street address, city, and ZIP (for example, 13631 Sutter Dr, Westminster, CA 92683).');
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

  return (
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
          >
            <CloseIcon size={18} />
          </button>
        </div>

        <h2 id="check-addr-title" className="check-addr-title">
          Check one address
        </h2>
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
      </div>
    </div>
  );
}
