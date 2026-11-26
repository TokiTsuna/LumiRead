import { use, useContext, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { ReaderContext, ReaderStoreContext } from '@/contexts/ReaderContext';
import {
  createNavigationCoordinator,
  resolveAnchorElement,
  type NavigationCoordinator,
} from '@/controllers/navigationCoordinator';
import type { FootnotePreview } from '@/components/FootnotePopover';
import { useNavigationExecutor } from '@/hooks/reader/useNavigationExecutor';
import type { EpubChapter } from '@/types/reader';
import { resolvePath, getDir, matchEpubHref } from '@/utils/epubPaths';
import { handleReaderLinkClick } from '@/utils/linkNavigation';
import { safeDecodeURIComponent } from '@/utils/linkUtils';
import { EPUB_NOTEREF_ATTR } from '@/utils/sanitizeConfig';
import { showToast } from '@/utils/toastBus';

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
  bookId?: string;
  navigation?: NavigationCoordinator;
  onFootnotePreview?(preview: FootnotePreview): void;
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
  bookId,
  navigation: suppliedNavigation,
  onFootnotePreview,
}: UseEpubNavigationOptions): void {
  const readerScope = useContext(ReaderStoreContext);
  const legacyReader = readerScope ? undefined : use(ReaderContext);
  const [fallbackNavigation] = useState(createNavigationCoordinator);
  const navigation =
    suppliedNavigation ?? readerScope?.navigation ?? legacyReader?.navigation ?? fallbackNavigation;

  const previousChapterRef = useRef(currentChapterIndex);
  const crossChapterAnchorRef = useRef<string | null>(null);

  // 独立测试（未挂载 EpubViewer 主执行器时）仍由同一套 useNavigationExecutor 执行；
  // 真实 EpubViewer 挂载主执行器后此兜底实例自动让权，避免双执行。
  useNavigationExecutor({
    coordinator: navigation,
    format: 'epub',
    bookId,
    chapterIndex: currentChapterIndex,
    contentReady,
    contentVersion: baseHtml,
    readingMode,
    containerRef,
    contentRef,
    onPendingAnchorCleared: () => {
      crossChapterAnchorRef.current = null;
      setPendingAnchor(null);
    },
    primary: false,
  });

  // 兼容外部直接传入 pendingAnchor（如跨章 TOC 或嵌入式受控 props）。
  useLayoutEffect(() => {
    const crossedChapter = previousChapterRef.current !== currentChapterIndex;
    if (crossedChapter && pendingAnchor) {
      crossChapterAnchorRef.current = pendingAnchor;
    }
    previousChapterRef.current = currentChapterIndex;

    if (!pendingAnchor) return;
    const current = navigation.getSnapshot().intent;
    const alreadyPending =
      current &&
      ((current.type === 'anchor' && current.anchor === pendingAnchor) ||
        (current.type === 'toc' && current.anchor === pendingAnchor));
    if (alreadyPending) return;

    navigation.dispatch({
      type: 'anchor',
      bookId,
      anchor: pendingAnchor,
      chapterIndex: currentChapterIndex,
      fallbackToTop: crossedChapter || crossChapterAnchorRef.current === pendingAnchor,
    });
  }, [pendingAnchor, currentChapterIndex, baseHtml, contentReady, readingMode, bookId, navigation]);

  // Intercept internal and external links in EPUB content
  useLayoutEffect(() => {
    const el = contentRef.current;
    if (!el) return;

    const followLink = (e: MouseEvent, anchor: Element, allowPreview: boolean) => {
      const rawHref = anchor.getAttribute('href');
      if (!rawHref) return;

      // 统一处理外链与被禁用的 data:/blob: 链接
      if (handleReaderLinkClick(e, rawHref, { showToast }) !== 'unhandled') {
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

      const path = safeDecode(rawPath);
      const resolvedPath = resolvePath(getDir(currentChapter.href), path);
      const targetChapterIndex = rawPath
        ? chapters.findIndex(
            c =>
              matchEpubHref(c.href, resolvedPath) ||
              matchEpubHref(c.href, path) ||
              matchEpubHref(c.href, rawPath) ||
              c.id === path ||
              c.id === rawPath,
          )
        : currentChapterIndex;
      if (targetChapterIndex === -1) return;

      if (targetChapterIndex !== currentChapterIndex) {
        crossChapterAnchorRef.current = hash ?? null;
        navigation.dispatch({
          type: 'anchor',
          bookId,
          anchor: hash ?? null,
          chapterIndex: targetChapterIndex,
          fallbackToTop: true,
        });
        onChapterChange(targetChapterIndex);
        setPendingAnchor(hash ?? null);
        return;
      }

      if (!hash) return;
      const jump = () => {
        crossChapterAnchorRef.current = null;
        navigation.dispatch({
          type: 'anchor',
          bookId,
          anchor: hash,
          chapterIndex: currentChapterIndex,
        });
      };
      if (
        allowPreview &&
        onFootnotePreview &&
        anchor instanceof window.HTMLElement &&
        anchor.getAttribute(EPUB_NOTEREF_ATTR) === 'true'
      ) {
        const target = resolveAnchorElement(el, hash, 'epub');
        if (target) {
          onFootnotePreview({
            anchor,
            target,
            jump,
            followLink: (event, link) => followLink(event, link, false),
          });
          return;
        }
      }
      jump();
    };

    const handleLinkClick = (event: MouseEvent) => {
      const anchor = event.target instanceof window.Element ? event.target.closest('a') : null;
      if (anchor) followLink(event, anchor, true);
    };

    el.addEventListener('click', handleLinkClick);
    return () => el.removeEventListener('click', handleLinkClick);
  }, [
    chapters,
    currentChapter,
    currentChapterIndex,
    onChapterChange,
    setPendingAnchor,
    contentRef,
    readingMode,
    bookId,
    navigation,
    onFootnotePreview,
  ]);
}
