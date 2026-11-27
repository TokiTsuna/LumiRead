import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement, Fragment, useState } from 'react';
import { RsvpReaderModal } from '@/components/RsvpReaderModal';
import { createNavigationCoordinator } from '@/controllers/navigationCoordinator';
import { useNavigationExecutor } from '@/hooks/reader/useNavigationExecutor';
import { createReaderViewportHandle } from '@/types/viewport';
import { captureRsvpSource } from '@/utils/rsvpPosition';
import { installTestClock } from '../helpers/async';
import { createAnimationFrames } from '../helpers/animationFrames';
import { createDomHarness } from '../helpers/jsdomHarness';

async function setup(html: string) {
  const frames = createAnimationFrames();
  const dom = await createDomHarness({ overrides: frames.overrides });
  const container = dom.document.createElement('div');
  const content = dom.document.createElement('article');
  content.innerHTML = html;
  container.append(content);
  dom.document.body.append(container);
  Object.defineProperties(container, {
    clientHeight: { value: 200 },
    scrollHeight: { value: 1200 },
  });
  const viewport = createReaderViewportHandle({
    format: 'markdown',
    readingMode: 'scroll',
    containerRef: { current: container },
    contentRef: { current: content },
  });
  const navigation = createNavigationCoordinator();

  async function open(selection?: Parameters<typeof captureRsvpSource>[1]): Promise<void> {
    const source = captureRsvpSource(viewport, selection);
    assert.ok(source);
    const Host = () => {
      const [isOpen, setIsOpen] = useState(true);
      useNavigationExecutor({
        coordinator: navigation,
        format: 'markdown',
        bookId: 'book',
        chapterIndex: 0,
        contentReady: true,
        getViewport: () => viewport,
      });
      return createElement(
        Fragment,
        null,
        isOpen &&
          createElement(RsvpReaderModal, {
            viewport,
            source,
            navigation,
            bookId: 'book',
            onClose: () => setIsOpen(false),
          }),
      );
    };
    await dom.render(createElement(Host));
  }

  const key = (key: string, shiftKey = false) =>
    dom.run(() => {
      const focused = dom.document.activeElement;
      assert.ok(focused);
      assert.ok(focused.closest('[data-modal="rsvp-reader"]'));
      focused.dispatchEvent(
        new dom.window.KeyboardEvent('keydown', { key, shiftKey, bubbles: true, cancelable: true }),
      );
    });
  const focus = () => dom.document.querySelector('[data-rsvp-orp]')?.textContent;
  const dialog = () => dom.document.querySelector('[data-modal="rsvp-reader"] [role="dialog"]');
  return { ...dom, content, container, navigation, frames, open, key, focus, dialog };
}

test('RSVP 用选区的准确偏移从重复词处开始，退出时经导航协调器回写阅读位置', async () => {
  const dom = await setup('<p>Start here ignored.</p><p>Start here a b c d e f g h.</p>');
  const intents: unknown[] = [];
  const unsubscribe = dom.navigation.subscribe(() => {
    const { intent } = dom.navigation.getSnapshot();
    if (intent) intents.push(intent);
  });
  const selection = { text: 'Start', rect: new dom.window.DOMRect(), occurrenceIndex: 1 };
  try {
    await dom.open(selection);
    assert.equal(dom.focus(), 't');
    await dom.key('Escape');
    assert.equal(dom.dialog(), null);
    assert.deepEqual(intents, []);

    await dom.open(selection);
    await dom.key('ArrowRight');
    assert.equal(dom.focus(), 'd');
    assert.equal(dom.dialog()?.querySelector('progress')?.value, 6);
    await dom.key('Escape');
    assert.equal(dom.dialog(), null);
    const ratio =
      'Start here ignored.\nStart here a b c '.length /
      'Start here ignored.\nStart here a b c d e f g h.'.length;
    assert.deepEqual(intents, [{ type: 'bookmark', bookId: 'book', ratio }]);
    await dom.run(() => dom.frames.flush());
    assert.equal(dom.navigation.hasPendingIntent(), false);
    assert.equal(dom.container.scrollTop, ratio * 1000);
  } finally {
    unsubscribe();
    await dom.close();
  }
});

test('RSVP 以视口内首个可见正文词为起点，按标点计时，并响应暂停和句间跳转', async t => {
  const clock = installTestClock(t);
  t.mock.method(performance, 'now', () => Date.now());
  const dom = await setup('<p>outdated</p><p>Alpha, beta. Gamma delta.</p>');
  dom.container.scrollTop = 100;
  dom.container.getBoundingClientRect = () => new dom.window.DOMRect(0, 0, 400, 200);
  Object.defineProperty(dom.window.Range.prototype, 'getClientRects', {
    configurable: true,
    value(this: Range) {
      const y = this.startContainer.textContent === 'outdated' ? -40 : 0;
      return [new dom.window.DOMRect(0, y, 10, 20)];
    },
  });
  try {
    await dom.open();
    assert.equal(dom.focus(), 'l');
    await dom.key(' ');
    await dom.run(() => clock.advance(259));
    assert.equal(dom.focus(), 'l');
    await dom.run(() => clock.advance(1));
    assert.equal(dom.focus(), 'e');
    await dom.key(' ');
    await dom.run(() => clock.advance(500));
    assert.equal(dom.focus(), 'e');
    await dom.key('ArrowRight', true);
    assert.equal(dom.focus(), 'a');
    await dom.key('ArrowLeft', true);
    assert.equal(dom.focus(), 'l');
  } finally {
    await dom.close();
  }
});
