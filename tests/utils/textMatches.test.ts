import test from 'node:test';
import assert from 'node:assert/strict';
import { forEachTextMatch } from '../../src/utils/textMatches';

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
