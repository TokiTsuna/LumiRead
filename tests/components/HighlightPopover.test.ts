import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { createDomHarness } from '../helpers/jsdomHarness';
import type { Highlight } from '@/types/reader';

test('HighlightPopover ignores text selections and edits the clicked Highlight', async () => {
  const harness = await createDomHarness();
  try {
    const { HighlightPopover, getClickedHighlight } = await import('@/components/HighlightPopover');
    const content = harness.document.createElement('article');
    harness.container.before(content);
    content.innerHTML = '<mark data-highlight-id="highlight-1">摘录</mark>';
    const mark = content.querySelector('mark')!;
    const selection = harness.window.getSelection()!;
    selection.selectAllChildren(mark);
    assert.equal(getClickedHighlight(mark, content), null);
    selection.removeAllRanges();
    assert.equal(getClickedHighlight(mark, content), mark);

    const highlight: Highlight = {
      id: 'highlight-1',
      bookId: 'book',
      text: '摘录',
      note: '原批注',
      color: 'yellow',
      createdAt: 0,
    };
    const updates: unknown[] = [];
    await harness.render(
      createElement(HighlightPopover, {
        anchor: mark,
        highlight,
        onUpdate: async (id, patch) => {
          updates.push([id, patch]);
          return true;
        },
        onDelete: () => {},
        onClose: () => {},
      }),
    );
    const dialog = harness.container.querySelector('[role="dialog"]')!;
    assert.match(dialog.textContent!, /摘录/);
    const yellowBtn = dialog.querySelector<HTMLButtonElement>('[aria-label="黄色"]')!;
    const blueBtn = dialog.querySelector<HTMLButtonElement>('[aria-label="蓝色"]')!;
    assert.equal(yellowBtn.classList.contains('rounded-[6px]'), true);
    assert.equal(blueBtn.classList.contains('rounded-full'), true);
    await harness.run(() => blueBtn.click());
    const note = dialog.querySelector('textarea')!;
    assert.equal(note.value, '原批注');
    await harness.run(() => {
      const setter = Object.getOwnPropertyDescriptor(
        harness.window.HTMLTextAreaElement.prototype,
        'value',
      )!.set!;
      setter.call(note, '新批注');
      note.dispatchEvent(new harness.window.Event('input', { bubbles: true }));
      dialog
        .querySelector('form')!
        .dispatchEvent(new harness.window.Event('submit', { bubbles: true, cancelable: true }));
    });
    assert.deepEqual(updates, [
      ['highlight-1', { color: 'blue' }],
      ['highlight-1', { note: '新批注' }],
    ]);
  } finally {
    await harness.close();
  }
});
