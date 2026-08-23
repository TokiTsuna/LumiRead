import { useCallback, useEffect, useRef } from 'react';

export interface UseSafeTimeoutResult {
  safeSetTimeout(fn: () => void, ms: number): ReturnType<typeof setTimeout>;
}

/**
 * useSafeTimeout
 *
 * Provides a `safeSetTimeout` callback that tracks every pending timeout and
 * automatically clears them all when the consuming component unmounts.
 * Timers that fire normally are removed from the tracking set.
 */
export function useSafeTimeout(): UseSafeTimeoutResult {
  const timersRef = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());

  const safeSetTimeout = useCallback((fn: () => void, ms: number) => {
    const id = setTimeout(() => {
      timersRef.current.delete(id);
      fn();
    }, ms);
    timersRef.current.add(id);
    return id;
  }, []);

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      timers.forEach(clearTimeout);
      timers.clear();
    };
  }, []);

  return { safeSetTimeout };
}
