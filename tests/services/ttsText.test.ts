import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildRemainingBookText,
  buildRemainingBookTextChunked,
  TTS_TEXT_BUDGET_CHARS,
  buildTtsTextWindow,
  findSentenceIndexAtOffset,
} from '../../src/services/ttsText.ts';
import {
  clearEpubPlainTextCache,
  getEpubPlainTextCacheStats,
  getEpubPlainText,
} from '../../src/utils/htmlUtils.ts';

function chapter(id: string, text: string) {
  return { id, htmlContent: `<p>${text}</p>` };
}

test('B-22 buildRemainingBookText 从指定章节起按预算抽取，第二段文本不重复不遗漏', () => {
  clearEpubPlainTextCache();
  const chapters = [
    chapter('ch-1', '第一章'),
    chapter('ch-2', '第二段'),
    chapter('ch-3', '第三段'),
    chapter('ch-4', '第四段'),
  ];

  // 每章 3 个字符；预算 6：恰好容纳第 2、3 章（从下标 1 开始）。
  const result = buildRemainingBookText(chapters, 1, 6, { bookId: 'book-budget' });
  assert.equal(result.text, '第二段\n\n第三段');
  assert.equal(result.nextChapterIndex, 3);
  assert.equal(result.chaptersIncluded, 2);
  assert.equal(result.truncated, true, '后续仍有章节时必须标记截断');

  const combined = result.text.split('\n\n');
  assert.deepEqual(combined, ['第二段', '第三段'], '不得重复或跳过章节');
});

test('B-22 预算内命中章节纯文本缓存：同章 HTML 变化不会重复解析', () => {
  clearEpubPlainTextCache();
  const chapters = [chapter('cached', '缓存文本'), chapter('after', '后续')];

  const first = buildRemainingBookText(chapters, 0, 100, { bookId: 'book-cache' });
  assert.equal(first.text, '缓存文本\n\n后续');
  const statsAfterFirst = getEpubPlainTextCacheStats();
  assert.equal(statsAfterFirst.entries, 2);

  // 同一 cache key 下篡改 HTML：缓存命中时文本必须保持首次结果。
  chapters[0] = chapter('cached', '已被篡改的文本');
  const second = buildRemainingBookText(chapters, 0, 100, { bookId: 'book-cache' });
  assert.equal(second.text, first.text, '同章第二次构建必须复用缓存纯文本');
  assert.deepEqual(
    getEpubPlainTextCacheStats(),
    statsAfterFirst,
    '缓存命中不得新增条目或重复计入字符数',
  );

  // 不同书的前缀必须隔离同名章节 id。
  const otherBook = buildRemainingBookText(chapters, 0, 100, { bookId: 'book-other' });
  assert.equal(otherBook.text, '已被篡改的文本\n\n后续', '不同书不得串用章节缓存');

  // 无 bookId 时，同名同长度的匿名章节也不得串用缓存。
  const anonFirst = buildRemainingBookText([{ id: 'chapter-1', htmlContent: '<p>甲甲</p>' }], 0);
  const anonSecond = buildRemainingBookText([{ id: 'chapter-1', htmlContent: '<p>乙乙</p>' }], 0);
  assert.equal(anonFirst.text, '甲甲');
  assert.equal(anonSecond.text, '乙乙');
});

test('B-22 空章节被跳过且不产生多余分隔符，预算停止点可预期', () => {
  clearEpubPlainTextCache();
  const chapters = [
    chapter('empty-1', ''),
    chapter('a', '甲'),
    chapter('empty-2', ''),
    chapter('b', '乙'),
  ];
  const all = buildRemainingBookText(chapters, 0, 100, { bookId: 'book-empty' });
  assert.equal(all.text, '甲\n\n乙');
  assert.equal(all.nextChapterIndex, 4);
  assert.equal(all.chaptersIncluded, 2);
  assert.equal(all.truncated, false);

  const budgeted = buildRemainingBookText(chapters, 0, 1, { bookId: 'book-empty' });
  assert.equal(budgeted.text, '甲', '预算到达后停止追加');
  assert.equal(budgeted.nextChapterIndex, 2, '空章节计入推进但不计入内容');
  assert.equal(budgeted.truncated, true);
});

