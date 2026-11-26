import { createAnimationFrames } from '../helpers/animationFrames';
import { trackReactRoot } from '../helpers/jsdomHarness.ts';
import { createClockedTest } from '../helpers/async.ts';
const { test } = createClockedTest();
import assert from 'node:assert/strict';
import type { JSDOM } from 'jsdom';
import { installDomGlobals } from '../helpers/jsdom.ts';
import type { EpubChapter } from '../../src/types/reader';
import type { FootnotePreview } from '@/components/FootnotePopover';

type NavigationMode = 'electron' | 'web';

const chaptersFixture: EpubChapter[] = [
  { id: 'ch0', title: 'Ch0', href: 'OEBPS/ch0.xhtml', htmlContent: '<p>zero</p>', order: 0 },
  { id: 'ch1', title: 'Ch1', href: 'OEBPS/ch1.xhtml', htmlContent: '<p>one</p>', order: 1 },
];

interface ScrollCall {
  id: string;
  options: boolean | ScrollIntoViewOptions | undefined;
}

interface NavHarnessOptions {
  mode?: NavigationMode;
  chapters?: EpubChapter[];
  chapterIndex?: number;
  contentHtml?: string;
  initialPendingAnchor?: string | null;
  onFootnotePreview?(preview: FootnotePreview): void;
}

interface NavHarness {
  dom: JSDOM;
  click(selector: string): Promise<MouseEvent>;
  clickElement(target: Element): Promise<MouseEvent>;
  clickDetachedAnchor(href: string): Promise<MouseEvent>;
  rerenderChapter(chapterIndex: number): Promise<void>;
  flushFrames(): Promise<void>;
  commitChapter(index: number, html: string, ready: boolean): Promise<void>;
  parentClickCount(): number;
  pendingAnchorText(): string;
  contentElement(): HTMLElement;
  /** containerRef element (outer scroll container) — C-08 scrollTop assertions. */
  containerElement(): HTMLElement;
  unmount(): Promise<void>;
  cleanup(): Promise<void>;
  readonly chapterChangeCalls: number[];
  readonly openExternalCalls: string[];
  readonly windowOpenCalls: unknown[][];
  readonly scrollCalls: ScrollCall[];
  readonly jsdomErrors: string[];
}

/**
 * Mounts useEpubNavigation in a fresh jsdom document. A native click listener
 * sits on the mount container (the parent of the hook's containerRef node) so
 * tests can prove stopPropagation, and every harness restores the globals it
 * mutates. The electronAPI/web `window.open`/scrollIntoView stubs are recorded.
 */
