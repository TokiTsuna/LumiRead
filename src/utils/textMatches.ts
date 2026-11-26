import { SEARCH_BLOCK_SEPARATOR } from '@/utils/protectTokens';

export interface SearchOptions {
  caseSensitive?: boolean;
  wholeWord?: boolean;
  regex?: boolean;
  scope?: 'book' | 'chapter';
}

export const REGEX_TIME_LIMIT_MS = 250;
export const REGEX_MATCH_LIMIT = 50_000;
const REGEX_QUERY_LIMIT = 200;
const WORD_CHARACTER = '[\\p{L}\\p{M}\\p{N}_]';
const wordCharacter = new RegExp(WORD_CHARACTER, 'u');

/** Track quantifiers inside groups without treating escapes or character classes as syntax. */
function hasNestedQuantifier(query: string): boolean {
  const groups = [false];
  let previousGroupQuantified = false;
  let inClass = false;
  for (let i = 0; i < query.length; i++) {
    const token = query[i];
    if (token === '\\') {
      i++;
    } else if (token === '[' && !inClass) {
      inClass = true;
    } else if (token === ']' && inClass) {
      inClass = false;
    } else if (!inClass) {
      if (token === '(') {
        groups.push(false);
        if (query[i + 1] === '?') {
          i += 2;
          if (query[i] === '<' && query[i + 1] !== '=' && query[i + 1] !== '!')
            i = query.indexOf('>', i);
        }
      } else if (token === ')') {
        previousGroupQuantified = groups.pop() ?? false;
        if (previousGroupQuantified) groups[groups.length - 1] = true;
        continue;
      } else if ('*+?{'.includes(token)) {
        if (previousGroupQuantified) return true;
        groups[groups.length - 1] = true;
      }
    }
    previousGroupQuantified = false;
  }
  return false;
}

function compileSearchRegex(query: string, options: SearchOptions): RegExp {
  const pattern = options.wholeWord
    ? `(?<!${WORD_CHARACTER})(?:${query})(?!${WORD_CHARACTER})`
    : query;
  return new RegExp(pattern, options.caseSensitive ? 'gu' : 'giu');
}

export function normalizeSearchQuery(query: string, options?: SearchOptions): string {
  return options?.regex ? query : query.trim();
}

export function validateSearchQuery(query: string, options: SearchOptions = {}): string | null {
  if (query.includes(SEARCH_BLOCK_SEPARATOR)) return '搜索内容包含保留的分隔符';
  if (!options.regex || !query) return null;
  if (query.length > REGEX_QUERY_LIMIT) return '正则表达式最多 200 个字符';
  try {
    compileSearchRegex(query, options);
  } catch {
    return '正则表达式语法无效';
  }
  return hasNestedQuantifier(query) ? '正则表达式不能包含嵌套量词' : null;
}

function isWholeWord(corpus: string, start: number, end: number): boolean {
  let before = start - 1;
  const code = corpus.charCodeAt(before);
  if (code >= 0xdc00 && code <= 0xdfff && before > 0) {
    const lead = corpus.charCodeAt(before - 1);
    if (lead >= 0xd800 && lead <= 0xdbff) before--;
  }
  const left = corpus.codePointAt(before);
  const right = corpus.codePointAt(end);
  return (
    (left === undefined || !wordCharacter.test(String.fromCodePoint(left))) &&
    (right === undefined || !wordCharacter.test(String.fromCodePoint(right)))
  );
}

interface MatchNode {
  edges: Map<number, number>;
  failure: number;
  outputLink: number;
  patterns: number[];
}

/**
 * 判断 UTF-16 码元是否属于 JS `/\s/` 空白字符。
 * 对 ASCII 非空白与 CJK 字符走 2 次整数比较快路径，避免逐字符正则开销。
 */
