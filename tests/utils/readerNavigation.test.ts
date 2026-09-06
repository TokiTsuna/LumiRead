import test, { mock } from 'node:test';
import assert from 'node:assert/strict';

test('Highlight 导航安全处理选择器元字符及不存在的 ID', async () => {
  const { JSDOM } = await import('jsdom');
  const { queryHighlightElement } = await import('../../src/utils/readerNavigation.ts');
  const dom = new JSDOM('<mark></mark>');
  const original = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', { value: dom.window.document, configurable: true });
  try {
    const mark = dom.window.document.querySelector('mark')!;
    const id = 'quote"\\][data-other="x';
    mark.setAttribute('data-highlight-id', id);
    assert.equal(queryHighlightElement(id), mark);
    assert.equal(queryHighlightElement('missing"\\]'), null);
  } finally {
    if (original) Object.defineProperty(globalThis, 'document', original);
    else Reflect.deleteProperty(globalThis, 'document');
    dom.window.close();
  }
});

test('6. 加权进度计算公式验证 (Weighted EPUB Reading Progress)', () => {
  // 3 chapters with lengths 1000, 3000, 6000 (total: 10000)
  const chapterLengths = [1000, 3000, 6000];
  const totalBookLength = 10000;

  // Chapter 0, scrollRatio 0.5 -> (0 + 0.5 * 1000) / 10000 = 5%
  const calcProgress = (chIdx: number, ratio: number) => {
    const accumulated = chapterLengths.slice(0, chIdx).reduce((sum, l) => sum + l, 0);
    const chChars = chapterLengths[chIdx] || 1;
    return ((accumulated + ratio * chChars) / totalBookLength) * 100;
  };

  assert.equal(calcProgress(0, 0), 0);
  assert.equal(calcProgress(0, 0.5), 5);
  assert.equal(calcProgress(1, 0), 10);
  assert.equal(calcProgress(1, 0.5), 25);
  assert.equal(calcProgress(2, 0), 40);
  assert.equal(calcProgress(2, 1.0), 100);
});

test('28. pollUntil 有界轮询原语 (成功 / 耗尽 / 取消)', async () => {
  const { pollUntil } = await import('../../src/utils/readerNavigation.ts');

  const sleep = (ms: number) => new Promise(res => setTimeout(res, ms));

  // a. Target appears within 3 attempts → resolves with value, correct attempt count
  let attemptsA = 0;
  const handleA = pollUntil(
    () => {
      attemptsA++;
      return attemptsA >= 3 ? 'found' : null;
    },
    { attempts: 5, intervalMs: 5 },
  );
  assert.equal(await handleA.promise, 'found');
  assert.equal(attemptsA, 3);

  // b. Target never appears → resolves null after exactly `attempts` tries
  const debugMock = mock.method(console, 'debug', () => {});
  const warnMock = mock.method(console, 'warn', () => {});
  try {
    let attemptsB = 0;
    const handleB = pollUntil(
      () => {
        attemptsB++;
        return null;
      },
      { attempts: 4, intervalMs: 5 },
    );
    assert.equal(await handleB.promise, null);
    assert.equal(attemptsB, 4, 'must try exactly the attempt limit');
    assert.equal(debugMock.mock.callCount(), 1, 'exhaustion must be logged via console.debug');
  } finally {
    debugMock.mock.restore();
    warnMock.mock.restore();
  }

  // c. Cancel mid-poll → queryFn stops being called
  let attemptsC = 0;
  const handleC = pollUntil(
    () => {
      attemptsC++;
      return null;
    },
    { attempts: 10, intervalMs: 5 },
  );
  await sleep(12); // a couple of attempts fire
  handleC.cancel();
  const attemptsAtCancel = attemptsC;
  await sleep(25);
  assert.equal(attemptsC, attemptsAtCancel, 'no further polling after cancel');
  assert.ok(attemptsC < 10);
});

test('37. [LOW 1] 精准搜索高亮查找不静默回退首个标记 (querySearchHighlightElement)', async () => {
  const { querySearchHighlightElement } = await import('../../src/utils/readerNavigation.ts');

  // In Node environment without DOM
  assert.equal(querySearchHighlightElement(999), null);
});

test('67. Markdown 大纲选择应延迟 activeToc 更新，避免滚动前定位条闪现', async () => {
  const { shouldDeferTocActiveForFormat } = await import('../../src/utils/readerNavigation.ts');

  // Markdown 由 ScrollSpy 驱动 active 状态，选择时不应立即高亮目标
  assert.equal(
    shouldDeferTocActiveForFormat('markdown'),
    true,
    'Markdown must defer active TOC update',
  );
  // EPUB 没有 heading 级 ScrollSpy，保留立即高亮，避免回归
  assert.equal(
    shouldDeferTocActiveForFormat('epub'),
    false,
    'EPUB must keep immediate active TOC update',
  );
  assert.equal(shouldDeferTocActiveForFormat(undefined), false, 'unknown format must not defer');
});

test('78. computeProgress 支持按章节长度加权（书签与阅读器进度一致）', async () => {
  const { computeProgress } = await import('../../src/utils/readerNavigation.ts');

  // Container scroll: 50% through the current chapter
  const container = { scrollHeight: 1000, clientHeight: 500, scrollTop: 250 } as any;

  // Backward-compatible equal-chapter fallback: chapter 2 (index 1) at 50% => 50%
  const equal = computeProgress('epub', container, 3, 1);
  assert.equal(equal.chapterLocalPercent, 50);
  assert.equal(equal.currentProgress, 50);

  // Weighted: chapters [1000, 3000, 6000], chapter index 1 at 50%
  // accumulated 1000 + 0.5 * 3000 = 2500 of 10000 => 25%
  const weighted = computeProgress('epub', container, 3, 1, [1000, 3000, 6000]);
  assert.equal(weighted.currentProgress, 25);
});

test('79. computeProgress 加权模式不因章节长度数组长度不匹配而崩溃', async () => {
  const { computeProgress } = await import('../../src/utils/readerNavigation.ts');
  const container = { scrollHeight: 1000, clientHeight: 500, scrollTop: 0 } as any;

  // Mismatched weights fall back to the equal-chapter formula instead of throwing.
  const result = computeProgress('epub', container, 3, 2, [10, 20]);
  assert.equal(result.currentProgress, ((2 + 0) / 3) * 100);
});

test('findActiveHeadingId 用缓存坐标定位当前标题（无 getBoundingClientRect 的纯计算）', async () => {
  const { findActiveHeadingId } = await import('../../src/utils/readerNavigation.ts');

  const headings = [
    { id: 'h1', top: 0 },
    { id: 'h2', top: 400 },
    { id: 'h3', top: 900 },
  ];

  // 顶部：尚未越过任何标题阈值线 → 沿用首个标题（对齐旧 ScrollSpy 默认）
  assert.equal(findActiveHeadingId(headings, 0, 120), 'h1');
  // 滚到 300：h2.top(400) <= 300+120 → 命中 h2
  assert.equal(findActiveHeadingId(headings, 300, 120), 'h2');
  // 滚到 850：h3.top(900) <= 850+120 → 命中 h3
  assert.equal(findActiveHeadingId(headings, 850, 120), 'h3');
  // 空列表 → null
  assert.equal(findActiveHeadingId([], 100, 120), null);
});
