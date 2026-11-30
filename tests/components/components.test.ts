import { trackReactRoot } from '../helpers/jsdomHarness.ts';
import { installTestClock } from '../helpers/async.ts';
import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import { useMermaidHydration } from '../../src/hooks/useMermaidHydration.ts';
import { clearMermaidCache, renderMermaidSvgSafe } from '../../src/services/mermaidService.ts';
import { TextSelectionMenu } from '../../src/components/TextSelectionMenu.tsx';
import { UIContext } from '../../src/contexts/UIContext.tsx';
import { AnnotationsContext } from '../../src/contexts/AnnotationsContext.tsx';
import { TTSContext } from '../../src/contexts/TTSContext.tsx';
import type { UIContextType } from '../../src/contexts/UIContext.tsx';
import type { AnnotationsContextType } from '../../src/contexts/AnnotationsContext.tsx';
import type { TTSContextType } from '../../src/contexts/TTSContext.tsx';
import type { ReaderSettings, TextSelectionData } from '../../src/types/reader.ts';
import { installDomGlobals } from '../helpers/jsdom.ts';
import { selectReaderStyleRules } from '../helpers/readerStyles.ts';
import { createPurifier } from '@/utils/sanitizeFactory';

before(() => {
  // Keep the sanitizer's document alive across independently closed harnesses.
  createPurifier();
});

for (const format of ['markdown', 'epub'] as const) {
  test(`${format} Viewer 的解析结果与外部 HTML 覆盖均安全注入 Highlight 和搜索标记`, async () => {
    const { createDomHarness } = await import('../helpers/jsdomHarness.ts');
    const harness = await createDomHarness();
    try {
      const React = await import('react');
      const { MarkdownViewer } = await import('../../src/components/MarkdownViewer.tsx');
      const { EpubViewer } = await import('../../src/components/EpubViewer.tsx');
      const { ReaderContext } = await import('../../src/contexts/ReaderContext.tsx');
      const { ProgressSetContext } = await import('../../src/contexts/ProgressContext.tsx');
      const { DEFAULT_SETTINGS } = await import('../../src/services/storage.ts');
      const { parseMarkdown } = await import('../../src/services/markdownParser.ts');
      const { sanitizeEpubHtml } = await import('../../src/services/epubParser.ts');
      const dirty =
        '<p onclick="alert(1)">Hello <em>World</em></p>' +
        '<script>alert(1)</script><img src="https://attacker.example/beacon" onerror="alert(1)">' +
        '<pre><code>World</code></pre>';
      const parsed = await parseMarkdown(dirty);
      const chapter = {
        id: 'one',
        title: 'Chapter',
        href: 'one.xhtml',
        order: 0,
        htmlContent: sanitizeEpubHtml(dirty),
      };
      const value = {
        books: [],
        currentBook: { id: 'book', format },
        mdParseResult: parsed,
        epubParseResult: { chapters: [chapter] },
        currentChapterIndex: 0,
        setCurrentChapterIndex: () => {},
        setActiveTocId: () => {},
        persistProgress: () => {},
        pendingAnchor: null,
        setPendingAnchor: () => {},
      } as unknown as import('../../src/contexts/ReaderContext.tsx').ReaderContextType;
      const highlight = {
        id: 'hl"><img src=x onerror="alert(1)">',
        bookId: 'book',
        text: 'Hello',
        color: 'green' as const,
        note: 'note " <b>批注</b> &amp;',
        createdAt: 0,
      };
      for (const override of [false, true]) {
        const props = {
          settings: { ...DEFAULT_SETTINGS, enableMermaid: false },
          highlights: [highlight],
          activeSearchQuery: 'World',
          expectedMatchCount: 1,
        };
        const viewer =
          format === 'epub'
            ? React.createElement(EpubViewer, {
                ...props,
                chapters: override ? [{ ...chapter, htmlContent: dirty }] : undefined,
              })
            : React.createElement(MarkdownViewer, {
                ...props,
                htmlContent: override ? dirty : undefined,
              });
        await harness.render(
          React.createElement(
            ReaderContext.Provider,
            { value },
            React.createElement(ProgressSetContext.Provider, { value: () => {} }, viewer),
          ),
        );
        const mark = harness.container.querySelector('mark[data-highlight-id]')!;
        assert.equal(mark.getAttribute('data-highlight-id'), highlight.id);
        assert.equal(mark.getAttribute('title'), highlight.note);
        assert.equal(mark.className, 'hl-green cursor-pointer transition-all');
        assert.equal(harness.container.querySelectorAll('mark.search-highlight').length, 1);
        assert.equal(
          harness.container.querySelector('pre mark, script, [onclick], [onerror]'),
          null,
        );
        assert.equal(harness.container.querySelector('img')?.hasAttribute('src'), false);
      }
    } finally {
      await harness.close();
    }
  });
}

test('BottomBar 回到顶部时平滑复位横纵轴', async () => {
  const { createDomHarness } = await import('../helpers/jsdomHarness.ts');
  const harness = await createDomHarness();
  try {
    const React = await import('react');
    const { BottomBar } = await import('../../src/components/BottomBar.tsx');
    const { ReaderContext } = await import('../../src/contexts/ReaderContext.tsx');
    const { ProgressStateContext } = await import('../../src/contexts/ProgressContext.tsx');
    const { DEFAULT_SETTINGS } = await import('../../src/services/storage.ts');
    const readerValue = {
      currentBook: { id: 'bottom-bar-book', format: 'markdown' },
      mdParseResult: null,
    } as unknown as import('../../src/contexts/ReaderContext.tsx').ReaderContextType;
    const container = harness.document.createElement('div');
    container.id = 'reader-scroll-container';
    container.dataset.readingMode = 'paginated';
    harness.document.body.append(container);
    const scrollCalls: ScrollToOptions[] = [];
    Object.defineProperty(container, 'scrollTo', {
      value: (options: ScrollToOptions) => {
        scrollCalls.push(options);
        container.scrollTop = options.top ?? container.scrollTop;
        container.scrollLeft = options.left ?? container.scrollLeft;
      },
    });

    const { createReaderViewportHandle } = await import('../../src/types/viewport.ts');
    const viewportHandle = createReaderViewportHandle({
      format: 'markdown',
      readingMode: 'paginated',
      containerRef: { current: container },
      contentRef: { current: null },
    });

    for (const theme of ['paper', 'dark'] as const) {
      const uiValue = {
        settings: { ...DEFAULT_SETTINGS, theme },
        getViewport: () => viewportHandle,
      } as UIContextType;
      await harness.render(
        React.createElement(
          UIContext.Provider,
          { value: uiValue },
          React.createElement(
            ReaderContext.Provider,
            { value: readerValue },
            React.createElement(
              ProgressStateContext.Provider,
              { value: 50 },
              React.createElement(BottomBar),
            ),
          ),
        ),
      );
      container.scrollTop = 120;
      container.scrollLeft = 1600;
      const button = harness.container.querySelector<HTMLButtonElement>('[aria-label="回到顶部"]')!;
      await harness.run(() => button.click());
      assert.equal(container.scrollTop, 0);
      assert.equal(container.scrollLeft, 0, `${theme} 主题必须返回横向第一页`);
      assert.equal(scrollCalls.at(-1)?.behavior, 'smooth');
    }
  } finally {
    await harness.close();
  }
});

test('EpubViewer 搜索、切章和切换阅读模式时保留当前章节样式并卸载旧样式', async () => {
  const { createDomHarness } = await import('../helpers/jsdomHarness.ts');
  const harness = await createDomHarness();
  try {
    const React = (await import('react')).default;
    const { EpubViewer } = await import('../../src/components/EpubViewer.tsx');
    const { ReaderContext } = await import('../../src/contexts/ReaderContext.tsx');
    const { ProgressSetContext } = await import('../../src/contexts/ProgressContext.tsx');
    const { DEFAULT_SETTINGS } = await import('../../src/services/storage.ts');
    const { sanitizeAndScopeEpubCss } = await import('../../src/utils/sanitizeConfig.ts');
    const chapters = [
      {
        id: 'one',
        title: '第一章',
        href: 'one.xhtml',
        order: 0,
        htmlContent: '<div class="epub-chapter-0"><p class="center">章节正文</p></div>',
        scopedCss: sanitizeAndScopeEpubCss(
          '.center { text-align:center }',
          '.epub-content .epub-chapter-0',
        ),
      },
      {
        id: 'two',
        title: '第二章',
        href: 'two.xhtml',
        order: 1,
        htmlContent: '<div class="epub-chapter-1"><p class="right">下一章</p></div>',
        scopedCss: sanitizeAndScopeEpubCss(
          '.right { text-align:right }',
          '.epub-content .epub-chapter-1',
        ),
      },
    ];
    const value = {
      currentChapterIndex: 0,
      setCurrentChapterIndex: () => {},
      setActiveTocId: () => {},
      persistProgress: () => {},
      pendingAnchor: null,
      setPendingAnchor: () => {},
    } as unknown as import('../../src/contexts/ReaderContext.tsx').ReaderContextType;
    const render = (
      chapterIndex: number,
      readingMode: 'paginated' | 'scroll',
      activeSearchQuery?: string,
    ) =>
      harness.render(
        React.createElement(
          ReaderContext.Provider,
          { value },
          React.createElement(
            ProgressSetContext.Provider,
            { value: () => {} },
            React.createElement(EpubViewer, {
              chapters,
              currentChapterIndex: chapterIndex,
              settings: { ...DEFAULT_SETTINGS, readingMode },
              activeSearchQuery,
            }),
          ),
        ),
      );
    for (const readingMode of ['scroll', 'paginated'] as const) {
      await render(0, readingMode, '正文');
      assert.equal(harness.document.querySelectorAll('style').length, 1);
      assert.equal(harness.document.querySelector('style')?.textContent, chapters[0].scopedCss);
      assert.ok(harness.container.querySelector('mark.search-highlight'));
      assert.equal(
        harness.window.getComputedStyle(harness.container.querySelector('p')!).textAlign,
        'center',
      );
      await render(1, readingMode);
      assert.equal(harness.document.querySelectorAll('style').length, 1);
      assert.equal(harness.document.querySelector('style')?.textContent, chapters[1].scopedCss);
      assert.equal(
        harness.window.getComputedStyle(harness.container.querySelector('p')!).textAlign,
        'right',
      );
      const outside = harness.document.createElement('p');
      outside.className = 'right';
      harness.document.body.append(outside);
      assert.notEqual(
        harness.window.getComputedStyle(outside).textAlign,
        'right',
        '章节 CSS 不影响应用 UI',
      );
      outside.remove();
    }
    await harness.unmount();
    assert.equal(harness.document.querySelectorAll('style').length, 0);
  } finally {
    await harness.close();
  }
});

