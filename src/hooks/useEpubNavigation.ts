import { useCallback, useEffect, useRef } from 'react';
import type { RefObject } from 'react';
import type { EpubChapter } from '../types/reader';
import { resolvePath, getDir, matchEpubHref } from '../services/epubParser';
import {
  getHrefScheme,
  isExternalHref,
  isBlockedEmbeddedHref,
  safeDecodeURIComponent,
} from '../utils/linkUtils';

export interface UseEpubNavigationOptions {
  containerRef: RefObject<HTMLElement | null>;
  contentRef: RefObject<HTMLElement | null>;
  chapters: EpubChapter[];
  currentChapter: EpubChapter | undefined;
  currentChapterIndex: number;
  onChapterChange(index: number): void;
  pendingAnchor: string | null;
  setPendingAnchor(anchor: string | null): void;
  /**
   * The rendered chapter HTML. Re-running the pending-anchor poll when this
   * changes preserves the original viewer behavior (e.g. after highlight
   * injection updates the content while an anchor jump is queued).
   */
  processedHtml?: string;
  /**
   * B-14：连续滚动与双栏分页渲染的是不同 DOM 节点（article 会重挂载），
   * 链接委托监听必须随模式切换重新绑定，否则切到分页后章节内链失效。
   */
  readingMode?: 'scroll' | 'paginated';
}

// C-70：与 src/utils/linkUtils 的容错解码统一（畸形百分号编码不抛 URIError）。
const safeDecode = safeDecodeURIComponent;

/**
 * useEpubNavigation
 *
 * Owns EPUB in-content link click interception, hash polling, and pending
 * anchor handling. The hook attaches the click listener to the rendered
 * content element and manages its own polling cancellation on unmount and
 * chapter changes.
 */
