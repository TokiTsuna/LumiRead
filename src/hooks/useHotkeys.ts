import { use, useContext, useEffect, useEffectEvent } from 'react';
import { UIContext, UIStoreContext } from '@/contexts/UIContext';
import { TTSContext, TTSStoreContext } from '@/contexts/TTSContext';

function isInputControl(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    (Boolean(
      target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])'),
    ) ||
      (target instanceof HTMLElement && target.isContentEditable))
  );
}

export function useHotkeys() {
  const ui = useContext(UIStoreContext);
  const tts = useContext(TTSStoreContext);
  const legacyUI = ui ? undefined : use(UIContext);
  const legacyTts = tts ? undefined : use(TTSContext);

  const onKeyDown = useEffectEvent((e: KeyboardEvent) => {
    const uiState = ui?.store.getState() ?? legacyUI;
    const uiActions = ui?.actions ?? legacyUI;
    const ttsState = tts?.store.getState().ttsState ?? legacyTts?.ttsState;
    const ttsActions = tts?.actions ?? legacyTts;
    if (!uiState || !uiActions) return;
    const {
      cycleTheme,
      setIsSidebarOpen,
      setSidebarTab,
      setTextSelection,
      requestSearchFocus,
      toggleFullscreen,
      navigatePage,
    } = uiActions;
    const { isSettingsOpen, isHelpOpen, isAnyModalOpen } = uiState;
    if (e.defaultPrevented) return;
    const reader = document.getElementById('reader-scroll-container');
    // UIContext handles Escape for the top modal. All reader shortcuts pause while it is present.
    if (isAnyModalOpen) return;

    // 1. Full document search hotkey: Ctrl+F / Cmd+F should always respond regardless of focused element
    if ((e.ctrlKey || e.metaKey) && (e.key === 'f' || e.key === 'F')) {
      e.preventDefault();
      setIsSidebarOpen(true);
      setSidebarTab('search');
      requestSearchFocus();
      return;
    }

    // 2. Ignore plain character shortcuts when typing in inputs/controls (except Escape)
    const target = e.target instanceof Element ? e.target : null;
    if (isInputControl(target) || isInputControl(document.activeElement)) {
      if (e.key === 'Escape') {
        if (target instanceof HTMLElement) target.blur();
        // Fall through to execute modal/selection close
      } else {
        return;
      }
    }

    // Ignore navigation keys if modifier keys (Ctrl/Alt/Meta) are pressed (e.g. system shortcuts or text selection)
    const hasModifiers = e.ctrlKey || e.metaKey || e.altKey;

    const navigationDirection = ['j', 'J', 'ArrowRight', 'ArrowDown', 'PageDown'].includes(e.key)
      ? 'next'
      : ['k', 'K', 'ArrowLeft', 'ArrowUp', 'PageUp'].includes(e.key)
        ? 'prev'
        : null;
    if (reader && navigationDirection && !hasModifiers) {
      e.preventDefault();
      if (reader.dataset.readingMode === 'paginated') {
        navigatePage(navigationDirection);
      } else {
        const distance = e.key === 'PageUp' || e.key === 'PageDown' ? reader.clientHeight : 120;
        reader.scrollBy({
          top: navigationDirection === 'next' ? distance : -distance,
          behavior: 'smooth',
        });
      }
      return;
    }

    switch (e.key) {
      case 'm':
      case 'M':
        if (!hasModifiers) {
          e.preventDefault();
          setIsSidebarOpen(prev => !prev);
        }
        break;
      case 't':
      case 'T':
        if (!hasModifiers) {
          e.preventDefault();
          cycleTheme();
        }
        break;
      case 'Escape':
        if (typeof document !== 'undefined' && document.fullscreenElement) {
          document.exitFullscreen().catch(() => {});
        }
        setTextSelection(null);
        break;
      case 'F11':
        e.preventDefault();
        toggleFullscreen();
        break;
      case ' ': {
        if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) {
          break;
        }
        const isInteractive = Boolean(
          target?.closest('button, a, select, [role="button"], [role="tab"]'),
        );

        if (!isInteractive && !isSettingsOpen && !isHelpOpen && ttsState?.isPlaying) {
          e.preventDefault();
          if (ttsState.isPaused) {
            ttsActions?.resume();
          } else {
            ttsActions?.pause();
          }
        }
        break;
      }
      default:
        break;
    }
  });

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => onKeyDown(event);
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);
}
