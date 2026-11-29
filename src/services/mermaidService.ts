import type { MermaidConfig } from 'mermaid';
import type { MermaidLook } from '@/schemas/reader';
import { getMermaidThemeVariables, resolveMermaidTheme } from '@/services/mermaidTheme';
import { sanitizeSafe } from '@/utils/sanitizeFactory';

/**
 * B-20：Mermaid（约 700kB）不再静态进入首屏模块图。API 本来就是异步的，
 * 在首次真正渲染图表时才动态 import；`getCachedMermaidSvg` / `sanitizeSvg`
 * 等同步接口不会触发下载。
 */
type MermaidApi = typeof import('mermaid').default;

let isInitialized = false;
let initPromise: Promise<void> | null = null;
let mermaidApi: MermaidApi | null = null;
let mermaidLoadPromise: Promise<MermaidApi> | null = null;
let diagramCounter = 0;

async function loadMermaid(): Promise<MermaidApi> {
  if (mermaidApi) return mermaidApi;
  mermaidLoadPromise ??= import('mermaid')
    .then(mod => {
      mermaidApi = mod.default;
      return mod.default;
    })
    .catch(err => {
      // 失败的动态 import 不永久缓存：下次渲染仍可重试加载。
      mermaidLoadPromise = null;
      throw err;
    });
  return mermaidLoadPromise;
}

// In-Memory SVG Cache keyed by `${theme}:${look}:${hash64(cleanCode)}:${cleanCode.length}`.
// Entries store `{ svg, bytes }` so LRU eviction adjusts the budget in O(1) without
// re-encoding evicted SVGs through TextEncoder.
const CACHE_TOTAL_BYTES = 24 * 1024 * 1024;
const CACHE_MAX_ENTRY_BYTES = 2 * 1024 * 1024;

interface CachedSvgEntry {
  svg: string;
  bytes: number;
}

const svgCache = new Map<string, CachedSvgEntry>();
let cachedBytes = 0;
const byteEncoder = new TextEncoder();

function measureSvgBytes(svg: string): number {
  return byteEncoder.encode(svg).length;
}

/** Drop one entry and keep the running byte total exact in O(1). */
function deleteCachedSvg(key: string): void {
  const existing = svgCache.get(key);
  if (existing === undefined) return;
  cachedBytes -= existing.bytes;
  svgCache.delete(key);
}

/** Cache hit: re-insert to move the key to the most-recently-used end. */
function readCachedSvg(key: string): string | null {
  const cached = svgCache.get(key);
  if (cached === undefined) return null;
  svgCache.delete(key);
  svgCache.set(key, cached);
  // Byte total is unchanged by a recency refresh, so cachedBytes stays exact.
  return cached.svg;
}

function setCachedSvg(key: string, svg: string): void {
  const bytes = measureSvgBytes(svg);
  // Replacing an existing key first keeps the byte total from double-counting.
  deleteCachedSvg(key);
  // Oversized single entries are not cached at all: they must not evict the
  // resident diagrams just to occupy the budget alone.
  if (bytes > CACHE_MAX_ENTRY_BYTES) return;
  svgCache.set(key, { svg, bytes });
  cachedBytes += bytes;
  while (cachedBytes > CACHE_TOTAL_BYTES) {
    const oldestKey = svgCache.keys().next().value;
    if (oldestKey === undefined) break;
    deleteCachedSvg(oldestKey);
  }
}

/**
 * 64-bit dual-lane hash over UTF-16 code units (two independent 32-bit FNV-1a/Murmur lanes),
 * paired with code length so cached entries never retain diagram source text while
 * eliminating 32-bit birthday collisions.
 */