export function useEpubNavigation(options: UseEpubNavigationOptions): void {
  const {
    containerRef,
    contentRef,
    chapters,
    currentChapter,
    currentChapterIndex,
    onChapterChange,
    pendingAnchor,
    setPendingAnchor,
    processedHtml,
    readingMode,
  } = options;

  const pendingHashCancelRef = useRef<(() => void) | null>(null);

  // C-08: remembers that the current pendingAnchor belongs to a cross-chapter
  // link navigation. On poll exhaustion the scroll-progress hook suppresses its
  // own `scrollTop = 0` while `pendingAnchor` is set, so a bad cross-chapter
  // anchor would otherwise leave the reader at the previous chapter's offset.
  const crossChapterAnchorRef = useRef<string | null>(null);

  // Robust scrolling to target anchor hash with requestAnimationFrame and polling retry.
  // Callers already decode the hash (ReaderContext and the click handler both call
  // safeDecode), so decoding again here corrupts ids that contain literal "%25".
  const scrollToHashAfterRender = useCallback(
    (
      rawHash: string,
      options: { maxAttempts?: number; resetScrollOnExhausted?: boolean } = {},
    ) => {
      const { maxAttempts = 15, resetScrollOnExhausted = false } = options;
      const hash = rawHash.replace(/^#/, '');
      let attempts = 0;
      let rafId: number | null = null;
      let timerId: ReturnType<typeof setTimeout> | null = null;

      const tryScroll = () => {
        if (!contentRef.current || !containerRef.current) return;
        try {
          let targetEl: HTMLElement | null = null;
          if (contentRef.current) {
            try {
              targetEl =
                contentRef.current.querySelector(`#${CSS.escape(hash)}`) ||
                contentRef.current.querySelector(`[id="${CSS.escape(hash)}"]`) ||
                contentRef.current.querySelector(`[name="${CSS.escape(hash)}"]`);
            } catch {
              // Fallback ignore
            }
          }
          if (!targetEl) {
            const globalEl = document.getElementById(hash);
            if (globalEl && contentRef.current.contains(globalEl)) {
              targetEl = globalEl;
            }
          }
          if (targetEl) {
            targetEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
            crossChapterAnchorRef.current = null;
            if (setPendingAnchor) setPendingAnchor(null);
            return;
          }
        } catch (err) {
          console.warn('EPUB anchor jump failed:', err);
        }

        attempts++;
        if (attempts < maxAttempts) {
          timerId = setTimeout(() => {
            rafId = requestAnimationFrame(tryScroll);
          }, 50);
        } else {
          // C-08: cross-chapter link whose anchor never renders in the new
          // chapter. The scroll-progress hook skips its chapter-change
          // `scrollTop = 0` while pendingAnchor is set, so reset scroll here to
          // land at the top of the new chapter (matching persisted progress 0).
          // In-chapter bad anchors keep the previous behavior (no scroll).
          if (resetScrollOnExhausted && containerRef.current) {
            // B-14：分页模式容器是横向滚动，归零时两个轴都复位。
            containerRef.current.scrollTop = 0;
            containerRef.current.scrollLeft = 0;
          }
          crossChapterAnchorRef.current = null;
          if (setPendingAnchor) setPendingAnchor(null);
        }
      };

      rafId = requestAnimationFrame(tryScroll);
      return () => {
        if (rafId) cancelAnimationFrame(rafId);
        if (timerId) clearTimeout(timerId);
      };
    },
    [setPendingAnchor, contentRef, containerRef],
  );

  // Clean up pending in-chapter hash polling on unmount
  useEffect(() => {
    return () => {
      if (pendingHashCancelRef.current) {
        pendingHashCancelRef.current();
        pendingHashCancelRef.current = null;
      }
    };
  }, []);

  // Cancel in-chapter hash polling when the chapter changes so a stale poll
  // cannot scroll a newly rendered chapter to a same-named anchor.
  useEffect(() => {
    return () => {
      if (pendingHashCancelRef.current) {
        pendingHashCancelRef.current();
        pendingHashCancelRef.current = null;
      }
    };
  }, [currentChapterIndex]);

  // Trigger smooth scrolling to pending anchor after render
  useEffect(() => {
    if (pendingAnchor) {
      // C-08: only a pendingAnchor produced by a cross-chapter link navigation
      // may reset the new chapter's scroll offset when its anchor never renders.
      const resetScrollOnExhausted =
        crossChapterAnchorRef.current !== null && crossChapterAnchorRef.current === pendingAnchor;
      const cancel = scrollToHashAfterRender(pendingAnchor, { resetScrollOnExhausted });
      return () => {
        if (cancel) cancel();
      };
    }
  }, [pendingAnchor, processedHtml, scrollToHashAfterRender]);

  // Intercept internal links in EPUB content and navigate safely
  useEffect(() => {
    if (!contentRef.current) return;

    const handleLinkClick = (e: MouseEvent) => {
      const anchor = (e.target as HTMLElement).closest('a');
      if (!anchor) return;

      const rawHref = anchor.getAttribute('href');
      if (!rawHref) return;

      // External links: open in system browser or default mail/phone app
      if (isExternalHref(rawHref)) {
        e.preventDefault();
        e.stopPropagation();
        if (window.electronAPI?.openExternal) {
          void window.electronAPI.openExternal(rawHref).catch(() => {});
        } else {
          const scheme = getHrefScheme(rawHref);
          if (scheme === 'mailto' || scheme === 'tel') {
            window.location.href = rawHref;
          } else {
            window.open(rawHref, '_blank', 'noopener,noreferrer');
          }
        }
        return;
      }

      // Block data: and blob: links
      if (isBlockedEmbeddedHref(rawHref)) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }

      // Internal link handling requires a current chapter. External/data/blob
      // links above remain functional even when currentChapter is missing.
      if (!currentChapter) return;

      e.preventDefault();
      const hashIdx = rawHref.indexOf('#');
      const rawPath = hashIdx !== -1 ? rawHref.slice(0, hashIdx) : rawHref;
      const rawHash = hashIdx !== -1 ? rawHref.slice(hashIdx + 1) : '';
      const hash = rawHash ? safeDecode(rawHash) : undefined;

      if (rawPath) {
        const path = safeDecode(rawPath);
        // Resolve relative paths (../, ./, etc.) against the current chapter directory
        const resolvedPath = resolvePath(getDir(currentChapter.href), path);
        const targetChapterIdx = chapters.findIndex(
          c =>
            matchEpubHref(c.href, resolvedPath) ||
            matchEpubHref(c.href, path) ||
            matchEpubHref(c.href, rawPath) ||
            c.id === path ||
            c.id === rawPath,
        );
        if (targetChapterIdx !== -1) {
          if (targetChapterIdx !== currentChapterIndex) {
            // C-08: mark the forwarded anchor as cross-chapter so poll
            // exhaustion can distinguish it from an in-chapter bad anchor.
            crossChapterAnchorRef.current = hash ?? null;
            onChapterChange(targetChapterIdx);
            // Always reset the pending anchor for the new chapter: a hash sets a
            // fresh one, while a no-hash navigation must clear any stale anchor
            // from the previous chapter so scroll restore is not suppressed.
            if (setPendingAnchor) {
              setPendingAnchor(hash ?? null);
            }
          } else if (hash) {
            crossChapterAnchorRef.current = null;
            if (pendingHashCancelRef.current) {
              pendingHashCancelRef.current();
            }
            pendingHashCancelRef.current = scrollToHashAfterRender(hash) ?? null;
          }
        }
      } else if (hash) {
        crossChapterAnchorRef.current = null;
        if (pendingHashCancelRef.current) {
          pendingHashCancelRef.current();
        }
        pendingHashCancelRef.current = scrollToHashAfterRender(hash) ?? null;
      }
    };

    const el = contentRef.current;
    el.addEventListener('click', handleLinkClick);
    return () => el.removeEventListener('click', handleLinkClick);
  }, [
    chapters,
    currentChapter,
    currentChapterIndex,
    onChapterChange,
    setPendingAnchor,
    scrollToHashAfterRender,
    contentRef,
    readingMode,
  ]);
}
