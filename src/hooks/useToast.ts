import { useCallback, useRef, useState } from 'react';
import { useSafeTimeout } from './useSafeTimeout';

export interface UseToastResult {
  toastMessage: string | null;
  showToast(msg: string): void;
}

const TOAST_DURATION_MS = 2500;

/**
 * useToast
 *
 * Manages a transient floating toast message. `showToast` replaces the
 * current message and schedules it to auto-dismiss after 2500ms. If a newer
 * toast is shown before an older timer fires, the older timer is ignored so
 * it cannot dismiss the newer message early.
 */
export function useToast(): UseToastResult {
  const { safeSetTimeout } = useSafeTimeout();
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const toastVersionRef = useRef(0);

  const showToast = useCallback((msg: string) => {
    const version = ++toastVersionRef.current;
    setToastMessage(msg);
    safeSetTimeout(() => {
      if (toastVersionRef.current === version) {
        setToastMessage(null);
      }
    }, TOAST_DURATION_MS);
  }, [safeSetTimeout]);

  return { toastMessage, showToast };
}
