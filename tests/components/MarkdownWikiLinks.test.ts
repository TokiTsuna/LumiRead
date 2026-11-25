import { createAnimationFrames } from '../helpers/animationFrames';
import { createClockedTest } from '../helpers/async.ts';
const { test } = createClockedTest();
import * as React from 'react';
import assert from 'node:assert/strict';
import { MarkdownViewer } from '../../src/components/MarkdownViewer';
import { MarkdownViewerContent } from '../../src/components/markdown/MarkdownViewerContent';
import { ReaderContext, type ReaderContextType } from '../../src/contexts/ReaderContext';
import { ProgressSetContext } from '../../src/contexts/ProgressContext';
import { useSafeTimeout } from '../../src/hooks/useSafeTimeout';
import { parseMarkdown } from '../../src/services/markdownParser';
import { DEFAULT_SETTINGS } from '../../src/services/storage';
import type { BookMetadata } from '../../src/types/reader';
import { createDomHarness } from '../helpers/jsdomHarness';

test('MarkdownViewer [[Doc#Chapter 2]] 跨书后按 data-heading-slug 滚动定位并清除 pendingAnchor', async () => {
  const frames = createAnimationFrames();
  const dom = await createDomHarness({ overrides: frames.overrides });
  const current: BookMetadata = {
    id: 'current',
    title: 'Current',
    format: 'markdown',
    fileSize: 1,
    addedAt: 1,
    lastReadAt: 1,
    readingProgress: 0,
  };
  const destination = { ...current, id: 'doc', title: 'Doc' };
  const source = await parseMarkdown('[[Doc#Chapter 2]]');
  const target = await parseMarkdown('# Introduction\n\n## Chapter 2');
  const pendingAnchors: (string | null)[] = [];
  const selected: string[] = [];
  const scrolled: HTMLElement[] = [];
  let finishOpen: (() => void) | undefined;
  dom.window.HTMLElement.prototype.scrollIntoView = function () {
    scrolled.push(this);
  };

  function Harness() {
    const [book, setBook] = React.useState(current);
    const [pendingAnchor, setAnchor] = React.useState<string | null>(null);
    const value = {
      books: [current, destination],
      currentBook: book,
      mdParseResult: book.id === current.id ? source : target,
      pendingAnchor,
      setPendingAnchor: (anchor: string | null) => {
        pendingAnchors.push(anchor);
        setAnchor(anchor);
      },
      handleSelectBook: async (id: string) => {
        selected.push(id);
        await new Promise<void>(resolve => {
          finishOpen = resolve;
        });
        setBook(destination);
      },
      setActiveTocId: () => {},
      persistProgress: () => {},
    } as unknown as ReaderContextType;
    return React.createElement(
      ReaderContext.Provider,
      { value },
      React.createElement(
        ProgressSetContext.Provider,
        { value: () => {} },
        React.createElement(MarkdownViewer, {
          settings: { ...DEFAULT_SETTINGS, enableMermaid: false },
        }),
      ),
    );
  }

  try {
    await dom.render(React.createElement(Harness));
    await dom.run(() =>
      dom.container.querySelector<HTMLAnchorElement>('.obsidian-wikilink')!.click(),
    );
    await dom.run(() => frames.flush());
    assert.deepEqual(pendingAnchors, [], '书籍加载完成前不能在旧正文中消费跨书锚点');
    assert.equal(scrolled.length, 0);
    assert.ok(finishOpen);
    await dom.run(finishOpen);
    await dom.run(() => frames.flush());
    assert.deepEqual(selected, ['doc']);
    assert.deepEqual(pendingAnchors, ['chapter-2', null]);
    assert.equal(scrolled.length, 1);
    assert.equal(scrolled[0].id, 'heading-1');
    assert.equal(scrolled[0].dataset.headingSlug, 'chapter-2');
  } finally {
    await dom.close();
  }
});

test('MarkdownViewer pendingAnchor 依次匹配本篇 ID、slug、标题纯文本，并安全处理选择器字符', async () => {
  for (const { html, anchor, expected } of [
    {
      html: '<h2 id="chapter-2">ID</h2><h2 id="slug" data-heading-slug="chapter-2">Other</h2>',
      anchor: 'chapter-2',
      expected: 'chapter-2',
    },
    {
      html: '<h2 id="text">Chapter 2</h2><h2 id="slug" data-heading-slug="chapter-2">Other</h2>',
      anchor: '  CHAPTER  2 ',
      expected: 'slug',
    },
    {
      html: '<h2 id="text"><span class="heading-anchor">#</span><span class="heading-text">Chapter 2</span></h2>',
      anchor: 'chapter 2',
      expected: 'text',
    },
    {
      html: '<h2 id="chapter:2[part]">Special</h2>',
      anchor: '#chapter:2[part]',
      expected: 'chapter:2[part]',
    },
    {
      html: '<h2 id="slug" data-heading-slug="a-&amp;-&quot;b&quot;">Other</h2>',
      anchor: 'A & "B"',
      expected: 'slug',
    },
    { html: '<p>No target</p>', anchor: 'missing', expected: undefined },
  ]) {
    const frames = createAnimationFrames();
    const dom = await createDomHarness({ overrides: frames.overrides });
    const outside = dom.document.createElement('div');
    outside.id = anchor.replace(/^#/, '');
    dom.document.body.prepend(outside);
    const scrolled: string[] = [];
    const cleared: (string | null)[] = [];
    dom.window.HTMLElement.prototype.scrollIntoView = function () {
      scrolled.push(this.id);
    };
    function Harness() {
      const contentRef = React.useRef<HTMLDivElement | null>(null);
      const { safeSetTimeout } = useSafeTimeout();
      return React.createElement(MarkdownViewerContent, {
        contentRef,
        baseHtml: html,
        settings: DEFAULT_SETTINGS,
        pendingAnchor: anchor,
        safeSetTimeout,
        setPendingAnchor: value => {
          cleared.push(value);
        },
      });
    }
    try {
      await dom.render(React.createElement(Harness));
      await dom.run(() => frames.flush());
      assert.deepEqual(scrolled, expected ? [expected] : [], anchor);
      assert.deepEqual(cleared, [null]);
    } finally {
      await dom.close();
    }
  }
});
