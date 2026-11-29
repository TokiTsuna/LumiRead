import assert from 'node:assert/strict';
import test from 'node:test';
import { detectMermaidDiagramType, renderMermaidErrorHtml } from '@/utils/mermaidTemplates';
import { installDomGlobals } from '../helpers/jsdom';

test('Mermaid 报错可展开行号源码、标记错误行并保留可复制的原文', async () => {
  const dom = await installDomGlobals();
  try {
    const source = 'flowchart LR\nA["<script>"]\nB-->C';
    const root = dom.document.createElement('div');
    root.innerHTML = renderMermaidErrorHtml('Parse error on line 2: <img>', source);
    const details = root.querySelector('details');
    assert.ok(details && !details.open);
    assert.equal(details.querySelector('[data-mermaid-error-line]')?.textContent, '2A["<script>"]');
    assert.deepEqual(
      Array.from(details.querySelectorAll('[data-mermaid-line-number]'), node => node.textContent),
      ['1', '2', '3'],
    );
    assert.equal(
      root.querySelector('.lumi-mermaid-copy-error-btn')?.textContent?.trim(),
      '复制源码与报错',
    );
    assert.equal(root.querySelector('script,img'), null);
    root.innerHTML = renderMermaidErrorHtml(
      'Parse error on line 2:',
      '---\ntitle: Diagram\n---\n%%{init: {\n}}%%\n%% heading\nflowchart LR\nA[Unclosed',
    );
    assert.equal(
      root.querySelector('[data-mermaid-error-line] [data-mermaid-line-number]')?.textContent,
      '8',
    );
    root.innerHTML = renderMermaidErrorHtml('Error without line information', source);
    assert.equal(root.querySelector('[data-mermaid-error-line]'), null);
  } finally {
    dom.restore();
  }
});

test('Mermaid 类型徽章识别图表声明、前导注释、指令和 frontmatter', () => {
  for (const [source, label] of [
    ['flowchart LR', 'FLOWCHART'],
    ['graph TD;', 'FLOWCHART'],
    ['sequenceDiagram', 'SEQUENCE'],
    ['classDiagram-v2', 'CLASS DIAGRAM'],
    ['stateDiagram-v2', 'STATE DIAGRAM'],
    ['erDiagram', 'ER DIAGRAM'],
    ['gantt', 'GANTT'],
    ['pie showData', 'PIE'],
    ['mindmap', 'MIND MAP'],
    ['timeline', 'TIMELINE'],
    ['gitGraph:', 'GIT GRAPH'],
  ]) {
    assert.equal(
      detectMermaidDiagramType(
        `\uFEFF ---\n title: pie\n ---\n%% graph\n%%{init: {\n "theme": "dark"\n}}%%\n${source}\nA-->B`,
      ),
      label,
    );
  }
  assert.equal(detectMermaidDiagramType('%% graph TD\nunknown\ngraph TD'), 'MERMAID');
  assert.equal(detectMermaidDiagramType('graphical'), 'MERMAID');
  assert.equal(detectMermaidDiagramType(''), 'MERMAID');
});