test('分页限制正文媒体尺寸和 Callout 跨列，保留 Markdown 按钮图标尺寸', async () => {
  const rules = await selectReaderStyleRules(rule =>
    rule.selectors.some(
      selector =>
        selector.startsWith('.epub-content--paginated') ||
        selector === '.w-3\\.5' ||
        selector === '.h-3\\.5',
    ),
  );
  const domEnvironment = await installDomGlobals({
    globals: false,
    html: `<style>${rules}</style>`,
  });
  const dom = domEnvironment.dom;
  try {
    try {
      for (const formatClass of ['epub-content', 'markdown-content']) {
        const article = dom.window.document.createElement('article');
        article.className = `reader-content ${formatClass} epub-content--paginated`;
        article.innerHTML =
          '<img data-media><button><svg class="w-3.5 h-3.5" data-icon></svg></button><figure><svg data-media></svg></figure>' +
          '<table></table><pre></pre><blockquote></blockquote><div class="lumi-mermaid-container">' +
          '<div class="mermaid-svg-container"><svg data-media></svg></div></div>' +
          '<aside class="obsidian-callout"></aside><video data-media></video>';
        dom.window.document.body.append(article);
        for (const el of article.querySelectorAll(
          'img, svg, figure, table, pre, blockquote, .lumi-mermaid-container, .obsidian-callout',
        )) {
          const style = dom.window.getComputedStyle(el);
          assert.equal(style.breakInside, 'avoid', `${formatClass}: ${el.tagName}`);
          assert.equal(style.pageBreakInside, 'avoid');
        }
        const mediaSelector = formatClass === 'epub-content' ? '[data-media], svg' : '[data-media]';
        for (const el of article.querySelectorAll(mediaSelector)) {
          const style = dom.window.getComputedStyle(el);
          // JSDOM resolves 768px viewport - 14 * 16px reserved reader space.
          assert.equal(style.maxHeight, '544px');
          assert.equal(style.width, 'auto');
          assert.equal(style.maxWidth, '100%');
          assert.equal(style.objectFit, 'contain');
        }
        if (formatClass === 'markdown-content') {
          const icon = article.querySelector('[data-icon]')!;
          const style = dom.window.getComputedStyle(icon);
          assert.equal(style.maxHeight, 'none', 'Markdown 工具图标不受分页媒体约束');
          assert.equal(style.width, '14px');
          assert.equal(style.height, '14px');
        }
      }
    } finally {
      dom.window.close();
    }
  } finally {
    domEnvironment.restore();
  }
});

test('SettingsTypographyTab 的 TXT 开关有可访问名称并更新 ReaderSettings', async () => {
  const { createDomHarness } = await import('../helpers/jsdomHarness.ts');
  const harness = await createDomHarness();
  try {
    const React = (await import('react')).default;
    const { SettingsTypographyTab } =
      await import('../../src/components/settings/SettingsTypographyTab.tsx');
    const { DEFAULT_SETTINGS } = await import('../../src/services/storage.ts');
    const updates: Partial<ReaderSettings>[] = [];
    function Harness() {
      const [settings, setSettings] = React.useState<ReaderSettings>(DEFAULT_SETTINGS);
      return React.createElement(SettingsTypographyTab, {
        settings,
        onUpdateSettings: partial => {
          updates.push(partial);
          setSettings(previous => ({ ...previous, ...partial }));
        },
      });
    }
    await harness.render(React.createElement(Harness));
    const disclosure = harness.container.querySelector('details')!;
    assert.equal(disclosure.open, false);
    await harness.run(() => disclosure.querySelector('summary')!.click());
    assert.equal(disclosure.open, true);
    const switches = disclosure.querySelectorAll<HTMLButtonElement>('[role="switch"]');
    assert.equal(switches.length, 2);
    const [unwrap, quotes] = switches;
    assert.equal(unwrap.getAttribute('aria-checked'), 'true');
    assert.equal(quotes.getAttribute('aria-checked'), 'false');
    assert.equal(
      harness.document.getElementById(unwrap.getAttribute('aria-labelledby') ?? '')?.textContent,
      'TXT 智能合并断行',
    );
    assert.equal(
      harness.document.getElementById(quotes.getAttribute('aria-labelledby') ?? '')?.textContent,
      'TXT 中文直角引号',
    );

    await harness.run(() => unwrap.click());
    await harness.run(() => quotes.click());
    assert.deepEqual(updates, [{ txtHeuristicUnwrap: false }, { cjkCornerQuotes: true }]);
    assert.equal(unwrap.getAttribute('aria-checked'), 'false');
    assert.equal(quotes.getAttribute('aria-checked'), 'true');
  } finally {
    await harness.close();
  }
});

test('SettingsTypographyTab 与 TextRuleEditor 具备完整 M3E 表单样式与增删改交互', async () => {
  const { createDomHarness } = await import('../helpers/jsdomHarness.ts');
  const harness = await createDomHarness();
  try {
    const React = (await import('react')).default;
    const { SettingsTypographyTab } =
      await import('../../src/components/settings/SettingsTypographyTab.tsx');
    const { DEFAULT_SETTINGS } = await import('../../src/services/storage.ts');
    const updates: Partial<ReaderSettings>[] = [];
    function Harness() {
      const [settings, setSettings] = React.useState<ReaderSettings>(DEFAULT_SETTINGS);
      return React.createElement(SettingsTypographyTab, {
        settings,
        onUpdateSettings: partial => {
          updates.push(partial);
          setSettings(previous => ({ ...previous, ...partial }));
        },
      });
    }
    await harness.render(React.createElement(Harness));
    assert.equal(harness.container.querySelector('[style]'), null, '排版设置控件不得包含内联样式');

    const labels = Array.from(harness.container.querySelectorAll('label'));
    const scriptLabel = labels.find(label => label.textContent?.trim() === '繁简转换')!;
    const flowLabel = labels.find(label => label.textContent?.trim() === '书写方向')!;
    assert.ok(scriptLabel && flowLabel);

    const scriptSelect = harness.document.getElementById(
      scriptLabel.getAttribute('for') ?? '',
    ) as HTMLSelectElement;
    const flowSelect = harness.document.getElementById(
      flowLabel.getAttribute('for') ?? '',
    ) as HTMLSelectElement;
    assert.ok(scriptSelect && flowSelect);
    assert.ok(scriptSelect.className.includes('rounded-m3e-md'));
    assert.ok(flowSelect.className.includes('rounded-m3e-md'));

    await harness.run(() => {
      scriptSelect.value = 't2s';
      scriptSelect.dispatchEvent(new harness.window.Event('change', { bubbles: true }));
      flowSelect.value = 'vertical-rl';
      flowSelect.dispatchEvent(new harness.window.Event('change', { bubbles: true }));
    });
    assert.equal(updates[0]?.scriptConversion, 't2s');
    assert.equal(updates[1]?.writingMode, 'vertical-rl');

    const disclosure = harness.container.querySelector('details')!;
    await harness.run(() => disclosure.querySelector('summary')!.click());
    const fieldset = disclosure.querySelector('fieldset')!;
    assert.ok(fieldset.className.includes('rounded-m3e-lg'));
    assert.ok(fieldset.className.includes('bg-m3e-container-low'));

    const findInput = harness.container.querySelector<HTMLInputElement>(
      'input[aria-label="查找文字"]',
    )!;
    const replaceInput = harness.container.querySelector<HTMLInputElement>(
      'input[aria-label="替换文字"]',
    )!;
    const setValue = Object.getOwnPropertyDescriptor(
      harness.window.HTMLInputElement.prototype,
      'value',
    )?.set;
    const addButton = () =>
      Array.from(fieldset.querySelectorAll('button')).find(
        btn => btn.textContent?.includes('添加规则') || btn.textContent?.includes('保存修改'),
      )!;
    assert.equal(addButton().disabled, true);

    await harness.run(() => {
      setValue?.call(findInput, '旧词');
      findInput.dispatchEvent(new harness.window.Event('input', { bubbles: true }));
      setValue?.call(replaceInput, '新词');
      replaceInput.dispatchEvent(new harness.window.Event('input', { bubbles: true }));
    });
    assert.equal(addButton().disabled, false);
    await harness.run(() => addButton().click());

    assert.deepEqual(updates.at(-1), {
      textReplaceRules: [{ find: '旧词', replace: '新词', enabled: true }],
    });
    assert.equal(fieldset.querySelectorAll('ol li').length, 1);

    const checkbox = fieldset.querySelector<HTMLInputElement>('ol li input[type="checkbox"]')!;
    await harness.run(() => checkbox.click());
    assert.deepEqual(updates.at(-1), {
      textReplaceRules: [{ find: '旧词', replace: '新词', enabled: false }],
    });

    const editBtn = Array.from(fieldset.querySelectorAll<HTMLButtonElement>('ol li button')).find(
      btn => btn.textContent?.includes('编辑'),
    )!;
    await harness.run(() => editBtn.click());
    assert.equal(findInput.value, '旧词');
    assert.equal(replaceInput.value, '新词');

    await harness.run(() => {
      setValue?.call(replaceInput, '');
      replaceInput.dispatchEvent(new harness.window.Event('input', { bubbles: true }));
    });
    await harness.run(() => addButton().click());
    assert.deepEqual(updates.at(-1), {
      textReplaceRules: [{ find: '旧词', replace: '', enabled: false }],
    });

    const deleteBtn = Array.from(fieldset.querySelectorAll<HTMLButtonElement>('ol li button')).find(
      btn => btn.textContent?.includes('删除'),
    )!;
    await harness.run(() => deleteBtn.click());
    assert.deepEqual(updates.at(-1), { textReplaceRules: [] });
    assert.equal(fieldset.querySelector('ol'), null);
  } finally {
    await harness.close();
  }
});

