import { BookMetadata, TocItem } from '@/types/reader';
import type { EpubParseResult } from '@/services/epubParser';
import { matchEpubHref } from '@/utils/epubPaths';
import { revealFoldScope, shouldDeferTocActiveForFormat } from '@/utils/readerNavigation';
import { scrollReaderElement } from '@/utils/readerScroll';
import { safeDecodeURIComponent } from '@/utils/linkUtils';

export interface EpubTocJump {
  chapterIndex?: number;
  hash?: string;
}

function safeDecode(s?: string): string {
  if (!s) return '';
  return safeDecodeURIComponent(s);
}

/**
 * Resolves an EPUB TOC item into an optional chapter change plus an anchor hash.
 * Returns null when the item references an unknown chapter path.
 */
export function resolveEpubTocJump(
  item: TocItem,
  epubParseResult: EpubParseResult,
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

export function selectReaderTocItem(options: UseTocNavigationOptions, item: TocItem): void {
  const {
    epubParseResult,
    currentChapterIndex,
    setCurrentChapterIndex,
    setPendingAnchor,
    setActiveTocId,
  } = options;

  const currentBookFormat = options.currentBook?.format;

  // Markdown/TXT: defer activeTocId to ScrollSpy so the sidebar locator does not
  // flash at the target before the smooth scroll reaches it.
  if (!shouldDeferTocActiveForFormat(currentBookFormat)) {
    setActiveTocId(item.id);
  }

  // Markdown/TXT jump
  if ((currentBookFormat === 'markdown' || currentBookFormat === 'txt') && item.targetId) {
    const el = document.getElementById(item.targetId);
    if (el) {
      revealFoldScope(el);
      scrollReaderElement(el, { behavior: 'smooth', block: 'start' });
    }
  }

  // EPUB jump
  if (currentBookFormat === 'epub' && epubParseResult) {
    const jump = resolveEpubTocJump(item, epubParseResult);
    if (!jump) return;

    if (jump.chapterIndex !== undefined && jump.chapterIndex !== currentChapterIndex) {
      setCurrentChapterIndex(jump.chapterIndex);
    }
    if (jump.hash) {
      setPendingAnchor(jump.hash);
    }
  }
}
