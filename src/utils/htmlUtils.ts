/**
 * HTML utility functions for entity decoding, plain text extraction,
 * safe highlight offset mapping, and text escaping.
 */
import { replaceProtectedBlocks, SEARCH_BLOCK_SEPARATOR } from './protectTokens';

// In-memory cache for resolved entity strings
const entityCache = new Map<string, string>([
  ['&amp;', '&'],
  ['&lt;', '<'],
  ['&gt;', '>'],
  ['&quot;', '"'],
  ['&apos;', "'"],
  ['&#39;', "'"],
  ['&nbsp;', '\u00A0'],
  ['&rsquo;', '’'],
  ['&lsquo;', '‘'],
  ['&rdquo;', '”'],
  ['&ldquo;', '“'],
  ['&mdash;', '—'],
  ['&ndash;', '–'],
  ['&hellip;', '…'],
  ['&copy;', '©'],
  ['&reg;', '®'],
  ['&trade;', '™'],
  ['&bull;', '•'],
  ['&middot;', '·'],
  ['&laquo;', '«'],
  ['&raquo;', '»'],
  ['&deg;', '°'],
  ['&times;', '×'],
  ['&divide;', '÷'],
  ['&plusmn;', '±'],
  ['&cent;', '¢'],
  ['&pound;', '£'],
  ['&yen;', '¥'],
  ['&euro;', '€'],
]);

let domParserInstance: DOMParser | null = null;

const MAX_ENTITY_CACHE_SIZE = 1000;

function setEntityCache(key: string, value: string): void {
  if (entityCache.size >= MAX_ENTITY_CACHE_SIZE) {
    const firstKey = entityCache.keys().next().value;
    if (firstKey) entityCache.delete(firstKey);
  }
  entityCache.set(key, value);
}

/**
 * Decode a single entity (e.g. &amp;, &#123;, &#x1F600;) to its unicode character
 */
export function decodeSingleEntity(entity: string): string {
  const key = entity.startsWith('&#') ? entity.toLowerCase() : entity;
  if (entityCache.has(key)) {
    return entityCache.get(key)!;
  }

  // Hex entity: &#x...;
  if (key.startsWith('&#x')) {
    const hex = key.slice(3, -1);
    const code = parseInt(hex, 16);
    if (!isNaN(code) && code >= 0 && code <= 0x10ffff) {
      try {
        const char = String.fromCodePoint(code);
        setEntityCache(key, char);
        return char;
      } catch {
        return entity;
      }
    }
    return entity;
  }

  // Decimal entity: &#...;
  if (key.startsWith('&#')) {
    const dec = key.slice(2, -1);
    const code = parseInt(dec, 10);
    if (!isNaN(code) && code >= 0 && code <= 0x10ffff) {
      try {
        const char = String.fromCodePoint(code);
        setEntityCache(key, char);
        return char;
      } catch {
        return entity;
      }
    }
    return entity;
  }

  // Named entity using DOMParser
  if (typeof DOMParser !== 'undefined') {
    try {
      if (!domParserInstance) {
        domParserInstance = new DOMParser();
      }
      const doc = domParserInstance.parseFromString(entity, 'text/html');
      const decoded = doc.body.textContent || entity;
      setEntityCache(key, decoded);
      return decoded;
    } catch {
      return entity;
    }
  }

  return entity;
}

/**
 * Robust HTML Tag Matching Regular Expressions
 * Properly handles attribute values containing '>' inside single or double quotes
 */
export const HTML_TAG_REGEX = /<(?:"[^"]*"|'[^']*'|[^'">])*>/g;
export const HTML_TAG_SPLIT_REGEX = /(<(?:"[^"]*"|'[^']*'|[^'">])*>)/g;

