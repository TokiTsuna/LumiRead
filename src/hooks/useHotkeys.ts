import { useEffect } from 'react';
import { useUI } from './useUI';
import { useTTS } from './useTTS';

export function useHotkeys() {
  const {
    cycleTheme,
    setIsSidebarOpen,
    setIsSettingsOpen,
    setIsHelpOpen,
    setTextSelection,
    isSettingsOpen,
    isHelpOpen,
    toggleFullscreen,
  } = useUI();
  const { ttsState, pause, resume } = useTTS();

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Ignore shortcut when typing in input, textarea or contenteditable
      const target = e.target as HTMLElement;
      if (
        target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.isContentEditable
      ) {
        if (e.key === 'Escape') {
          target.blur();
        }
        return;
      }

      switch (e.key) {
        case 'm':
        case 'M':
          e.preventDefault();
          setIsSidebarOpen((prev) => !prev);
          break;
        case 't':
        case 'T':
          e.preventDefault();
          cycleTheme();
          break;
        case 'Escape':
          e.preventDefault();
          setTextSelection(null);
          if (isSettingsOpen) setIsSettingsOpen(false);
          if (isHelpOpen) setIsHelpOpen(false);
          break;
        case 'F11':
          e.preventDefault();
          toggleFullscreen();
          break;
        case ' ':
          if (ttsState.isPlaying) {
            e.preventDefault();
            if (ttsState.isPaused) {
              resume();
            } else {
              pause();
            }
          }
          break;
        default:
          break;
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    cycleTheme,
    setIsSidebarOpen,
    setIsSettingsOpen,
    setIsHelpOpen,
    setTextSelection,
    isSettingsOpen,
    isHelpOpen,
    toggleFullscreen,
    ttsState.isPlaying,
    ttsState.isPaused,
    pause,
    resume,
  ]);
}