async function createNavHarness(options: NavHarnessOptions = {}): Promise<NavHarness> {
  const { VirtualConsole } = await import('jsdom');

  const jsdomErrors: string[] = [];
  const virtualConsole = new VirtualConsole();
  virtualConsole.on('jsdomError', (error: Error) => {
    jsdomErrors.push(error.message);
  });

  const dom = (
    await installDomGlobals({
      globals: false,
      html: '<!doctype html><html><body></body></html>',
      ...{ virtualConsole },
    })
  ).dom;
  const window = dom.window;

  const previousGlobals: Array<[string, unknown]> = [];
  const installGlobal = (key: string, value: unknown) => {
    previousGlobals.push([key, (globalThis as Record<string, unknown>)[key]]);
    (globalThis as Record<string, unknown>)[key] = value;
  };
  const restoreGlobals = () => {
    for (const [key, value] of previousGlobals) {
      if (value === undefined) {
        delete (globalThis as Record<string, unknown>)[key];
      } else {
        (globalThis as Record<string, unknown>)[key] = value;
      }
    }
  };

  installGlobal('window', window);
  installGlobal('document', window.document);
  installGlobal('HTMLElement', window.HTMLElement);
  installGlobal('Node', window.Node);
  installGlobal('MutationObserver', window.MutationObserver);
  installGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  // The hook resolves anchors through CSS.escape when it is available.
  installGlobal('CSS', window.CSS);
  const frames = createAnimationFrames();
  installGlobal('requestAnimationFrame', frames.overrides.requestAnimationFrame);
  installGlobal('cancelAnimationFrame', frames.overrides.cancelAnimationFrame);

  const scrollCalls: ScrollCall[] = [];
  const originalScrollIntoView = window.HTMLElement.prototype.scrollIntoView;
  window.HTMLElement.prototype.scrollIntoView = function (
    this: HTMLElement,
    scrollOptions?: boolean | ScrollIntoViewOptions,
  ) {
    scrollCalls.push({ id: this.id, options: scrollOptions });
  };

  const openExternalCalls: string[] = [];
  if (options.mode === 'electron') {
    const electronWindow = window as unknown as {
      electronAPI?: { openExternal(url: string): Promise<void> };
    };
    electronWindow.electronAPI = {
      openExternal: async (url: string) => {
        openExternalCalls.push(url);
      },
    };
  }

  const windowOpenCalls: unknown[][] = [];
  Object.defineProperty(window, 'open', {
    configurable: true,
    writable: true,
    value: (...args: unknown[]) => {
      windowOpenCalls.push(args);
      return null;
    },
  });

  const React = (await import('react')).default;
  const { createRoot } = await import('react-dom/client');
  const { act } = React;
  const { useEpubNavigation } = await import('../../src/hooks/useEpubNavigation.ts');

  const chapters = options.chapters ?? chaptersFixture;
  let contentHtml = options.contentHtml ?? '';
  let contentReady = true;
  const initialPendingAnchor = options.initialPendingAnchor ?? null;
  const chapterChangeCalls: number[] = [];

  const Harness = ({ chapterIndex }: { chapterIndex: number }) => {
    const containerRef = React.useRef<HTMLElement | null>(null);
    const contentRef = React.useRef<HTMLElement | null>(null);
    const [pendingAnchor, setPendingAnchor] = React.useState<string | null>(initialPendingAnchor);

    useEpubNavigation({
      containerRef,
      contentRef,
      chapters,
      currentChapter: chapters[chapterIndex],
      currentChapterIndex: chapterIndex,
      onChapterChange: (index: number) => {
        chapterChangeCalls.push(index);
      },
      pendingAnchor,
      setPendingAnchor,
      baseHtml: contentHtml,
      contentReady,
      onFootnotePreview: options.onFootnotePreview,
    });

    return React.createElement(
      'div',
      { ref: containerRef },
      React.createElement('div', {
        ref: contentRef,
        'data-testid': 'epub-content',
        dangerouslySetInnerHTML: { __html: contentHtml },
      }),
      React.createElement('span', { 'data-testid': 'pending-anchor' }, pendingAnchor ?? 'NULL'),
    );
  };

  const container = window.document.createElement('div');
  window.document.body.appendChild(container);
  let parentClicks = 0;
  container.addEventListener('click', () => {
    parentClicks += 1;
  });

  const root = trackReactRoot(createRoot(container));
  await act(async () => {
    root.render(React.createElement(Harness, { chapterIndex: options.chapterIndex ?? 0 }));
  });

  const findByTestId = (testId: string): HTMLElement => {
    const element = container.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
    assert.ok(element, `missing [data-testid="${testId}"]`);
    return element;
  };

  const clickElement = async (target: Element): Promise<MouseEvent> => {
    const event = new window.MouseEvent('click', { bubbles: true, cancelable: true });
    await act(async () => {
      target.dispatchEvent(event);
    });
    return event;
  };

  let unmounted = false;
  const unmount = async () => {
    if (unmounted) return;
    unmounted = true;
    await act(async () => {
      root.unmount();
    });
  };

  const cleanup = async () => {
    await unmount();
    if (container.isConnected) container.remove();
    window.HTMLElement.prototype.scrollIntoView = originalScrollIntoView;
    restoreGlobals();
    window.close();
  };

  return {
    dom,
    click: async (selector: string) => {
      const target = container.querySelector(selector);
      assert.ok(target, `missing element for selector "${selector}"`);
      return clickElement(target);
    },
    clickElement,
    clickDetachedAnchor: async (href: string) => {
      const anchor = window.document.createElement('a');
      anchor.setAttribute('href', href);
      return clickElement(anchor);
    },
    rerenderChapter: async (chapterIndex: number) => {
      await act(async () => {
        root.render(React.createElement(Harness, { chapterIndex }));
      });
    },
    flushFrames: async () => {
      await act(async () => {
        frames.flush();
      });
    },
    commitChapter: async (chapterIndex, html, ready) => {
      contentHtml = html;
      contentReady = ready;
      await act(async () => {
        root.render(React.createElement(Harness, { chapterIndex }));
      });
    },
    parentClickCount: () => parentClicks,
    pendingAnchorText: () => findByTestId('pending-anchor').textContent ?? 'NULL',
    contentElement: () => findByTestId('epub-content'),
    containerElement: () => findByTestId('epub-content').parentElement as HTMLElement,
    unmount,
    cleanup,
    chapterChangeCalls,
    openExternalCalls,
    windowOpenCalls,
    scrollCalls,
    jsdomErrors,
  };
}

