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
 * Polls for an element with bounded retries, then scrolls it into view.
 * Returns a cancel handle; cancellation stops polling without scrolling.
 */
export function pollAndScrollToElement(
  queryFn: () => Element | null,
  options: ScrollRetryOptions = {},
): () => void {
  const {
    maxRetries = 5,
    intervalMs = 200,
    scrollOptions = { behavior: 'smooth', block: 'center' },
  } = options;

  const handle = pollUntil(queryFn, { attempts: maxRetries, intervalMs });
  void handle.promise.then(el => {
    if (el) el.scrollIntoView(scrollOptions);
  });
  return handle.cancel;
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
    return container && container.scrollHeight > 0 ? container : null;
  };

  const handle = pollUntil(queryContainer, { attempts: maxRetries, intervalMs });
  void handle.promise.then(container => {
    if (container) {
      const { scrollHeight, clientHeight } = container;
      container.scrollTop = (scrollHeight - clientHeight) * ratio;
    }
  });
  return handle.cancel;
}

/**
 * Whether a TOC selection should defer updating `activeTocId` until the
 * reader's ScrollSpy actually reaches the target.
 *
 * Markdown has a heading-level ScrollSpy, so setting active immediately makes
 * the sidebar locator flash at the clicked item before the smooth scroll even
 * starts. EPUB has no heading-level ScrollSpy inside a chapter, so it keeps
 * the immediate update to preserve sub-item highlighting.
 */
export function shouldDeferTocActiveForFormat(format?: string): boolean {
  return format === 'markdown';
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
  const maxScroll = container ? container.scrollHeight - container.clientHeight : 0;
  const containerPercent = maxScroll > 0 && container ? (container.scrollTop / maxScroll) * 100 : 0;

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
