/**
 * readerNavigation.ts - Navigation and retry-scroll pure utility functions.
 *
 * Replaces fixed one-shot setTimeout with bounded polling retries to handle
 * heavy chapter rendering latency without silent jump failures.
 */

export interface ScrollRetryOptions {
  maxRetries?: number;
  intervalMs?: number;
  scrollOptions?: ScrollIntoViewOptions;
}

/**
 * Safely finds a highlight mark element by ID.
 */
export function queryHighlightElement(highlightId: string): Element | null {
  if (typeof document === 'undefined') return null;
  const escaped = typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(highlightId) : highlightId;
  return (
    document.querySelector(`mark[data-highlight-id="${escaped}"]`) ||
    document.querySelector(`mark[data-highlight-id="${highlightId}"]`)
  );
}

/**
 * Safely finds a search highlight mark element by matchIndex.
 */
export function querySearchHighlightElement(searchIndex: number): Element | null {
  if (typeof document === 'undefined') return null;
  return (
    document.querySelector(`mark.search-highlight[data-search-index="${searchIndex}"]`) ||
    document.querySelector('mark.search-highlight')
  );
}

/**
 * Polls for an element using queryFn with bounded retries, then scrolls it into view.
 */
export function pollAndScrollToElement(
  queryFn: () => Element | null,
  options: ScrollRetryOptions = {}
): () => void {
  const {
    maxRetries = 5,
    intervalMs = 200,
    scrollOptions = { behavior: 'smooth', block: 'center' },
  } = options;

  let attempts = 0;
  let timerId: ReturnType<typeof setTimeout> | null = null;

  const tryFind = () => {
    const el = queryFn();
    if (el) {
      el.scrollIntoView(scrollOptions);
      return;
    }
    attempts++;
    if (attempts < maxRetries) {
      timerId = setTimeout(tryFind, intervalMs);
    }
  };

  timerId = setTimeout(tryFind, intervalMs);

  return () => {
    if (timerId) clearTimeout(timerId);
  };
}

/**
 * Polls for a scroll container and applies a scroll ratio with bounded retries.
 */
export function pollAndScrollContainer(
  containerId: string,
  ratio: number,
  options: { maxRetries?: number; intervalMs?: number } = {}
): () => void {
  const { maxRetries = 5, intervalMs = 200 } = options;
  let attempts = 0;
  let timerId: ReturnType<typeof setTimeout> | null = null;

  const tryScroll = () => {
    const container = typeof document !== 'undefined' ? document.getElementById(containerId) : null;
    if (container && container.scrollHeight > 0) {
      const { scrollHeight, clientHeight } = container;
      container.scrollTop = (scrollHeight - clientHeight) * ratio;
      return;
    }
    attempts++;
    if (attempts < maxRetries) {
      timerId = setTimeout(tryScroll, intervalMs);
    }
  };

  timerId = setTimeout(tryScroll, intervalMs);

  return () => {
    if (timerId) clearTimeout(timerId);
  };
}
