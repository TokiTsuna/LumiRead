import {
  isHorizontalScrollContainer,
  scrollReaderElement,
  scrollReaderToRatio,
} from '@/utils/readerScroll';
import { isTextBookFormat } from '@/utils/bookMetadata';

export { isHorizontalScrollContainer } from '@/utils/readerScroll';

/**
 * Safely finds a highlight mark element by ID.
 */
export function queryHighlightElement(
  highlightId: string,
  scope?: ParentNode | null,
): Element | null {
  const root = scope ?? (typeof document !== 'undefined' ? document : null);
  if (!root) return null;
  if (typeof CSS !== 'undefined' && CSS.escape) {
    return root.querySelector(`mark[data-highlight-id="${CSS.escape(highlightId)}"]`);
  }
  // DOM shims without CSS.escape still require exact matching, never raw
  // interpolation into a selector that persisted IDs can break out of.
  return (
    Array.from(root.querySelectorAll('mark[data-highlight-id]')).find(
      mark => mark.getAttribute('data-highlight-id') === highlightId,
    ) ?? null
  );
}

/**
 * Safely finds a search highlight mark element by matchIndex.
 */
export function querySearchHighlightElement(
  searchIndex: number,
  scope?: ParentNode | null,
): Element | null {
  const root = scope ?? (typeof document !== 'undefined' ? document : null);
  if (!root) return null;
  return root.querySelector(`mark.search-highlight[data-search-index="${searchIndex}"]`);
}

/** Query exactly once after the caller's matching Viewer commit. */
export function scrollToReaderTarget(
  query: () => Element | null,
  options: {
    scrollOptions?: ScrollIntoViewOptions;
    scrollContainer?: HTMLElement | null;
    onMissing?: () => void;
  } = {},
): boolean {
  const element = query();
  if (!element) {
    options.onMissing?.();
    return false;
  }
  revealFoldScope(element);
  scrollReaderElement(element, options.scrollOptions, options.scrollContainer);
  return true;
}

function headingLevel(element: Element): number {
  const match = /^H([1-6])$/i.exec(element.tagName);
  return match ? Number(match[1]) : 7;
}

/** Finds folded sections containing the target, from outermost to innermost, without mutations. */
export function collectFoldedHeadings(scope: Element, target: Element): Element[] {
  if (!scope.contains(target)) return [];
  const folded: Element[] = [];
  let current: Element | null = target;
  while (current && current !== scope) {
    // Folding affects following siblings. Each ancestor container therefore has
    // its own heading boundaries, independent of headings nested inside it.
    let boundaryLevel = headingLevel(current);
    let sibling = current.previousElementSibling;
    while (sibling) {
      const level = headingLevel(sibling);
      if (level < boundaryLevel) {
        boundaryLevel = level;
        if (sibling.matches('.reader-heading[data-section-folded="true"]')) folded.push(sibling);
      }
      sibling = sibling.previousElementSibling;
    }
    current = current.parentElement;
  }
  return folded.reverse();
}

const headingUnfolders = new WeakMap<Element, (headingIds: string[]) => void>();

/** Connects navigation to the folding owner of this reader content only. */
export function registerHeadingUnfolder(
  scope: Element,
  unfoldHeadings: (headingIds: string[]) => void,
): () => void {
  headingUnfolders.set(scope, unfoldHeadings);
  return () => {
    if (headingUnfolders.get(scope) === unfoldHeadings) headingUnfolders.delete(scope);
  };
}

/**
 * Idempotently reveals a target hidden inside a folded Markdown section.
 *
 * The scope's folding owner updates both its book state and DOM synchronously,
 * so later content restoration preserves navigation-driven unfolding.
 *
 * Returns true when the target is (or became) visible.
 */
export function revealFoldScope(target: Element): boolean {
  if (!target || typeof target.closest !== 'function') return false;
  const scope = target.closest('.reader-content');
  if (!scope) return false;

  for (
    let parent: Element | null = target.parentElement;
    parent && scope.contains(parent);
    parent = parent.parentElement
  ) {
    if (parent.matches('details:not([open])')) {
      const summary = Array.from(parent.children).find(child => child.tagName === 'SUMMARY');
      if (!summary?.contains(target)) (parent as HTMLDetailsElement).open = true;
    }
  }
  const isHidden = (): boolean => {
    for (
      let parent: Element | null = target;
      parent && scope.contains(parent);
      parent = parent.parentElement
    ) {
      if ((parent as HTMLElement).style?.display === 'none' || parent.hasAttribute('hidden'))
        return true;
    }
    return false;
  };
  if (isHidden()) {
    const headings = collectFoldedHeadings(scope, target);
    if (headings.length > 0) headingUnfolders.get(scope)?.(headings.map(heading => heading.id));
  }
  return !isHidden();
}

/** The owning Viewer must have committed its body before applying the ratio. */
export function scrollToReaderContainer(containerId: string, ratio: number): boolean {
  const container = typeof document === 'undefined' ? null : document.getElementById(containerId);
  if (!container) return false;
  scrollReaderToRatio(container, ratio);
  return true;
}

