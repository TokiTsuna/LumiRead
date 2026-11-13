import test from 'node:test';
import assert from 'node:assert/strict';
import { planHighlightUpdate } from '../../src/utils/highlightUpdates';
import type { Highlight } from '../../src/types/reader';

function highlight(overrides: Partial<Highlight> = {}): Highlight {
  return {
    id: 'old',
    bookId: 'book',
    targetId: 'paragraph',
    text: 'Hello World',
    color: 'yellow',
    note: 'original note',
    createdAt: 10,
    range: { startOffset: 0, endOffset: 11 },
    ...overrides,
  };
}

test('同区间 Highlight 替换颜色和批注并保留 id，省略批注时保留原文', () => {
  const old = highlight();
  const candidate = highlight({ id: 'new', color: 'blue', note: undefined });
  const update = planHighlightUpdate(candidate, [old]);
  assert.equal(update.highlight.id, 'old');
  assert.equal(update.highlight.color, 'blue');
  assert.equal(update.highlight.note, 'original note');
  assert.ok(update.highlight.createdAt > old.createdAt);
  assert.deepEqual(update.replacedIds, ['old']);
  assert.equal(update.duplicate, false);
  assert.equal(old.color, 'yellow', 'planning must not mutate persisted Highlight entries');
  assert.equal(planHighlightUpdate(highlight({ note: undefined }), [old]).duplicate, true);
  assert.equal(planHighlightUpdate(highlight({ note: 'edited' }), [old]).highlight.note, 'edited');
  assert.equal(planHighlightUpdate(highlight({ note: '   ' }), [old]).highlight.note, undefined);
});

test('扩大 Highlight 合并同目标内被包含的条目和批注，其他书籍/章节/段落保持独立', () => {
  const old = highlight({ text: 'Hello', range: { startOffset: 0, endOffset: 5 } });
  const other = highlight({
    id: 'other',
    text: 'World',
    note: 'another note',
    range: { startOffset: 6, endOffset: 11 },
  });
  const candidate = highlight({ id: 'expanded', note: undefined });
  const update = planHighlightUpdate(candidate, [
    old,
    other,
    highlight({ id: 'other-book', bookId: 'different' }),
    highlight({ id: 'other-paragraph', targetId: 'different' }),
    highlight({ id: 'other-chapter', chapterHref: 'chapter.xhtml' }),
  ]);
  assert.deepEqual(update.replacedIds, ['old', 'other']);
  assert.equal(update.highlight.note, 'original note\n\nanother note');
  assert.equal(update.highlight.text, 'Hello World');
  assert.equal(update.highlight.id, 'expanded');
});

test('部分重叠与内嵌 Highlight 保留旧条目，并保证连续更新的显示优先级', () => {
  const old = highlight();
  for (const range of [
    { startOffset: 6, endOffset: 15 },
    { startOffset: 6, endOffset: 11 },
  ]) {
    const update = planHighlightUpdate(
      highlight({ id: 'new', text: 'World', note: undefined, range }),
      [old],
    );
    assert.deepEqual(update.replacedIds, []);
    assert.ok(update.highlight.createdAt > old.createdAt);
    assert.equal(update.highlight.note, undefined);
  }
});

test('缺少 range 的旧 Highlight 仍可按文本和 occurrenceIndex 更新，重复文本的其他位置不受影响', () => {
  const old = highlight({ range: undefined, occurrenceIndex: 0 });
  const candidate = highlight({ id: 'new', range: undefined, occurrenceIndex: 0, color: 'green' });
  assert.equal(planHighlightUpdate(candidate, [old]).highlight.id, 'old');
  assert.deepEqual(
    planHighlightUpdate({ ...candidate, occurrenceIndex: 1 }, [old]).replacedIds,
    [],
  );
});
