import { useEffect, useRef } from 'react';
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
    isAnyModalOpen,
    requestSearchFocus,
    toggleFullscreen,
  } = useUI();
  const { ttsState, pause, resume } = useTTS();

  // C-31: cycleTheme closes over the whole settings object, so its identity
  // changes on every settings write (slider drags, progress-driven updates).
  // Keeping it in a ref avoids tearing down and re-adding the document-wide
  // keydown listener for unrelated setting changes; the handler always calls
  // the latest theme-cycling closure.
  const cycleThemeRef = useRef(cycleTheme);
  useEffect(() => {
    cycleThemeRef.current = cycleTheme;
  }, [cycleTheme]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const reader = document.getElementById('reader-scroll-container');
      // 0. When any modal is open, only Escape is handled globally; other shortcuts must
      // not mutate the reader behind Settings/Help/Mermaid. Modal presence is tracked in
      // UIContext (registerModal) instead of a document-wide [data-modal] query.
      if (isAnyModalOpen && e.key !== 'Escape') {
        return;
      }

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
      const isInputControl = Boolean(
        target?.closest('input, textarea, select, [contenteditable="true"]') ||
        (target instanceof HTMLElement && target.isContentEditable),
      );

      if (isInputControl) {
        if (e.key === 'Escape') {
          if (target instanceof HTMLElement) target.blur();
          // Fall through to execute modal/selection close
        } else {
          return;
        }
      }

      // Ignore navigation keys if modifier keys (Ctrl/Alt/Meta) are pressed (e.g. system shortcuts or text selection)
      const hasModifiers = e.ctrlKey || e.metaKey || e.altKey;

      if (reader?.dataset.readingMode === 'paginated' && !hasModifiers) {
        const pageLabel = ['j', 'J', 'ArrowRight', 'ArrowDown', 'PageDown'].includes(e.key)
          ? '下一页'
          : ['k', 'K', 'ArrowLeft', 'ArrowUp', 'PageUp'].includes(e.key)
            ? '上一页'
            : null;
        if (pageLabel) {
          e.preventDefault();
          // Reuse the Viewer's page step (including column gaps) and disabled boundaries.
          reader.parentElement
            ?.querySelector<HTMLButtonElement>(`button[aria-label="${pageLabel}"]`)
            ?.click();
          return;
        }
      }

      switch (e.key) {
        case 'j':
        case 'J':
        case 'ArrowDown': {
          if (hasModifiers && e.key !== 'ArrowDown') break;
          if (!hasModifiers) {
            e.preventDefault();
            const container = document.getElementById('reader-scroll-container');
            if (container) {
              container.scrollBy({ top: 120, behavior: 'smooth' });
            }
          }
          break;
        }
        case 'k':
        case 'K':
        case 'ArrowUp': {
          if (hasModifiers && e.key !== 'ArrowUp') break;
          if (!hasModifiers) {
            e.preventDefault();
            const container = document.getElementById('reader-scroll-container');
            if (container) {
              container.scrollBy({ top: -120, behavior: 'smooth' });
            }
          }
          break;
        }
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
            cycleThemeRef.current();
          }
          break;
        case 'Escape':
          if (typeof document !== 'undefined' && document.fullscreenElement) {
            document.exitFullscreen().catch(() => {});
          }
          if (isSettingsOpen || isHelpOpen) {
            e.preventDefault();
            if (isSettingsOpen) setIsSettingsOpen(false);
            if (isHelpOpen) setIsHelpOpen(false);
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

          if (!isInteractive && !isSettingsOpen && !isHelpOpen && ttsState.isPlaying) {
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
    setIsSidebarOpen,
    setSidebarTab,
    setIsSettingsOpen,
    setIsHelpOpen,
    setTextSelection,
    isSettingsOpen,
    isHelpOpen,
    isAnyModalOpen,
    requestSearchFocus,
    toggleFullscreen,
    ttsState.isPlaying,
    ttsState.isPaused,
    pause,
    resume,
  ]);
}