test('跨章锚点只消费匹配章节的已提交正文，解压完成后一帧即可跳转', async () => {
  const harness = await createNavHarness({
    contentHtml: '<a id="jump" href="ch1.xhtml#target">跳转</a><h2 id="target">旧章同名锚点</h2>',
  });
  try {
    await harness.click('#jump');
    await harness.flushFrames();
    assert.equal(harness.scrollCalls.length, 0, '目标章节未切换时不得命中旧章同名锚点');
    assert.equal(harness.pendingAnchorText(), 'target');
    await harness.commitChapter(1, '<p>章节加载中</p>', false);
    await harness.flushFrames();
    assert.equal(harness.pendingAnchorText(), 'target', '解压中不得提前消耗跳转');
    await harness.commitChapter(1, '<h2 id="target">目标章正文</h2>', true);
    assert.equal(harness.scrollCalls.length, 0);
    await harness.flushFrames();
    assert.equal(harness.scrollCalls.length, 1);
    assert.equal(harness.scrollCalls[0].id, 'target');
    assert.equal(harness.pendingAnchorText(), 'NULL');
    await harness.flushFrames();
    assert.equal(harness.scrollCalls.length, 1, '没有额外延时或再次查询');
  } finally {
    await harness.cleanup();
  }
});

interface LinkInterceptionCase {
  label: string;
  mode: NavigationMode;
  href: string;
  /** External and blocked links call stopPropagation; internal ones do not. */
  expectStopped: boolean;
  expectedElectronUrl?: string;
  expectedWindowOpen?: [string, string, string];
  /** Web-mode mailto/tel assign window.location.href; jsdom reports it as not implemented. */
  expectNavigationNotImplemented?: boolean;
}

const linkInterceptionCases: LinkInterceptionCase[] = [
  {
    label: 'https link in Electron mode opens the exact URL through electronAPI.openExternal',
    mode: 'electron',
    href: 'https://example.com/docs?q=1#frag',
    expectStopped: true,
    expectedElectronUrl: 'https://example.com/docs?q=1#frag',
  },
  {
    label: 'mailto link in Electron mode opens the exact URL through electronAPI.openExternal',
    mode: 'electron',
    href: 'mailto:reader@example.com?subject=Chapter%201',
    expectStopped: true,
    expectedElectronUrl: 'mailto:reader@example.com?subject=Chapter%201',
  },
  {
    label: 'tel link in Electron mode opens the exact URL through electronAPI.openExternal',
    mode: 'electron',
    href: 'tel:+15550100',
    expectStopped: true,
    expectedElectronUrl: 'tel:+15550100',
  },
  {
    label: 'https link in web mode calls window.open with _blank and noopener,noreferrer',
    mode: 'web',
    href: 'https://example.com/web?q=1#frag',
    expectStopped: true,
    expectedWindowOpen: ['https://example.com/web?q=1#frag', '_blank', 'noopener,noreferrer'],
  },
  {
    label: 'mailto link in web mode navigates window.location and never calls window.open',
    mode: 'web',
    href: 'mailto:reader@example.com',
    expectStopped: true,
    expectNavigationNotImplemented: true,
  },
  {
    label: 'tel link in web mode navigates window.location and never calls window.open',
    mode: 'web',
    href: 'tel:+15550100',
    expectStopped: true,
    expectNavigationNotImplemented: true,
  },
  {
    label: 'data: link is blocked in Electron mode',
    mode: 'electron',
    href: 'data:text/plain;base64,aGVsbG8=',
    expectStopped: true,
  },
  {
    label: 'blob: link is blocked in Electron mode',
    mode: 'electron',
    href: 'blob:https://example.com/550e8400-e29b-41d4-a716-446655440000',
    expectStopped: true,
  },
  {
    label: 'data: link is blocked in web mode',
    mode: 'web',
    href: 'data:text/plain;base64,aGVsbG8=',
    expectStopped: true,
  },
  {
    label: 'blob: link is blocked in web mode',
    mode: 'web',
    href: 'blob:https://example.com/550e8400-e29b-41d4-a716-446655440000',
    expectStopped: true,
  },
  {
    label: 'javascript: link follows the internal preventDefault branch in Electron mode',
    mode: 'electron',
    href: 'javascript:alert(1)',
    // The hook has no dedicated javascript: branch; it only reaches the generic
    // internal branch, which does not call stopPropagation.
    expectStopped: false,
  },
  {
    label: 'javascript: link follows the internal preventDefault branch in web mode',
    mode: 'web',
    href: 'javascript:alert(1)',
    expectStopped: false,
  },
];

