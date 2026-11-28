import { useEffect, useEffectEvent, useLayoutEffect, useRef, type RefObject } from 'react';
import {
  resolveAnchorElement,
  type NavigationCoordinator,
  type NavigationIntent,
} from '@/controllers/navigationCoordinator';
import type { ReaderViewportHandle, ViewportReadingMode } from '@/types/viewport';
import { queryDocumentAssetElement } from '@/utils/documentAssets';
import {
  queryHighlightElement,
  querySearchHighlightElement,
  revealFoldScope,
} from '@/utils/readerNavigation';
import {
  getReaderScrollMetrics,
  normalizeScrollRatio,
  scrollReaderElement,
  scrollReaderToRatio,
} from '@/utils/readerScroll';
import { showToast } from '@/utils/toastBus';

export interface UseNavigationExecutorOptions {
  coordinator: NavigationCoordinator;
  format: 'markdown' | 'epub';
  bookId?: string;
  chapterIndex: number;
  contentReady: boolean;
  contentVersion?: string;
  readingMode?: ViewportReadingMode;
  getViewport?: () => ReaderViewportHandle | null;
  containerRef?: RefObject<HTMLElement | null>;
  contentRef?: RefObject<HTMLElement | null>;
  onPendingAnchorCleared?: () => void;
  safeSetTimeout?: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  /** 主执行器（Viewer 挂载）为 true；独立 Hook 兜底执行器为 false。 */
  primary?: boolean;
}

const ANCHOR_FLASH_CLASSES = [
  'ring-2',
  'ring-m3e-primary',
  'rounded-m3e-sm',
  'transition-shadow',
] as const;
const FOOTNOTE_REF_FLASH_CLASSES = [
  'bg-m3e-primary/15',
  'rounded-m3e-sm',
  'transition-colors',
] as const;
const FOOTNOTE_BACKREF_FLASH_CLASSES = [
  'bg-m3e-primary/25',
  'rounded-m3e-sm',
  'transition-colors',
] as const;

function scheduleFlashRemoval(
  element: Element,
  classes: readonly string[],
  delayMs: number,
  safeSetTimeout?: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>,
): void {
  const remove = (): void => {
    element.classList.remove(...classes);
  };
  if (safeSetTimeout) {
    safeSetTimeout(remove, delayMs);
  } else {
    setTimeout(remove, delayMs);
  }
}

/**
 * 统一导航执行器：命令式订阅 NavigationCoordinator，零 Viewer 重渲染；
 * 在目标书籍、目标章节与正文提交就绪后单帧执行，并原子取消所有过期意图。
 */
