import { waitForFontsReady } from '@/utils/fonts';
import { unrefTimer } from '@/utils/timers';

type ScrollAxis = 'vertical' | 'horizontal' | 'vertical-rl';
interface ScrollState {
  version: number;
  active?: { finish(notify: boolean): void };
}

const states = new WeakMap<HTMLElement, ScrollState>();
const USER_SCROLL_EVENTS = ['wheel', 'pointerdown', 'touchstart', 'keydown'] as const;
const SETTLED_EVENT = 'lumi-reader-scroll-settled';
export const READER_LAYOUT_CHANGE_EVENT = 'lumi-layout-change';
/** A quiet-period watchdog for engines that omit scrollend; never a DOM-readiness delay. */
export const SCROLL_IDLE_FALLBACK_MS = 180;

/** 仅由 Mermaid 水合、标题折叠等明确影响排版的变更派发，供分页测量监听。 */
export function dispatchReaderLayoutChange(target: Element | null | undefined): void {
  if (!target) return;
  const EventConstructor = target.ownerDocument?.defaultView?.Event;
  if (EventConstructor) {
    target.dispatchEvent(new EventConstructor(READER_LAYOUT_CHANGE_EVENT, { bubbles: true }));
  }
}

function scrollState(container: HTMLElement): ScrollState {
  let state = states.get(container);
  if (!state) {
    state = { version: 0 };
    states.set(container, state);
  }
  return state;
}

export function isHorizontalScrollContainer(container: HTMLElement | null): boolean {
  return (
    !!container &&
    (container.dataset?.writingMode === 'vertical-rl' ||
      container.dataset?.readingMode === 'paginated' ||
      !!container.closest?.('[data-reading-mode="paginated"]') ||
      (container.scrollWidth > container.clientWidth &&
        container.scrollHeight <= container.clientHeight))
  );
}

export function isReaderScrollPending(container: HTMLElement): boolean {
  return !!states.get(container)?.active;
}

function notifySettled(container: HTMLElement): void {
  const EventConstructor = container.ownerDocument?.defaultView?.Event;
  if (EventConstructor) container.dispatchEvent(new EventConstructor(SETTLED_EVENT));
}

function interrupt(container: HTMLElement): void {
  const state = scrollState(container);
  state.version++;
  state.active?.finish(true);
}

/** User input cancels both smooth-scroll suppression and a pending font-dependent restoration. */
export function observeReaderScroll(
  container: HTMLElement,
  onScroll: () => void,
  onUserInput: () => void = () => {},
): () => void {
  const handleScroll = (): void => {
    if (!isReaderScrollPending(container)) onScroll();
  };
  const handleInput = (): void => {
    interrupt(container);
    onUserInput();
  };
  container.addEventListener('scroll', handleScroll, { passive: true });
  container.addEventListener(SETTLED_EVENT, handleScroll);
  for (const event of USER_SCROLL_EVENTS)
    container.addEventListener(event, handleInput, { passive: true });
  return () => {
    container.removeEventListener('scroll', handleScroll);
    container.removeEventListener(SETTLED_EVENT, handleScroll);
    for (const event of USER_SCROLL_EVENTS) container.removeEventListener(event, handleInput);
    scrollState(container).active?.finish(false);
  };
}