test('[S5] resolveViewerSelection 按 format 显式分派，EPUB 解析结果缺失时不得回退渲染 Markdown 残留结果', async () => {
  const { resolveViewerSelection } = await import('../../src/App.tsx');

  // 1. 正常态：EPUB 书 + EPUB 解析结果
  assert.equal(resolveViewerSelection({ format: 'epub' }, false, true), 'epub-viewer');
  // 2. 正常态：Markdown 书 + Markdown 解析结果
  assert.equal(resolveViewerSelection({ format: 'markdown' }, true, false), 'markdown-viewer');
  assert.equal(resolveViewerSelection({ format: 'txt' }, true, false), 'markdown-viewer');
  // 3. 无书：书架空态
  assert.equal(resolveViewerSelection(null, false, false), 'dropzone');

  // 4. S5 核心回归：当前书是 EPUB、epubParseResult 缺失、mdParseResult 残留——
  //    旧 else-if 链会走到 MarkdownViewer 分支渲染出格式不匹配的错误内容。
  //    显式分派必须返回 'unavailable' 占位，而非 'markdown-viewer'。
  assert.equal(
    resolveViewerSelection({ format: 'epub' }, true, false),
    'unavailable',
    'EPUB 书缺解析结果时必须显示占位，不得回退渲染 Markdown 残留结果',
  );

  // 5. 对称防御：当前书是 Markdown、mdParseResult 缺失、epubParseResult 残留
  assert.equal(resolveViewerSelection({ format: 'markdown' }, false, true), 'unavailable');
  assert.equal(resolveViewerSelection({ format: 'txt' }, false, true), 'unavailable');

  // 6. currentBook 为 null 但残留解析结果：应回到书架空态而非渲染孤儿内容
  assert.equal(resolveViewerSelection(null, true, false), 'dropzone');
  assert.equal(resolveViewerSelection(null, false, true), 'dropzone');

  // 7. 未知 format：按无书处理
  assert.equal(
    resolveViewerSelection({ format: 'pdf' } as unknown as { format: string }, true, true),
    'dropzone',
  );
});

test('16. 生产环境 injectHighlightsSafely 与 injectEpubHighlightsSafely 高亮注入与跨块隔离行为断言 (L7 / 提示词 C)', async () => {
  const { injectHighlightsSafely } = await import('../../src/utils/documentStream.ts');
  const { injectEpubHighlightsSafely } = await import('../../src/components/EpubViewer.tsx');

  const rawHtml =
    '<p>Hello</p><p>World</p><!--LUMI_CODE_START--><pre><code>let x = 1;</code></pre><!--LUMI_CODE_END-->';

  // 1. Search 'oW' bridging across paragraphs should produce NO highlight mark (no ghost match)
  const ghostSearchResult = injectHighlightsSafely(rawHtml, [], 'oW');
  assert.equal(ghostSearchResult.includes('search-highlight'), false);
  assert.equal(ghostSearchResult.includes('let x = 1;'), true);

  // 2. Search 'World' should highlight accurately with proper data attributes
  const validSearchResult = injectHighlightsSafely(rawHtml, [], 'World');
  assert.equal(validSearchResult.includes('search-highlight'), true);
  assert.equal(validSearchResult.includes('data-search-index="0"'), true);
  assert.equal(validSearchResult.includes('World</mark>'), true);

  // 3. User Highlight injection with custom attributes
  const highlights = [
    {
      id: 'hl-1',
      bookId: 'book-1',
      text: 'Hello',
      color: 'green' as const,
      note: 'Greeting note',
      createdAt: Date.now(),
    },
  ];
  const highlightedHtml = injectHighlightsSafely(rawHtml, highlights);
  assert.equal(highlightedHtml.includes('data-highlight-id="hl-1"'), true);
  assert.equal(highlightedHtml.includes('hl-green'), true);
  assert.equal(highlightedHtml.includes('Hello</mark>'), true);

  // 4. EPUB wrapper behavior assertion (preserving EPUB tags & SVG while injecting marks)
  const epubHtml = '<p>EPUB Chapter Content</p><svg><image xlink:href="blob:http://x/y" /></svg>';
  const epubInjected = injectEpubHighlightsSafely(
    epubHtml,
    [
      {
        id: 'epub-hl-1',
        bookId: 'book-1',
        text: 'Chapter',
        color: 'yellow' as const,
        createdAt: Date.now(),
      },
    ],
    'Content',
  );

  assert.equal(epubInjected.includes('data-highlight-id="epub-hl-1"'), true);
  assert.equal(epubInjected.includes('data-search-index="0"'), true);
  assert.equal(epubInjected.includes('xlink:href="blob:http://x/y"'), true);
});

test('51. Mermaid 禁用后再启用能正确重渲染 (New Bug 3.5)', async () => {
  const { dom, restore } = await setupJSDomGlobals();
  try {
    clearMermaidCache();
    const code = 'graph TD; Reenable-->Render;';
    // 预热缓存：让「禁用 → 启用」的真实水合路径确定命中缓存并完成渲染
    const warmed = await renderMermaidSvgSafe(code, 'light', {
      renderFn: async () => ({
        svg: '<svg xmlns="http://www.w3.org/2000/svg"><text>REENABLED_MARKER</text></svg>',
      }),
    });
    assert.equal(warmed.success, true, '预热渲染必须成功');

    const React = (await import('react')).default;
    const { createRoot } = await import('react-dom/client');
    const { act } = React;

    const html = `<div class="lumi-mermaid-container" data-mermaid-code="${encodeURIComponent(code)}"><div class="lumi-mermaid-body">placeholder</div></div>`;
    const contentRef: { current: HTMLElement | null } = { current: null };
    let settings = { enableMermaid: false, theme: 'light' };
    const Harness = () => {
      useMermaidHydration({ contentRef, settings });
      return React.createElement('div', {
        ref: (el: HTMLElement | null) => {
          contentRef.current = el;
        },
        dangerouslySetInnerHTML: { __html: html },
      });
    };

    const rootContainer = dom.window.document.createElement('div');
    dom.window.document.body.appendChild(rootContainer);
    const root = trackReactRoot(createRoot(rootContainer));
    await act(async () => {
      root.render(React.createElement(Harness));
    });
    await act(async () => {});

    const mermaidContainer =
      dom.window.document.querySelector<HTMLElement>('.lumi-mermaid-container')!;
    const bodyEl = mermaidContainer.querySelector<HTMLElement>('.lumi-mermaid-body')!;
    assert.equal(mermaidContainer.getAttribute('data-mermaid-rendered'), 'disabled');
    assert.ok(bodyEl.innerHTML.includes('Mermaid 图表已禁用'));

    // 重新启用：disabled 容器不得被当作 error 跳过，必须进入真实渲染流程。
    // 注意：重新 render 时 dangerouslySetInnerHTML 会重建容器子树，必须重新查询
    // DOM 节点（不能复用旧引用，否则断言的是被替换掉的旧节点）。
    settings = { enableMermaid: true, theme: 'light' };
    await act(async () => {
      root.render(React.createElement(Harness));
    });
    await act(async () => {});

    const reenabledContainer =
      dom.window.document.querySelector<HTMLElement>('.lumi-mermaid-container')!;
    const reenabledBody = reenabledContainer.querySelector<HTMLElement>('.lumi-mermaid-body')!;
    assert.equal(
      reenabledContainer.getAttribute('data-mermaid-rendered'),
      'rendered',
      'disabled → enabled 必须进入渲染流程，不得被跳过',
    );
    assert.match(reenabledBody.textContent ?? '', /REENABLED_MARKER/);
    assert.ok(
      reenabledBody.querySelector('[data-lumi-diagram] svg'),
      '启用后必须注入作用域 SVG wrapper',
    );

    await act(async () => {
      root.unmount();
    });
  } finally {
    clearMermaidCache();
    restore();
  }
});