export function useNavigationExecutor({
  coordinator,
  format,
  bookId,
  chapterIndex,
  contentReady,
  contentVersion,
  readingMode,
  getViewport,
  containerRef,
  contentRef,
  onPendingAnchorCleared,
  safeSetTimeout,
  primary = true,
}: UseNavigationExecutorOptions): void {
  const latestRef = useRef({
    format,
    bookId,
    chapterIndex,
    contentReady,
    getViewport,
    containerRef,
    contentRef,
    onPendingAnchorCleared,
    safeSetTimeout,
    primary,
  });
  const pendingFrameRef = useRef<{ token: number; cancel: () => void } | null>(null);
  const originChapterRef = useRef<{ token: number; chapterIndex: number } | null>(null);
  const previousBookIdRef = useRef(bookId);

  const cancelFrame = (): void => {
    pendingFrameRef.current?.cancel();
    pendingFrameRef.current = null;
  };

  useLayoutEffect(() => {
    latestRef.current = {
      format,
      bookId,
      chapterIndex,
      contentReady,
      getViewport,
      containerRef,
      contentRef,
      onPendingAnchorCleared,
      safeSetTimeout,
      primary,
    };
  }, [
    format,
    bookId,
    chapterIndex,
    contentReady,
    getViewport,
    containerRef,
    contentRef,
    onPendingAnchorCleared,
    safeSetTimeout,
    primary,
  ]);

  useEffect(() => {
    if (!primary) return;
    return coordinator.registerExecutor();
  }, [coordinator, primary]);

  const executeIntent = (token: number, intent: NavigationIntent): void => {
    const latest = latestRef.current;
    const viewport = latest.getViewport?.() ?? null;
    const container = latest.containerRef?.current ?? viewport?.getScrollContainer() ?? null;
    const content = latest.contentRef?.current ?? viewport?.getContentElement() ?? null;
    const doc = content?.ownerDocument ?? (typeof document !== 'undefined' ? document : null);
    const recordLongJump = (scrollContainer: HTMLElement, target: number): void => {
      const { offset, size } = getReaderScrollMetrics(scrollContainer);
      if (size > 0 && Math.abs(target - offset) > size)
        coordinator.recordDeparture({ token, intent });
    };
    const jumpToRatio = (ratio: number): void => {
      if (!container) return;
      const { extent } = getReaderScrollMetrics(container);
      recordLongJump(container, extent * normalizeScrollRatio(ratio));
      scrollReaderToRatio(container, ratio);
    };
    const jumpToElement = (element: Element, block?: ScrollLogicalPosition): void => {
      revealFoldScope(element);
      scrollReaderElement(
        element,
        { behavior: 'smooth', block },
        container,
        (scrollContainer, target) => {
          if (intent.recordHistory === true) coordinator.recordDeparture({ token, intent });
          else recordLongJump(scrollContainer, target);
        },
      );
    };

    switch (intent.type) {
      case 'toc': {
        if (intent.targetId) {
          const el =
            resolveAnchorElement(content, intent.targetId, latest.format) ??
            doc?.getElementById(intent.targetId) ??
            null;
          if (el) jumpToElement(el, 'start');
          return;
        }
        if (intent.anchor) {
          const target = resolveAnchorElement(content, intent.anchor, latest.format);
          if (target) jumpToElement(target, 'start');
          else jumpToRatio(0);
          latest.onPendingAnchorCleared?.();
          return;
        }
        if (intent.anchor === null) {
          jumpToRatio(0);
          latest.onPendingAnchorCleared?.();
        }
        return;
      }
      case 'search': {
        const target = querySearchHighlightElement(intent.matchIndex, content);
        if (target) jumpToElement(target, 'center');
        else showToast('未找到目标位置，原文可能已变更');
        return;
      }
      case 'highlight': {
        const target =
          queryHighlightElement(intent.highlightId, content) ??
          (intent.targetId ? doc?.getElementById(intent.targetId) : null);
        if (target) jumpToElement(target, 'center');
        else showToast('未找到目标位置，原文可能已变更');
        return;
      }
      case 'bookmark': {
        jumpToRatio(intent.ratio);
        return;
      }
      case 'position': {
        if ('page' in intent) {
          if (viewport?.readingMode === 'paginated' && viewport.getCurrentPage() !== intent.page) {
            coordinator.recordDeparture({ token, intent });
            viewport.goToPage(intent.page);
          }
        } else if (container) {
          const { extent, offset } = getReaderScrollMetrics(container);
          if (Math.abs(extent * normalizeScrollRatio(intent.ratio) - offset) > 0.5) {
            coordinator.recordDeparture({ token, intent });
            scrollReaderToRatio(container, intent.ratio);
          }
        }
        return;
      }
      case 'footnote': {
        const target = doc?.getElementById(intent.targetId) ?? null;
        if (!target) return;
        // 脚注跳转必须先展开折叠作用域，防止目标位于折叠标题或闭合 details 内时无反应。
        jumpToElement(target);
        const classes =
          intent.flashVariant === 'ref'
            ? FOOTNOTE_REF_FLASH_CLASSES
            : FOOTNOTE_BACKREF_FLASH_CLASSES;
        target.classList.add(...classes);
        scheduleFlashRemoval(target, classes, 1800, latest.safeSetTimeout);
        return;
      }
      case 'anchor': {
        try {
          if (intent.anchor) {
            const target = resolveAnchorElement(content, intent.anchor, latest.format);
            if (target) {
              jumpToElement(target, 'start');
              if (intent.highlightFlash) {
                target.classList.add(...ANCHOR_FLASH_CLASSES);
                scheduleFlashRemoval(target, ANCHOR_FLASH_CLASSES, 1600, latest.safeSetTimeout);
              }
            } else if (intent.fallbackToTop && container) {
              jumpToRatio(0);
            } else if (intent.notFoundToast) {
              showToast(intent.notFoundToast);
            }
          } else if (intent.fallbackToTop && container) {
            jumpToRatio(0);
          }
        } catch (error) {
          console.warn('Reader anchor jump failed:', error);
        } finally {
          latest.onPendingAnchorCleared?.();
        }
        return;
      }
      case 'asset': {
        const target = queryDocumentAssetElement(content, intent.assetId);
        if (target) {
          jumpToElement(target, 'center');
          if (intent.highlightFlash !== false) {
            target.classList.add(...ANCHOR_FLASH_CLASSES);
            scheduleFlashRemoval(target, ANCHOR_FLASH_CLASSES, 1600, latest.safeSetTimeout);
          }
        } else if (intent.notFoundToast) {
          showToast(intent.notFoundToast);
        }
      }
    }
  };

  const evaluate = useEffectEvent(() => {
    const latest = latestRef.current;
    if (!latest.primary && coordinator.hasExecutor()) {
      cancelFrame();
      return;
    }

    const { token, intent } = coordinator.getSnapshot();
    if (!intent) {
      cancelFrame();
      originChapterRef.current = null;
      return;
    }

    if (
      intent.bookId !== undefined &&
      latest.bookId !== undefined &&
      intent.bookId !== latest.bookId
    ) {
      // 目标书籍尚未提交（如跨文档 WikiLink），等待新书挂载后再执行，不提前取消。
      cancelFrame();
      return;
    }

    if (originChapterRef.current?.token !== token) {
      originChapterRef.current = { token, chapterIndex: latest.chapterIndex };
    }

    const targetChapter = 'chapterIndex' in intent ? intent.chapterIndex : undefined;
    if (targetChapter !== undefined && latest.chapterIndex !== targetChapter) {
      cancelFrame();
      // 用户手动切到了既非起点也非目标的第三章节，取消旧跨章意图。
      if (latest.chapterIndex !== originChapterRef.current.chapterIndex) {
        originChapterRef.current = null;
        coordinator.cancel(token);
        latest.onPendingAnchorCleared?.();
      }
      return;
    }

    if (!latest.contentReady) {
      cancelFrame();
      return;
    }

    if (pendingFrameRef.current?.token === token) return;
    cancelFrame();

    let cancelled = false;
    const frameId = requestAnimationFrame(() => {
      if (cancelled) return;
      pendingFrameRef.current = null;
      const consumed = coordinator.consume(token);
      if (!consumed) return;
      originChapterRef.current = null;
      executeIntent(token, consumed);
    });
    pendingFrameRef.current = {
      token,
      cancel: () => {
        cancelled = true;
        cancelAnimationFrame(frameId);
      },
    };
  });

  useLayoutEffect(() => {
    const unsubscribe = coordinator.subscribe(() => {
      evaluate();
    });
    return () => {
      unsubscribe();
      cancelFrame();
    };
  }, [coordinator]);

  useLayoutEffect(() => {
    const previousBookId = previousBookIdRef.current;
    if (previousBookId !== bookId) {
      previousBookIdRef.current = bookId;
      cancelFrame();
      originChapterRef.current = null;
      const { token, intent } = coordinator.getSnapshot();
      // 仅取消属于旧书的陈旧意图；已指向新书的跨文档跳转意图必须保留并执行。
      if (
        intent &&
        intent.bookId !== undefined &&
        intent.bookId === previousBookId &&
        intent.bookId !== bookId
      ) {
        coordinator.cancel(token);
      }
    }
    evaluate();
    return cancelFrame;
  }, [coordinator, bookId, chapterIndex, contentReady, contentVersion, readingMode]);
}
