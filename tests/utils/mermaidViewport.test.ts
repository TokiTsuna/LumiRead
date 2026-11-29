import assert from 'node:assert/strict';
import test from 'node:test';
import {
  centerMermaidViewportOn,
  findMermaidTextMatches,
  getMermaidMinimapPoint,
  getMermaidViewportFrame,
} from '@/utils/mermaidViewport';
import { installDomGlobals } from '../helpers/jsdom';

test('Mermaid 搜索逐个匹配 SVG 标签，合并父级与嵌套 tspan 的重复命中', async () => {
  const dom = await installDomGlobals();
  try {
    const root = dom.document.createElement('div');
    root.innerHTML = `<svg>
      <defs><text>Gateway</text></defs>
      <text id="combined"><tspan>Payment</tspan><tspan>Gateway</tspan></text>
      <text><tspan><tspan id="port">GATEWAY port</tspan></tspan></text>
      <text id="status">Gateway status</text>
    </svg>`;
    const svg = root.querySelector('svg')!;
    assert.deepEqual(
      findMermaidTextMatches(svg, '  gateway  ').map(node => node.id || node.textContent),
      ['Gateway', 'port', 'status'],
    );
    assert.equal(findMermaidTextMatches(svg, 'payment gateway')[0]?.id, 'combined');
    assert.deepEqual(findMermaidTextMatches(svg, '  '), []);
  } finally {
    dom.restore();
  }
});

test('Mermaid 视口框和小地图坐标在缩放平移及留白时一致', () => {
  const diagram = { width: 1000, height: 500 };
  const canvas = { width: 500, height: 300 };
  const position = centerMermaidViewportOn({ x: 600, y: 200 }, diagram, 2);
  assert.deepEqual(position, { x: -200, y: 100 });
  assert.deepEqual(getMermaidViewportFrame(diagram, canvas, 2, position), {
    x: 475,
    y: 125,
    width: 250,
    height: 150,
  });
  assert.deepEqual(
    getMermaidMinimapPoint(diagram, { width: 150, height: 120 }, { x: 90, y: 52.5 }),
    {
      x: 600,
      y: 200,
    },
  );
});