test('Markdown 任务清单通过真实点击切换勾选与样式，并在内容重建和重新挂载后恢复', async () => {
  const { createDomHarness } = await import('../helpers/jsdomHarness.ts');
  const harness = await createDomHarness();
  try {
    const React = await import('react');
    const { useMarkdownTaskList } = await import('../../src/hooks/useMarkdownTaskList.ts');
    const { useMarkdownContentEvents } =
      await import('../../src/hooks/useMarkdownContentEvents.ts');
    const resetKey = 'task-list-persistence-book';
    const html = `<ul>
      <li class="task-list-item">
        <input type="checkbox" class="task-list-checkbox" data-task-index="0">
        <div class="task-content">阅读第一章</div>
      </li>
      <li class="task-list-item">
        <input type="checkbox" class="task-list-checkbox" data-task-index="1" checked>
        <div class="task-content line-through opacity-60">整理笔记</div>
      </li>
    </ul>`;

    function Harness({ revision }: { revision: number }) {
      const contentRef = React.useRef<HTMLDivElement | null>(null);
      const { restoreTaskState, handleTaskChange } = useMarkdownTaskList({
        contentRef,
        resetKey,
      });
      useMarkdownContentEvents({
        contentRef,
        books: [],
        currentBook: null,
        onSelectBook: async () => {},
        setPendingAnchor: () => {},
        settings: { theme: 'paper', enableMermaid: false },
        hydrateMermaidContainers: async () => {},
        openMermaidModal: () => {},
        showToast: () => {},
        toggleFold: () => {},
        handleTaskChange,
      });
      React.useLayoutEffect(() => {
        restoreTaskState();
      }, [restoreTaskState, revision]);
      return React.createElement('div', {
        ref: contentRef,
        dangerouslySetInnerHTML: { __html: `${html}<!-- content revision ${revision} -->` },
      });
    }

    function assertTask(index: number, checked: boolean): HTMLInputElement {
      const checkbox = harness.container.querySelector<HTMLInputElement>(
        `[data-task-index="${index}"]`,
      );
      assert.ok(checkbox, `任务 ${index} 的复选框必须存在`);
      const content = checkbox.nextElementSibling;
      assert.ok(content, '任务内容必须是复选框的同级元素');
      assert.equal(content.classList.contains('task-content'), true);
      assert.equal(checkbox.checked, checked, `任务 ${index} 的勾选状态`);
      assert.equal(content.classList.contains('line-through'), checked, `任务 ${index} 的删除线`);
      assert.equal(content.classList.contains('opacity-60'), checked, `任务 ${index} 的淡化样式`);
      return checkbox;
    }

    await harness.render(React.createElement(Harness, { key: 'first-mount', revision: 0 }));
    const first = assertTask(0, false);
    const second = assertTask(1, true);
    await harness.run(() => first.click());
    assertTask(0, true);
    assertTask(1, true);
    await harness.run(() => second.click());
    assertTask(0, true);
    assertTask(1, false);

    // Replacing the HTML removes native checkbox state; the hook must restore both tasks.
    await harness.render(React.createElement(Harness, { key: 'first-mount', revision: 1 }));
    const restoredFirst = assertTask(0, true);
    assert.notEqual(restoredFirst, first, '必须断言新建的 DOM，不能复用旧节点');
    assertTask(1, false);

    // A fresh hook instance has no in-memory state and must load the persisted book state.
    await harness.render(React.createElement(Harness, { key: 'second-mount', revision: 0 }));
    const reloadedFirst = assertTask(0, true);
    assert.notEqual(reloadedFirst, restoredFirst);
    assertTask(1, false);
    await harness.run(() => reloadedFirst.click());
    assertTask(0, false);
    await harness.render(React.createElement(Harness, { key: 'third-mount', revision: 0 }));
    assertTask(0, false);
    assertTask(1, false);
  } finally {
    await harness.close();
  }
});

test('60. TextSelectionMenu 保存高亮失败时保持菜单和选区不关闭', async () => {
  const { dom, restore } = await setupJSDomGlobals();
  try {
    const React = (await import('react')).default;
    const { createRoot } = await import('react-dom/client');
    const { act } = React;

    const selection = {
      text: '选中文字',
      rect: {
        top: 100,
        left: 100,
        width: 50,
        height: 20,
        right: 150,
        bottom: 120,
      } as unknown as DOMRect,
    } as unknown as TextSelectionData;

    let nextAddResult = false;
    let closeCalls = 0;

    const uiStub = {
      textSelection: selection,
      setTextSelection: () => undefined,
    } as unknown as UIContextType;
    const annotationsStub = {} as unknown as AnnotationsContextType;
    const ttsStub = {} as unknown as TTSContextType;

    const Harness = () =>
      React.createElement(
        UIContext.Provider,
        { value: uiStub },
        React.createElement(
          AnnotationsContext.Provider,
          { value: annotationsStub },
          React.createElement(
            TTSContext.Provider,
            { value: ttsStub },
            React.createElement(TextSelectionMenu, {
              selection,
              onClose: () => {
                closeCalls += 1;
              },
              onAddHighlight: async () => nextAddResult,
            }),
          ),
        ),
      );

    const rootContainer = dom.window.document.createElement('div');
    dom.window.document.body.appendChild(rootContainer);
    const root = trackReactRoot(createRoot(rootContainer));
    await act(async () => {
      root.render(React.createElement(Harness));
    });

    const clickYellow = async () => {
      const button = dom.window.document.querySelector<HTMLButtonElement>(
        'button[aria-label="Highlight with yellow"]',
      );
      assert.ok(button, '颜色按钮必须渲染');
      await act(async () => {
        button.click();
        await Promise.resolve();
      });
    };

    // 1. 保存失败（返回 false）：菜单和选区必须保持打开
    await clickYellow();
    assert.equal(closeCalls, 0, '高亮保存失败时菜单不得关闭');

    // 2. 保存成功（返回 true）：菜单关闭
    nextAddResult = true;
    await clickYellow();
    assert.equal(closeCalls, 1, '高亮保存成功后菜单必须关闭');

    await act(async () => {
      root.unmount();
    });
  } finally {
    restore();
  }
});

test('63. useMarkdownFolding toggleFold/applyFoldToHeading 完整保留子标题独立折叠状态 (Task 2)', async () => {
  const { dom, restore } = await setupJSDomGlobals();

  try {
    const React = (await import('react')).default;
    const { createRoot } = await import('react-dom/client');
    const { act } = React;
    const { useMarkdownFolding } = await import('../../src/hooks/useMarkdownFolding.ts');

    const html = `
      <h1 id="h1" class="reader-heading">Heading 1</h1>
      <p id="p1">P1 under H1</p>
      <h2 id="h2a" class="reader-heading">Heading 2a</h2>
      <p id="p2a">P2a under H2a</p>
      <h3 id="h3a" class="reader-heading">Heading 3a</h3>
      <p id="p3a">P3a under H3a</p>
      <h2 id="h2b" class="reader-heading">Heading 2b</h2>
      <p id="p2b">P2b under H2b</p>
      <h1 id="h1_next" class="reader-heading">Next Chapter</h1>
    `;

    const contentRef: { current: HTMLElement | null } = { current: null };
    let foldingApi!: ReturnType<typeof useMarkdownFolding>;

    const Harness = () => {
      foldingApi = useMarkdownFolding({ contentRef });
      return React.createElement('div', {
        ref: (el: HTMLElement | null) => {
          contentRef.current = el;
        },
        dangerouslySetInnerHTML: { __html: html },
      });
    };

    const container = dom.window.document.createElement('div');
    dom.window.document.body.appendChild(container);
    const root = trackReactRoot(createRoot(container));
    await act(async () => {
      root.render(React.createElement(Harness));
    });

    const doc = dom.window.document;
    const h1 = doc.getElementById('h1')!;
    const p1 = doc.getElementById('p1')!;
    const h2a = doc.getElementById('h2a')!;
    const p2a = doc.getElementById('p2a')!;
    const h3a = doc.getElementById('h3a')!;
    const p3a = doc.getElementById('p3a')!;
    const h2b = doc.getElementById('h2b')!;
    const p2b = doc.getElementById('p2b')!;

    // 1. User independently folds sub-heading H2a
    await act(async () => {
      foldingApi.toggleFold(h2a);
    });
    assert.equal(p2a.style.display, 'none');
    assert.equal(h3a.style.display, 'none');
    assert.equal(p3a.style.display, 'none');
    assert.equal(h2b.style.display, '');

    // 2. User then folds parent H1
    await act(async () => {
      foldingApi.toggleFold(h1);
    });
    assert.equal(p1.style.display, 'none');
    assert.equal(h2a.style.display, 'none');
    assert.equal(h2b.style.display, 'none');

    // 3. User unfolds parent H1: H1 and H2a, H2b, P1 reappear, but H2a descendants stay hidden
    await act(async () => {
      foldingApi.toggleFold(h1);
    });
    assert.equal(p1.style.display, '', 'P1 under H1 must be visible');
    assert.equal(h2a.style.display, '', 'H2a heading itself must be visible');
    assert.equal(p2a.style.display, 'none', 'P2a under folded H2a must REMAIN hidden');
    assert.equal(h3a.style.display, 'none', 'H3a under folded H2a must REMAIN hidden');
    assert.equal(p3a.style.display, 'none', 'P3a under folded H2a must REMAIN hidden');
    assert.equal(h2b.style.display, '', 'H2b heading must be visible');
    assert.equal(p2b.style.display, '', 'P2b under unfolded H2b must be visible');

    // 4. Direct applyFoldToHeading still works independently
    await act(async () => {
      foldingApi.applyFoldToHeading(h2b, true);
    });
    assert.equal(p2b.style.display, 'none');
    await act(async () => {
      foldingApi.applyFoldToHeading(h2b, false);
    });
    assert.equal(p2b.style.display, '');

    await act(async () => {
      root.unmount();
    });
  } finally {
    restore();
  }
});