export function isAsciiOrUnicodeSpace(code: number): boolean {
  if (code === 0x20 || (code >= 0x09 && code <= 0x0d)) return true;
  if (code < 0xa0 || (code > 0x3000 && code !== 0xfeff)) return false;
  return (
    code === 0xa0 ||
    code === 0x1680 ||
    (code >= 0x2000 && code <= 0x200a) ||
    code === 0x2028 ||
    code === 0x2029 ||
    code === 0x202f ||
    code === 0x205f ||
    code === 0x3000 ||
    code === 0xfeff
  );
}

/**
 * 与非 `/u` 的 `RegExp /i` 等价的单 UTF-16 码元大小写规范化：
 * - ASCII 区间走无分配整数折叠（`a-z` → `A-Z`）；
 * - CJK 标点 / 假名 / 汉字 / 韩文等无大小写区间直接原值返回；
 * - 其余非 ASCII 字符若展开为多字符或折叠到 ASCII（如 ı、ſ、K）则保持原码元。
 */
export function canonicalUnitCode(code: number): number {
  if (code < 0x80) {
    return code >= 0x61 && code <= 0x7a ? code - 0x20 : code;
  }
  if ((code >= 0x3000 && code <= 0xa63f) || (code >= 0xac00 && code <= 0xfaff)) {
    return code;
  }
  const ch = String.fromCharCode(code);
  const upper = ch.toUpperCase();
  if (upper.length !== 1) return code;
  const upperCode = upper.charCodeAt(0);
  return upperCode < 0x80 ? code : upperCode;
}

/**
 * 判断该码元是否绝对不会与任何其他 UTF-16 码元发生大小写等价折叠：
 * 满足该条件的无空白模式可直接走原生 V8 `String.prototype.indexOf` 快路径。
 */
function isCaseInvariantCode(code: number): boolean {
  if (code < 0x80) {
    // ASCII 数字与标点符号（排除 A-Z / a-z）
    return !((code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a));
  }
  return (code >= 0x3001 && code <= 0xa63f) || (code >= 0xac00 && code <= 0xfaff);
}

/**
 * B-28: hard cap (UTF-16 code units, after whitespace normalization) for a
 * single highlight/search pattern. The Aho-Corasick trie allocates one Map node
 * per character, so an unbounded highlight text (e.g. a 100k-char accidental
 * selection persisted into IndexedDB) would rebuild a huge trie on every
 * injection. Longer patterns are skipped with one aggregated warning; the
 * `lengths[pattern]` indexing and per-pattern occurrence semantics stay intact
 * (the skipped pattern simply never matches).
 */
export const MAX_MATCH_PATTERN_LENGTH = 10_000;

interface NormalizedPattern {
  codes: Uint16Array;
  hasSpace: boolean;
  caseInvariant: boolean;
  literal: string;
}

function normalizePattern(target: string, caseSensitive = false): NormalizedPattern | null {
  const len = target.length;
  if (len === 0) return null;

  const rawCodes: number[] = [];
  let hasSpace = false;
  let caseInvariant = true;
  let i = 0;
  while (i < len) {
    const code = target.charCodeAt(i++);
    if (isAsciiOrUnicodeSpace(code)) {
      while (i < len && isAsciiOrUnicodeSpace(target.charCodeAt(i))) i++;
      rawCodes.push(0x20);
      hasSpace = true;
      caseInvariant = false;
    } else {
      const canonical = caseSensitive ? code : canonicalUnitCode(code);
      if (!caseSensitive && caseInvariant && !isCaseInvariantCode(canonical)) {
        caseInvariant = false;
      }
      rawCodes.push(canonical);
    }
  }

  if (rawCodes.length === 0) return null;
  const codes = new Uint16Array(rawCodes);
  return {
    codes,
    hasSpace,
    caseInvariant,
    literal: caseInvariant && !hasSpace ? target : '',
  };
}

