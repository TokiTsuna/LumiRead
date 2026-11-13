import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_MATCH_PATTERN_LENGTH, forEachTextMatch } from '../../src/utils/textMatches';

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

