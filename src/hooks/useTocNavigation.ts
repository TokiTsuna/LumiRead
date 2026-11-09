import { useCallback } from 'react';
import { BookMetadata, TocItem } from '../types/reader';
import { EpubParseResult, matchEpubHref } from '../services/epubParser';
import { shouldDeferTocActiveForFormat } from '../utils/readerNavigation';

export interface EpubTocJump {
  chapterIndex?: number;
  hash?: string;
}

function safeDecode(s?: string): string {
  if (!s) return '';
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/**
 * Resolves an EPUB TOC item into an optional chapter change plus an anchor hash.
 * Returns null when the item references an unknown chapter path.
 */
export function resolveEpubTocJump(
  item: TocItem,
  epubParseResult: EpubParseResult,
  _currentChapterIndex: number,
): EpubTocJump | null {
  let rawPath = item.href || '';
  let rawHash = item.hash || '';

  if (!rawHash && rawPath.includes('#')) {
    const hashIdx = rawPath.indexOf('#');
    rawHash = rawPath.slice(hashIdx + 1);
    rawPath = rawPath.slice(0, hashIdx);
  }

  const path = safeDecode(rawPath);
  const hash = safeDecode(rawHash);

  if (path) {
    const chapterIdx = epubParseResult.chapters.findIndex(
      c =>
        matchEpubHref(c.href, path) ||
        matchEpubHref(c.href, rawPath) ||
        c.id === path ||
        c.id === rawPath,
    );
    if (chapterIdx === -1) return null;
    return {
      chapterIndex: chapterIdx,
      ...(hash ? { hash } : {}),
    };
  }

  if (hash) return { hash };
  return null;
}

export interface UseTocNavigationOptions {
  currentBook: BookMetadata | null;
  epubParseResult: EpubParseResult | null;
  currentChapterIndex: number;
  setCurrentChapterIndex: (index: number) => void;
  setPendingAnchor: (anchor: string | null) => void;
  setActiveTocId: (id: string | null) => void;
}

export function useTocNavigation(options: UseTocNavigationOptions): {
  scrollToSection(id: string): void;
  selectTocItem(item: TocItem): void;
} {
  const {
    epubParseResult,
    currentChapterIndex,
    setCurrentChapterIndex,
    setPendingAnchor,
    setActiveTocId,
  } = options;

  // B-21：只依赖派生 primitive（而非 currentBook 对象）。进度落库会重建
  // currentBook，若把对象放进 useCallback 依赖，selectTocItem 每次落库都换
  // 身份，进而让 ReaderContext 的 contextValue 与 Sidebar 等消费者失效。
  const currentBookFormat = options.currentBook?.format;

  const scrollToSection = useCallback(
    (id: string) => {
      setActiveTocId(id);
      const element = document.getElementById(id);
      if (element) {
        element.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    },
    [setActiveTocId],
  );

  const selectTocItem = useCallback(
    (item: TocItem) => {
      // Markdown: defer activeTocId to ScrollSpy so the sidebar locator does not
      // flash at the target before the smooth scroll reaches it.
      if (!shouldDeferTocActiveForFormat(currentBookFormat)) {
        setActiveTocId(item.id);
      }

      // Markdown jump
      if (currentBookFormat === 'markdown' && item.targetId) {
        const el = document.getElementById(item.targetId);
        if (el) {
          el.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      }

      // EPUB jump
      if (currentBookFormat === 'epub' && epubParseResult) {
        const jump = resolveEpubTocJump(item, epubParseResult, currentChapterIndex);
        if (!jump) return;

        if (jump.chapterIndex !== undefined && jump.chapterIndex !== currentChapterIndex) {
          setCurrentChapterIndex(jump.chapterIndex);
        }
        if (jump.hash) {
          setPendingAnchor(jump.hash);
        }
      }
    },
    [
      currentBookFormat,
      epubParseResult,
      currentChapterIndex,
      setCurrentChapterIndex,
      setPendingAnchor,
      setActiveTocId,
    ],
  );

  return { scrollToSection, selectTocItem };
}
