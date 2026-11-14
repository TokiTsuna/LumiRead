import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import type { RefObject } from 'react';
import { getCachedMermaidSvg, renderMermaidSvgSafe } from '../services/mermaidService';
import { escapeHtml } from '../utils/htmlUtils';

export interface UseMermaidHydrationOptions {
  contentRef: RefObject<HTMLElement | null>;
  settings: { enableMermaid: boolean; theme: string };
  /** Changes whenever React replaces the viewer's innerHTML. */
  contentVersion?: string;
}

export interface UseMermaidHydrationResult {
  hydrateMermaidContainers(): Promise<void>;
}

/**
 * Stale-render guard (B-19): a render result may only be painted while its
 * container is still mounted and waiting on this exact render and theme.
 * A caller timeout leaves the same render in error state; its late success
 * may recover that fallback, but never supersede a retry or disabled state.
 */
function isStillCurrentRender(
  container: HTMLElement,
  themeAtRender: string,
  renderId: string,
): boolean {
  const state = container.getAttribute('data-mermaid-rendered');
  return (
    container.isConnected &&
    (state === 'loading' || state === 'error') &&
    container.getAttribute('data-mermaid-render-id') === renderId &&
    container.getAttribute('data-mermaid-theme') === themeAtRender
  );
}

/**
 * useMermaidHydration
 *
 * Owns the native DOM hydration pipeline for Mermaid diagrams rendered by the
 * Markdown viewer: cache/theme checks, async rendering through the sequential
 * Mermaid mutex queue, graceful error fallback, and a MutationObserver that
 * re-hydrates containers added by later content updates.
 */
