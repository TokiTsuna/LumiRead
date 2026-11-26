import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { createDomHarness } from '../helpers/jsdomHarness';

test('FootnotePopover previews a sanitized footnote without moving the viewport and jumps on request', async () => {
  const harness = await createDomHarness();
  try {
    const { FootnotePopover } = await import('@/components/FootnotePopover');
    const content = harness.document.createElement('article');
    harness.container.before(content);
    content.innerHTML =
      '<a id="ref" href="#fn-1">[1]</a><div id="fn-1"><em id="emphasis">脚注内容</em><a class="footnote-backref" href="#ref">↩</a><a href="#chapter">章节</a></div>';
    const anchor = content.querySelector<HTMLElement>('#ref')!;
    const target = content.querySelector<HTMLElement>('#fn-1')!;
    let jumps = 0;
    const followed: string[] = [];
    await harness.render(
      createElement(FootnotePopover, {
        preview: {
          anchor,
          target,
          jump: () => {
            jumps++;
          },
          followLink: (event, link) => {
            event.preventDefault();
            followed.push(link.hash);
          },
        },
        onClose: () => {},
      }),
    );
    const dialog = harness.container.querySelector<HTMLElement>('[role="dialog"]')!;
    assert.equal(dialog.querySelector('em')?.textContent, '脚注内容');
    assert.equal(dialog.querySelector('#emphasis, .footnote-backref'), null);
    assert.equal(target.querySelectorAll('.footnote-backref').length, 1);
    assert.equal(jumps, 0);
    await harness.run(() => dialog.querySelector<HTMLAnchorElement>('a')!.click());
    assert.deepEqual(followed, ['#chapter']);
    await harness.run(() =>
      [...dialog.querySelectorAll('button')]
        .find(button => button.textContent?.includes('跳转至脚注区'))!
        .click(),
    );
    assert.equal(jumps, 1);
  } finally {
    await harness.close();
  }
});