test('useEpubNavigation intercepts external, blocked, and javascript: links (table)', async t => {
  for (const linkCase of linkInterceptionCases) {
    await t.test(linkCase.label, async () => {
      const harness = await createNavHarness({
        mode: linkCase.mode,
        contentHtml: `<a id="target-link" href="${linkCase.href}">link</a>`,
      });
      try {
        const event = await harness.click('#target-link');

        assert.equal(
          event.defaultPrevented,
          true,
          'the click must be cancelled before any default navigation',
        );
        if (linkCase.expectStopped) {
          assert.equal(
            harness.parentClickCount(),
            0,
            'stopPropagation must keep the click from reaching the container',
          );
        }

        assert.deepEqual(
          harness.openExternalCalls,
          linkCase.expectedElectronUrl ? [linkCase.expectedElectronUrl] : [],
          'electronAPI.openExternal calls must match the expected mode',
        );
        assert.deepEqual(
          harness.windowOpenCalls,
          linkCase.expectedWindowOpen ? [linkCase.expectedWindowOpen] : [],
          'window.open calls must match the expected mode',
        );
        assert.deepEqual(harness.chapterChangeCalls, [], 'no table link changes chapters');
        assert.deepEqual(harness.scrollCalls, [], 'scheme-only links must not scroll content');

        if (linkCase.expectNavigationNotImplemented) {
          assert.ok(
            harness.jsdomErrors.some(message => /Not implemented: navigation/i.test(message)),
            'mailto/tel must assign window.location.href (jsdom reports navigation as not implemented)',
          );
        }
      } finally {
        await harness.cleanup();
      }
    });
  }
});

test('useEpubNavigation previews same-chapter EPUB3 noterefs and preserves cross-chapter jumps', async () => {
  const previews: FootnotePreview[] = [];
  const harness = await createNavHarness({
    contentHtml: `<a id="local" href="./ch0.xhtml#note" data-epub-noteref="true">1</a>
      <a id="remote" href="ch1.xhtml#note" data-epub-noteref="true">2</a>
      <aside id="note">脚注正文</aside>`,
    onFootnotePreview: preview => {
      previews.push(preview);
    },
  });
  try {
    assert.equal((await harness.click('#local')).defaultPrevented, true);
    await harness.flushFrames();
    assert.equal(previews.length, 1);
    assert.equal(previews[0].target.textContent, '脚注正文');
    assert.equal(harness.scrollCalls.length, 0);
    assert.deepEqual(harness.chapterChangeCalls, []);
    previews[0].jump();
    await harness.flushFrames();
    assert.equal(harness.scrollCalls[0]?.id, 'note');
    await harness.click('#remote');
    assert.equal(previews.length, 1);
    assert.deepEqual(harness.chapterChangeCalls, [1]);
  } finally {
    await harness.cleanup();
  }
});

test('useEpubNavigation scrolls a same-chapter #hash target exactly once', async () => {
  const harness = await createNavHarness({
    contentHtml: '<a id="same-hash-link" href="#sec-1">jump</a><h2 id="sec-1">Section 1</h2>',
  });
  try {
    const event = await harness.click('#same-hash-link');
    assert.equal(event.defaultPrevented, true, 'in-chapter hash clicks must not navigate');

    await harness.flushFrames();

    assert.deepEqual(
      harness.scrollCalls,
      [{ id: 'sec-1', options: { behavior: 'smooth', block: 'start' } }],
      'the same-chapter target must be scrolled exactly once',
    );
    assert.deepEqual(
      harness.chapterChangeCalls,
      [],
      'a same-chapter hash must not change chapters',
    );
    assert.deepEqual(harness.openExternalCalls, [], 'a same-chapter hash is not external');
    assert.deepEqual(harness.windowOpenCalls, [], 'a same-chapter hash must not open a window');
  } finally {
    await harness.cleanup();
  }
});

