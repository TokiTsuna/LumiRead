import assert from 'node:assert/strict';
import test from 'node:test';
import {
  extractDocumentAssets,
  LUMI_ASSET_ATTR,
  queryDocumentAssetElement,
} from '@/utils/documentAssets';
import { buildTextNodeIndex } from '@/utils/documentStream';
import { createDomHarness } from '../helpers/jsdomHarness';

test('提取 4 类技术资产并保持文档顺序、去重与非破坏性数据锚点', async () => {
  const dom = await createDomHarness();
  try {
    const article = dom.document.createElement('article');
    article.className = 'reader-content';
    article.innerHTML = `
      <h1 id="heading-0">架构概览</h1>
      <p>前导说明文字，用于验证高亮语料偏移零变动。</p>
      <div class="code-block-wrapper">
        <div class="code-header"><span>TypeScript</span></div>
        <pre><code class="hljs language-ts">export function createStore() {
  return {};
}</code></pre>
      </div>
      <div class="lumi-mermaid-container" data-mermaid-code="${encodeURIComponent(
        'sequenceDiagram\n  title Request Lifecycle\n  A->>B: Ping',
      )}">
        <div class="lumi-mermaid-body"></div>
        <pre class="hidden mermaid-print-source">sequenceDiagram</pre>
      </div>
      <div class="lumi-mermaid-container" data-mermaid-code="${encodeURIComponent(
        '---\ntitle: Pipeline Flow\n---\nflowchart TD\n  A --> B',
      )}">
        <div class="lumi-mermaid-body"></div>
      </div>
      <figure>
        <img src="/images/system-arch.png" alt="Arch Alt" />
        <figcaption>核心架构示意图</figcaption>
      </figure>
      <p><img src="https://example.invalid/assets/data-flow.webp" alt="数据流拓扑" /></p>
      <div class="katex-display-wrapper">
        <span class="katex-display">
          <span class="katex-mathml">
            <math display="block"><semantics><mrow></mrow><annotation encoding="application/x-tex">E = mc^2</annotation></semantics></math>
          </span>
        </span>
      </div>
      <pre class="katex-error">unrendered</pre>
      <math display="block"><mi>x</mi><mo>=</mo><mn>1</mn></math>
      <div class="table-wrapper">
        <div class="table-scroll">
          <table class="lumi-table" data-cols="3">
            <thead><tr><th>字段</th><th>类型</th><th>默认值</th></tr></thead>
            <tbody>
              <tr><td>enableGamepad</td><td>boolean</td><td>true</td></tr>
              <tr><td>readingMode</td><td>string</td><td>scroll</td></tr>
            </tbody>
          </table>
        </div>
      </div>
      <pre><code class="language-python">print("hello")</code></pre>
    `;
    dom.container.appendChild(article);

    const corpusBefore = buildTextNodeIndex(article, 'markdown').corpus;
    const assets = extractDocumentAssets(article);
    const corpusAfter = buildTextNodeIndex(article, 'markdown').corpus;

    assert.equal(corpusAfter, corpusBefore, '资产索引不得破坏或改写正文语料文本');
    assert.equal(
      queryDocumentAssetElement(article, 'lumi-asset-table-1'),
      article.querySelector('.table-wrapper'),
    );

    assert.deepEqual(
      assets.map(item => ({
        kind: item.kind,
        ordinal: item.ordinal,
        title: item.title,
        meta: item.meta,
        assetId: item.assetId,
      })),
      [
        {
          kind: 'code',
          ordinal: 1,
          title: 'ts · export function createStore() {',
          meta: 'TS · 3 行',
          assetId: 'lumi-asset-code-1',
        },
        {
          kind: 'figure',
          ordinal: 1,
          title: 'Request Lifecycle',
          meta: 'MERMAID · sequenceDiagram',
          assetId: 'lumi-asset-figure-1',
        },
        {
          kind: 'figure',
          ordinal: 2,
          title: 'Pipeline Flow',
          meta: 'MERMAID · flowchart',
          assetId: 'lumi-asset-figure-2',
        },
        {
          kind: 'figure',
          ordinal: 3,
          title: '核心架构示意图',
          meta: '图 #3',
          assetId: 'lumi-asset-figure-3',
        },
        {
          kind: 'figure',
          ordinal: 4,
          title: '数据流拓扑',
          meta: '图 #4',
          assetId: 'lumi-asset-figure-4',
        },
        {
          kind: 'math',
          ordinal: 1,
          title: 'E = mc^2',
          meta: '公式 #1',
          assetId: 'lumi-asset-math-1',
        },
        {
          kind: 'math',
          ordinal: 2,
          title: 'x=1',
          meta: '公式 #2',
          assetId: 'lumi-asset-math-2',
        },
        {
          kind: 'table',
          ordinal: 1,
          title: '字段 / 类型 / 默认值',
          meta: '3 行 × 3 列',
          assetId: 'lumi-asset-table-1',
        },
        {
          kind: 'code',
          ordinal: 2,
          title: 'python · print("hello")',
          meta: 'PYTHON · 1 行',
          assetId: 'lumi-asset-code-2',
        },
      ],
    );

    // 确认 mermaid-print-source、katex-error 与嵌套 img/math 均未重复入列
    for (const asset of assets) {
      const node = queryDocumentAssetElement(article, asset.assetId);
      assert.ok(node, `应当能定位资产节点 ${asset.assetId}`);
      assert.equal(node.getAttribute(LUMI_ASSET_ATTR), asset.assetId);
    }

    // 幂等重复扫描：不产生额外锚点或错位
    const secondPass = extractDocumentAssets(article);
    assert.deepEqual(secondPass, assets);
  } finally {
    await dom.close();
  }
});

test('代码资产忽略通用顶栏语言标签并保留显式未知语言', async () => {
  const dom = await createDomHarness();
  try {
    const article = dom.document.createElement('article');
    const examples = [
      ['CoDe', 'legacy source'],
      [' TeXt ', 'plain source'],
      ['pLaIn TeXt', ''],
      ['toml', 'enabled = true'],
    ];
    article.innerHTML = examples
      .map(
        ([label, source]) => `<div class="code-block-wrapper">
          <div class="code-header"><span>${label}</span></div>
          <pre><code class="hljs">${source}</code></pre>
        </div>`,
      )
      .join('');
    dom.container.appendChild(article);

    assert.deepEqual(
      extractDocumentAssets(article).map(({ title, meta }) => ({ title, meta })),
      [
        { title: 'legacy source', meta: 'CODE · 1 行' },
        { title: 'plain source', meta: 'CODE · 1 行' },
        { title: '代码块 #3', meta: 'CODE · 1 行' },
        { title: 'toml · enabled = true', meta: 'TOML · 1 行' },
      ],
    );
  } finally {
    await dom.close();
  }
});

test('queryDocumentAssetElement 在尚未打锚点时自动回填并定位目标', async () => {
  const dom = await createDomHarness();
  try {
    const article = dom.document.createElement('article');
    article.innerHTML = '<table><tr><th>Col</th></tr><tr><td>Val</td></tr></table>';
    dom.container.appendChild(article);

    assert.equal(article.querySelector(`[${LUMI_ASSET_ATTR}]`), null);
    const target = queryDocumentAssetElement(article, 'lumi-asset-table-1');
    assert.ok(target);
    assert.equal(target.tagName, 'TABLE');
    assert.equal(target.getAttribute(LUMI_ASSET_ATTR), 'lumi-asset-table-1');
  } finally {
    await dom.close();
  }
});
