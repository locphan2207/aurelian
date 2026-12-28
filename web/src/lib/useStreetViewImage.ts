import { useEffect, useState } from 'react';
import type { GradeListing } from '@/types/listing';
import { buildStreetViewProxyUrl } from './listingHelpers';

export type StreetViewStatus = 'idle' | 'loading' | 'loaded' | 'no-imagery' | 'error';

export interface StreetViewState {
  status: StreetViewStatus;
  objectUrl: string | null;
  errorMessage: string | null;
}

const IDLE_STATE: StreetViewState = {
  status: 'idle',
  objectUrl: null,
  errorMessage: null,
};

/**
 * Fetches a transient Google Street View photo from the `/api/streetview` proxy
 * for the currently displayed listing only. Aborts stale fetches on listing switch
 * and revokes created object URLs on cleanup.
 *
 * Distinguishes 404 (no imagery -> silent collapse) from 429/502/503/network errors
 * (visible non-blocking alert).
 */
export function useStreetViewImage(
  listing: GradeListing | null,
  enabled = true,
  size?: string,
): StreetViewState {
  const requestUrl = enabled && listing ? buildStreetViewProxyUrl(listing, size) : null;
  const [state, setState] = useState<StreetViewState>(IDLE_STATE);

  useEffect(() => {
    if (!requestUrl) {
      setState(IDLE_STATE);
      return;
    }

    const controller = new AbortController();
    let createdObjectUrl: string | null = null;
    let active = true;

    setState({ status: 'loading', objectUrl: null, errorMessage: null });

    void (async () => {
      try {
        const res = await fetch(requestUrl, {
          method: 'GET',
          signal: controller.signal,
        });

        if (!active) return;

        if (res.status === 404) {
          setState({ status: 'no-imagery', objectUrl: null, errorMessage: null });
          return;
        }

        if (!res.ok) {
          const msg =
            res.status === 429
              ? 'Street View photo limit reached for now.'
              : 'Street View photo unavailable right now.';
          setState({ status: 'error', objectUrl: null, errorMessage: msg });
          return;
        }

        const contentType = (res.headers.get('content-type') || '').toLowerCase();
        if (!contentType.startsWith('image/')) {
          setState({
            status: 'error',
            objectUrl: null,
            errorMessage: 'Street View photo unavailable right now.',
          });
          return;
        }

        const blob = await res.blob();
        if (!active) return;

        createdObjectUrl = URL.createObjectURL(blob);
        setState({
          status: 'loaded',
          objectUrl: createdObjectUrl,
          errorMessage: null,
        });
      } catch (err) {
        if (!active) return;
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setState({
          status: 'error',
          objectUrl: null,
          errorMessage: 'Street View photo unavailable right now.',
        });
      }
    })();

    return () => {
      active = false;
      controller.abort();
      if (createdObjectUrl) {
        URL.revokeObjectURL(createdObjectUrl);
      }
    };
  }, [requestUrl]);

  return state;
}