/** 单模式快路径：纯无大小写变体直走 indexOf；无空白走 Boyer-Moore-Horspool；含空白走 KMP 流。 */
function forEachSinglePatternMatch(
  corpus: string,
  target: string,
  onMatch: (start: number, end: number) => void,
  caseSensitive = false,
  accept?: (start: number, end: number) => boolean,
): void {
  const pattern = normalizePattern(target, caseSensitive);
  if (!pattern) return;
  const m = pattern.codes.length;
  if (m > MAX_MATCH_PATTERN_LENGTH) {
    console.warn(
      `[LumiRead textMatches] Skipped 1 pattern(s) longer than ${MAX_MATCH_PATTERN_LENGTH} characters to bound match memory`,
    );
    return;
  }

  const n = corpus.length;
  if (n === 0) return;

  // 快路径 1：纯 CJK / 数字 / 标点无空白查询 -> 原生 V8 indexOf（SIMD 扫描）
  if (pattern.caseInvariant && !pattern.hasSpace) {
    const literal = pattern.literal;
    const step = literal.length;
    let pos = 0;
    while (pos <= n - step) {
      const hit = corpus.indexOf(literal, pos);
      if (hit === -1) break;
      if (!accept || accept(hit, hit + step)) {
        onMatch(hit, hit + step);
        pos = hit + step;
      } else {
        pos = hit + 1;
      }
    }
    return;
  }

  // 快路径 2：无空白的任意大小写不敏感查询 -> Boyer-Moore-Horspool
  if (!pattern.hasSpace) {
    if (m > n) return;
    const codes = pattern.codes;
    const asciiShift = new Int32Array(128);
    asciiShift.fill(m);
    let nonAsciiShift: Map<number, number> | null = null;
    for (let i = 0; i < m - 1; i++) {
      const c = codes[i];
      const shift = m - 1 - i;
      if (c < 128) {
        asciiShift[c] = shift;
      } else {
        if (!nonAsciiShift) nonAsciiShift = new Map();
        nonAsciiShift.set(c, shift);
      }
    }

    const lastIdx = m - 1;
    const lastPatCode = codes[lastIdx];
    let i = 0;
    const limit = n - m;
    while (i <= limit) {
      const tailCode = canonicalUnitCode(corpus.charCodeAt(i + lastIdx));
      if (tailCode === lastPatCode) {
        let j = lastIdx - 1;
        while (j >= 0 && canonicalUnitCode(corpus.charCodeAt(i + j)) === codes[j]) {
          j--;
        }
        if (j < 0) {
          if (!accept || accept(i, i + m)) {
            onMatch(i, i + m);
            i += m;
          } else {
            i++;
          }
          continue;
        }
      }
      i += tailCode < 128 ? asciiShift[tailCode] : (nonAsciiShift?.get(tailCode) ?? m);
    }
    return;
  }

  // 含空白模式：KMP over 规范化码元流（合并连续空白并保留原始 UTF-16 起止偏移）
  const codes = pattern.codes;
  const lps = new Int32Array(m);
  for (let i = 1, k = 0; i < m; i++) {
    while (k > 0 && codes[k] !== codes[i]) k = lps[k - 1];
    if (codes[k] === codes[i]) k++;
    lps[i] = k;
  }

  const starts = new Int32Array(m);
  let matched = 0;
  let normalizedOffset = 0;
  let nextAllowed = 0;

  for (let offset = 0; offset < n;) {
    const start = offset;
    let code = corpus.charCodeAt(offset++);
    if (isAsciiOrUnicodeSpace(code)) {
      while (offset < n && isAsciiOrUnicodeSpace(corpus.charCodeAt(offset))) offset++;
      code = 0x20;
    } else if (!caseSensitive) {
      code = canonicalUnitCode(code);
    }

    starts[normalizedOffset % m] = start;
    while (matched > 0 && codes[matched] !== code) {
      matched = lps[matched - 1];
    }
    if (codes[matched] === code) {
      matched++;
      if (matched === m) {
        const matchStart = starts[(normalizedOffset - m + 1) % m];
        if (matchStart >= nextAllowed && (!accept || accept(matchStart, offset))) {
          nextAllowed = offset;
          onMatch(matchStart, offset);
        }
        matched = lps[matched - 1];
      }
    }
    normalizedOffset++;
  }
}

/** Aho-Corasick matching with whitespace runs treated as one space. Offsets
 * refer to the original UTF-16 corpus. Each pattern retains RegExp's own
 * non-overlapping occurrence order; different patterns can overlap freely.
 */
