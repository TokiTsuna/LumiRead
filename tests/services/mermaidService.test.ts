import test from 'node:test';
import assert from 'node:assert/strict';

test('14. Mermaid 服务安全渲染与缓存接口 (renderMermaidSvgSafe & Cache)', async () => {
  const { renderMermaidSvgSafe, getCachedMermaidSvg, clearMermaidCache } =
    await import('../../src/services/mermaidService.ts');

  clearMermaidCache();
  assert.equal(getCachedMermaidSvg('graph TD; A-->B;', 'light'), null);

  // Empty code test
  const emptyRes = await renderMermaidSvgSafe('', 'dark');
  assert.equal(emptyRes.success, false);
  assert.equal(emptyRes.error, 'Empty Mermaid code');
});

test('17. Mermaid 挂死渲染硬上限竞争与队列防死锁 (Hard Limit Timeout & Queue Release / 提示词 E)', async () => {
  const { renderMermaidSvgSafe, clearMermaidCache } =
    await import('../../src/services/mermaidService.ts');

  clearMermaidCache();

  // 1. Task 1: simulate a never-settling render promise (hanging indefinitely)
  const neverSettlingRenderFn = () => new Promise<{ svg: string }>(() => {});
  const hangingPromise = renderMermaidSvgSafe(
    'graph TD; Hang-->Infinity;',
    'light',
    60,
    neverSettlingRenderFn,
  );

  // 2. Task 2: next task in queue should execute normally once hard limit releases the queue
  let task2Executed = false;
  const normalRenderFn = async () => {
    task2Executed = true;
    return { svg: '<svg id="diagram2">OK</svg>' };
  };
  const normalPromise = renderMermaidSvgSafe('graph TD; Next-->Done;', 'light', 60, normalRenderFn);

  // Both promises should resolve
  const [res1, res2] = await Promise.all([hangingPromise, normalPromise]);

  // Task 1 should fail on timeout with unified error message
  assert.equal(res1.success, false);
  assert.equal(res1.error, 'render timed out');

  // Task 2 should unblock and succeed
  assert.equal(task2Executed, true);
  assert.equal(res2.success, true);
  assert.equal(res2.svg?.includes('diagram2'), true);
});
