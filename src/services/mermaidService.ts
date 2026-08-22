import mermaid from 'mermaid';
import DOMPurify from 'dompurify';

let isInitialized = false;
let diagramCounter = 0;

// In-Memory SVG Cache keyed by `${theme}:${codeHash}` with capacity limit
const MAX_CACHE_SIZE = 120;
const svgCache = new Map<string, string>();

function setCachedSvg(key: string, svg: string) {
  if (svgCache.size >= MAX_CACHE_SIZE) {
    const oldestKey = svgCache.keys().next().value;
    if (oldestKey) svgCache.delete(oldestKey);
  }
  svgCache.set(key, svg);
}

// Concurrency-Safe Sequential Mutex Promise Queue
let renderQueue: Promise<any> = Promise.resolve();

interface ScheduledTask<T> {
  callerResult: Promise<T>;
  renderSettled: Promise<any>;
}

function scheduleRender<T>(task: () => ScheduledTask<T>): Promise<T> {
  let callerPromiseResolve!: (value: T | PromiseLike<T>) => void;
  let callerPromiseReject!: (reason?: any) => void;
  const returnedPromise = new Promise<T>((resolve, reject) => {
    callerPromiseResolve = resolve;
    callerPromiseReject = reject;
  });

  renderQueue = renderQueue.then(async () => {
    try {
      const { callerResult, renderSettled } = task();
      callerResult.then(callerPromiseResolve, callerPromiseReject);
      // Wait for underlying render execution and cleanup to fully settle before advancing the queue
      await renderSettled;
    } catch (err) {
      callerPromiseReject(err);
    }
  }, async () => {
    try {
      const { callerResult, renderSettled } = task();
      callerResult.then(callerPromiseResolve, callerPromiseReject);
      await renderSettled;
    } catch (err) {
      callerPromiseReject(err);
    }
  });

  return returnedPromise;
}

// Global initialization of Mermaid instance
export function initMermaidOnce(): void {
  if (isInitialized) return;
  try {
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: 'strict',
      suppressErrorRendering: true,
      logLevel: 'error',
      fontFamily: 'Inter, system-ui, sans-serif',
      flowchart: { useMaxWidth: true, htmlLabels: true, curve: 'basis' },
      sequence: { useMaxWidth: true },
      gantt: { useMaxWidth: true },
    });
    isInitialized = true;
  } catch (err) {
    console.warn('Mermaid global init warning:', err);
  }
}