const PLAIN_TEXT_BLOCK_TAGS = new Set([
  'p',
  'div',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'li',
  'ul',
  'ol',
  'blockquote',
  'section',
  'article',
  'header',
  'footer',
  'nav',
  'aside',
  'main',
  'table',
  'thead',
  'tbody',
  'tfoot',
  'tr',
  'th',
  'td',
  'dt',
  'dd',
  'figure',
  'figcaption',
  'hr',
  'pre',
  'address',
  'br',
  'fieldset',
  'form',
  'legend',
  'details',
  'summary',
  'canvas',
  'video',
  'audio',
]);

function plainTextContainsBlockTag(tags: string[]): boolean {
  for (const tag of tags) {
    const match = tag.match(/^<\/?([a-zA-Z0-9]+)/);
    if (match && PLAIN_TEXT_BLOCK_TAGS.has(match[1].toLowerCase())) {
      return true;
    }
  }
  return false;
}

/**
 * Full HTML entity decoder for arbitrary text
 */
export function decodeHtmlEntities(text: string): string {
  if (!text || !text.includes('&')) return text;
  return text.replace(/&(?:[a-zA-Z0-9]+|#\d+|#[xX][0-9a-fA-F]+);/g, match => {
    return decodeSingleEntity(match);
  });
}

/**
 * Build character-by-character mapping from decoded text back to raw entity-encoded HTML offsets.
 * Used by highlighter to inject <mark> tags into raw HTML without corrupting entity spans.
 */
export interface EntityOffsetMap {
  length: number;
  starts: Int32Array;
  ends: Int32Array;
}

export function buildEntityMap(raw: string): { decoded: string; map: EntityOffsetMap } {
  const decoded = decodeHtmlEntities(raw);
  const starts = new Int32Array(decoded.length);
  const ends = new Int32Array(decoded.length);
  let offset = 0;
  const entityRegex = /&(?:[a-zA-Z0-9]+|#\d+|#[xX][0-9a-fA-F]+);/gi;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = entityRegex.exec(raw)) !== null) {
    for (let i = lastIndex; i < match.index; i++) {
      starts[offset] = i;
      ends[offset++] = i + 1;
    }

    const decodedChar = decodeSingleEntity(match[0]);

    for (let c = 0; c < decodedChar.length; c++) {
      starts[offset] = match.index;
      ends[offset++] = match.index + match[0].length;
    }

    lastIndex = match.index + match[0].length;
  }

  for (let i = lastIndex; i < raw.length; i++) {
    starts[offset] = i;
    ends[offset++] = i + 1;
  }

  return { decoded, map: { length: decoded.length, starts, ends } };
}

function extractEpubText(html: string, protectedReplacement: string): string {
  if (!html) return '';
  const withoutProtected = replaceProtectedBlocks(html, 'epub', () => protectedReplacement);

  const segments = withoutProtected.split(HTML_TAG_SPLIT_REGEX);
  let text = '';
  let pendingTags: string[] = [];

  for (const seg of segments) {
    if (!seg) continue;
    if (seg.startsWith('<')) {
      pendingTags.push(seg);
      continue;
    }

    const decoded = decodeHtmlEntities(seg);
    if (!decoded) continue;

    if (!decoded.trim()) {
      // Whitespace from source acts as a text boundary; keep a single separator
      // when text already exists.
      if (text.length > 0 && !text.endsWith(' ')) {
        text += ' ';
      }
      pendingTags = [];
      continue;
    }

    if (text.length > 0 && plainTextContainsBlockTag(pendingTags)) {
      text += ' ';
    }
    text += decoded;
    pendingTags = [];
  }

  return text.replace(/\s+/g, ' ').trim();
}

/**
 * Strip script/style/pre/code/svg tags and decode entities to obtain pure readable plain text.
 * Inline tags remain contiguous, while block-level tags produce a separator.
 */
export function getEpubPlainText(html: string): string {
  return extractEpubText(html, '');
}

/**
 * B-22：整书朗读需要逐章纯文本，而 `getEpubPlainText` 每次都会重新剥离标签
 * 并解码实体。这里给「按书 + 章节」键提供带上限的 LRU 缓存：单书重复点击朗读
 * 不再重解析同一章 HTML，同时字符预算避免整本书（数十 MB 字符串）常驻。
 */