test('64. useMarkdownTaskList restoreTaskState/handleTaskChange 任务状态保持 (Task 3)', async () => {
  const { dom, restore } = await setupJSDomGlobals();

  try {
    const React = (await import('react')).default;
    const { createRoot } = await import('react-dom/client');
    const { act } = React;
    const { useMarkdownTaskList } = await import('../../src/hooks/useMarkdownTaskList.ts');

    const initialHtml = `
      <ul>
        <li class="task-list-item">
          <input type="checkbox" class="task-list-checkbox">
          <div class="task-content">Task Item 1</div>
        </li>
        <li class="task-list-item">
          <input type="checkbox" checked class="task-list-checkbox">
          <div class="task-content line-through opacity-60">Task Item 2</div>
        </li>
      </ul>
    `;
    const refreshedHtml = `
      <ul>
        <li class="task-list-item">
          <input type="checkbox" class="task-list-checkbox">
          <div class="task-content">Task Item 1</div>
        </li>
        <li class="task-list-item">
          <input type="checkbox" class="task-list-checkbox">
          <div class="task-content">Task Item 2</div>
        </li>
      </ul>
    `;

    const contentRef: { current: HTMLElement | null } = { current: null };
    let taskApi!: ReturnType<typeof useMarkdownTaskList>;

    const Harness = ({ html }: { html: string }) => {
      taskApi = useMarkdownTaskList({ contentRef, resetKey: 'book-1' });
      return React.createElement('div', {
        ref: (el: HTMLElement | null) => {
          contentRef.current = el;
        },
        dangerouslySetInnerHTML: { __html: html },
      });
    };

    const container = dom.window.document.createElement('div');
    dom.window.document.body.appendChild(container);
    const root = trackReactRoot(createRoot(container));
    await act(async () => {
      root.render(React.createElement(Harness, { html: initialHtml }));
    });

    const doc = dom.window.document;
    let checkboxes = Array.from(doc.querySelectorAll<HTMLInputElement>('.task-list-checkbox'));
    let contents = Array.from(doc.querySelectorAll<HTMLDivElement>('.task-content'));

    // Reuse test 68's intent: checkboxes keep type/checked markers in the DOM.
    assert.equal(checkboxes[0].getAttribute('type'), 'checkbox');
    assert.equal(checkboxes[1].checked, true);
    assert.ok(contents[1].classList.contains('line-through'));

    // Attach the hook's handler the same way MarkdownViewer does via change delegation.
    contentRef.current!.addEventListener('change', taskApi.handleTaskChange);

    // Simulate the user toggling the first task; reuse test 55's assertions.
    await act(async () => {
      checkboxes[0].checked = true;
      checkboxes[0].dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    });
    assert.equal(checkboxes[0].checked, true);
    assert.ok(contents[0].classList.contains('line-through'));
    assert.ok(contents[0].classList.contains('opacity-60'));

    // Re-render with fresh DOM that lost the user's toggle; restoreTaskState must reapply it.
    await act(async () => {
      root.render(React.createElement(Harness, { html: refreshedHtml }));
    });
    checkboxes = Array.from(doc.querySelectorAll<HTMLInputElement>('.task-list-checkbox'));
    contents = Array.from(doc.querySelectorAll<HTMLDivElement>('.task-content'));
    assert.equal(checkboxes[0].checked, false, 'fresh DOM starts unchecked');
    assert.equal(
      contents[0].classList.contains('line-through'),
      false,
      'fresh DOM starts without strike-through',
    );

    await act(async () => {
      taskApi.restoreTaskState();
    });
    assert.equal(checkboxes[0].checked, true, 'restoreTaskState re-checks the first task');
    assert.ok(
      contents[0].classList.contains('line-through'),
      'restoreTaskState reapplies strike-through',
    );
    assert.ok(contents[0].classList.contains('opacity-60'), 'restoreTaskState reapplies dimming');

    // Unchecking updates the persisted state and removes the visual classes.
    await act(async () => {
      checkboxes[0].checked = false;
      checkboxes[0].dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    });
    assert.equal(checkboxes[0].checked, false);
    assert.equal(contents[0].classList.contains('line-through'), false);
    assert.equal(contents[0].classList.contains('opacity-60'), false);

    await act(async () => {
      root.unmount();
    });
  } finally {
    restore();
  }
});

test('65. useMermaidModal openMermaidModal/closeMermaidModal 状态行为 (Task 4)', async () => {
  const { dom, restore } = await setupJSDomGlobals();

  try {
    const React = (await import('react')).default;
    const { createRoot } = await import('react-dom/client');
    const { act } = React;
    const { useMermaidModal } = await import('../../src/hooks/useMermaidModal.ts');

    let modalApi!: ReturnType<typeof useMermaidModal>;

    const Harness = () => {
      modalApi = useMermaidModal();
      return React.createElement('div');
    };

    const container = dom.window.document.createElement('div');
    dom.window.document.body.appendChild(container);
    const root = trackReactRoot(createRoot(container));
    await act(async () => {
      root.render(React.createElement(Harness));
    });

    const closedDiagram = modalApi.modalDiagram;
    assert.equal(closedDiagram, null, 'starts closed');

    await act(async () => {
      modalApi.openMermaidModal('<svg></svg>', 'graph TD; A-->B');
    });
    assert.ok(modalApi.modalDiagram);
    assert.equal(modalApi.modalDiagram!.isOpen, true);
    assert.equal(modalApi.modalDiagram!.svgHtml, '<svg></svg>');
    assert.equal(modalApi.modalDiagram!.code, 'graph TD; A-->B');

    // Opening again replaces the displayed diagram.
    await act(async () => {
      modalApi.openMermaidModal('<svg>second</svg>', 'graph TD; C-->D');
    });
    assert.ok(modalApi.modalDiagram);
    assert.equal(modalApi.modalDiagram!.isOpen, true);
    assert.equal(modalApi.modalDiagram!.svgHtml, '<svg>second</svg>');
    assert.equal(modalApi.modalDiagram!.code, 'graph TD; C-->D');

    await act(async () => {
      modalApi.closeMermaidModal();
    });
    assert.equal(modalApi.modalDiagram, null, 'closing resets to null');

    await act(async () => {
      root.unmount();
    });
  } finally {
    restore();
  }
});

test('[C-42] useMermaidHydration 禁用模式 JSDOM smoke：禁用占位与源码展示', async () => {
  const { dom, restore } = await setupJSDomGlobals();

  try {
    const React = (await import('react')).default;
    const { createRoot } = await import('react-dom/client');
    const { act } = React;
    const { useMermaidHydration } = await import('../../src/hooks/useMermaidHydration.ts');

    const html = `
      <div class="lumi-mermaid-container" data-mermaid-code="${encodeURIComponent('graph TD; A-->B')}">
        <div class="lumi-mermaid-body">placeholder</div>
      </div>
    `;
    const contentRef: { current: HTMLElement | null } = { current: null };

    const Harness = ({ enableMermaid }: { enableMermaid: boolean }) => {
      useMermaidHydration({
        contentRef,
        settings: { enableMermaid, theme: 'swiss-light' },
      });
      return React.createElement('div', {
        ref: (el: HTMLElement | null) => {
          contentRef.current = el;
        },
        dangerouslySetInnerHTML: { __html: html },
      });
    };

    const container = dom.window.document.createElement('div');
    dom.window.document.body.appendChild(container);
    const root = trackReactRoot(createRoot(container));
    await act(async () => {
      root.render(React.createElement(Harness, { enableMermaid: false }));
    });

    const doc = dom.window.document;
    const mermaidContainer = doc.querySelector<HTMLElement>('.lumi-mermaid-container')!;
    const bodyEl = mermaidContainer.querySelector<HTMLElement>('.lumi-mermaid-body')!;

    assert.equal(mermaidContainer.getAttribute('data-mermaid-rendered'), 'disabled');
    assert.equal(mermaidContainer.getAttribute('data-mermaid-theme'), 'paper');
    assert.ok(bodyEl.innerHTML.includes('Mermaid 图表已禁用'));
    assert.ok(bodyEl.innerHTML.includes('graph TD; A--&gt;B'));

    await act(async () => {
      root.unmount();
    });
  } finally {
    restore();
  }
});

