/**
 * readerNavigation.ts - Navigation, progress math, and retry-scroll utilities.
 *
 * Replaces fixed one-shot setTimeout with bounded polling retries to handle
 * heavy chapter rendering latency without silent jump failures.
 */

export interface ScrollRetryOptions {
  maxRetries?: number;
  intervalMs?: number;
  scrollOptions?: ScrollIntoViewOptions;
  /** Called when polling exhausts without finding the target. */
  onExhausted?: () => void;
}

export interface PollUntilOptions {
  attempts?: number;
  intervalMs?: number;
}

export interface PollHandle<T> {
  promise: Promise<T | null>;
  cancel: () => void;
}

function reportPollExhaustion(attempts: number, intervalMs: number): void {
  const msg = `[LumiRead poll] target not found after ${attempts} attempts (${intervalMs}ms interval)`;
  console.debug(msg);
  if (import.meta.env.DEV) {
    console.warn(msg);
  }
}

/**
 * Bounded polling primitive: resolves with the first non-null queryFn result,
 * or null when attempts are exhausted. Timer management and cancellation built in.
 */
export function pollUntil<T>(
  queryFn: () => T | null | undefined,
  opts: PollUntilOptions = {},
): PollHandle<T> {
  const { attempts = 5, intervalMs = 200 } = opts;

  let cancelled = false;
  let timerId: ReturnType<typeof setTimeout> | null = null;

  const promise = new Promise<T | null>(resolve => {
    let tried = 0;

    const attempt = () => {
      if (cancelled) return;
      const found = queryFn();
      tried++;
      if (found != null) {
        resolve(found);
        return;
      }
      if (tried >= attempts) {
        reportPollExhaustion(tried, intervalMs);
        resolve(null);
        return;
      }
      timerId = setTimeout(attempt, intervalMs);
    };

    attempt();
  });

  return {
    promise,
    cancel: () => {
      cancelled = true;
      if (timerId) clearTimeout(timerId);
    },
  };
}

/**
 * Safely finds a highlight mark element by ID.
 */
export function queryHighlightElement(highlightId: string): Element | null {
  if (typeof document === 'undefined') return null;
  if (typeof CSS !== 'undefined' && CSS.escape) {
    return document.querySelector(`mark[data-highlight-id="${CSS.escape(highlightId)}"]`);
  }
  // DOM shims without CSS.escape still require exact matching, never raw
  // interpolation into a selector that persisted IDs can break out of.
  return (
    Array.from(document.querySelectorAll('mark[data-highlight-id]')).find(
      mark => mark.getAttribute('data-highlight-id') === highlightId,
    ) ?? null
  );
}

/**
 * Safely finds a search highlight mark element by matchIndex.
 */
export function querySearchHighlightElement(searchIndex: number): Element | null {
  if (typeof document === 'undefined') return null;
  return document.querySelector(`mark.search-highlight[data-search-index="${searchIndex}"]`);
}

/**
 * Polls for an element with bounded retries, reveals its folded scope, then scrolls it into view.
 * Returns a cancel handle; cancellation stops polling and any queued scroll.
 * `onExhausted` fires when the attempts run out without finding the element,
 * so callers can surface a user-visible message instead of failing silently.
 */
export function pollAndScrollToElement(
  queryFn: () => Element | null,
  options: ScrollRetryOptions = {},
): () => void {
  const {
    maxRetries = 5,
    intervalMs = 200,
    scrollOptions = { behavior: 'smooth', block: 'center' },
    onExhausted,
  } = options;

  let cancelled = false;
  const handle = pollUntil(queryFn, { attempts: maxRetries, intervalMs });
  void handle.promise.then(el => {
    if (cancelled) return;
    if (el) {
      // Reveal after the poll hits: chapter rendering/highlight injection may
      // mount the target after navigation starts. This synchronously opens its
      // details/heading ancestors and measures layout before scrolling.
      revealFoldScope(el);
      el.scrollIntoView(scrollOptions);
    } else if (onExhausted) {
      onExhausted();
    }
  });
  return () => {
    cancelled = true;
    handle.cancel();
  };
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
  if (typeof document === 'undefined') return false;
  // Defensive: tests and callers may pass a non-Element placeholder (e.g. when
  // simulating a missing document); never throw, just report "not revealed".
  if (!target || typeof target.getClientRects !== 'function') return false;
  if (typeof target.closest !== 'function') return false;
  if (target.getClientRects().length > 0) return true;

  const scope = target.closest('.reader-content');
  if (!scope) return false;

  let details = target.closest<HTMLDetailsElement>('details:not([open])');
  while (details) {
    details.open = true;
    if (target.getClientRects().length > 0) return true;
    details = target.closest<HTMLDetailsElement>('details:not([open])');
  }
  const headings = collectFoldedHeadings(scope, target);
  if (headings.length > 0) headingUnfolders.get(scope)?.(headings.map(heading => heading.id));

  return target.getClientRects().length > 0;
}

/** Detect the paginated axis without depending on global DOM state. */
export function isHorizontalScrollContainer(container: HTMLElement | null): boolean {
  if (!container) return false;
  return (
    container.dataset?.readingMode === 'paginated' ||
    Boolean(container.closest?.('[data-reading-mode="paginated"]')) ||
    (container.scrollWidth > container.clientWidth &&
      container.scrollHeight <= container.clientHeight)
  );
}

/**
 * Polls for a scroll container and applies a scroll ratio with bounded retries.
 * Returns a cancel handle; cancellation stops polling without scrolling.
 */
export function pollAndScrollContainer(
  containerId: string,
  ratio: number,
  options: { maxRetries?: number; intervalMs?: number } = {},
): () => void {
  const { maxRetries = 5, intervalMs = 200 } = options;

  const queryContainer = () => {
    if (typeof document === 'undefined') return null;
    const container = document.getElementById(containerId);
    return container && (container.scrollWidth > 0 || container.scrollHeight > 0)
      ? container
      : null;
  };

  const handle = pollUntil(queryContainer, { attempts: maxRetries, intervalMs });
  void handle.promise.then(container => {
    if (container) {
      if (isHorizontalScrollContainer(container)) {
        container.scrollLeft = (container.scrollWidth - container.clientWidth) * ratio;
      } else {
        container.scrollTop = (container.scrollHeight - container.clientHeight) * ratio;
      }
    }
  });
  return handle.cancel;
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
  return format === 'markdown' || format === 'txt';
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
  let activeId: string | null = headings[0].id;
  for (const heading of headings) {
    if (heading.top <= scrollTop + threshold) {
      activeId = heading.id;
    } else {
      break; // headings are sorted by top ascending
    }
  }
  return activeId;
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
  const scrollPosition = container ? (horizontal ? container.scrollLeft : container.scrollTop) : 0;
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