const EPUB_PLAIN_TEXT_CACHE_MAX_CHARS = 4_000_000;
const epubPlainTextCache = new Map<string, string>();
let epubPlainTextCachedChars = 0;

export interface EpubPlainTextCacheStats {
  entries: number;
  chars: number;
}

export interface EpubChapterPlainTextSource {
  id: string;
  href?: string;
  htmlContent: string;
  estimatedBytes?: number;
}

/**
 * Lightweight 32-bit FNV-1a hash used only when `bookId` is absent, preventing
 * cross-book collisions among anonymous chapters with identical ids and lengths.
 */
function hashHtmlContent(html: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < html.length; i++) {
    hash ^= html.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

/**
 * Build a collision-free cache key for `getEpubPlainTextCached`.
 * When `bookId` is provided, key strictly by `(bookId, chapter.id)` so all
 * same-book consumers share cache entries without hashing large HTML strings;
 * when `bookId` is omitted, include chapter href, HTML length, and hash so
 * anonymous chapters from different books never collide on common ids.
 */
export function buildEpubChapterCacheKey(
  chapter: EpubChapterPlainTextSource,
  bookId?: string,
): string {
  if (bookId) {
    return JSON.stringify(['book', bookId, chapter.id]);
  }
  const html = chapter.htmlContent || '';
  return JSON.stringify([
    'anon',
    chapter.id,
    chapter.href ?? '',
    html.length,
    hashHtmlContent(html),
  ]);
}

/**
 * Retrieve cached plain text for an EPUB chapter using the unified cache key.
 */
export function getEpubChapterPlainText(
  chapter: EpubChapterPlainTextSource,
  bookId?: string,
): string {
  return getEpubPlainTextCached(
    buildEpubChapterCacheKey(chapter, bookId),
    chapter.htmlContent || '',
  );
}

/**
 * Compute normalized chapter weight (minimum 1) from cached EPUB plain text,
 * keeping empty or SVG-only chapters positive without letting markup inflate weight.
 */
export function getEpubChapterWeight(chapter: EpubChapterPlainTextSource, bookId?: string): number {
  if (chapter.estimatedBytes !== undefined) return Math.max(1, chapter.estimatedBytes);
  return Math.max(1, getEpubChapterPlainText(chapter, bookId).length);
}

/** 取得（并缓存）一段 EPUB 章节 HTML 的纯文本；同一键的旧条目先逐出再写入。 */
export function getEpubPlainTextCached(cacheKey: string, html: string): string {
  const cached = epubPlainTextCache.get(cacheKey);
  if (cached !== undefined) {
    // Map 插入顺序即 LRU 顺序：命中后移到队尾。
    epubPlainTextCache.delete(cacheKey);
    epubPlainTextCache.set(cacheKey, cached);
    return cached;
  }

  const text = getEpubPlainText(html);
  // 单条超过总预算就不缓存：不能只为一条撑爆整个预算并逐出全部常驻章节。
  if (text.length > EPUB_PLAIN_TEXT_CACHE_MAX_CHARS) return text;

  while (
    epubPlainTextCachedChars + text.length > EPUB_PLAIN_TEXT_CACHE_MAX_CHARS &&
    epubPlainTextCache.size > 0
  ) {
    const oldestKey = epubPlainTextCache.keys().next().value;
    if (oldestKey === undefined) break;
    const evicted = epubPlainTextCache.get(oldestKey);
    if (evicted !== undefined) epubPlainTextCachedChars -= evicted.length;
    epubPlainTextCache.delete(oldestKey);
  }

  epubPlainTextCache.set(cacheKey, text);
  epubPlainTextCachedChars += text.length;
  return text;
}

/** 清空章节纯文本缓存（换书/清理阅读会话时调用）。 */
export function clearEpubPlainTextCache(): void {
  epubPlainTextCache.clear();
  epubPlainTextCachedChars = 0;
}

/**
 * Drop cached entries that do not belong to `activeBookId` (or clear all when
 * no book is active) so book-switch cleanup never evicts entries just populated
 * during the new book's render pass.
 */
export function pruneEpubPlainTextCache(activeBookId?: string): void {
  if (!activeBookId) {
    clearEpubPlainTextCache();
    return;
  }
  const activePrefix = `${JSON.stringify(['book', activeBookId]).slice(0, -1)},`;
  for (const [key, value] of epubPlainTextCache.entries()) {
    if (!key.startsWith(activePrefix)) {
      epubPlainTextCachedChars = Math.max(0, epubPlainTextCachedChars - value.length);
      epubPlainTextCache.delete(key);
    }
  }
}

/** 供测试与诊断读取缓存规模；不暴露缓存内容。 */
export function getEpubPlainTextCacheStats(): EpubPlainTextCacheStats {
  return { entries: epubPlainTextCache.size, chars: epubPlainTextCachedChars };
}

/**
 * Search-oriented plain text. Protected blocks are replaced with a non-whitespace
 * separator so queries cannot match across code/pre/svg/etc. The separator is
 * stripped when building display snippets.
 */
export function getEpubSearchText(html: string): string {
  return extractEpubText(html, SEARCH_BLOCK_SEPARATOR);
}

/**
 * Escape HTML special characters to prevent XSS in inserted innerHTML templates
 */
export function escapeHtml(str: string): string {
  if (!str) return '';
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const WINDOWS_RESERVED_NAMES = new Set([
  'CON',
  'PRN',
  'AUX',
  'NUL',
  'COM1',
  'COM2',
  'COM3',
  'COM4',
  'COM5',
  'COM6',
  'COM7',
  'COM8',
  'COM9',
  'LPT1',
  'LPT2',
  'LPT3',
  'LPT4',
  'LPT5',
  'LPT6',
  'LPT7',
  'LPT8',
  'LPT9',
]);

/**
 * Sanitize filename to prevent illegal Windows/POSIX filename characters and reserved names
 */
export function sanitizeFilename(filename: string): string {
  if (!filename) return '未命名文档';
  let clean = filename
    .replace(/[\/\\:*?"<>|\x00-\x1f\x7f]/g, '_')
    .replace(/_+/g, '_')
    .trim()
    .replace(/[. ]+$/, ''); // Strip trailing dots and spaces for Windows compatibility

  if (!clean) return '未命名文档';

  const baseUpper = clean.split('.')[0].toUpperCase();
  if (WINDOWS_RESERVED_NAMES.has(baseUpper)) {
    clean = `_${clean}`;
  }

  // Cap total filename length while preserving a plausible extension (Windows-friendly).
  const MAX_FILENAME_LENGTH = 80;
  const MAX_EXTENSION_LENGTH = 16;
  if (clean.length > MAX_FILENAME_LENGTH) {
    const extIndex = clean.lastIndexOf('.');
    const candidateExt = extIndex > 0 ? clean.slice(extIndex) : '';
    const keepExtension = candidateExt.length > 0 && candidateExt.length <= MAX_EXTENSION_LENGTH;
    const base = keepExtension ? clean.slice(0, extIndex) : clean;
    const ext = keepExtension ? candidateExt : '';
    const maxBaseCodePoints = MAX_FILENAME_LENGTH - Array.from(ext).length;
    clean = Array.from(base).slice(0, maxBaseCodePoints).join('') + ext;
  }

  // Hard cap the final result as code points: pathological names can never exceed
  // the limit, and Array.from avoids cutting surrogate pairs (emoji) in half.
  const finalCodePoints = Array.from(clean);
  if (finalCodePoints.length > MAX_FILENAME_LENGTH) {
    clean = finalCodePoints.slice(0, MAX_FILENAME_LENGTH).join('');
  }

  return clean || '未命名文档';
}