const crossChapterCases = [
  {
    label: 'plain #hash is forwarded as the pending anchor',
    href: 'OEBPS/ch1.xhtml#sec-2',
    expectedAnchor: 'sec-2',
  },
  {
    label: 'percent-encoded #hash is decoded once before being forwarded',
    href: 'OEBPS/ch1.xhtml#sec%202',
    expectedAnchor: 'sec 2',
  },
];

test('useEpubNavigation changes chapter and forwards the exact decoded anchor for path#hash links', async t => {
  for (const crossCase of crossChapterCases) {
    await t.test(crossCase.label, async () => {
      const harness = await createNavHarness({
        contentHtml: `<a id="cross-link" href="${crossCase.href}">next section</a>`,
      });
      try {
        const event = await harness.click('#cross-link');
        assert.equal(event.defaultPrevented, true, 'a cross-chapter link must be cancelled');

        assert.deepEqual(
          harness.chapterChangeCalls,
          [1],
          'onChapterChange must be called once with the resolved target index',
        );
        assert.equal(
          harness.pendingAnchorText(),
          crossCase.expectedAnchor,
          'setPendingAnchor must receive the exact decoded hash',
        );
        assert.deepEqual(harness.openExternalCalls, [], 'a cross-chapter link is not external');
        assert.deepEqual(
          harness.windowOpenCalls,
          [],
          'a cross-chapter link must not open a window',
        );
      } finally {
        await harness.cleanup();
      }
    });
  }
});

const unknownPathCases = [
  {
    label: 'unknown path#hash leaves the chapter and pending anchor untouched',
    href: 'OEBPS/missing.xhtml#ghost',
  },
  {
    label: 'unknown path without hash leaves the chapter and pending anchor untouched',
    href: 'OEBPS/missing.xhtml',
  },
];

test('useEpubNavigation ignores internal links that do not resolve to a chapter', async t => {
  for (const unknownCase of unknownPathCases) {
    await t.test(unknownCase.label, async () => {
      const harness = await createNavHarness({
        contentHtml: `<a id="unknown-link" href="${unknownCase.href}">missing</a>`,
        initialPendingAnchor: 'keep-me',
      });
      try {
        const event = await harness.click('#unknown-link');
        assert.equal(event.defaultPrevented, true, 'unresolved internal links are still cancelled');

        assert.deepEqual(
          harness.chapterChangeCalls,
          [],
          'an unknown path must not change chapters',
        );
        assert.equal(
          harness.pendingAnchorText(),
          'keep-me',
          'an unknown path must not reset the pending anchor',
        );
        assert.deepEqual(harness.openExternalCalls, [], 'an unknown path is not external');
        assert.deepEqual(harness.windowOpenCalls, [], 'an unknown path must not open a window');
        assert.deepEqual(harness.scrollCalls, [], 'an unknown path must not scroll content');
      } finally {
        await harness.cleanup();
      }
    });
  }
});

test('useEpubNavigation cancels a stale same-chapter hash frame when the chapter changes', async () => {
  const harness = await createNavHarness({
    contentHtml: '<a id="stale-link" href="#ghost-anchor">ghost</a>',
  });
  try {
    const event = await harness.click('#stale-link');
    assert.equal(event.defaultPrevented, true);

    // Keep the old chapter frame queued until the new chapter commits.
    assert.deepEqual(harness.scrollCalls, [], 'the missing anchor must not be scrolled yet');

    await harness.rerenderChapter(1);
    assert.deepEqual(
      harness.chapterChangeCalls,
      [],
      'the harness drives the chapter change directly',
    );

    // The new chapter gains an anchor with the same id after the switch. If the
    // old frame survived the chapter change it would now scroll it.
    const ghost = harness.dom.window.document.createElement('div');
    ghost.id = 'ghost-anchor';
    ghost.textContent = 'late anchor';
    harness.contentElement().appendChild(ghost);

    await harness.flushFrames();
    assert.deepEqual(
      harness.scrollCalls,
      [],
      'the cancelled frame must not scroll a same-id anchor rendered after the chapter change',
    );
  } finally {
    await harness.cleanup();
  }
});

