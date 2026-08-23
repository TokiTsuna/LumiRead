/**
 * HTML utility functions for entity decoding, plain text extraction,
 * safe highlight offset mapping, and text escaping.
 */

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
export function buildEntityMap(raw: string): { decoded: string; map: { start: number; end: number }[] } {
  let decoded = '';
  const map: { start: number; end: number }[] = [];
  const entityRegex = /&(?:[a-zA-Z0-9]+|#\d+|#[xX][0-9a-fA-F]+);/gi;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = entityRegex.exec(raw)) !== null) {
    for (let i = lastIndex; i < match.index; i++) {
      map.push({ start: i, end: i + 1 });
      decoded += raw[i];
    }

    const decodedChar = decodeSingleEntity(match[0]);

    for (let c = 0; c < decodedChar.length; c++) {
      map.push({ start: match.index, end: match.index + match[0].length });
      decoded += decodedChar[c];
    }

    lastIndex = match.index + match[0].length;
  }

  for (let i = lastIndex; i < raw.length; i++) {
    map.push({ start: i, end: i + 1 });
    decoded += raw[i];
  }

  return { decoded, map };
}

/**
 * Strip script/style/pre/code/svg tags and decode entities to obtain pure readable plain text
 */
export function getEpubPlainText(html: string): string {
  if (!html) return '';
  const withoutProtected = html.replace(
    /<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>|<pre[\s\S]*?<\/pre>|<code[\s\S]*?<\/code>|<svg[\s\S]*?<\/svg>/gi,
    ' '
  );
  const withoutTags = withoutProtected.replace(HTML_TAG_REGEX, ' ');
  return decodeHtmlEntities(withoutTags).replace(/\s+/g, ' ').trim();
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
  'CON', 'PRN', 'AUX', 'NUL',
  'COM1', 'COM2', 'COM3', 'COM4', 'COM5', 'COM6', 'COM7', 'COM8', 'COM9',
  'LPT1', 'LPT2', 'LPT3', 'LPT4', 'LPT5', 'LPT6', 'LPT7', 'LPT8', 'LPT9',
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

  // Cap total filename length while preserving the extension (Windows-friendly).
  const MAX_FILENAME_LENGTH = 80;
  if (clean.length > MAX_FILENAME_LENGTH) {
    const extIndex = clean.lastIndexOf('.');
    const ext = extIndex > 0 ? clean.slice(extIndex) : '';
    const base = extIndex > 0 ? clean.slice(0, extIndex) : clean;
    const maxBaseLength = Math.max(1, MAX_FILENAME_LENGTH - ext.length);
    clean = base.slice(0, maxBaseLength) + ext;
  }

  return clean || '未命名文档';
}
