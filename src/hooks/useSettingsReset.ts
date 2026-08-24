import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import { UIContext } from '../contexts/UIContext';

export interface UseSettingsResetResult {
  resetToast: boolean;
  handleReset(): void;
}

/**
 * useSettingsReset
 *
 * Owns the Settings modal's "reset to defaults" toast state and timer.
 * When called without a callback it uses the UI context's resetSettings;
 * controlled callers may pass an explicit reset callback instead.
 */
export function useSettingsReset(onReset?: () => void): UseSettingsResetResult {
  const ui = useContext(UIContext);
  const reset = onReset || ui?.resetSettings || (() => {});
  const [resetToast, setResetToast] = useState(false);
  const resetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (resetTimerRef.current) {
        clearTimeout(resetTimerRef.current);
      }
    };
  }, []);

  const handleReset = useCallback(() => {
    reset();
    setResetToast(true);
    if (resetTimerRef.current) {
      clearTimeout(resetTimerRef.current);
    }
    resetTimerRef.current = setTimeout(() => setResetToast(false), 2000);
  }, [reset]);

  return {
    resetToast,
    handleReset,
  };
}
