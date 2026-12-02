import { use, useContext, useEffect, useEffectEvent } from 'react';
import { UIContext, UIStoreContext } from '@/contexts/UIContext';
import { TTSContext, TTSStoreContext } from '@/contexts/TTSContext';
import { useOptionalAnnotationsActions } from '@/hooks/useAnnotations';
import { useOptionalReaderActions, useOptionalReaderSelector } from '@/hooks/useReader';
import { printDocument } from '@/utils/printDocument';
import { showToast } from '@/utils/toastBus';

function isInputControl(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    (Boolean(
      target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])'),
    ) ||
      (target instanceof HTMLElement && target.isContentEditable))
  );
}

export function useHotkeys(toggleCommandPalette?: () => void, toggleAutoScroll?: () => void): void {
  const ui = useContext(UIStoreContext);
  const tts = useContext(TTSStoreContext);
  const legacyUI = ui ? undefined : use(UIContext);
  const legacyTts = tts ? undefined : use(TTSContext);
  const navigateHistory = useOptionalReaderActions()?.navigateHistory;
  const onShelf = useOptionalReaderSelector(state => !state.currentBook);
  const handleAddBookmark = useOptionalAnnotationsActions()?.handleAddBookmark;

  const onKeyDown = useEffectEvent((e: KeyboardEvent) => {
    const uiState = ui?.store.getState() ?? legacyUI;
    const uiActions = ui?.actions ?? legacyUI;
    const key = e.key.toLowerCase();
    const commandModifier = (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey;
    if (commandModifier && key === 'd') {
      const handled = e.defaultPrevented;
      e.preventDefault();
      if (
        !handled &&
        !e.isComposing &&
        !e.repeat &&
        !uiState?.isAnyModalOpen &&
        !uiState?.isBossVeilOpen &&
        uiActions?.getViewport?.() &&
        handleAddBookmark
      ) {
        void Promise.resolve()
          .then(handleAddBookmark)
          .catch(error => {
            console.error('保存书签失败', error);
            showToast('保存书签失败，请重试');
          });
      }
      return;
    }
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
      toggleZenMode,
      setIsZenMode,
      navigatePage,
      getViewport,
    } = uiActions;
    const { isSettingsOpen, isHelpOpen, isAnyModalOpen, isZenMode, isBossVeilOpen } = uiState;
    if (e.defaultPrevented || e.isComposing) return;
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && !e.altKey && key === 'h') {
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) {
        const nextOpen = !isBossVeilOpen;
        if (nextOpen) {
          if (ttsState?.isPlaying && !ttsState.isPaused) {
            ttsActions?.pause();
          } else if (tts?.store.getState().isPreparingText || legacyTts?.isPreparingText) {
            ttsActions?.stop();
          }
        }
        uiActions.setIsBossVeilOpen(nextOpen);
      }
      return;
    }
    if (isBossVeilOpen) return;
    if (e.key === 'Escape' && isZenMode) {
      e.preventDefault();
      if (!e.repeat) setIsZenMode?.(false);
      return;
    }
    const viewport = getViewport?.() ?? null;
    if (commandModifier && key === 'k' && toggleCommandPalette) {
      e.preventDefault();
      if (!e.repeat && (!isAnyModalOpen || uiActions.isTopModal('command-palette'))) {
        toggleCommandPalette();
      }
      return;
    }
    if (commandModifier && key === 'p' && getViewport) {
      e.preventDefault();
      if (!e.repeat && !isAnyModalOpen) void printDocument(getViewport);
      return;
    }
    // UIContext handles Escape for the top modal. All reader shortcuts pause while it is present.
    if (isAnyModalOpen) return;

    // 1. Full document search hotkey: Ctrl+F / Cmd+F should always respond regardless of focused element
    if ((e.ctrlKey || e.metaKey) && (e.key === 'f' || e.key === 'F')) {
      e.preventDefault();
      if (onShelf) setIsSidebarOpen(true, true);
      else setIsSidebarOpen(true);
      setSidebarTab('search');
      requestSearchFocus();
      return;
    }

    if (
      navigateHistory &&
      e.altKey &&
      !e.ctrlKey &&
      !e.metaKey &&
      !e.shiftKey &&
      (e.key === 'ArrowLeft' || e.key === 'ArrowRight')
    ) {
      e.preventDefault();
      if (!e.repeat) void navigateHistory(e.key === 'ArrowLeft' ? 'back' : 'forward');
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
    const verticalArrow =
      viewport?.writingMode === 'vertical-rl' && (e.key === 'ArrowLeft' || e.key === 'ArrowRight');
    const navigationDirection = verticalArrow
      ? e.key === 'ArrowLeft'
        ? 'next'
        : 'prev'
      : ['j', 'J', 'ArrowRight', 'ArrowDown', 'PageDown'].includes(e.key)
        ? 'next'
        : ['k', 'K', 'ArrowLeft', 'ArrowUp', 'PageUp'].includes(e.key)
          ? 'prev'
          : null;
    if (viewport && navigationDirection && !hasModifiers) {
      e.preventDefault();
      if (viewport.readingMode === 'paginated') {
        navigatePage(navigationDirection);
      } else if (verticalArrow || e.key === 'PageUp' || e.key === 'PageDown') {
        viewport.scrollByViewport(navigationDirection, true);
      } else {
        viewport.scrollBy(navigationDirection === 'next' ? 120 : -120, true);
      }
      return;
    }

    switch (e.key) {
      case 'a':
      case 'A':
        if (viewport && toggleAutoScroll && !hasModifiers && !e.shiftKey) {
          e.preventDefault();
          if (!e.repeat) toggleAutoScroll();
        }
        break;
      case 'm':
      case 'M':
        if (!hasModifiers) {
          e.preventDefault();
          if (onShelf) setIsSidebarOpen(prev => !prev, true);
          else setIsSidebarOpen(prev => !prev);
        }
        break;
      case 't':
      case 'T':
        if (!hasModifiers) {
          e.preventDefault();
          cycleTheme();
        }
        break;
      case 'z':
      case 'Z':
        if (!hasModifiers) {
          e.preventDefault();
          if (!e.repeat) {
            if (
              !isZenMode &&
              document.activeElement instanceof HTMLElement &&
              document.activeElement.closest('[data-zen-bar]')
            )
              document.activeElement.blur();
            toggleZenMode?.();
          }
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

  const onSideButton = useEffectEvent((event: MouseEvent) => {
    if (!navigateHistory || (event.button !== 3 && event.button !== 4)) return;
    event.preventDefault();
    const uiState = ui?.store.getState() ?? legacyUI;
    if (event.type === 'mouseup' && !uiState?.isAnyModalOpen && !uiState?.isBossVeilOpen) {
      void navigateHistory(event.button === 3 ? 'back' : 'forward');
    }
  });

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => onKeyDown(event);
    const handleSideButton = (event: MouseEvent) => onSideButton(event);
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('mousedown', handleSideButton, true);
    window.addEventListener('mouseup', handleSideButton, true);
    window.addEventListener('auxclick', handleSideButton, true);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('mousedown', handleSideButton, true);
      window.removeEventListener('mouseup', handleSideButton, true);
      window.removeEventListener('auxclick', handleSideButton, true);
    };
  }, []);
}
