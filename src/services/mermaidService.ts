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

function scheduleRender<T>(task: () => Promise<T>): Promise<T> {
  const result = renderQueue.then(task, task);
  renderQueue = result.catch(() => {});
  return result;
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

  // 2. Schedule in Mutex Queue to prevent global document.body collision
  return scheduleRender(async () => {
    // Re-check cache in case another queued task just rendered the same diagram
    const doubleCheck = svgCache.get(cacheKey);
    if (doubleCheck) {
      return { success: true, svg: doubleCheck, code: cleanCode };
    }

    const chartId = `lumi_diag_${Date.now()}_${diagramCounter++}_${Math.random().toString(36).slice(2, 6)}`;
    const themePragma = `%%{init: {"theme": "${isDark ? 'dark' : 'neutral'}", "themeVariables": { "darkMode": ${isDark} }}}%%\n`;
    const finalCode = themePragma + cleanCode;

    const renderPromise = (async () => {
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

    try {
      const rawSvg = await Promise.race([renderPromise, timeoutPromise]);
      // Sanitize SVG to strip any residual XSS vectors
      const svg = DOMPurify.sanitize(rawSvg, {
        USE_PROFILES: { svg: true, svgFilters: true },
        ADD_TAGS: ['foreignObject', 'style'],
        ADD_ATTR: ['class', 'viewBox', 'transform', 'x', 'y', 'width', 'height', 'rx', 'ry',
          'fill', 'stroke', 'stroke-width', 'stroke-dasharray', 'stroke-linecap', 'stroke-linejoin',
          'font-size', 'font-family', 'font-weight', 'text-anchor', 'dominant-baseline',
          'marker-end', 'marker-start', 'd', 'cx', 'cy', 'r', 'points', 'xmlns'],
      });
      // Cache successful SVG
      setCachedSvg(cacheKey, svg);
      return { success: true, svg, code: cleanCode };
    } catch (err: any) {
      const errorMsg = err?.message || '图表语法解析异常';
      return { success: false, error: errorMsg, code: cleanCode };
    } finally {
      if (timeoutId) {
        clearTimeout(timeoutId);
      }
      // Clean up any temporary or error elements inserted by Mermaid into document.body
      if (typeof document !== 'undefined') {
        const stray = document.querySelectorAll(`div[id^="d${chartId}"], div[id^="${chartId}"]`);
        stray.forEach(el => {
          if (el.parentElement === document.body) {
            el.remove();
          }
        });
      }
    }
  });
}

/**
 * Clear the in-memory SVG cache
 */
export function clearMermaidCache(): void {
  svgCache.clear();
}
