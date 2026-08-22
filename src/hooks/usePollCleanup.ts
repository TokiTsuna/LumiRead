import { useRef, useEffect, useCallback } from 'react';

/**
 * usePollCleanup
 *
 * Encapsulates polling / scroll retry cancellation handle lifecycle:
 * - Stores current active cancel function
 * - Provides `setHandle` to register a new cancellation handle (auto-cancels any previous in-flight handle)
 * - Provides `cancel` to explicitly cancel and nullify the handle
 * - Automatically executes cleanup on component unmount
 */
export function usePollCleanup() {
  const cancelRef = useRef<(() => void) | null>(null);

  const cancel = useCallback(() => {
    if (cancelRef.current) {
      cancelRef.current();
      cancelRef.current = null;
    }
  }, []);

  const setHandle = useCallback((cancelFn: (() => void) | null | undefined) => {
    if (cancelRef.current && cancelRef.current !== cancelFn) {
      cancelRef.current();
    }
    cancelRef.current = cancelFn ?? null;
  }, []);

  useEffect(() => {
    return () => {
      if (cancelRef.current) {
        cancelRef.current();
        cancelRef.current = null;
      }
    };
  }, []);

  return {
    cancel,
    setHandle,
    cancelRef,
  };
}