test('useEpubNavigation performs no external calls for clicks after unmount', async () => {
  const harness = await createNavHarness({
    mode: 'electron',
    contentHtml: '<a id="ext-link" href="https://example.com/after-unmount">external</a>',
  });
  try {
    const content = harness.contentElement();
    const anchor = content.querySelector('a');
    assert.ok(anchor, 'anchor must exist before unmount');

    await harness.unmount();
    assert.equal(content.isConnected, false, 'the content must be detached after unmount');

    const detachedEvent = await harness.clickElement(anchor);
    assert.equal(
      detachedEvent.defaultPrevented,
      false,
      'no click handler must remain after unmount',
    );
    assert.deepEqual(harness.openExternalCalls, [], 'no openExternal call after unmount');
    assert.deepEqual(harness.windowOpenCalls, [], 'no window.open call after unmount');

    const freshEvent = await harness.clickDetachedAnchor('https://example.com/detached');
    assert.equal(freshEvent.defaultPrevented, false, 'a detached anchor has no interceptor');
    assert.deepEqual(harness.openExternalCalls, []);
    assert.deepEqual(harness.windowOpenCalls, []);
  } finally {
    await harness.cleanup();
  }
});

test('useEpubNavigation clears a stale pendingAnchor when navigating cross-chapter without a hash', async () => {
  const domHandle = await installDomGlobals();
  const dom = domHandle.dom;

  try {
    const React = (await import('react')).default;
    const { createRoot } = await import('react-dom/client');
    const { act } = React;
    const { useEpubNavigation } = await import('../../src/hooks/useEpubNavigation.ts');

    const chapters = [
      { id: 'ch0', title: 'Ch0', href: 'OEBPS/ch0.xhtml', htmlContent: '<p>zero</p>', order: 0 },
      { id: 'ch1', title: 'Ch1', href: 'OEBPS/ch1.xhtml', htmlContent: '<p>one</p>', order: 1 },
    ];

    let changedTo: number | null = null;

    const Harness = () => {
      const containerRef = React.useRef<HTMLElement | null>(null);
      const contentRef = React.useRef<HTMLElement | null>(null);
      const [pendingAnchor, setPendingAnchor] = React.useState<string | null>('stale-anchor');

      useEpubNavigation({
        containerRef,
        contentRef,
        chapters,
        currentChapter: chapters[0],
        currentChapterIndex: 0,
        onChapterChange: index => {
          changedTo = index;
        },
        pendingAnchor,
        setPendingAnchor,
      });

      return React.createElement(
        'div',
        { ref: containerRef },
        React.createElement(
          'div',
          { ref: contentRef },
          React.createElement('a', { href: 'OEBPS/ch1.xhtml' }, 'next chapter'),
          React.createElement('span', { 'data-testid': 'anchor-state' }, pendingAnchor ?? 'NULL'),
        ),
      );
    };

    const container = dom.window.document.createElement('div');
    dom.window.document.body.appendChild(container);
    const root = trackReactRoot(createRoot(container));
    await act(async () => {
      root.render(React.createElement(Harness));
    });

    const anchor = container.querySelector('a')!;
    await act(async () => {
      anchor.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true }));
    });

    assert.equal(changedTo, 1, 'cross-chapter navigation must fire onChapterChange');
    assert.equal(
      container.querySelector('[data-testid="anchor-state"]')!.textContent,
      'NULL',
      'stale pending anchor must be cleared when navigating without a hash',
    );

    await act(async () => {
      root.unmount();
    });
  } finally {
    // root.unmount 后统一恢复全局并 close window（C-59）。
    domHandle.restore();
  }
});

