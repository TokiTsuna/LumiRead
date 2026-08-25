import { useCallback, useRef, useState } from 'react';
import { useSafeTimeout } from './useSafeTimeout';

export interface UseToastResult {
  toastMessage: string | null;
  isLeaving: boolean;
  showToast(msg: string): void;
}

const TOAST_DURATION_MS = 2500;
const TOAST_LEAVE_MS = 120;

/**
 * useToast
 *
 * Manages a transient floating toast message. `showToast` replaces the
 * current message and schedules it to auto-dismiss after 2500ms, then plays a
 * 120ms leave phase (isLeaving=true) before the message is cleared, so the
 * toast can fade out instead of vanishing instantly. Any previous timers are
 * cleared first so rapid `showToast` calls do not accumulate timers or dismiss
 * a newer message early.
 */
export function useToast(): UseToastResult {
  const { safeSetTimeout } = useSafeTimeout();
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [isLeaving, setIsLeaving] = useState(false);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const leaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = useCallback(
    (msg: string) => {
      setToastMessage(msg);
      setIsLeaving(false);

      if (toastTimerRef.current !== null) {
        clearTimeout(toastTimerRef.current);
        toastTimerRef.current = null;
      }
      if (leaveTimerRef.current !== null) {
        clearTimeout(leaveTimerRef.current);
        leaveTimerRef.current = null;
      }

      toastTimerRef.current = safeSetTimeout(() => {
        toastTimerRef.current = null;
        setIsLeaving(true);
        leaveTimerRef.current = safeSetTimeout(() => {
          leaveTimerRef.current = null;
          setToastMessage(null);
          setIsLeaving(false);
        }, TOAST_LEAVE_MS);
      }, TOAST_DURATION_MS);
    },
    [safeSetTimeout],
  );

  return { toastMessage, isLeaving, showToast };
}