// Unescape any HTML entities if present in raw string
function decodeEntities(str: string): string {
  return str
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

/**
 * Get pre-rendered SVG from in-memory cache for 0ms instant restoration
 */
export function getCachedMermaidSvg(rawCode: string, theme: string): string | null {
  const cleanCode = decodeEntities(rawCode.trim());
  if (!cleanCode) return null;
  const isDark = theme === 'dark' || theme === 'forest' || theme === 'amber';
  const cacheKey = `${isDark ? 'dark' : 'light'}:${cleanCode}`;
  return svgCache.get(cacheKey) || null;
}

export interface MermaidRenderResult {
  success: boolean;
  svg?: string;
  error?: string;
  code: string;
}

/**
 * Concurrency-safe, mutex-queued Mermaid SVG renderer with memory cache & timeout protection
 * Guarantees strictly at most 1 active render is running globally even when callers time out.
 */
export async function renderMermaidSvgSafe(rawCode: string, theme: string): Promise<MermaidRenderResult> {
  initMermaidOnce();

  const cleanCode = decodeEntities(rawCode.trim());
  if (!cleanCode) {
    return { success: false, error: 'Empty Mermaid code', code: rawCode };
  }

  const isDark = theme === 'dark' || theme === 'forest' || theme === 'amber';
  const cacheKey = `${isDark ? 'dark' : 'light'}:${cleanCode}`;

  // 1. Check in-memory cache (0ms instant return)
  const cachedSvg = svgCache.get(cacheKey);
  if (cachedSvg) {
    return { success: true, svg: cachedSvg, code: cleanCode };
  }

  // 2. Schedule in Mutex Queue with decoupled caller timeout vs queue advance
  return scheduleRender(() => {
    // Re-check cache in case another queued task just rendered the same diagram
    const doubleCheck = svgCache.get(cacheKey);
    if (doubleCheck) {
      const immediateResult = Promise.resolve<MermaidRenderResult>({
        success: true,
        svg: doubleCheck,
        code: cleanCode,
      });
      return {
        callerResult: immediateResult,
        renderSettled: Promise.resolve(),
      };
    }

    const chartId = `lumi_diag_${Date.now()}_${diagramCounter++}_${Math.random().toString(36).slice(2, 6)}`;
    const themePragma = `%%{init: {"theme": "${isDark ? 'dark' : 'neutral'}", "themeVariables": { "darkMode": ${isDark} }}}%%\n`;
    const finalCode = themePragma + cleanCode;

    const cleanupDom = () => {
      if (typeof document !== 'undefined') {
        const stray = document.querySelectorAll(`div[id^="d${chartId}"], div[id^="${chartId}"]`);
        stray.forEach(el => {
          if (el.parentElement === document.body) {
            el.remove();
          }
        });
      }
    };

    // The actual background render execution
    const underlyingRenderPromise = (async (): Promise<string> => {
      try {
        const { svg } = await mermaid.render(chartId, finalCode);
        return svg;
      } catch (e: any) {
        // Fallback: try rendering without theme pragma in case pragma is rejected by specific chart syntax
        try {
          const fallbackId = `${chartId}_fb`;
          const { svg } = await mermaid.render(fallbackId, cleanCode);
          return svg;
        } catch (fbErr: any) {
          throw new Error(fbErr?.message || e?.message || 'Mermaid Syntax Parse Error');
        }
      }
    })();

    let timeoutId: any;
    const timeoutPromise = new Promise<string>((_, reject) => {
      timeoutId = setTimeout(() => reject(new Error('Mermaid render timeout (4s)')), 4000);
    });

    // Caller result: race between underlying render and 4s timeout
    const callerResult = Promise.race([underlyingRenderPromise, timeoutPromise])
      .then(rawSvg => {
        // Sanitize SVG to strip any residual XSS vectors
        const svg = DOMPurify.sanitize(rawSvg, {
          USE_PROFILES: { svg: true, svgFilters: true },
          ADD_TAGS: ['foreignObject', 'style'],
          ADD_ATTR: [
            'class', 'viewBox', 'transform', 'x', 'y', 'width', 'height', 'rx', 'ry',
            'fill', 'stroke', 'stroke-width', 'stroke-dasharray', 'stroke-linecap', 'stroke-linejoin',
            'font-size', 'font-family', 'font-weight', 'text-anchor', 'dominant-baseline',
            'marker-end', 'marker-start', 'd', 'cx', 'cy', 'r', 'points', 'xmlns',
          ],
        });
        // Cache successful SVG
        setCachedSvg(cacheKey, svg);
        return { success: true, svg, code: cleanCode } as MermaidRenderResult;
      })
      .catch((err: any) => {
        const errorMsg = err?.message || '图表语法解析异常';
        return { success: false, error: errorMsg, code: cleanCode } as MermaidRenderResult;
      })
      .finally(() => {
        if (timeoutId) {
          clearTimeout(timeoutId);
        }
      });

    // Queue advance condition: wait until underlyingRenderPromise is settled (allSettled) + DOM cleanup
    const renderSettled = Promise.allSettled([underlyingRenderPromise]).then(() => {
      cleanupDom();
    });

    return {
      callerResult,
      renderSettled,
    };
  });
}

/**
 * Clear the in-memory SVG cache
 */
export function clearMermaidCache(): void {
  svgCache.clear();
}
