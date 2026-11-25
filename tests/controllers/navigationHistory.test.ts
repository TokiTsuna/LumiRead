import assert from 'node:assert/strict';
import test from 'node:test';
import { createNavigationHistory, type NavigationPosition } from '@/controllers/navigationHistory';

function position(ratio: number, bookId = 'one', chapterIndex = 0): NavigationPosition {
  return { bookId, chapterIndex, ratio, label: bookId, timestamp: 1 };
}

test('阅读位置历史往返保留离开时的书籍、章节和比例，新跳转清空前进记录', () => {
  const history = createNavigationHistory();
  const first = position(0.15);
  const second = position(0.72, 'two', 2);
  const third = position(0.5, 'two', 3);
  assert.equal(history.canBack(), false);
  history.push(first);
  history.push(second);
  assert.equal(history.back(third), second);
  assert.equal(history.back(second), first);
  assert.equal(history.canBack(), false);
  assert.equal(history.forward(first), second);
  history.push(second);
  assert.equal(history.canForward(), false);
  assert.equal(history.forward(third), undefined);
});

test('阅读位置历史有界为 50 条，并从后退和前进记录中清除指定书籍', () => {
  const history = createNavigationHistory();
  const entries = Array.from({ length: 55 }, (_, index) => position(index / 55));
  for (const entry of entries) history.push(entry);
  assert.equal(history.back(position(0.65, 'deleted')), entries[54]);
  assert.equal(history.canForward(), true);
  history.clearForBook('deleted');
  assert.equal(history.canForward(), false);
  for (const entry of entries.slice(5, -1).reverse()) assert.equal(history.back(), entry);
  assert.equal(history.back(), undefined);
});
