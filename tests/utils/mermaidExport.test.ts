import assert from 'node:assert/strict';
import test from 'node:test';
import { prepareMermaidSvgForExport, getMermaidPngDimensions } from '@/utils/mermaidExport';
import { installDomGlobals } from '../helpers/jsdom';

test('Mermaid SVG 导出保留作用域和本地标记，补齐尺寸、命名空间及背景', async () => {
  const dom = await installDomGlobals();
  try {
    const svg = `<svg id="chart" viewBox="-10 -5 320.5 180" width="100%" style="max-width: 320.5px">
      <style>#chart .node { fill: #fff; marker-end: url(#arrow); } .node { filter: url(/remote); }</style>
      <defs><marker id="arrow"><path d="M0 0 L10 10" /></marker></defs>
      <path class="node" marker-end="url(#arrow)" style="fill: url(https://example.org/fill)" />
      <image href="https://example.org/image.png" /><script>alert(1)</script>
      <text>A &amp; B</text>
    </svg>`;
    const prepared = prepareMermaidSvgForExport(svg, '#121215');
    assert.equal(prepared.width, 320.5);
    assert.equal(prepared.height, 180);
    const doc = new dom.window.DOMParser().parseFromString(prepared.markup, 'image/svg+xml');
    assert.equal(doc.documentElement.namespaceURI, 'http://www.w3.org/2000/svg');
    assert.equal(doc.documentElement.localName, 'svg');
    assert.equal(doc.documentElement.getAttribute('width'), '320.5');
    assert.equal(doc.querySelector('svg > rect')?.getAttribute('fill'), '#121215');
    assert.equal(doc.querySelector('#chart')?.getAttribute('viewBox'), '-10 -5 320.5 180');
    assert.match(
      doc.querySelector('style')?.textContent ?? '',
      /\[data-lumi-diagram\] #chart .node/,
    );
    assert.equal(doc.querySelector('.node')?.getAttribute('marker-end'), 'url(#arrow)');
    assert.equal(doc.querySelector('text')?.textContent, 'A & B');
    assert.doesNotMatch(prepared.markup, /example\.org|\/remote|<script/);
    assert.throws(() => prepareMermaidSvgForExport('<svg width="100%"></svg>'), /尺寸/);
  } finally {
    dom.restore();
  }
});

test('Mermaid PNG 默认以 2x 导出并同时限制边长和像素面积', () => {
  assert.deepEqual(getMermaidPngDimensions(320.5, 180), { width: 641, height: 360 });
  assert.deepEqual(getMermaidPngDimensions(320, 180, 1), { width: 320, height: 180 });
  assert.deepEqual(getMermaidPngDimensions(100_000, 2), { width: 8192, height: 1 });
  const { width, height } = getMermaidPngDimensions(9000, 6000, 3);
  assert.ok(width * height <= 16 * 1024 * 1024);
  assert.ok(Math.abs(width / height - 1.5) < 0.001);
  assert.throws(() => getMermaidPngDimensions(320, 180, Infinity), /尺寸/);
});
