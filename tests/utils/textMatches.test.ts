import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_MATCH_PATTERN_LENGTH,
  canonicalUnitCode,
  findMatchesInCorpus,
  forEachCorpusMatch,
  forEachTextMatch,
  isAsciiOrUnicodeSpace,
  scanRegexCorpus,
  validateSearchQuery,
} from '../../src/utils/textMatches';

test('搜索选项保留原始偏移并区分大小写和全词', () => {
  const corpus = 'cat CAT catch (cat) cat_ écat cat中';
  assert.deepEqual(findMatchesInCorpus(corpus, 'cat', { caseSensitive: true, wholeWord: true }), [
    { start: 0, end: 3 },
    { start: 15, end: 18 },
  ]);
  assert.deepEqual(findMatchesInCorpus('A  B a b', 'A B', { caseSensitive: true }), [
    { start: 0, end: 4 },
  ]);
});

test('正则按块匹配，忽略零宽命中，并拒绝超长或嵌套量词', () => {
  const options = { regex: true };
  assert.ok(validateSearchQuery('a'.repeat(201), options));
  assert.ok(validateSearchQuery('(?:a+)+', options));
  assert.ok(validateSearchQuery('((ab*)c)+', options));
  assert.ok(validateSearchQuery('[', options));
  assert.equal(validateSearchQuery('[()+]{2}', options), null);
  assert.deepEqual(findMatchesInCorpus('ab\uE000bc abbc', 'a.*c', options), [
    { start: 6, end: 10 },
  ]);
  assert.deepEqual(findMatchesInCorpus('aab', '(?=a)|b', options), [{ start: 2, end: 3 }]);
  assert.deepEqual(findMatchesInCorpus('😀a', '(?=.)|a$', options), []);
  assert.deepEqual(findMatchesInCorpus('foobar', 'foo|foobar', { ...options, wholeWord: true }), [
    { start: 0, end: 6 },
  ]);
  assert.equal(findMatchesInCorpus('x'.repeat(50_001), 'x', options).length, 50_000);
  assert.throws(() => scanRegexCorpus('text', 'text', options, 0), /250 毫秒/);
});

test('非 ASCII 折叠边界与原生非 /u RegExp i 一致：ſ/S、ı/I、K/K 不互相匹配', () => {
  for (const [corpus, target] of [
    ['ſ', 'S'],
    ['S', 'ſ'],
    ['ı', 'I'],
    ['I', 'ı'],
    ['K', 'K'],
    ['K', 'K'],
  ]) {
    assert.equal(new RegExp(target, 'i').test(corpus), false);
    const matches: number[][] = [];
    forEachTextMatch(corpus, [target], (_pattern, start, end) => matches.push([start, end]));
    assert.deepEqual(matches, [], `${target} must not match ${corpus}`);
  }
});

test('多高亮匹配保留重叠、出现次数、空白与非 ASCII 大小写语义', () => {
  const corpus = 'ababa ABC\n\tDEF abc def 😀 Ωω ıI ſS &lt;';
  const targets = ['aba', 'bab', 'abc def', 'ABC', '😀', 'ω', 'ı', 'ſ', '&lt;', 'aba'];
  const actual: number[][][] = targets.map(() => []);
  forEachTextMatch(corpus, targets, (pattern, start, end) => actual[pattern].push([start, end]));
  targets.forEach((target, i) => {
    const regex = new RegExp(
      target.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+'),
      'gi',
    );
    const expected = Array.from(corpus.matchAll(regex), m => [m.index, m.index + m[0].length]);
    assert.deepEqual(actual[i], expected, target);
  });
});

test('多高亮匹配面对大量不存在的模式仍保留文末命中', () => {
  const corpus = 'ordinary text '.repeat(50000) + 'final target';
  const targets = [...Array.from({ length: 500 }, (_, i) => `absent${i}`), 'final target'];
  const actual: number[][] = [];
  forEachTextMatch(corpus, targets, (pattern, start, end) => actual.push([pattern, start, end]));
  assert.deepEqual(actual, [[500, corpus.length - 12, corpus.length]]);
});

test('[B-28] 超长模式跳过并聚合告警，其余模式匹配结果与 occurrence 语义不变', () => {
  const corpus = 'alpha beta gamma alpha';
  const oversized = 'x'.repeat(MAX_MATCH_PATTERN_LENGTH + 1);
  const targets = ['alpha', oversized, 'beta', 'gamma'];
  const actual: Array<[number, number, number]> = [];
  const warnMock = mock.method(console, 'warn', () => {});
  try {
    forEachTextMatch(corpus, targets, (pattern, start, end) => actual.push([pattern, start, end]));
  } finally {
    warnMock.mock.restore();
  }

  assert.equal(MAX_MATCH_PATTERN_LENGTH, 10000);
  // Matches are emitted in corpus scan order; the oversized pattern is skipped
  // without shifting the pattern indices or the occurrence ordering of others.
  assert.deepEqual(actual, [
    [0, 0, 5],
    [2, 6, 10],
    [3, 11, 16],
    [0, 17, 22],
  ]);
  assert.equal(warnMock.mock.callCount(), 1, 'one aggregated warning per call');
  assert.ok(String(warnMock.mock.calls[0].arguments[0]).includes('10000'));
});

