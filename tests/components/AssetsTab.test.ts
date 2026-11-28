import assert from 'node:assert/strict';
import test from 'node:test';
import * as React from 'react';
import { AssetsTab } from '@/components/sidebar/AssetsTab';
import { Sidebar } from '@/components/Sidebar';
import { Header } from '@/components/Header';
import { MarkdownViewer } from '@/components/MarkdownViewer';
import type { BookMetadata, Highlight } from '@/types/reader';
import type { DocumentAsset } from '@/utils/documentAssets';
import { buildTextNodeIndex } from '@/utils/documentStream';
import { createPurifier } from '@/utils/sanitizeFactory';
import { createAppHarness } from '../helpers/appHarness';
import { createAnimationFrames } from '../helpers/animationFrames';
import { createDomHarness } from '../helpers/jsdomHarness';
import { flushAsyncWork } from '../helpers/async';

test('AssetsTab 按分类筛选并使用 VirtualSidebarList 虚拟滚动 1000 项资产', async () => {
  const dom = await createDomHarness();
  try {
    const items: DocumentAsset[] = Array.from({ length: 1000 }, (_, index) => {
      const kinds = ['code', 'figure', 'math', 'table'] as const;
      const kind = kinds[index % kinds.length];
      return {
        id: `lumi-asset-${kind}-${index + 1}`,
        assetId: `lumi-asset-${kind}-${index + 1}`,
        kind,
        ordinal: index + 1,
        title: `${kind}-item-${index + 1}`,
        meta: `${kind.toUpperCase()} #${index + 1}`,
      };
    });
    const selected: DocumentAsset[] = [];
    await dom.render(
      React.createElement(
        'div',
        { className: 'flex h-[400px] flex-col' },
        React.createElement(AssetsTab, {
          assets: items,
          onSelectAsset: asset => selected.push(asset),
        }),
      ),
    );

    const list = dom.container.querySelector('[aria-label="结构化资产列表"]')!;
    assert.ok(list);
    assert.ok(list.querySelectorAll('[data-virtual-row]').length <= 25, '超长资产清单必须虚拟化');

    // 筛选“公式”类别
    const mathButton = Array.from(
      dom.container.querySelectorAll<HTMLButtonElement>('[aria-label="资产类型筛选"] button'),
    ).find(button => button.textContent?.includes('公式'))!;
    assert.ok(mathButton);
    await dom.run(() => mathButton.click());
    assert.equal(mathButton.getAttribute('aria-pressed'), 'true');
    const renderedRows = Array.from(
      list.querySelectorAll<HTMLButtonElement>('[data-virtual-row] button'),
    );
    assert.ok(renderedRows.length > 0);
    assert.ok(renderedRows.every(row => row.textContent?.includes('math-item-')));

    await dom.run(() => renderedRows[0].click());
    assert.equal(selected.length, 1);
    assert.equal(selected[0].kind, 'math');
  } finally {
    await dom.close();
  }
});

