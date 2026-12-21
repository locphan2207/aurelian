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
 * Fetches a transient Google Street View photo from the server proxy for the active
 * top card only. Distinguishes 404 (no imagery -> silent fallback to street mini-map)
 * from 503/502/429/network errors (fallback + non-blocking alert).
 */
export function useStreetViewImage(
  listing: GradeListing | null,
  enabled: boolean,
): StreetViewState {
  const requestUrl = enabled && listing ? buildStreetViewProxyUrl(listing) : null;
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
              ? 'Photo limit reached · map shown'
              : 'Photos unavailable · map shown';
          setState({ status: 'error', objectUrl: null, errorMessage: msg });
          return;
        }

        const contentType = (res.headers.get('content-type') || '').toLowerCase();
        if (!contentType.startsWith('image/')) {
          setState({
            status: 'error',
            objectUrl: null,
            errorMessage: 'Photos unavailable · map shown',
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
          errorMessage: 'Photos unavailable · map shown',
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