/**
 * Whether a TOC selection should defer updating `activeTocId` until the
 * reader's ScrollSpy actually reaches the target.
 *
 * Markdown and TXT have a heading-level ScrollSpy, so setting active immediately makes
 * the sidebar locator flash at the clicked item before the smooth scroll even
 * starts. EPUB has no heading-level ScrollSpy inside a chapter, so it keeps
 * the immediate update to preserve sub-item highlighting.
 */
export function shouldDeferTocActiveForFormat(format?: string): boolean {
  return isTextBookFormat(format);
}

/**
 * Pure DOM math: derive overall reading progress and chapter-local percent.
 */
/**
 * Pure ScrollSpy math: given headings sorted by ascending scroll-position
 * `top` (distance from the scroll container's content top), return the id of
 * the last heading whose top is at or above the threshold line
 * (`scrollTop + threshold`). Returns the first heading's id when none have
 * been reached yet (matching the legacy ScrollSpy default), or null for an
 * empty list. Callers pass cached positions so the hot scroll path never
 * calls `getBoundingClientRect()`.
 */
export function findActiveHeadingId(
  headings: { id: string; top: number }[],
  scrollTop: number,
  threshold = 120,
): string | null {
  if (headings.length === 0) return null;
  let low = 0;
  let high = headings.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (headings[mid].top <= scrollTop + threshold) low = mid + 1;
    else high = mid;
  }
  return headings[Math.max(0, low - 1)].id;
}

export function computeProgress(
  format: 'epub' | 'markdown',
  container: HTMLElement | null,
  epubChaptersLength: number,
  currentChapterIndex: number,
  chapterLengths?: number[],
): { currentProgress: number; chapterLocalPercent: number } {
  const horizontal = isHorizontalScrollContainer(container);
  const maxScroll = container
    ? horizontal
      ? container.scrollWidth - container.clientWidth
      : container.scrollHeight - container.clientHeight
    : 0;
  const scrollPosition = container
    ? horizontal
      ? Math.abs(container.scrollLeft)
      : container.scrollTop
    : 0;
  const containerPercent = maxScroll > 0 ? (scrollPosition / maxScroll) * 100 : 0;

  if (format === 'epub' && epubChaptersLength > 0) {
    const chapterLocalPercent = containerPercent;
    const hasWeights =
      Array.isArray(chapterLengths) && chapterLengths.length === epubChaptersLength;

    let currentProgress: number;
    if (hasWeights) {
      // Weight by chapter size so bookmark progress matches the reader's actual
      // weighted progress calculation (long chapters count more than short ones).
      const safeLengths = chapterLengths!.map(len => Math.max(1, len || 1));
      const totalBookLength = safeLengths.reduce((sum, len) => sum + len, 0);
      const accumulatedChars = safeLengths
        .slice(0, currentChapterIndex)
        .reduce((sum, len) => sum + len, 0);
      const currentChapterChars = safeLengths[currentChapterIndex] ?? 1;
      currentProgress =
        totalBookLength > 0
          ? ((accumulatedChars + (chapterLocalPercent / 100) * currentChapterChars) /
              totalBookLength) *
            100
          : 0;
    } else {
      currentProgress =
        ((currentChapterIndex + chapterLocalPercent / 100) / epubChaptersLength) * 100;
    }
    return { currentProgress, chapterLocalPercent };
  }

  return { currentProgress: containerPercent, chapterLocalPercent: 0 };
}

/**
 * Inverse of the weighted EPUB progress formula in `computeProgress`: given an
 * overall weighted percent (as persisted on a `Bookmark.location`), recover the
 * chapter index and chapter-local ratio.
 *
 * When `chapterLengths` is missing or malformed the legacy equal-chapter
 * formula is used instead, so old bookmarks without chapter metadata keep the
 * previous behavior.
 */
export function resolveWeightedProgress(
  percent: number,
  chapterLengths: number[] | undefined,
  chaptersCount: number,
): { chapterIndex: number; localRatio: number } {
  if (chaptersCount <= 0) return { chapterIndex: -1, localRatio: 0 };

  const safePercent = Number.isFinite(percent) ? Math.max(0, Math.min(100, percent)) : 0;
  const hasWeights = Array.isArray(chapterLengths) && chapterLengths.length === chaptersCount;

  if (!hasWeights) {
    const exact = (safePercent / 100) * chaptersCount;
    const chapterIndex = Math.min(chaptersCount - 1, Math.floor(exact));
    const localRatio = Math.max(0, Math.min(1, exact - chapterIndex));
    return { chapterIndex, localRatio };
  }

  const safeLengths = chapterLengths.map(len => Math.max(1, len || 1));
  const totalBookLength = safeLengths.reduce((sum, len) => sum + len, 0);
  const targetChars = (safePercent / 100) * totalBookLength;

  let accumulated = 0;
  for (let index = 0; index < safeLengths.length; index++) {
    const chapterLength = safeLengths[index];
    if (targetChars < accumulated + chapterLength || index === safeLengths.length - 1) {
      const localRatio =
        chapterLength > 0
          ? Math.max(0, Math.min(1, (targetChars - accumulated) / chapterLength))
          : 0;
      return { chapterIndex: index, localRatio };
    }
    accumulated += chapterLength;
  }

  return { chapterIndex: chaptersCount - 1, localRatio: 1 };
}