test('85. MermaidModal 在 dangerouslySetInnerHTML 之前净化 SVG 防 XSS', async () => {
  const { dom, restore } = await setupJSDomGlobals();

  try {
    const React = (await import('react')).default;
    const { createRoot } = await import('react-dom/client');
    const { act } = React;
    const { MermaidModal } = await import('../../src/components/MermaidModal.tsx');

    const container = dom.window.document.createElement('div');
    dom.window.document.body.appendChild(container);
    const root = trackReactRoot(createRoot(container));

    await act(async () => {
      root.render(
        React.createElement(MermaidModal, {
          isOpen: true,
          onClose: () => {},
          svgHtml:
            '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>window.__xss=1</script><text>safe</text></svg>',
          code: 'graph TD; A-->B',
        }),
      );
    });

    const html = dom.window.document.body.innerHTML;
    assert.ok(!html.includes('onload'), 'event handler attributes must be stripped');
    assert.ok(!html.includes('<script>'), 'script tags must be stripped');
    assert.ok(html.includes('<text'), 'safe SVG content should remain');

    await act(async () => {
      root.unmount();
    });
  } finally {
    restore();
  }
});

async function setupJSDomGlobals(): Promise<{ dom: import('jsdom').JSDOM; restore: () => void }> {
  // C-43：统一走 tests/helpers/jsdom.ts（9 项全局 + close window），不再用 require。
  const domHandle = await installDomGlobals();
  return {
    dom: domHandle.dom,
    restore: () => domHandle.restore(),
  };
}

test('[M13] MermaidModal 渲染容器携带 data-lumi-diagram 作用域属性', async () => {
  const { dom, restore } = await setupJSDomGlobals();

  try {
    const React = (await import('react')).default;
    const { createRoot } = await import('react-dom/client');
    const { act } = React;
    const { MermaidModal } = await import('../../src/components/MermaidModal.tsx');

    const container = dom.window.document.createElement('div');
    dom.window.document.body.appendChild(container);
    const root = trackReactRoot(createRoot(container));

    await act(async () => {
      root.render(
        React.createElement(MermaidModal, {
          isOpen: true,
          onClose: () => {},
          svgHtml:
            '<svg xmlns="http://www.w3.org/2000/svg"><style>.edge { stroke: red }</style><g class="edge" /></svg>',
          code: 'graph TD; A-->B',
        }),
      );
    });

    const scopeEl = dom.window.document.querySelector('[data-lumi-diagram]');
    assert.ok(scopeEl, 'MermaidModal 的 innerHTML 容器必须携带 data-lumi-diagram');
    assert.ok(scopeEl.querySelector('svg'), '作用域容器内必须渲染 SVG');
    assert.ok(
      scopeEl.innerHTML.includes('[data-lumi-diagram] .edge'),
      'SVG 内 style 必须已作用域化且容器可命中',
    );

    await act(async () => {
      root.unmount();
    });
  } finally {
    restore();
  }
});

test('[M13] useMermaidHydration 缓存命中注入的 wrapper 携带 data-lumi-diagram', async () => {
  const { dom, restore } = await setupJSDomGlobals();

  try {
    // 预热缓存：hydration 的同 code/theme 随后命中
    const { renderMermaidSvgSafe, clearMermaidCache } =
      await import('../../src/services/mermaidService.ts');
    clearMermaidCache();
    const code = 'graph TD; HydrateScope-->Attrs;';
    const warmed = await renderMermaidSvgSafe(code, 'light', {
      renderFn: async () => ({
        svg: '<svg xmlns="http://www.w3.org/2000/svg"><g class="node"><rect /></g></svg>',
      }),
    });
    assert.equal(warmed.success, true, '预热渲染必须成功');

    const React = (await import('react')).default;
    const { createRoot } = await import('react-dom/client');
    const { act } = React;
    const { useMermaidHydration } = await import('../../src/hooks/useMermaidHydration.ts');

    const html = `
      <div class="lumi-mermaid-container" data-mermaid-code="${encodeURIComponent(code)}">
        <div class="lumi-mermaid-body">placeholder</div>
      </div>
    `;
    const contentRef: { current: HTMLElement | null } = { current: null };

    const Harness = () => {
      useMermaidHydration({
        contentRef,
        settings: { enableMermaid: true, theme: 'light' },
      });
      return React.createElement('div', {
        ref: (el: HTMLElement | null) => {
          contentRef.current = el;
        },
        dangerouslySetInnerHTML: { __html: html },
      });
    };

    const container = dom.window.document.createElement('div');
    dom.window.document.body.appendChild(container);
    const root = trackReactRoot(createRoot(container));
    await act(async () => {
      root.render(React.createElement(Harness));
    });
    await act(async () => {});

    const doc = dom.window.document;
    const mermaidContainer = doc.querySelector<HTMLElement>('.lumi-mermaid-container')!;
    assert.equal(
      mermaidContainer.getAttribute('data-mermaid-rendered'),
      'rendered',
      '缓存命中后容器应标记为 rendered',
    );

    const scopeEl = doc.querySelector('[data-lumi-diagram]');
    assert.ok(scopeEl, 'hydration 注入的 wrapper 必须携带 data-lumi-diagram');
    assert.ok(scopeEl.querySelector('svg'), 'wrapper 内必须渲染 SVG');

    await act(async () => {
      root.unmount();
    });
  } finally {
    restore();
  }
});

test('useMermaidHydration 仅在正文版本变化时水合，叠层更新保留 SVG 实例', async t => {
  const clock = installTestClock(t);
  const { dom, restore } = await setupJSDomGlobals();

  try {
    const { renderMermaidSvgSafe, clearMermaidCache } =
      await import('../../src/services/mermaidService.ts');
    clearMermaidCache();
    const code = 'graph TD; StableBody-->Hydration;';
    const warmed = await renderMermaidSvgSafe(code, 'light', {
      renderFn: async () => ({
        svg: '<svg xmlns="http://www.w3.org/2000/svg"><g class="node"><rect /></g></svg>',
      }),
    });
    assert.equal(warmed.success, true, '预热渲染必须成功');

    const React = (await import('react')).default;
    const { createRoot } = await import('react-dom/client');
    const { act } = React;
    const { useMermaidHydration } = await import('../../src/hooks/useMermaidHydration.ts');

    const diagramHtml = `
      <div class="lumi-mermaid-container" data-mermaid-code="${encodeURIComponent(code)}">
        <div class="lumi-mermaid-body">placeholder</div>
      </div>
    `;
    let baseHtml = `<p>稳定正文</p>${diagramHtml}`;
    let contentVersion = 'chapter-one';
    const contentRef: { current: HTMLElement | null } = { current: null };

    const Harness = ({ html, version }: { html: string; version: string }) => {
      const htmlObject = React.useMemo(() => ({ __html: html }), [html]);
      useMermaidHydration({
        contentRef,
        settings: { enableMermaid: true, theme: 'light' },
        contentVersion: version,
      });
      return React.createElement('div', {
        ref: (el: HTMLElement | null) => {
          contentRef.current = el;
        },
        dangerouslySetInnerHTML: htmlObject,
      });
    };

    const container = dom.window.document.createElement('div');
    dom.window.document.body.appendChild(container);
    const root = trackReactRoot(createRoot(container));
    await act(async () => {
      root.render(React.createElement(Harness, { html: baseHtml, version: contentVersion }));
    });
    await act(async () => {});

    const doc = dom.window.document;
    const firstContainer = doc.querySelector<HTMLElement>('.lumi-mermaid-container')!;
    assert.equal(
      firstContainer.getAttribute('data-mermaid-rendered'),
      'rendered',
      '初始 hydration 命中缓存',
    );

    const svg = firstContainer.querySelector('svg');
    const paragraph = contentRef.current!.querySelector('p')!;
    const mark = doc.createElement('mark');
    mark.textContent = '稳定';
    const text = paragraph.firstChild as Text;
    text.splitText(2);
    text.replaceWith(mark);
    mark.append(text);
    await act(async () => {
      root.render(React.createElement(Harness, { html: baseHtml, version: contentVersion }));
    });
    await clock.advance(50);
    assert.equal(firstContainer.querySelector('svg'), svg, '叠层变更保留同一个 SVG');
    assert.equal(contentRef.current!.querySelector('p'), paragraph);

    baseHtml = `<p>新章节正文</p>${diagramHtml}${diagramHtml}`;
    contentVersion = 'chapter-two';
    await act(async () => {
      root.render(React.createElement(Harness, { html: baseHtml, version: contentVersion }));
    });
    assert.equal(
      doc.querySelectorAll('.lumi-mermaid-container[data-mermaid-rendered="rendered"]').length,
      2,
      '新正文版本的所有图表在提交中完成水合',
    );
    assert.equal(
      doc.querySelectorAll('.lumi-mermaid-container svg').length,
      2,
      '新章节两个容器各自包含一个 SVG',
    );

    await act(async () => {
      root.unmount();
    });
  } finally {
    restore();
  }
});

