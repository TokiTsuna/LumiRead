import assert from 'node:assert/strict';
import test from 'node:test';
import { getRsvpTokenDuration, seekRsvp, tokenizeRsvp } from '@/services/rsvpEngine';

test('RSVP 按英文单词与中文词分词，并标记准确的 ORP 字符', () => {
  const tokens = tokenizeRsvp('I am quick reader recognition extraordinary 阅读 好朋友。');
  assert.deepEqual(
    tokens.map(({ text, orpIndex, orpLength }) => [
      text,
      orpIndex,
      text.slice(orpIndex, orpIndex + orpLength),
    ]),
    [
      ['I', 0, 'I'],
      ['am', 1, 'm'],
      ['quick', 1, 'u'],
      ['reader', 2, 'a'],
      ['recognition', 3, 'o'],
      ['extraordinary', 3, 'r'],
      ['阅读', 0, '阅'],
      ['好朋友。', 1, '朋'],
    ],
  );
  const [quoted, number, accented] = tokenizeRsvp('“Don’t” 3.14 a\u0301');
  assert.equal(quoted.text, '“Don’t”');
  assert.equal(quoted.text[quoted.orpIndex], 'o');
  assert.equal(number.text, '3.14');
  assert.equal(accented.orpLength, 2);
});

test('RSVP 在 Intl.Segmenter 缺失时用一到两个汉字切块并保持 UTF-16 偏移', () => {
  const descriptor = Object.getOwnPropertyDescriptor(Intl, 'Segmenter');
  assert.ok(descriptor);
  Object.defineProperty(Intl, 'Segmenter', { ...descriptor, value: undefined });
  try {
    const source = '𠮷野家欢迎你啊, hello';
    const tokens = tokenizeRsvp(source);
    assert.deepEqual(
      tokens.map(token => token.text),
      ['𠮷野', '家欢', '迎你', '啊,', 'hello'],
    );
    assert.deepEqual(
      tokens.map(token => token.offset),
      [0, 3, 5, 7, 10],
    );
    assert.equal(tokens[0].orpLength, 2);
  } finally {
    Object.defineProperty(Intl, 'Segmenter', descriptor);
  }
});

test('RSVP 按 WPM、逗号、句末与段落边界安排停顿', () => {
  const tokens = tokenizeRsvp('Start here, now. Another paragraph\n\n继续！');
  assert.deepEqual(
    tokens.map(token => token.pauseMultiplier),
    [1, 1.3, 1.8, 1, 2.2, 1.8],
  );
  assert.deepEqual(
    tokens.map(token => Math.round(getRsvpTokenDuration(token, 300))),
    [200, 260, 360, 200, 440, 360],
  );
  assert.equal(getRsvpTokenDuration(tokens[0], 100), 400);
  assert.equal(getRsvpTokenDuration(tokens[0], 1000), 60_000 / 900);
  assert.deepEqual(tokenizeRsvp(' \n。！？ '), []);
});

test('RSVP 可以跨五词或一整句跳转，抵达语料边界后停住', () => {
  const tokens = tokenizeRsvp('One two three. Four five. Six seven eight nine.');
  assert.equal(seekRsvp(tokens, 0, 1), 5);
  assert.equal(seekRsvp(tokens, 3, -1), 0);
  assert.equal(seekRsvp(tokens, 7, 1), 8);
  assert.equal(seekRsvp(tokens, 1, 1, true), 3);
  assert.equal(seekRsvp(tokens, 6, -1, true), 3);
});