export function forEachTextMatch(
  corpus: string,
  targets: string[],
  onMatch: (pattern: number, start: number, end: number) => void,
): void {
  if (targets.length === 0 || corpus.length === 0) return;

  if (targets.length === 1) {
    forEachSinglePatternMatch(corpus, targets[0], (start, end) => onMatch(0, start, end));
    return;
  }

  const newNode = (): MatchNode => ({ edges: new Map(), failure: 0, outputLink: 0, patterns: [] });
  const nodes: MatchNode[] = [newNode()];
  const lengths = new Int32Array(targets.length);
  let maxLength = 0;
  let skippedPatterns = 0;

  for (let pattern = 0; pattern < targets.length; pattern++) {
    const normalized = normalizePattern(targets[pattern]);
    if (!normalized) continue;
    const len = normalized.codes.length;
    lengths[pattern] = len;
    if (len > MAX_MATCH_PATTERN_LENGTH) {
      skippedPatterns++;
      continue;
    }
    if (len > maxLength) maxLength = len;
    let state = 0;
    const codes = normalized.codes;
    for (let i = 0; i < len; i++) {
      const code = codes[i];
      let next = nodes[state].edges.get(code);
      if (next === undefined) {
        next = nodes.length;
        nodes[state].edges.set(code, next);
        nodes.push(newNode());
      }
      state = next;
    }
    nodes[state].patterns.push(pattern);
  }

  if (skippedPatterns > 0) {
    // Aggregated warning: one line per injection, never one per pattern.
    console.warn(
      `[LumiRead textMatches] Skipped ${skippedPatterns} pattern(s) longer than ${MAX_MATCH_PATTERN_LENGTH} characters to bound match memory`,
    );
  }
  if (!maxLength) return;

  const queue = [...nodes[0].edges.values()];
  for (let i = 0; i < queue.length; i++) {
    const state = queue[i];
    for (const [code, next] of nodes[state].edges) {
      let failure = nodes[state].failure;
      while (failure && !nodes[failure].edges.has(code)) failure = nodes[failure].failure;
      const fallback = nodes[failure].edges.get(code) ?? 0;
      nodes[next].failure = fallback;
      nodes[next].outputLink = nodes[fallback].patterns.length
        ? fallback
        : nodes[fallback].outputLink;
      queue.push(next);
    }
  }

  // Only the last longest-pattern positions are needed; no full-corpus copy
  // or offset objects are retained during matching.
  const starts = new Int32Array(maxLength);
  const nextAllowed = new Int32Array(targets.length);
  let state = 0;
  let normalizedOffset = 0;
  const n = corpus.length;
  for (let offset = 0; offset < n;) {
    const start = offset;
    let code = corpus.charCodeAt(offset++);
    if (isAsciiOrUnicodeSpace(code)) {
      while (offset < n && isAsciiOrUnicodeSpace(corpus.charCodeAt(offset))) offset++;
      code = 0x20;
    } else {
      code = canonicalUnitCode(code);
    }
    starts[normalizedOffset % maxLength] = start;
    while (state && !nodes[state].edges.has(code)) state = nodes[state].failure;
    state = nodes[state].edges.get(code) ?? 0;
    for (let output = state; output; output = nodes[output].outputLink) {
      const matchedPatterns = nodes[output].patterns;
      for (let p = 0; p < matchedPatterns.length; p++) {
        const pattern = matchedPatterns[p];
        const matchStart = starts[(normalizedOffset - lengths[pattern] + 1) % maxLength];
        if (matchStart < nextAllowed[pattern]) continue;
        nextAllowed[pattern] = offset;
        onMatch(pattern, matchStart, offset);
      }
    }
    normalizedOffset++;
  }
}

export interface CorpusMatch {
  /** UTF-16 offset of the first matched character in the original corpus. */
  start: number;
  /** UTF-16 offset one past the last matched character in the original corpus. */
  end: number;
}

export interface RegexScanResult {
  ranges: CorpusMatch[];
  elapsedMs: number;
  limited: boolean;
}