function hash64(code: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0xdeadbeef ^ code.length;
  for (let i = 0; i < code.length; i += 1) {
    const ch = code.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + ((i & 0xff) << 8);
    h2 = Math.imul(h2, 0x5bd1e995);
    h2 ^= h2 >>> 13;
  }
  h1 ^= h1 >>> 16;
  h2 ^= h2 >>> 15;
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

function buildCacheKey(cleanCode: string, theme: string, look: MermaidLook): string {
  return `${resolveMermaidTheme(theme)}:${look}:${hash64(cleanCode)}:${cleanCode.length}`;
}

// Concurrency-Safe Sequential Mutex Promise Queue
let renderQueue: Promise<void> = Promise.resolve();

interface ScheduledTask<T> {
  callerResult: Promise<T>;
  renderSettled: Promise<unknown>;
}

function scheduleRender<T>(task: () => ScheduledTask<T>): Promise<T> {
  let callerPromiseResolve!: (value: T | PromiseLike<T>) => void;
  let callerPromiseReject!: (reason?: unknown) => void;
  const returnedPromise = new Promise<T>((resolve, reject) => {
    callerPromiseResolve = resolve;
    callerPromiseReject = reject;
  });

  const runner = async () => {
    try {
      const { callerResult, renderSettled } = task();
      callerResult.then(callerPromiseResolve, callerPromiseReject);
      // Wait for underlying render execution or hard limit to settle before advancing the queue
      await renderSettled;
    } catch (err) {
      callerPromiseReject(err);
    }
  };

  renderQueue = renderQueue.then(runner, runner);

  return returnedPromise;
}

const BASE_CONFIG: MermaidConfig = {
  startOnLoad: false,
  securityLevel: 'strict',
  suppressErrorRendering: true,
  logLevel: 'error',
  fontFamily: 'Inter, system-ui, sans-serif',
  // Secure keys are removed recursively from Mermaid frontmatter/directives.
  secure: [
    'secure',
    'securityLevel',
    'startOnLoad',
    'maxTextSize',
    'suppressErrorRendering',
    'maxEdges',
    'htmlLabels',
    'theme',
    'themeVariables',
    'themeCSS',
    'look',
    'handDrawnSeed',
    'arrowMarkerAbsolute',
  ],
  htmlLabels: false,
  flowchart: { useMaxWidth: true, htmlLabels: false, curve: 'basis' },
  sequence: { useMaxWidth: true },
  gantt: { useMaxWidth: true },
};

let nativeRenderQueue: Promise<unknown> = Promise.resolve();
let nativeAppearance = '';

function renderWithAppearance(id: string, code: string, theme: string, look: MermaidLook) {
  // Mermaid already serializes native rendering. Serialize site configuration with it,
  // including when a caller times out before the native render has completed.
  const task = nativeRenderQueue.then(async () => {
    await initMermaidOnce();
    const mermaid = await loadMermaid();
    const appearance = `${resolveMermaidTheme(theme)}:${look}`;
    if (appearance !== nativeAppearance) {
      mermaid.initialize({
        ...BASE_CONFIG,
        theme: 'base',
        themeVariables: getMermaidThemeVariables(theme),
        look,
        handDrawnSeed: 1,
      });
      nativeAppearance = appearance;
    }
    return mermaid.render(id, code);
  });
  nativeRenderQueue = task.catch(() => undefined);
  return task;
}

export function initMermaidOnce(): Promise<void> {
  if (isInitialized) return Promise.resolve();
  initPromise ??= (async () => {
    try {
      const mermaid = await loadMermaid();
      mermaid.initialize(BASE_CONFIG);
      isInitialized = true;
    } catch (err) {
      console.warn('Mermaid global init warning:', err);
      initPromise = null;
    }
  })();
  return initPromise;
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
export function getCachedMermaidSvg(
  rawCode: string,
  theme: string,
  look: MermaidLook = 'classic',
): string | null {
  const cleanCode = decodeEntities(rawCode.trim());
  if (!cleanCode) return null;
  return readCachedSvg(buildCacheKey(cleanCode, theme, look));
}

export interface MermaidRenderResult {
  success: boolean;
  svg?: string;
  error?: string;
  code: string;
}

export const MERMAID_DOMPURIFY_CONFIG = {
  BLOCK_REMOTE_RESOURCES: true,
  // Native text/tspan and SVG presentation/style attributes stay allowed;
  // HTML labels are disabled at initialization instead of widening this profile.
  USE_PROFILES: { svg: true, svgFilters: true },
  // 'style' is intentionally NOT allowed: injected <style> is scoped to the
  // diagram container instead (see sanitizeSvg) so CSS cannot leak document-wide.
  ADD_TAGS: ['foreignObject'], // Legacy SVGs degrade to text without admitting nested HTML.
  ADD_ATTR: [
    'class',
    'viewBox',
    'transform',
    'x',
    'y',
    'width',
    'height',
    'rx',
    'ry',
    'fill',
    'stroke',
    'stroke-width',
    'stroke-dasharray',
    'stroke-linecap',
    'stroke-linejoin',
    'font-size',
    'font-family',
    'font-weight',
    'text-anchor',
    'dominant-baseline',
    'marker-end',
    'marker-start',
    'd',
    'cx',
    'cy',
    'r',
    'points',
    'xmlns',
  ],
};

// --- Scoped <style> handling (M13) ---
// Injected diagram CSS must only apply inside [data-lumi-diagram] containers,
// and must never reference remote resources (offline reader: no callbacks).
const LUMI_DIAGRAM_SCOPE_ATTR = 'data-lumi-diagram';
const LUMI_DIAGRAM_SCOPE_SELECTOR = `[${LUMI_DIAGRAM_SCOPE_ATTR}]`;
const STYLE_BLOCK_PATTERN = /<style[^>]*>([\s\S]*?)<\/style>/gi;

const LOCAL_CSS_URL = /^(?:#[\w.:-]+|data:image\/(?:png|jpeg|gif|webp);base64,[a-z0-9+/=]+)$/i;

/** Preserve native SVG paint servers and embedded raster images. */
export function stripMermaidCssExternalReferences(css: string): string {
  const uncommented = css.replace(/\/\*[\s\S]*?\*\//g, '');
  if (/\\(?!3c )|(?:image-set|src)\s*\(/i.test(uncommented)) return '';
  return uncommented
    .replace(/@import[^;{]*(?:;|$)/gi, '')
    .replace(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*))\)/gi, (match, double, single, bare) =>
      LOCAL_CSS_URL.test((double ?? single ?? bare).trim()) ? match : 'none',
    );
}

/** Prefix one selector with the diagram scope; ':root' becomes the scope itself. Idempotent. */
function scopeSelector(selector: string): string {
  if (!selector) return '';
  if (selector === ':root') return LUMI_DIAGRAM_SCOPE_SELECTOR;
  if (selector === LUMI_DIAGRAM_SCOPE_SELECTOR) return selector;
  const descendant = selector.startsWith(`${LUMI_DIAGRAM_SCOPE_SELECTOR} `)
    ? selector.slice(LUMI_DIAGRAM_SCOPE_SELECTOR.length).trimStart()
    : selector;
  return /^[+~>]/.test(descendant) ? '' : `${LUMI_DIAGRAM_SCOPE_SELECTOR} ${descendant}`;
}

function scopeSelectorList(selectorList: string): string {
  return selectorList
    .split(',')
    .map(part => part.trim())
    .map(scopeSelector)
    .filter(Boolean)
    .join(', ');
}

/**
 * Prefix every rule selector with the diagram container attribute. @media/@supports
 * blocks are scoped recursively; @keyframes keep their inner content.
 * Defensive string transform, not a full
 * CSS parser: mermaid emits plain rule blocks.
 */
function scopeCss(css: string): string {
  let out = '';
  let i = 0;
  while (i < css.length) {
    const braceStart = css.indexOf('{', i);
    if (braceStart === -1) {
      break;
    }
    const prelude = css.slice(i, braceStart).trim();
    let depth = 1;
    let j = braceStart + 1;
    while (j < css.length && depth > 0) {
      const ch = css[j];
      if (ch === '{') depth++;
      else if (ch === '}') depth--;
      j++;
    }
    const bodyEnd = depth === 0 ? j - 1 : css.length;
    const body = css.slice(braceStart + 1, bodyEnd);
    if (prelude.startsWith('@')) {
      if (/^@(?:media|supports)\b/i.test(prelude)) {
        out += `${prelude} {${scopeCss(body)}}`;
      } else if (/^@(?:-webkit-)?keyframes\b/i.test(prelude)) {
        out += `${prelude} {${body}}`;
      }
    } else if (!body.includes('{')) {
      const scoped = scopeSelectorList(prelude);
      if (scoped) {
        out += `${scoped} {${body}}`;
      }
    }
    i = bodyEnd + 1;
  }
  return out;
}

export function sanitizeSvg(rawSvg: string): string {
  // 1. Extract <style> blocks before DOMPurify (which no longer admits <style>),
  //    so the CSS is handled by the scoping pipeline below instead.
  const cssTexts: string[] = [];
  const svgWithoutStyles = rawSvg.replace(STYLE_BLOCK_PATTERN, (_match, css: string) => {
    cssTexts.push(css);
    return '';
  });

  // 2. Sanitize the style-less SVG with the strict whitelist.
  const sanitizedSvg = sanitizeSafe(svgWithoutStyles, MERMAID_DOMPURIFY_CONFIG);
  const svgOpenMatch = sanitizedSvg.match(/<svg\b[^>]*>/i);
  if (!svgOpenMatch || typeof svgOpenMatch.index !== 'number') return sanitizedSvg;

  // 3. Scope the extracted CSS and stitch it back into the sanitized SVG.
  if (cssTexts.length === 0) return sanitizedSvg;

  const scopedCss = cssTexts
    .map(css => scopeCss(stripMermaidCssExternalReferences(css)))
    .filter(css => css.trim().length > 0)
    .join('\n');
  if (!scopedCss) return sanitizedSvg;

  // Escape closing-tag sequences so the CSS cannot terminate the <style> element early.
  const safeCss = scopedCss.replace(/</g, '\\3c ');
  const styleBlock = `<style>${safeCss}</style>`;

  const insertAt = svgOpenMatch.index + svgOpenMatch[0].length;
  return sanitizedSvg.slice(0, insertAt) + styleBlock + sanitizedSvg.slice(insertAt);
}

// --- Decoupled timeout knobs (M12) ---
// Hard limit: how long ONE render slot may block the global mutex queue before
// the queue abandons it (a hung render leaks once, the queue stays live).
export const MERMAID_DEFAULT_HARD_LIMIT_MS = 15000;
// Caller timeout: how long callers wait for their own result. A late success
// still lands in cache and is delivered via `onLateSettled` (never dropped).
export const MERMAID_DEFAULT_CALLER_TIMEOUT_MS = 15000;

export interface MermaidRenderOptions {
  look?: MermaidLook;
  hardLimitTimeoutMs?: number;
  callerTimeoutMs?: number;
  renderFn?: (id: string, code: string) => Promise<{ svg: string }>;
  onLateSettled?: (result: MermaidRenderResult) => void;
}

/**
 * Concurrency-safe, mutex-queued Mermaid SVG renderer with memory cache & timeout protection
 * Guarantees strictly at most 1 active render is running globally even when callers time out.
 * Hard limit (default 15s) unblocks the mutex queue if mermaid.render hangs indefinitely.
 */
export async function renderMermaidSvgSafe(
  rawCode: string,
  theme: string,
  options: MermaidRenderOptions = {},
): Promise<MermaidRenderResult> {
  const {
    look = 'classic',
    hardLimitTimeoutMs = MERMAID_DEFAULT_HARD_LIMIT_MS,
    callerTimeoutMs = MERMAID_DEFAULT_CALLER_TIMEOUT_MS,
    renderFn: customRenderFn,
    onLateSettled,
  } = options;
  // The caller never waits past the hard limit: by then the queue slot is
  // abandoned, so the caller settles with a timeout while a late success is
  // still delivered afterwards (cache + onLateSettled).
  const effectiveCallerTimeoutMs = Math.min(callerTimeoutMs, hardLimitTimeoutMs);

  const cleanCode = decodeEntities(rawCode.trim());
  if (!cleanCode) {
    return { success: false, error: 'Empty Mermaid code', code: rawCode };
  }

  const cacheKey = buildCacheKey(cleanCode, theme, look);

  // 1. Check in-memory cache (0ms instant return)
  const cachedSvg = readCachedSvg(cacheKey);
  if (cachedSvg) {
    return { success: true, svg: cachedSvg, code: cleanCode };
  }

  // 2. Schedule in Mutex Queue with decoupled caller timeout vs queue advance
  return scheduleRender(() => {
    // Re-check cache in case another queued task just rendered the same diagram
    const doubleCheck = readCachedSvg(cacheKey);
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

    const cleanupDom = () => {
      if (typeof document !== 'undefined') {
        try {
          const stray = document.querySelectorAll(`div[id^="d${chartId}"], div[id^="${chartId}"]`);
          stray.forEach(el => {
            if (el.parentElement === document.body) {
              el.remove();
            }
          });
        } catch {
          // ignore DOM cleanup exceptions
        }
      }
    };

    const underlyingRenderPromise = (
      customRenderFn
        ? customRenderFn(chartId, cleanCode)
        : renderWithAppearance(chartId, cleanCode, theme, look)
    ).then(({ svg }) => svg);

    let callerTimedOut = false;
    let callerTimeoutId: ReturnType<typeof setTimeout> | null = null;
    const callerTimeoutPromise = new Promise<never>((_, reject) => {
      callerTimeoutId = setTimeout(() => {
        callerTimedOut = true;
        reject(new Error('render timed out'));
      }, effectiveCallerTimeoutMs);
    });

    // Caller result: race between underlying render and caller timeout
    const callerResult = Promise.race([underlyingRenderPromise, callerTimeoutPromise])
      .then(rawSvg => {
        // Sanitize SVG to strip any residual XSS vectors
        const svg = sanitizeSvg(rawSvg);
        // Cache successful SVG
        setCachedSvg(cacheKey, svg);
        return { success: true, svg, code: cleanCode } as MermaidRenderResult;
      })
      .catch((err: unknown) => {
        const errorMsg = err instanceof Error ? err.message : '图表语法解析异常';
        return { success: false, error: errorMsg, code: cleanCode } as MermaidRenderResult;
      })
      .finally(() => {
        if (callerTimeoutId) {
          clearTimeout(callerTimeoutId);
        }
      });

    // Late settlement (M12): the underlying render keeps running after the
    // caller timed out. A late success is sanitized, cached and delivered via
    // onLateSettled instead of being silently dropped.
    underlyingRenderPromise.then(
      rawSvg => {
        if (!callerTimedOut) return;
        try {
          const svg = sanitizeSvg(rawSvg);
          setCachedSvg(cacheKey, svg);
          onLateSettled?.({ success: true, svg, code: cleanCode });
        } catch (err: unknown) {
          const errorMsg = err instanceof Error ? err.message : '图表语法解析异常';
          onLateSettled?.({ success: false, error: errorMsg, code: cleanCode });
        }
      },
      (err: unknown) => {
        if (!callerTimedOut) return;
        const errorMsg = err instanceof Error ? err.message : '图表语法解析异常';
        onLateSettled?.({ success: false, error: errorMsg, code: cleanCode });
      },
    );

    // Queue advance condition: race between allSettled and hardLimitTimeoutMs (15s default) + DOM cleanup
    let hardTimeoutId: ReturnType<typeof setTimeout> | null = null;
    const hardLimitPromise = new Promise<'timeout'>(resolve => {
      hardTimeoutId = setTimeout(() => resolve('timeout'), hardLimitTimeoutMs);
    });

    const renderSettled = Promise.race([
      Promise.allSettled([underlyingRenderPromise]),
      hardLimitPromise,
    ])
      .then(() => {
        cleanupDom();
      })
      .finally(() => {
        if (hardTimeoutId) {
          clearTimeout(hardTimeoutId);
        }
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
  // C-30：清空时同步归零字节记账，否则后续淘汰会按陈旧总量误删新条目。
  cachedBytes = 0;
}