test('被屏蔽远程资源在真实样式表中呈现占位边框、尺寸和离线提示', async () => {
  const { createDomHarness } = await import('../helpers/jsdomHarness.ts');
  const harness = await createDomHarness();
  try {
    const React = await import('react');
    const { MARKDOWN_DOMPURIFY_CONFIG } = await import('../../src/utils/sanitizeConfig.ts');
    const { sanitizeSafe } = await import('../../src/utils/sanitizeFactory.ts');
    const style = harness.document.createElement('style');
    style.textContent = await selectReaderStyleRules(rule =>
      rule.selectors.some(selector => selector.includes('[data-lumi-blocked-remote]')),
    );
    harness.document.head.append(style);
    assert.ok(style.sheet, '完整规则必须能够被 JSDOM 样式解析器解析');
    const blocked = sanitizeSafe(
      '<p>t</p><img src="https://attacker.example/beacon.png">',
      MARKDOWN_DOMPURIFY_CONFIG,
    );
    await harness.render(
      React.createElement('article', {
        className: 'reader-content',
        dangerouslySetInnerHTML: { __html: blocked },
      }),
    );
    const marked = harness.container.querySelector('[data-lumi-blocked-remote]');
    assert.ok(marked, '净化后的远程资源必须携带屏蔽标记');
    assert.equal(marked.tagName, 'IMG');
    assert.equal(marked.hasAttribute('src'), false);
    const computed = harness.window.getComputedStyle(marked);
    assert.equal(computed.display, 'inline-block');
    assert.equal(computed.minWidth, '200px');
    assert.equal(computed.minHeight, '96px');
    assert.equal(computed.borderTopStyle, 'dashed');
    assert.equal(computed.borderTopWidth, '1px');
    assert.equal(computed.opacity, '0.55');

    // JSDOM does not render pseudo-elements; inspect the parsed CSSOM content declaration.
    const notice = Array.from(style.sheet.cssRules).find(
      rule =>
        rule instanceof harness.window.CSSStyleRule &&
        rule.selectorText === '.reader-content [data-lumi-blocked-remote]::after',
    );
    assert.ok(notice instanceof harness.window.CSSStyleRule, '离线提示必须有合法的伪元素规则');
    assert.match(notice.style.content, /远程内容已离线屏蔽/);
    assert.equal(notice.style.position, 'absolute');
  } finally {
    await harness.close();
  }
});

test('[回归] MarkdownViewerContent 同 HTML 重渲染不重置 innerHTML（dangerouslySetInnerHTML 对象稳定）', async () => {
  const { dom, restore } = await setupJSDomGlobals();

  try {
    const React = (await import('react')).default;
    const { createRoot } = await import('react-dom/client');
    const { act } = React;
    const { MarkdownViewerContent } =
      await import('../../src/components/markdown/MarkdownViewerContent.tsx');
    const { DEFAULT_SETTINGS } = await import('../../src/services/storage.ts');

    const container = dom.window.document.createElement('div');
    dom.window.document.body.appendChild(container);
    const root = trackReactRoot(createRoot(container));

    const html = '<div id="marker">stable</div>';
    const props = {
      contentRef: { current: null as HTMLDivElement | null },
      baseHtml: html,
      settings: DEFAULT_SETTINGS,
      pendingAnchor: null,
      safeSetTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms),
      setPendingAnchor: () => {},
    };
    const render = () => React.createElement(MarkdownViewerContent, props);

    await act(async () => {
      root.render(render());
    });
    const marker = container.querySelector('#marker');
    assert.ok(marker, '第一次渲染应生成内容节点');

    // 同一 baseHtml 的父级重渲染：修复前每次都会生成新的
    // dangerouslySetInnerHTML 对象，React 会重置 innerHTML 并替换节点；
    // 修复后节点引用应保持不变。
    await act(async () => {
      root.render(render());
    });
    assert.equal(
      container.querySelector('#marker'),
      marker,
      '同 HTML 重渲染不得替换 innerHTML 节点（否则 Mermaid 水合会被抹掉）',
    );

    await act(async () => {
      root.unmount();
    });
  } finally {
    restore();
  }
});

test('[B-32] 六个常驻 widget 的局部 ErrorBoundary 各自渲染行内 fallback 与「回到书架」，且不卸载主阅读区', async () => {
  const { dom, restore } = await setupJSDomGlobals();
  const originalConsoleError = console.error;
  const capturedErrors: unknown[][] = [];
  console.error = (...args: unknown[]) => {
    capturedErrors.push(args);
  };

  try {
    const React = (await import('react')).default;
    const { createRoot } = await import('react-dom/client');
    const { act } = React;
    const { WidgetBoundary } = await import('../../src/App.tsx');

    const widgetLabels = ['顶栏', '侧栏', '底栏', '划词菜单', '朗读条', '消息提示'];

    for (const label of widgetLabels) {
      const Throwing = () => {
        throw new Error(`${label} 渲染失败`);
      };
      let returnToShelfCalls = 0;
      let readingAreaClicks = 0;

      const container = dom.window.document.createElement('div');
      dom.window.document.body.appendChild(container);
      const root = trackReactRoot(createRoot(container));

      await act(async () => {
        root.render(
          React.createElement(
            'div',
            null,
            React.createElement(WidgetBoundary, {
              label,
              onReturnToShelf: () => {
                returnToShelfCalls += 1;
              },
              children: React.createElement(Throwing),
            }),
            React.createElement(
              'main',
              null,
              React.createElement(
                'button',
                {
                  id: 'reading-area',
                  type: 'button',
                  onClick: () => {
                    readingAreaClicks += 1;
                  },
                },
                '阅读区',
              ),
            ),
          ),
        );
      });

      assert.ok(
        container.textContent?.includes(`${label}异常`),
        `${label} 崩溃后必须渲染紧凑行内 fallback`,
      );
      assert.ok(
        container.querySelector('[role="status"]'),
        `${label} fallback 必须以 role="status" 暴露状态`,
      );

      const returnButton = Array.from(container.querySelectorAll('button')).find(
        button => button.textContent === '回到书架',
      );
      assert.ok(returnButton, `${label} fallback 必须提供「回到书架」逃生按钮`);

      await act(async () => {
        returnButton!.click();
      });
      assert.equal(returnToShelfCalls, 1, `${label} 的「回到书架」按钮必须回调一次`);

      const readingArea = container.querySelector<HTMLButtonElement>('#reading-area');
      assert.ok(readingArea, `${label} 崩溃不得移除兄弟主阅读区`);
      await act(async () => {
        readingArea!.click();
      });
      assert.equal(readingAreaClicks, 1, `${label} 崩溃后主阅读区必须仍可交互`);

      await act(async () => {
        root.unmount();
      });
      container.remove();
    }

    assert.ok(
      capturedErrors.some(args => String(args[0]).includes('[LumiRead ErrorBoundary]')),
      'ErrorBoundary 必须通过 componentDidCatch 记录被捕获的渲染异常',
    );
  } finally {
    console.error = originalConsoleError;
    restore();
  }
});

test('[B-32] WidgetBoundary 在 resetKey 变化后从错误态恢复渲染子组件', async () => {
  const { dom, restore } = await setupJSDomGlobals();
  const originalConsoleError = console.error;
  console.error = () => {};

  try {
    const React = (await import('react')).default;
    const { createRoot } = await import('react-dom/client');
    const { act } = React;
    const { WidgetBoundary } = await import('../../src/App.tsx');

    let shouldThrow = true;
    const FlakyWidget = () => {
      if (shouldThrow) {
        throw new Error('boom');
      }
      return React.createElement('div', null, '侧栏已恢复');
    };

    const container = dom.window.document.createElement('div');
    dom.window.document.body.appendChild(container);
    const root = trackReactRoot(createRoot(container));

    const render = (resetKey: string) =>
      React.createElement(WidgetBoundary, {
        label: '侧栏',
        resetKey,
        children: React.createElement(FlakyWidget),
      });

    await act(async () => {
      root.render(render('a'));
    });
    assert.ok(container.textContent?.includes('侧栏异常'), '首次崩溃应渲染行内 fallback');
    assert.ok(!container.textContent?.includes('侧栏已恢复'));

    // resetKey 未变化：父级重渲染不得让边界自行恢复（错误态保持到明确的时机）。
    shouldThrow = false;
    await act(async () => {
      root.render(render('a'));
    });
    assert.ok(container.textContent?.includes('侧栏异常'));

    await act(async () => {
      root.render(render('b'));
    });
    assert.ok(container.textContent?.includes('侧栏已恢复'), 'resetKey 变化后必须恢复子组件');
    assert.ok(!container.textContent?.includes('侧栏异常'));

    await act(async () => {
      root.unmount();
    });
  } finally {
    console.error = originalConsoleError;
    restore();
  }
});