export function useMermaidHydration(
  options: UseMermaidHydrationOptions,
): UseMermaidHydrationResult {
  const { contentRef, settings, contentVersion } = options;
  const runIdRef = useRef(0);
  const renderIdRef = useRef(0);

  /**
   * Native DOM Hydration Pipeline for Mermaid Diagrams
   */
  const hydrateMermaidContainers = useCallback(async () => {
    if (!contentRef.current) return;
    const currentRunId = runIdRef.current;

    const containers = contentRef.current.querySelectorAll<HTMLElement>('.lumi-mermaid-container');
    if (containers.length === 0) return;

    // Check if Mermaid rendering is disabled in settings
    if (!settings.enableMermaid) {
      for (const container of Array.from(containers)) {
        if (container.getAttribute('data-mermaid-rendered') === 'disabled') continue;
        const rawEncoded = container.getAttribute('data-mermaid-code');
        if (!rawEncoded) continue;
        const bodyEl = container.querySelector<HTMLElement>('.lumi-mermaid-body');
        if (!bodyEl) continue;

        let rawCode = '';
        try {
          rawCode = decodeURIComponent(rawEncoded);
        } catch {
          rawCode = rawEncoded;
        }

        bodyEl.innerHTML = `
          <div class="w-full p-3 bg-black/20 border border-current/10 font-mono text-xs rounded-md text-left opacity-80">
            <div class="text-[10px] opacity-60 mb-1">// Mermaid 图表已禁用（可在设置中开启）</div>
            <pre class="overflow-x-auto text-[11px] p-2 bg-black/30 rounded border border-current/5 text-neutral-300 font-mono">${escapeHtml(rawCode)}</pre>
          </div>
        `;
        container.setAttribute('data-mermaid-rendered', 'disabled');
        container.setAttribute('data-mermaid-theme', settings.theme);
      }
      return;
    }

    for (const container of Array.from(containers)) {
      const rawEncoded = container.getAttribute('data-mermaid-code');
      if (!rawEncoded) continue;

      const bodyEl = container.querySelector<HTMLElement>('.lumi-mermaid-body');
      if (!bodyEl) continue;

      let rawCode = '';
      try {
        rawCode = decodeURIComponent(rawEncoded);
      } catch {
        rawCode = rawEncoded;
      }

      // Check current render state
      const currentThemeState = container.getAttribute('data-mermaid-rendered');
      const renderedTheme = container.getAttribute('data-mermaid-theme');
      const hasSvg = !!bodyEl.querySelector('svg');

      // 1. Instant Cache Check (0ms restore)
      const cachedSvg = getCachedMermaidSvg(rawCode, settings.theme);
      if (cachedSvg) {
        if (renderedTheme !== settings.theme || !hasSvg) {
          bodyEl.innerHTML = `<div data-lumi-diagram="" class="mermaid-svg-container w-full overflow-x-auto flex justify-center py-2">${cachedSvg}</div>`;
        }
        container.setAttribute('data-mermaid-rendered', 'rendered');
        container.setAttribute('data-mermaid-theme', settings.theme);
        continue;
      }

      // If already rendered with current theme and has SVG, skip
      if (currentThemeState === 'rendered' && renderedTheme === settings.theme && hasSvg) {
        continue;
      }

      // If a render is already in flight for the current theme, let it finish.
      // If the theme changed mid-flight, re-enqueue for the new theme instead
      // of skipping: the global serialized queue guarantees the new render
      // runs after the stale one, whose result the stale guard below discards.
      if (currentThemeState === 'loading') {
        if (
          renderedTheme === settings.theme &&
          container.getAttribute('data-mermaid-render-id')?.startsWith(`${currentRunId}:`)
        ) {
          continue;
        }
        container.setAttribute('data-mermaid-theme', settings.theme);
      }

      // If already errored for this theme, skip auto retry
      if (currentThemeState === 'error' && renderedTheme === settings.theme) {
        continue;
      }

      // 2. Asynchronous Render through Sequential Mutex Queue
      const renderId = `${currentRunId}:${++renderIdRef.current}`;
      container.setAttribute('data-mermaid-render-id', renderId);
      container.setAttribute('data-mermaid-rendered', 'loading');
      container.setAttribute('data-mermaid-theme', settings.theme);
      bodyEl.innerHTML = `
        <div class="lumi-mermaid-loading flex items-center gap-2 opacity-60 font-mono text-xs py-4">
          <span class="inline-block w-2 h-2 bg-swiss-red rounded-full animate-ping"></span>
          <span>RENDERING DIAGRAM...</span>
        </div>
      `;

      const themeAtRender = settings.theme;
      const isCurrentRender = (): boolean =>
        runIdRef.current === currentRunId &&
        isStillCurrentRender(container, themeAtRender, renderId) &&
        contentRef.current?.contains(bodyEl) === true;
      renderMermaidSvgSafe(rawCode, settings.theme, {
        // Late settlement (M12): the render outlived the caller timeout but may
        // still finish. It shares the unified stale-render guard below, so a
        // newer render, theme or disabled state is never overridden.
        onLateSettled: lateResult => {
          if (!isCurrentRender()) return;
          if (lateResult.success && lateResult.svg) {
            bodyEl.innerHTML = `<div data-lumi-diagram="" class="mermaid-svg-container w-full overflow-x-auto flex justify-center py-2">${lateResult.svg}</div>`;
            container.setAttribute('data-mermaid-rendered', 'rendered');
          }
        },
      })
        .then(result => {
          // Discard renders superseded by a theme switch, the disabled state or
          // an unmount: the DOM must never be painted from a stale result.
          if (!isCurrentRender()) return;

          if (result.success && result.svg) {
            bodyEl.innerHTML = `<div data-lumi-diagram="" class="mermaid-svg-container w-full overflow-x-auto flex justify-center py-2">${result.svg}</div>`;
            container.setAttribute('data-mermaid-rendered', 'rendered');
            container.setAttribute('data-mermaid-theme', themeAtRender);
          } else {
            // 3. Graceful Error Fallback with XSS escaping & manual retry button
            const errorMsg = result.error || '图表语法解析异常';
            bodyEl.innerHTML = `
            <div class="w-full p-4 border border-red-500/30 bg-red-500/5 rounded-md flex flex-col items-center justify-center text-center font-sans space-y-2">
              <div class="flex items-center gap-1.5 text-red-500 font-bold text-xs">
                <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" /></svg>
                <span>图表渲染异常</span>
              </div>
              <p class="text-[11px] text-red-500/80 font-mono break-all max-w-xl">${escapeHtml(errorMsg)}</p>
              <div class="flex items-center gap-2 mt-1">
                <button type="button" class="lumi-mermaid-retry-btn px-2.5 py-1 bg-red-500/10 hover:bg-red-500/20 text-red-600 dark:text-red-400 border border-red-500/30 rounded text-[11px] font-mono cursor-pointer transition-colors" title="重新尝试渲染此图表">
                  重试渲染
                </button>
              </div>
              <details class="w-full text-left text-xs opacity-75 mt-2">
                <summary class="cursor-pointer font-mono text-[10px] text-neutral-400 hover:text-neutral-200 uppercase select-none">// 查看图表源码</summary>
                <pre class="mt-2 p-3 bg-black/40 border border-current/10 font-mono text-[10px] overflow-x-auto leading-relaxed text-neutral-300">${escapeHtml(result.code)}</pre>
              </details>
            </div>
          `;
            container.setAttribute('data-mermaid-rendered', 'error');
            container.setAttribute('data-mermaid-theme', themeAtRender);
          }
        })
        .catch(err => {
          // Same guard: a failed old-theme render must not paint its error
          // fallback over a newer theme or the disabled placeholder.
          if (!isCurrentRender()) return;
          const errorMsg = err instanceof Error ? err.message : '图表渲染异常';
          bodyEl.innerHTML = `
          <div class="w-full p-4 border border-red-500/30 bg-red-500/5 rounded-md flex flex-col items-center justify-center text-center font-sans space-y-2">
            <div class="flex items-center gap-1.5 text-red-500 font-bold text-xs">
              <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" /></svg>
              <span>图表渲染异常</span>
            </div>
            <p class="text-[11px] text-red-500/80 font-mono break-all max-w-xl">${escapeHtml(errorMsg)}</p>
          </div>
        `;
          container.setAttribute('data-mermaid-rendered', 'error');
          container.setAttribute('data-mermaid-theme', themeAtRender);
        });
    }
  }, [settings.theme, settings.enableMermaid, contentRef]);

  // Invalidate callbacks on settings changes and unmount, even if their DOM
  // stays connected. A scan in the same run must still reuse pending renders.
  useLayoutEffect(() => {
    return () => {
      runIdRef.current += 1;
    };
  }, [hydrateMermaidContainers]);

  // Cache hits are restored synchronously before paint, including innerHTML
  // replacements caused by search/Highlight updates. Cache misses still use
  // the existing async queue and stale-render guards.
  useLayoutEffect(() => {
    hydrateMermaidContainers();
  }, [hydrateMermaidContainers, contentVersion]);

  // Guardian for containers inserted outside React commits.
  useEffect(() => {
    if (!contentRef.current) return;

    // Debounced scan scheduling (L11): the observer fires on EVERY subtree
    // mutation — including our own innerHTML writes (loading placeholders,
    // SVG wrappers, error fallbacks). Coalesce mutation bursts into a single
    // idle-time scan instead of re-scanning synchronously on each mutation.
    let scanScheduled = false;
    let scanTimerId: ReturnType<typeof setTimeout> | null = null;
    let idleHandle: number | null = null;

    const runScheduledScan = () => {
      scanScheduled = false;
      scanTimerId = null;
      idleHandle = null;
      hydrateMermaidContainers();
    };

    const scheduleScan = () => {
      if (scanScheduled) return;
      scanScheduled = true;
      if (typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function') {
        // timeout: 300 guarantees the scan still runs when rIC never fires
        // (hidden/minimized windows, 0×0 viewports, saturated main thread) —
        // this observer path is the only hydration channel after content
        // updates, so diagrams must not be stranded on "RENDERING DIAGRAM...".
        idleHandle = window.requestIdleCallback(runScheduledScan, { timeout: 300 });
      } else {
        scanTimerId = setTimeout(runScheduledScan, 0);
      }
    };

    const observer = new MutationObserver(mutations => {
      // Cheap pre-filter: only additions that could contain a mermaid
      // container justify a scan; self-triggered writes contain none.
      const relevant = mutations.some(m =>
        Array.from(m.addedNodes).some(node => {
          if (node.nodeType !== 1 /* Node.ELEMENT_NODE */) return false;
          const el = node as HTMLElement;
          return (
            el.classList.contains('lumi-mermaid-container') ||
            !!el.querySelector('.lumi-mermaid-container')
          );
        }),
      );
      if (!relevant) return;
      scheduleScan();
    });

    observer.observe(contentRef.current, {
      childList: true,
      subtree: true,
    });

    return () => {
      observer.disconnect();
      if (scanTimerId !== null) clearTimeout(scanTimerId);
      if (
        idleHandle !== null &&
        typeof window !== 'undefined' &&
        typeof window.cancelIdleCallback === 'function'
      ) {
        window.cancelIdleCallback(idleHandle);
      }
    };
  }, [hydrateMermaidContainers, contentRef]);

  return { hydrateMermaidContainers };
}