test('useEpubNavigation scrolls to an anchor whose id contains percent-escape-looking text only once', async () => {
  const frames = createAnimationFrames();
  const domHandle = await installDomGlobals({ overrides: frames.overrides });
  const dom = domHandle.dom;

  const originalScrollIntoView = dom.window.HTMLElement.prototype.scrollIntoView;
  const scrolledIds: string[] = [];
  dom.window.HTMLElement.prototype.scrollIntoView = function (this: HTMLElement) {
    scrolledIds.push(this.id);
  };

  try {
    const React = (await import('react')).default;
    const { createRoot } = await import('react-dom/client');
    const { act } = React;
    const { useEpubNavigation } = await import('../../src/hooks/useEpubNavigation.ts');

    const chapters = [
      {
        id: 'ch0',
        title: 'Ch0',
        href: 'OEBPS/ch0.xhtml',
        htmlContent: '<div id="100%25">target</div>',
        order: 0,
      },
    ];

    const Harness = () => {
      const containerRef = React.useRef<HTMLElement | null>(null);
      const contentRef = React.useRef<HTMLElement | null>(null);
      const [pendingAnchor, setPendingAnchor] = React.useState<string | null>('100%25');

      useEpubNavigation({
        containerRef,
        contentRef,
        chapters,
        currentChapter: chapters[0],
        currentChapterIndex: 0,
        onChapterChange: () => {},
        pendingAnchor,
        setPendingAnchor,
      });

      return React.createElement(
        'div',
        { ref: containerRef },
        React.createElement('div', {
          ref: contentRef,
          dangerouslySetInnerHTML: { __html: chapters[0].htmlContent },
        }),
      );
    };

    const container = dom.window.document.createElement('div');
    dom.window.document.body.appendChild(container);
    const root = trackReactRoot(createRoot(container));
    await act(async () => {
      root.render(React.createElement(Harness));
    });
    await act(async () => {
      frames.flush();
    });

    assert.deepEqual(scrolledIds, ['100%25'], 'anchor must be decoded exactly once');

    await act(async () => {
      root.unmount();
    });
  } finally {
    dom.window.HTMLElement.prototype.scrollIntoView = originalScrollIntoView;
    // root.unmount 后统一恢复全局并 close window（C-59）。
    domHandle.restore();
  }
});

test('跨章正文提交后锚点缺失，单帧清空 pendingAnchor 并回到新章起点', async () => {
  const harness = await createNavHarness({
    contentHtml: '<a id="bad-cross-chapter" href="OEBPS/ch1.xhtml#ghost-anchor">bad anchor</a>',
  });
  try {
    const scrollContainer = harness.containerElement();
    scrollContainer.scrollTop = 420;

    const event = await harness.click('#bad-cross-chapter');
    assert.equal(event.defaultPrevented, true, '跨章锚点链接必须被取消默认导航');
    assert.deepEqual(harness.chapterChangeCalls, [1], '必须先请求切到目标章节');
    // 模拟真实阅读器完成换章渲染（锚点 id 始终不存在）。
    await harness.rerenderChapter(1);

    // 提交后的唯一一帧查找失败，立即收尾。
    await harness.flushFrames();

    assert.equal(
      harness.pendingAnchorText(),
      'NULL',
      '提交后缺失时必须清空 pendingAnchor（避免阻塞后续滚动恢复）',
    );
    assert.equal(
      scrollContainer.scrollTop,
      0,
      '跨章坏锚点必须把新章 scrollTop 归零，而不是停留在上一章旧偏移',
    );
    assert.deepEqual(harness.scrollCalls, [], '锚点不存在时不得调用 scrollIntoView');
  } finally {
    await harness.cleanup();
  }
});

test('同章坏锚点在单帧查询后保持位置并清空 pendingAnchor', async () => {
  const harness = await createNavHarness({
    contentHtml: '<a id="bad-same-chapter" href="#ghost-anchor">bad anchor</a>',
  });
  try {
    const scrollContainer = harness.containerElement();
    scrollContainer.scrollTop = 420;

    const event = await harness.click('#bad-same-chapter');
    assert.equal(event.defaultPrevented, true, '同章锚点链接必须被取消默认导航');
    assert.deepEqual(harness.chapterChangeCalls, [], '同章锚点不得切换章节');

    await harness.flushFrames();

    assert.equal(scrollContainer.scrollTop, 420, '同章坏锚点保持现状：不得重置章节内滚动位置');
    assert.equal(harness.pendingAnchorText(), 'NULL');
    assert.deepEqual(harness.scrollCalls, [], '锚点不存在时不得调用 scrollIntoView');
  } finally {
    await harness.cleanup();
  }
});