test('[B-28] 200 条常规高亮全部命中，超长模式不干扰其 occurrenceIndex 索引', () => {
  // Token boundaries are explicit (w<i>x) so no token is a prefix/substring of
  // another; every pattern must match exactly once at its own position.
  const tokens = Array.from({ length: 200 }, (_, i) => `w${i}x`);
  const corpus = tokens.join(' ');
  const oversized = 'y'.repeat(MAX_MATCH_PATTERN_LENGTH + 100);
  const targets = [...tokens, oversized];
  const matchStarts: number[][] = targets.map(() => []);
  const warnMock = mock.method(console, 'warn', () => {});
  try {
    forEachTextMatch(corpus, targets, (pattern, start) => matchStarts[pattern].push(start));
  } finally {
    warnMock.mock.restore();
  }

  let expectedStart = 0;
  for (let i = 0; i < tokens.length; i++) {
    assert.deepEqual(matchStarts[i], [expectedStart], `token${i} must match exactly once`);
    expectedStart += tokens[i].length + 1;
  }
  assert.deepEqual(matchStarts[tokens.length], [], 'oversized pattern never matches');
});

test('canonicalUnitCode 与 isAsciiOrUnicodeSpace 在全部 65536 BMP 码元上与 RegExp /i 及 /\\s/ 100% 等价', () => {
  for (let code = 0; code <= 0xffff; code++) {
    const ch = String.fromCharCode(code);
    const upper = ch.toUpperCase();
    const expectedCanon =
      upper.length !== 1 || (code >= 128 && upper.charCodeAt(0) < 128) ? code : upper.charCodeAt(0);
    assert.equal(
      canonicalUnitCode(code),
      expectedCanon,
      `canonicalUnitCode mismatch at U+${code.toString(16)}`,
    );
    assert.equal(
      isAsciiOrUnicodeSpace(code),
      /\s/.test(ch),
      `isAsciiOrUnicodeSpace mismatch at U+${code.toString(16)}`,
    );
  }
});

test('CJK 1M 字符单关键词搜索快路径相对逐字符正则/Map trie 基线提速 >= 3x', () => {
  const unit = '这是一段用于性能基线测试的中文阅读正文内容，包含标点与段落。';
  const repeats = Math.ceil(1_000_000 / unit.length);
  const corpus = unit.repeat(repeats).slice(0, 1_000_000 - 4) + '目标词语';
  const query = '目标词语';

  // 旧实现基线：逐字符 /\s/.test + toUpperCase() + Map 状态机。
  function baselineScan(text: string, needle: string): number {
    const edges = new Map<string, number>();
    let hits = 0;
    const targetUpper = needle.toUpperCase();
    let matched = 0;
    for (let i = 0; i < text.length; i++) {
      let ch = text[i];
      if (/\s/.test(ch)) ch = ' ';
      else {
        const up = ch.toUpperCase();
        ch = up.length !== 1 || (ch.charCodeAt(0) >= 128 && up.charCodeAt(0) < 128) ? ch : up;
      }
      edges.set(ch, 1);
      if (ch === targetUpper[matched]) {
        matched++;
        if (matched === targetUpper.length) {
          hits++;
          matched = 0;
        }
      } else {
        matched = ch === targetUpper[0] ? 1 : 0;
      }
    }
    return hits;
  }

  // 预热 JIT
  forEachCorpusMatch(corpus.slice(0, 20_000), query, () => {});
  baselineScan(corpus.slice(0, 20_000), query);

  const t0 = performance.now();
  const baseHits = baselineScan(corpus, query);
  const baselineMs = performance.now() - t0;

  let fastHits = 0;
  const t1 = performance.now();
  forEachCorpusMatch(corpus, query, () => {
    fastHits++;
  });
  const fastMs = Math.max(0.01, performance.now() - t1);

  assert.equal(baseHits, 1);
  assert.equal(fastHits, 1);
  assert.ok(
    baselineMs / fastMs >= 3,
    `1M CJK 搜索提速应 >= 3x（baseline=${baselineMs.toFixed(2)}ms, fast=${fastMs.toFixed(2)}ms, speedup=${(baselineMs / fastMs).toFixed(1)}x）`,
  );
});