test('Sidebar 结构索引点击资产展开折叠节与闭合 details，Skim Mode 保持高亮偏移零变动', async () => {
  createPurifier();
  const frames = createAnimationFrames();
  const scrolledElements: Element[] = [];
  const app = await createAppHarness({
    overrides: frames.overrides,
    windowOverrides: frames.overrides,
  });

  const book: BookMetadata = {
    id: 'tech-book-1',
    title: 'TypeScript 设计模式',
    format: 'markdown',
    fileSize: 512,
    addedAt: 1,
    lastReadAt: 1,
    readingProgress: 0,
  };

  const sampleHtml = `
    <h2 id="heading-0" class="reader-heading" data-heading-level="2" data-heading-id="heading-0">
      <button type="button" class="heading-fold-btn" aria-expanded="true" data-heading-id="heading-0" data-heading-level="2">fold</button>
      <span class="heading-text">状态容器设计</span>
    </h2>
    <p id="prose-p">第一段普通正文包含一段重要概念用于验证高亮偏移保持不变。</p>
    <div class="code-block-wrapper">
      <div class="code-header"><span>TS</span></div>
      <pre><code class="language-ts">export function createStore() {}</code></pre>
    </div>
    <details>
      <summary>展开参数对照表</summary>
      <div class="table-wrapper">
        <table>
          <thead><tr><th>参数</th><th>说明</th></tr></thead>
          <tbody><tr><td>enableGamepad</td><td>蓝牙手柄开关</td></tr></tbody>
        </table>
      </div>
    </details>
  `;

  const highlights: Highlight[] = [
    {
      id: 'hl-skim-1',
      bookId: book.id,
      text: '重要概念',
      color: 'yellow',
      createdAt: 100,
    },
  ];

  function Probe() {
    return React.createElement(
      'div',
      { className: 'flex h-screen w-screen' },
      React.createElement(Sidebar),
      React.createElement(
        'div',
        { className: 'flex flex-1 flex-col' },
        React.createElement(Header),
        React.createElement(MarkdownViewer, {
          htmlContent: sampleHtml,
          highlights,
        }),
      ),
    );
  }

  try {
    Object.defineProperty(app.window.Element.prototype, 'scrollIntoView', {
      configurable: true,
      value(this: Element) {
        scrolledElements.push(this);
      },
    });
    Object.defineProperty(app.window.HTMLElement.prototype, 'scrollIntoView', {
      configurable: true,
      value(this: Element) {
        scrolledElements.push(this);
      },
    });

    await app.render(React.createElement(Probe));
    await app.run(() => {
      app.reader.setCurrentBook(book);
    });
    await app.run(flushAsyncWork);

    const article = app.document.querySelector<HTMLElement>('.reader-content')!;
    assert.ok(article);

    // 1. 先折叠章节标题，确认代码块已处于折叠隐藏状态
    const foldBtn = article.querySelector<HTMLButtonElement>('.heading-fold-btn')!;
    await app.run(() => foldBtn.click());
    const heading = article.querySelector<HTMLElement>('#heading-0')!;
    const codeWrapper = article.querySelector<HTMLElement>('.code-block-wrapper')!;
    const detailsEl = article.querySelector<HTMLDetailsElement>('details')!;
    assert.equal(heading.getAttribute('data-section-folded'), 'true');
    assert.equal(codeWrapper.style.display, 'none');
    assert.equal(detailsEl.open, false);

    // 2. 在大纲 Tab 切换到「结构索引」，扫描后点击代码块与表格资产跳转
    const assetsSwitchBtn = Array.from(
      app.document.querySelectorAll<HTMLButtonElement>('[aria-label="大纲视图切换"] button'),
    ).find(button => button.textContent?.includes('结构索引'))!;
    assert.ok(assetsSwitchBtn);
    await app.run(() => assetsSwitchBtn.click());
    await app.run(flushAsyncWork);

    const assetButtons = Array.from(
      app.document.querySelectorAll<HTMLButtonElement>('[aria-label="结构化资产列表"] button'),
    );
    const codeAssetBtn = assetButtons.find(btn => btn.textContent?.includes('createStore'))!;
    const tableAssetBtn = assetButtons.find(btn => btn.textContent?.includes('参数 / 说明'))!;
    assert.ok(codeAssetBtn, '结构索引应展示代码块');
    assert.ok(tableAssetBtn, '结构索引应展示闭合 details 内的表格');

    await app.run(() => {
      codeAssetBtn.click();
      frames.flush();
    });
    assert.equal(heading.getAttribute('data-section-folded'), 'false', '跳转必须自动展开折叠节');
    assert.equal(codeWrapper.style.display, '');
    assert.equal(scrolledElements.includes(codeWrapper), true, '跳转必须滚动至目标代码块');
    assert.equal(codeWrapper.classList.contains('ring-2'), true, '跳转应短暂高亮目标块');

    await app.run(() => {
      tableAssetBtn.click();
      frames.flush();
    });
    assert.equal(detailsEl.open, true, '跳转必须展开闭合的 details 容器');
    const tableWrapper = article.querySelector<HTMLElement>('.table-wrapper')!;
    assert.equal(scrolledElements.includes(tableWrapper), true);

    // 3. 开启 Skim Mode：验证零 DOM 节点删除、零 domHighlights 重跑、高亮偏移零变动，支持点击段落局部展开
    const initialMarks = Array.from(
      article.querySelectorAll<HTMLElement>('mark[data-highlight-id]'),
    );
    assert.equal(initialMarks.length, 1);
    assert.equal(initialMarks[0].textContent, '重要概念');
    const initialCorpus = buildTextNodeIndex(article, 'markdown').corpus;
    const initialElementCount = article.querySelectorAll('*').length;

    const moreActions = app.document.querySelector<HTMLButtonElement>(
      'button[aria-label="更多操作"]',
    );
    assert.ok(moreActions);
    await app.run(() => moreActions.click());
    const skimItem = Array.from(
      app.document.querySelectorAll<HTMLButtonElement>(
        '[role="menu"][aria-label="更多操作"] [role="menuitemcheckbox"]',
      ),
    ).find(button => button.textContent === '骨架速览');
    assert.ok(skimItem);
    await app.run(() => skimItem.click());
    const skimBtn = app.document.querySelector<HTMLButtonElement>('button[aria-label="骨架速览"]');
    assert.ok(skimBtn);
    assert.equal(skimBtn.getAttribute('aria-pressed'), 'true');
    assert.equal(article.classList.contains('reader-content--skim'), true);
    assert.equal(
      article.querySelectorAll('*').length,
      initialElementCount,
      'Skim Mode 不得删除任何 DOM 节点',
    );
    assert.equal(
      buildTextNodeIndex(article, 'markdown').corpus,
      initialCorpus,
      'Skim Mode 不得改变正文语料偏移',
    );

    const afterSkimMarks = Array.from(
      article.querySelectorAll<HTMLElement>('mark[data-highlight-id]'),
    );
    assert.equal(afterSkimMarks.length, 1);
    assert.equal(afterSkimMarks[0], initialMarks[0], 'Skim Mode 切换不得重建或重跑 domHighlights');

    // 点击折叠段落可局部展开细读；点击受保护的代码块不标记 data-skim-expanded
    const proseP = article.querySelector<HTMLElement>('#prose-p')!;
    await app.run(() => proseP.click());
    assert.equal(proseP.getAttribute('data-skim-expanded'), 'true');
    await app.run(() => proseP.click());
    assert.equal(proseP.hasAttribute('data-skim-expanded'), false);

    await app.run(() => codeWrapper.click());
    assert.equal(codeWrapper.hasAttribute('data-skim-expanded'), false);

    // 关闭 Skim Mode 后清理类与局部展开属性，高亮依旧完好
    await app.run(() => proseP.click());
    assert.equal(proseP.getAttribute('data-skim-expanded'), 'true');
    await app.run(() => skimBtn.click());
    assert.equal(article.classList.contains('reader-content--skim'), false);
    assert.equal(proseP.hasAttribute('data-skim-expanded'), false);
    assert.equal(article.querySelector('mark[data-highlight-id]'), initialMarks[0]);
  } finally {
    await app.close();
  }
});
