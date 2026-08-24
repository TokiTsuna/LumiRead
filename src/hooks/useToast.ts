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
 * current message and schedules it to auto-dismiss after 2500ms. Any previous
 * dismissal timer is cleared first so rapid `showToast` calls do not
 * accumulate timers or dismiss a newer message early.
 */
export function useToast(): UseToastResult {
  const { safeSetTimeout } = useSafeTimeout();
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = useCallback(
    (msg: string) => {
      setToastMessage(msg);

      if (toastTimerRef.current !== null) {
        clearTimeout(toastTimerRef.current);
      }

      toastTimerRef.current = safeSetTimeout(() => {
        toastTimerRef.current = null;
        setToastMessage(null);
      }, TOAST_DURATION_MS);
    },
    [safeSetTimeout],
  );

  return { toastMessage, showToast };
}