test('B-22 单章超过预算时仍保留该章（保证有可朗读内容）', () => {
  clearEpubPlainTextCache();
  const longText = '长'.repeat(20);
  const result = buildRemainingBookText(
    [chapter('long', longText), chapter('next', '下一章')],
    0,
    5,
    { bookId: 'book-long' },
  );
  assert.equal(result.text, longText);
  assert.equal(result.chaptersIncluded, 1);
  assert.equal(result.nextChapterIndex, 1);
  assert.equal(result.truncated, true);
});

test('B-22 分片构建在章节片之间主动让出主线程，并保持整书文本顺序', async () => {
  clearEpubPlainTextCache();
  const chapters = Array.from({ length: 5 }, (_, index) => chapter(`ch-${index}`, `段落${index}`));
  let yields = 0;

  const result = await buildRemainingBookTextChunked(chapters, 0, {
    bookId: 'book-chunked',
    budgetChars: 100,
    chaptersPerSlice: 2,
    yieldBetweenSlices: async () => {
      yields += 1;
    },
  });

  assert.equal(yields, 2, '5 章按每片 2 章切分，应让出 2 次（最后一片后不再让出）');
  assert.equal(result.text, chapters.map(ch => getEpubPlainText(ch.htmlContent)).join('\n\n'));
  assert.equal(result.nextChapterIndex, 5);
  assert.equal(result.truncated, false);
});

test('B-22 默认预算常量为 200 万字符', () => {
  assert.equal(TTS_TEXT_BUDGET_CHARS, 2_000_000);
});

test('TTS 字符偏移映射尊重长短句、CRLF 与句间空白，句子数量比例不能代替文本位置', () => {
  const text = '  首句。\r\n' + '长'.repeat(100) + '。\r\n末句。  ';
  const built = buildTtsTextWindow(text, { progress: 50 });
  assert.equal(built.startSentenceIndex, 1);
  assert.equal(built.sentences[1], '长'.repeat(100) + '。');
  assert.equal(findSentenceIndexAtOffset(text, built.sentences, 7), 1);
  assert.equal(findSentenceIndexAtOffset(text, built.sentences, text.length), 2);
  assert.equal(findSentenceIndexAtOffset(text, built.sentences, NaN), 0);
  assert.equal(findSentenceIndexAtOffset('', [], 100), 0);
});

test('TTS 窗口优先使用屏幕字符锚点，预算外正文可从后部重新起读且窗口不超过预算', () => {
  const text = '前'.repeat(3_499_999) + '。当前位置。' + '后'.repeat(1_499_995);
  const screen = buildTtsTextWindow(text, { progress: 0, anchorCharOffset: 3_500_000 });
  assert.equal(screen.sentences[screen.startSentenceIndex], '当前位置。');
  assert.equal(screen.windowStart, 3_000_000);
  assert.equal(screen.windowEnd, 5_000_000);
  assert.equal(screen.text.length, 2_000_000);
  assert.equal(screen.truncated, false);

  const early = buildTtsTextWindow(text, { progress: 10 });
  assert.ok(early.windowStart <= 500_000);
  assert.ok(early.windowEnd > 500_000);
  assert.equal(early.text.length, 2_000_000);
  assert.equal(early.truncated, true);
});

test('TTS 窗口在书首、100% 书尾及无效进度均保持有效，空文本不产生句子', () => {
  for (const [progress, expected] of [
    [0, '首句。'],
    [100, '末句。'],
    [NaN, '首句。'],
    [-10, '首句。'],
    [110, '末句。'],
  ] as const) {
    const result = buildTtsTextWindow('首句。末句。', { progress });
    assert.equal(result.sentences[result.startSentenceIndex], expected);
  }
  assert.deepEqual(buildTtsTextWindow(' \r\n ').sentences, []);
  assert.deepEqual(buildTtsTextWindow('').sentences, []);
});