function programmaticScroll(
  container: HTMLElement,
  axis: ScrollAxis,
  target: number,
  perform: () => void,
  smooth: boolean,
): void {
  const state = scrollState(container);
  state.active?.finish(false);
  state.version++;
  if (!smooth) {
    perform();
    notifySettled(container);
    return;
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const transaction = {
    finish(notify: boolean): void {
      if (state.active !== transaction) return;
      if (timer !== undefined) clearTimeout(timer);
      container.removeEventListener('scroll', onScroll);
      container.removeEventListener('scrollend', onEnd);
      for (const event of USER_SCROLL_EVENTS) container.removeEventListener(event, onInput);
      state.active = undefined;
      if (notify) notifySettled(container);
    },
  };
  const onEnd = (event?: Event): void => {
    if (!event || event.target === container) transaction.finish(true);
  };
  const onInput = (): void => {
    if (state.active === transaction) interrupt(container);
  };
  const armWatchdog = (): void => {
    if (timer !== undefined) clearTimeout(timer);
    timer = setTimeout(onEnd, SCROLL_IDLE_FALLBACK_MS);
    unrefTimer(timer);
  };
  const onScroll = (): void => {
    const offset = axis === 'horizontal' ? container.scrollLeft : container.scrollTop;
    if (Math.abs(offset - target) <= 1) onEnd();
    else armWatchdog();
  };
  state.active = transaction;
  container.addEventListener('scroll', onScroll, { passive: true });
  container.addEventListener('scrollend', onEnd);
  for (const event of USER_SCROLL_EVENTS)
    container.addEventListener(event, onInput, { passive: true });
  armWatchdog();
  try {
    perform();
    if (state.active === transaction) onScroll();
  } catch (error) {
    transaction.finish(false);
    throw error;
  }
}

export function getReaderScrollMetrics(container: HTMLElement, axis?: ScrollAxis) {
  const reversed = axis === 'vertical-rl' || container.dataset?.writingMode === 'vertical-rl';
  const horizontal =
    reversed || (axis ? axis === 'horizontal' : isHorizontalScrollContainer(container));
  const size = horizontal ? container.clientWidth : container.clientHeight;
  const extent = Math.max(0, (horizontal ? container.scrollWidth : container.scrollHeight) - size);
  const offset = reversed
    ? Math.abs(container.scrollLeft)
    : horizontal
      ? container.scrollLeft
      : container.scrollTop;
  return { horizontal, reversed, size, extent, offset };
}

/** Consecutive pages are separated by the same gap as the columns within a page. */
export function getReaderPageStep(container: HTMLElement, content: HTMLElement | null): number {
  const width = Math.max(1, container.clientWidth);
  if (container.dataset?.writingMode === 'vertical-rl') return width;
  if (!content || typeof getComputedStyle !== 'function') return width;
  try {
    const style = getComputedStyle(content);
    const gap = Number.parseFloat(style.columnGap || style.gap || '0');
    return width + (Number.isFinite(gap) ? Math.max(0, gap) : 0);
  } catch {
    return width;
  }
}

export function normalizeScrollRatio(ratio: number): number {
  return Math.max(0, Math.min(1, Number.isFinite(ratio) ? ratio : 0));
}

export function scrollReaderToRatio(
  container: HTMLElement,
  ratio: number,
  axis?: ScrollAxis,
): void {
  const { horizontal, extent, reversed } = getReaderScrollMetrics(container, axis);
  const target = (reversed ? -extent : extent) * normalizeScrollRatio(ratio);
  programmaticScroll(
    container,
    horizontal ? 'horizontal' : 'vertical',
    target,
    () => {
      container[horizontal ? 'scrollLeft' : 'scrollTop'] = target;
    },
    false,
  );
}

export function getReaderElementScrollOffset(
  element: Element,
  container: HTMLElement,
  block?: ScrollLogicalPosition,
): number {
  const { horizontal, reversed, offset, extent } = getReaderScrollMetrics(container);
  const rect = element.getBoundingClientRect();
  const viewport = container.getBoundingClientRect();
  let target = offset + (horizontal ? rect.left - viewport.left : rect.top - viewport.top);
  if (horizontal) {
    if (rect.left >= viewport.left && rect.right <= viewport.right) target = offset;
    else {
      const distance =
        rect.right > viewport.right ? rect.right - viewport.right : rect.left - viewport.left;
      target = offset + (reversed ? -distance : distance);
    }
  } else if (block === 'center') target -= (container.clientHeight - rect.height) / 2;
  return Math.max(0, Math.min(extent, target));
}

/** Call only after the owning Viewer has committed the matching body version. */
export function scrollReaderElement(
  element: Element,
  options: ScrollIntoViewOptions = { behavior: 'smooth', block: 'center' },
  scrollContainer?: HTMLElement | null,
  beforeScroll?: (container: HTMLElement, target: number) => void,
): void {
  const container =
    scrollContainer ?? element.closest?.<HTMLElement>('[data-reader-viewport="true"]');
  if (!container) {
    element.scrollIntoView(options);
    return;
  }
  const horizontal = isHorizontalScrollContainer(container);
  const target = getReaderElementScrollOffset(element, container, options.block);
  beforeScroll?.(container, target);
  programmaticScroll(
    container,
    horizontal ? 'horizontal' : 'vertical',
    container.dataset?.writingMode === 'vertical-rl' ? -target : target,
    () => element.scrollIntoView(options),
    options.behavior === 'smooth',
  );
}

/** Convert vertical wheel motion on a `vertical-rl` viewport into leftward column scrolling. */
export function attachVerticalWheelScroll(container: HTMLElement): () => void {
  const handleWheel = (event: WheelEvent): void => {
    if (
      event.defaultPrevented ||
      event.ctrlKey ||
      event.metaKey ||
      container.dataset?.writingMode !== 'vertical-rl' ||
      event.deltaY === 0 ||
      Math.abs(event.deltaY) <= Math.abs(event.deltaX)
    ) {
      return;
    }
    const delta =
      event.deltaMode === 1
        ? event.deltaY * 40
        : event.deltaMode === 2
          ? event.deltaY * (container.clientWidth || 400)
          : event.deltaY;
    event.preventDefault();
    container.scrollLeft -= delta;
  };
  container.addEventListener('wheel', handleWheel, { passive: false });
  return () => container.removeEventListener('wheel', handleWheel);
}

/** Font readiness is a real layout barrier; an epoch prevents late restoration from undoing newer intent. */
export function restoreReaderScroll(
  container: HTMLElement,
  ratio: number,
  axis: ScrollAxis,
  onComplete: () => void,
): () => void {
  const state = scrollState(container);
  const version = state.version;
  let cancelled = false;
  void waitForFontsReady().then(() => {
    if (cancelled) return;
    if (state.version === version) scrollReaderToRatio(container, ratio, axis);
    onComplete();
  });
  return () => {
    cancelled = true;
  };
}