/** The interactive caller runs this in a terminable Worker, including each native exec call. */
export function scanRegexCorpus(
  corpus: string,
  query: string,
  options: SearchOptions,
  budgetMs = REGEX_TIME_LIMIT_MS,
  maxMatches = REGEX_MATCH_LIMIT,
  blockBreaks?: readonly number[],
): RegexScanResult {
  const ranges: CorpusMatch[] = [];
  if (!query || validateSearchQuery(query, options))
    return { ranges, elapsedMs: 0, limited: false };
  const started = performance.now();
  const re = compileSearchRegex(query, options);
  let synthetic: Set<number> | undefined;
  for (let blockStart = 0; blockStart < corpus.length;) {
    const separator = corpus.indexOf(SEARCH_BLOCK_SEPARATOR, blockStart);
    const end = separator < 0 ? corpus.length : separator;
    const block = corpus.slice(blockStart, end);
    re.lastIndex = 0;
    while (re.lastIndex <= block.length) {
      const hit = re.exec(block);
      const elapsedMs = performance.now() - started;
      if (elapsedMs >= budgetMs) throw new Error('正则搜索超出 250 毫秒执行预算');
      if (!hit) break;
      if (!hit[0].length) {
        re.lastIndex++;
        // Unicode exec backs up when lastIndex points into a surrogate pair.
        const code = block.charCodeAt(re.lastIndex);
        if (code >= 0xdc00 && code <= 0xdfff && block.codePointAt(hit.index)! > 0xffff)
          re.lastIndex++;
        continue;
      }
      // Exactly one synthetic block break can appear without any source text.
      const start = blockStart + hit.index;
      if (blockBreaks?.length && hit[0] === '\n') {
        synthetic ??= new Set(blockBreaks);
        if (synthetic.has(start)) continue;
      }
      if (ranges.length === maxMatches) return { ranges, elapsedMs, limited: true };
      ranges.push({ start, end: blockStart + re.lastIndex });
    }
    blockStart = end + 1;
  }
  const elapsedMs = performance.now() - started;
  if (elapsedMs >= budgetMs) throw new Error('正则搜索超出 250 毫秒执行预算');
  return { ranges, elapsedMs, limited: false };
}

/**
 * C-16: shared single-query scanner used by BOTH searchDocument counting and
 * search-mark injection, so result counts and `data-search-index` can never
 * drift. It uses the exact same semantics as forEachTextMatch (and therefore the
 * injection side): RegExp-/i-equivalent canonical folding (non-ASCII characters
 * that fold to ASCII stay distinct, multi-char uppercase conversions stay
 * distinct), whitespace runs normalized to one space for comparison while
 * offsets stay in original corpus coordinates, and RegExp-style non-overlapping
 * advancing. The query is trimmed; an empty query yields no matches.
 */
export function forEachCorpusMatch(
  corpus: string,
  query: string,
  onMatch: (start: number, end: number) => void,
  options?: SearchOptions,
  blockBreaks?: readonly number[],
): void {
  const normalized = normalizeSearchQuery(query, options);
  if (!normalized || normalized.includes(SEARCH_BLOCK_SEPARATOR)) return;
  if (options?.regex) {
    for (const { start, end } of scanRegexCorpus(
      corpus,
      normalized,
      options,
      undefined,
      undefined,
      blockBreaks,
    ).ranges)
      onMatch(start, end);
    return;
  }
  const accept = options?.wholeWord
    ? (start: number, end: number) => isWholeWord(corpus, start, end)
    : undefined;
  forEachSinglePatternMatch(corpus, normalized, onMatch, options?.caseSensitive, accept);
}

/** Convenience array-returning wrapper over forEachCorpusMatch (tests/diagnostics). */
export function findMatchesInCorpus(
  corpus: string,
  query: string,
  options?: SearchOptions,
): CorpusMatch[] {
  const matches: CorpusMatch[] = [];
  forEachCorpusMatch(corpus, query, (start, end) => matches.push({ start, end }), options);
  return matches;
}
