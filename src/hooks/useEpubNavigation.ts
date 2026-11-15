import { useCallback, useLayoutEffect, useRef } from 'react';
import type { RefObject } from 'react';
import type { EpubChapter } from '@/types/reader';
import { resolvePath, getDir, matchEpubHref } from '@/services/epubParser';
import {
  getHrefScheme,
  isExternalHref,
  isBlockedEmbeddedHref,
  safeDecodeURIComponent,
} from '@/utils/linkUtils';
import { revealFoldScope } from '@/utils/readerNavigation';
import { scrollReaderElement, scrollReaderToRatio } from '@/utils/readerScroll';

export interface UseEpubNavigationOptions {
  containerRef: RefObject<HTMLElement | null>;
  contentRef: RefObject<HTMLElement | null>;
  chapters: EpubChapter[];
  currentChapter: EpubChapter | undefined;
  currentChapterIndex: number;
  onChapterChange(index: number): void;
  pendingAnchor: string | null;
  setPendingAnchor(anchor: string | null): void;
  /** Sanitized body version committed by the Viewer, independent of decorations. */
  baseHtml?: string;
  /** False while the requested chapter is still being decompressed. */
  contentReady?: boolean;
  readingMode?: 'scroll' | 'paginated';
}

const safeDecode = safeDecodeURIComponent;

export function useEpubNavigation({
  containerRef,
  contentRef,
  chapters,
  currentChapter,
  currentChapterIndex,
  onChapterChange,
  pendingAnchor,
  setPendingAnchor,
  baseHtml,
  contentReady = true,
  readingMode,
}: UseEpubNavigationOptions): void {
  const pendingFrameRef = useRef<(() => void) | null>(null);
  const crossChapterAnchorRef = useRef<string | null>(null);
  const requestedChapterRef = useRef<{ from: number; target: number } | null>(null);
  const previousChapterRef = useRef(currentChapterIndex);
  const cancelPendingFrame = useCallback(() => {
    pendingFrameRef.current?.();
    pendingFrameRef.current = null;
  }, []);

  const scrollToHashAfterRender = useCallback(
    (rawHash: string): (() => void) => {
      cancelPendingFrame();
      const content = contentRef.current;
      const container = containerRef.current;
      if (!content || !container || !contentReady) return () => {};
      const hash = rawHash.replace(/^#/, '');
      let cancelled = false;
      const frame = requestAnimationFrame(() => {
        if (cancelled || contentRef.current !== content) return;
        try {
          const byId = content.ownerDocument.getElementById(hash);
          const target =
            byId && content.contains(byId)
              ? byId
              : Array.from(content.querySelectorAll<HTMLElement>('[id], [name]')).find(
                  el => el.id === hash || el.getAttribute('name') === hash,
                );
          if (target) {
            revealFoldScope(target);
            scrollReaderElement(target, { behavior: 'smooth', block: 'start' }, container);
          } else if (crossChapterAnchorRef.current === rawHash) {
            scrollReaderToRatio(container, 0);
          }
        } catch (error) {
          console.warn('EPUB anchor jump failed:', error);
        } finally {
          crossChapterAnchorRef.current = null;
          requestedChapterRef.current = null;
          setPendingAnchor(null);
        }
      });
      const cancel = (): void => {
        cancelled = true;
        cancelAnimationFrame(frame);
      };
      pendingFrameRef.current = cancel;
      return cancel;
    },
    [cancelPendingFrame, contentRef, containerRef, contentReady, setPendingAnchor],
  );

  // Layout cleanup invalidates old chapter frames even when React reuses the article element.
  useLayoutEffect(() => {
    if (previousChapterRef.current !== currentChapterIndex && pendingAnchor)
      crossChapterAnchorRef.current = pendingAnchor;
    previousChapterRef.current = currentChapterIndex;
    return cancelPendingFrame;
  }, [baseHtml, currentChapterIndex, contentReady, readingMode, pendingAnchor, cancelPendingFrame]);

  useLayoutEffect(() => {
    const requested = requestedChapterRef.current;
    if (requested && requested.target !== currentChapterIndex) {
      if (requested.from !== currentChapterIndex) {
        let cancelled = false;
        const frame = requestAnimationFrame(() => {
          if (cancelled || requestedChapterRef.current !== requested) return;
          requestedChapterRef.current = null;
          crossChapterAnchorRef.current = null;
          setPendingAnchor(null);
        });
        return () => {
          cancelled = true;
          cancelAnimationFrame(frame);
        };
      }
      return;
    }
    if (pendingAnchor && contentReady) return scrollToHashAfterRender(pendingAnchor);
  }, [
    pendingAnchor,
    baseHtml,
    currentChapterIndex,
    contentReady,
    readingMode,
    scrollToHashAfterRender,
    setPendingAnchor,
  ]);

  // Intercept internal links in EPUB content and navigate safely
  useLayoutEffect(() => {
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
            // A missing cross-chapter anchor still lands at the new chapter start.
            crossChapterAnchorRef.current = hash ?? null;
            requestedChapterRef.current = { from: currentChapterIndex, target: targetChapterIdx };
            onChapterChange(targetChapterIdx);
            // Always reset the pending anchor for the new chapter: a hash sets a
            // fresh one, while a no-hash navigation must clear any stale anchor
            // from the previous chapter so scroll restore is not suppressed.
            if (setPendingAnchor) {
              setPendingAnchor(hash ?? null);
            }
          } else if (hash) {
            requestedChapterRef.current = null;
            crossChapterAnchorRef.current = null;
            scrollToHashAfterRender(hash);
          }
        }
      } else if (hash) {
        requestedChapterRef.current = null;
        crossChapterAnchorRef.current = null;
        scrollToHashAfterRender(hash);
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
