import { useEffect } from 'react';
import { useUI } from './useUI';
import { useTTS } from './useTTS';

export function useHotkeys() {
  const {
    cycleTheme,
    setIsSidebarOpen,
    setSidebarTab,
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
      // Ignore shortcuts when typing in input, textarea or contenteditable (except Escape)
      const target = e.target as HTMLElement;
      if (
        target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.isContentEditable
      ) {
        if (e.key === 'Escape') {
          target.blur();
          // Do not return; fall through to execute Escape modal/selection close
        } else {
          return;
        }
      }

      // Full document search hotkey: Ctrl+F / Cmd+F
      if ((e.ctrlKey || e.metaKey) && (e.key === 'f' || e.key === 'F')) {
        e.preventDefault();
        setIsSidebarOpen(true);
        setSidebarTab('search');
        return;
      }

      switch (e.key) {
        case 'j':
        case 'J':
        case 'ArrowDown': {
          e.preventDefault();
          const container = document.getElementById('reader-scroll-container');
          if (container) {
            container.scrollBy({ top: 120, behavior: 'smooth' });
          }
          break;
        }
        case 'k':
        case 'K':
        case 'ArrowUp': {
          e.preventDefault();
          const container = document.getElementById('reader-scroll-container');
          if (container) {
            container.scrollBy({ top: -120, behavior: 'smooth' });
          }
          break;
        }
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
        case ' ': {
          const isInteractive =
            target.tagName === 'BUTTON' ||
            target.tagName === 'A' ||
            target.tagName === 'SELECT' ||
            target.getAttribute('role') === 'button' ||
            target.getAttribute('role') === 'tab';

          if (!isInteractive && ttsState.isPlaying) {
            e.preventDefault();
            if (ttsState.isPaused) {
              resume();
            } else {
              pause();
            }
          }
          break;
        }
        default:
          break;
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    cycleTheme,
    setIsSidebarOpen,
    setSidebarTab,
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
