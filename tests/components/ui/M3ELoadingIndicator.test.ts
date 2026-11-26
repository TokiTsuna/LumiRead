import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import type { AtRule, Declaration, Rule } from 'postcss';
import { M3ELoadingIndicator } from '@/components/ui/M3ELoadingIndicator';
import { createDomHarness } from '../../helpers/jsdomHarness';
import { getReaderStyles } from '../../helpers/readerStyles';

test('M3ELoadingIndicator renders morphing polygon status badge and supports decorative mode without inline styles', async () => {
  const harness = await createDomHarness();
  try {
    await harness.render(createElement(M3ELoadingIndicator, { label: '正在加载章节…' }));
    const status = harness.container.querySelector('[role="status"]');
    assert.ok(status);
    assert.equal(status.getAttribute('aria-live'), 'polite');
    assert.equal(status.classList.contains('bg-m3e-primary-container'), true);
    assert.equal(status.querySelector('.sr-only')?.textContent, '正在加载章节…');
    assert.ok(status.querySelector('svg.m3e-loading-svg'));
    assert.ok(status.querySelector('path.m3e-loading-shape'));
    assert.ok(status.querySelector('circle.m3e-loading-reduced-ring'));
    assert.equal(harness.container.querySelector('[style]'), null);

    await harness.render(createElement(M3ELoadingIndicator, { size: 'sm', decorative: true }));
    assert.equal(harness.container.querySelector('[role="status"]'), null);
    assert.equal(harness.container.querySelector('.sr-only'), null);
    const decorative = harness.container.firstElementChild;
    assert.equal(decorative?.getAttribute('aria-hidden'), 'true');
    assert.equal(decorative?.classList.contains('size-5'), true);
    assert.equal(harness.container.querySelector('[style]'), null);
  } finally {
    await harness.close();
  }
});

test('M3ELoadingIndicator CSS defines polygon morph keyframes and static reduced-motion ring fallback', async () => {
  const sheet = await getReaderStyles();
  const morphKeyframes = sheet.nodes.find(
    (node): node is AtRule =>
      node.type === 'atrule' && node.name === 'keyframes' && node.params === 'm3eIndicatorMorph',
  );
  assert.ok(morphKeyframes, '必须定义 @keyframes m3eIndicatorMorph');

  const pathStops: string[] = [];
  morphKeyframes.walkRules((rule: Rule) => {
    rule.walkDecls('d', (decl: Declaration) => {
      pathStops.push(decl.value);
    });
  });
  assert.equal(pathStops.length, 5, '必须定义 5 个轮转形态变换关键帧');
  for (const pathDecl of pathStops) {
    assert.match(pathDecl, /^path\(/);
  }

  const reducedBlocks = sheet.nodes.filter(
    (node): node is AtRule =>
      node.type === 'atrule' &&
      node.name === 'media' &&
      node.params.includes('prefers-reduced-motion: reduce'),
  );
  const reducedDecls = new Map<string, Map<string, string>>();
  for (const media of reducedBlocks) {
    media.walkRules((rule: Rule) => {
      const map = reducedDecls.get(rule.selector) ?? new Map<string, string>();
      rule.walkDecls((decl: Declaration) => {
        map.set(decl.prop, decl.value);
      });
      reducedDecls.set(rule.selector, map);
    });
  }

  assert.equal(reducedDecls.get('.m3e-loading-svg')?.get('animation'), 'none');
  assert.equal(reducedDecls.get('.m3e-loading-shape')?.get('display'), 'none');
  assert.equal(reducedDecls.get('.m3e-loading-reduced-ring')?.get('display'), 'block');
});