test('[C-35] ReaderLoadingIndicator 消费 useReader().isLoading 渲染「正在解析」提示且空闲不占布局', async () => {
  const { dom, restore } = await setupJSDomGlobals();

  try {
    const React = (await import('react')).default;
    const { createRoot } = await import('react-dom/client');
    const { act } = React;
    const { ReaderLoadingIndicator } = await import('../../src/App.tsx');
    const { ReaderContext } = await import('../../src/contexts/ReaderContext.tsx');

    type ReaderContextValue = import('../../src/contexts/ReaderContext.tsx').ReaderContextType;
    const makeReaderValue = (isLoading: boolean) =>
      ({ isLoading }) as unknown as ReaderContextValue;

    const container = dom.window.document.createElement('div');
    dom.window.document.body.appendChild(container);
    const root = trackReactRoot(createRoot(container));

    await act(async () => {
      root.render(
        React.createElement(
          ReaderContext.Provider,
          { value: makeReaderValue(true) },
          React.createElement(ReaderLoadingIndicator),
        ),
      );
    });

    const status = container.querySelector('[role="status"]');
    assert.ok(status, 'isLoading=true 时必须渲染 role="status" 的加载提示');
    assert.ok(status!.textContent?.includes('正在解析'), '加载提示文案必须包含「正在解析」');

    await act(async () => {
      root.render(
        React.createElement(
          ReaderContext.Provider,
          { value: makeReaderValue(false) },
          React.createElement(ReaderLoadingIndicator),
        ),
      );
    });
    assert.equal(
      container.querySelector('[role="status"]'),
      null,
      'isLoading=false 时提示必须消失（返回 null，不占布局）',
    );

    await act(async () => {
      root.unmount();
    });
  } finally {
    restore();
  }
});

test('DropZone 最近阅读行由可聚焦的原生 button 承载导航且不出现嵌套 button', async () => {
  const { dom, restore } = await setupJSDomGlobals();

  try {
    const React = (await import('react')).default;
    const { createRoot } = await import('react-dom/client');
    const { act } = React;
    const { DropZone } = await import('../../src/components/DropZone.tsx');
    const { ReaderContext } = await import('../../src/contexts/ReaderContext.tsx');

    type ReaderValue = import('../../src/contexts/ReaderContext.tsx').ReaderContextType;
    const readerValue = {} as unknown as ReaderValue;
    const selected: string[] = [];
    const recentBooks = [
      {
        id: 'recent-1',
        title: '最近之书',
        format: 'epub' as const,
        fileSize: 1,
        addedAt: 1,
        lastReadAt: 2,
        readingProgress: 30,
      },
    ];

    const container = dom.window.document.createElement('div');
    dom.window.document.body.appendChild(container);
    const root = trackReactRoot(createRoot(container));

    await act(async () => {
      root.render(
        React.createElement(
          ReaderContext.Provider,
          { value: readerValue },
          React.createElement(DropZone, {
            recentBooks,
            onSelectBook: (id: string) => {
              selected.push(id);
            },
          }),
        ),
      );
    });

    assert.equal(container.querySelectorAll('button button').length, 0, 'DOM 不得出现嵌套 button');
    const action = Array.from(container.querySelectorAll('button')).find(button =>
      (button.textContent ?? '').includes('最近之书'),
    );
    assert.ok(action, '最近阅读行主体必须是按钮');
    assert.equal(action.tagName, 'BUTTON');
    assert.equal(action.getAttribute('type'), 'button');
    assert.notEqual(action.tabIndex, -1, '最近阅读行主体必须可通过 Tab 到达');
    assert.equal(action.disabled, false, '最近阅读行主体不得禁用');
    action.focus();
    assert.equal(dom.window.document.activeElement, action, '最近阅读行主体必须可聚焦');
    assert.deepEqual(selected, [], '聚焦不得触发书籍选择');

    await act(async () => {
      action.click();
    });
    assert.deepEqual(selected, ['recent-1'], '点击行主体必须触发书籍选择');

    await act(async () => {
      root.unmount();
    });
  } finally {
    restore();
  }
});

test('[B-30] 内容区 click/change 监听只注册一次，且高频 props 变化后仍调用最新回调', async () => {
  const { dom, restore } = await setupJSDomGlobals();
  const eventTargetPrototype = dom.window.EventTarget.prototype;
  const originalAddEventListener = eventTargetPrototype.addEventListener;

  try {
    const React = (await import('react')).default;
    const { createRoot } = await import('react-dom/client');
    const { act } = React;
    const { useMarkdownContentEvents } =
      await import('../../src/hooks/useMarkdownContentEvents.ts');

    // 只统计“内容区元素”上的原生监听注册次数（React 根容器委托事件不计入）。
    const contentTargets = new WeakSet<EventTarget>();
    const registrationTypes: string[] = [];
    eventTargetPrototype.addEventListener = function (
      this: EventTarget,
      type: string,
      listener: EventListenerOrEventListenerObject | null,
      options?: boolean | AddEventListenerOptions,
    ) {
      if (contentTargets.has(this)) registrationTypes.push(type);
      return originalAddEventListener.call(this, type, listener, options);
    };

    const toggleFoldCalls: string[] = [];
    const taskChangeCalls: string[] = [];

    interface HarnessProps {
      tag: string;
      books: Array<{ id: string; title: string }>;
    }

    const Harness = ({ tag, books }: HarnessProps) => {
      const contentRef = React.useRef<HTMLElement | null>(null);
      useMarkdownContentEvents({
        contentRef,
        // 每次渲染都是新数组/新函数，复刻进度落库后 Context 值重建的身份变化。
        books: books.map(book => ({
          ...book,
          format: 'markdown',
          fileSize: 1,
          addedAt: 0,
          lastReadAt: 0,
          readingProgress: 0,
        })),
        currentBook: null,
        onSelectBook: async () => {},
        setPendingAnchor: () => {},
        settings: { theme: tag, enableMermaid: true },
        hydrateMermaidContainers: async () => {},
        openMermaidModal: () => {},
        showToast: () => {},
        toggleFold: headingEl => toggleFoldCalls.push(`${tag}:${headingEl.id}`),
        handleTaskChange: () => taskChangeCalls.push(tag),
      });
      return React.createElement('div', {
        ref: (el: HTMLElement | null) => {
          if (el) {
            contentTargets.add(el);
          }
          contentRef.current = el;
        },
        dangerouslySetInnerHTML: {
          __html:
            '<div class="reader-heading" id="h-1"><button type="button" class="heading-fold-btn">fold</button><input type="checkbox" data-task-id="t1" /></div>',
        },
      });
    };

    const container = dom.window.document.createElement('div');
    dom.window.document.body.appendChild(container);
    const root = trackReactRoot(createRoot(container));

    const booksA = [{ id: 'b1', title: 'Book' }];
    await act(async () => {
      root.render(React.createElement(Harness, { tag: 'first', books: booksA }));
    });

    const contentEl = container.firstElementChild as HTMLElement;
    const countRegistrations = (type: string) =>
      registrationTypes.filter(registered => registered === type).length;
    // 内容区有多个独立的 click 代理（事件委托中心 + 锚点链接拦截），基准值在挂载后捕获；
    // 断言只关心“重渲染不得新增/重绑”，不硬编码具体代理数量（避免测试顺序影响）。
    const clickRegistrationsAfterMount = countRegistrations('click');
    assert.ok(clickRegistrationsAfterMount >= 1, '挂载后内容区必须已绑定 click 监听');
    const changeRegistrationsAfterMount = countRegistrations('change');
    assert.equal(changeRegistrationsAfterMount, 1, '挂载时内容区 change 监听只应注册一次');

    // 模拟一次进度落库：books 引用、settings、回调身份全部变化。
    const booksB = [{ id: 'b1', title: 'Book' }];
    await act(async () => {
      root.render(React.createElement(Harness, { tag: 'second', books: booksB }));
    });
    assert.equal(
      countRegistrations('click'),
      clickRegistrationsAfterMount,
      'props/回调身份变化不得解绑并重绑内容区 click 监听',
    );
    assert.equal(
      countRegistrations('change'),
      changeRegistrationsAfterMount,
      'props/回调身份变化不得解绑并重绑内容区 change 监听',
    );

    // 代理处理器必须读取最新一次渲染的回调，而不是首次渲染的闭包。
    const foldBtn = contentEl.querySelector('.heading-fold-btn') as HTMLElement;
    await act(async () => {
      foldBtn.click();
    });
    assert.deepEqual(
      toggleFoldCalls[toggleFoldCalls.length - 1],
      'second:h-1',
      '折叠点击必须调用最新渲染传入的 toggleFold',
    );
    assert.ok(!toggleFoldCalls.includes('first:h-1'), '不得调用首次渲染的旧 toggleFold 闭包');

    await act(async () => {
      contentEl.dispatchEvent(new dom.window.Event('change'));
    });
    assert.deepEqual(
      taskChangeCalls[taskChangeCalls.length - 1],
      'second',
      '任务清单 change 必须调用最新渲染传入的 handleTaskChange',
    );
    assert.ok(!taskChangeCalls.includes('first'), '不得调用首次渲染的旧 handleTaskChange 闭包');

    await act(async () => {
      root.unmount();
    });
  } finally {
    eventTargetPrototype.addEventListener = originalAddEventListener;
    restore();
  }
});
