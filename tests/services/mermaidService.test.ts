import test from 'node:test';
import assert from 'node:assert/strict';
// Static top-level import: vite-node direct runs hang when the src module is first
// loaded through a dynamic import inside a test callback. The tests below still
// use dynamic imports; they resolve from this module cache.
import {
  renderMermaidSvgSafe,
  getCachedMermaidSvg,
  clearMermaidCache,
} from '../../src/services/mermaidService.ts';

const C30_FILLER_1_9MB = 'x'.repeat(1_900_000);

/** Render one cacheable SVG of a controlled byte size (filler text survives sanitize). */
async function renderLargeSvg(code: string, theme = 'light', filler = C30_FILLER_1_9MB) {
  return renderMermaidSvgSafe(code, theme, {
    renderFn: async () => ({ svg: `<svg xmlns="http://www.w3.org/2000/svg">${filler}</svg>` }),
  });
}

test('Mermaid 净化无 SVG 根节点时不重新注入孤立 style', async () => {
  const { sanitizeSvg } = await import('../../src/services/mermaidService.ts');
  assert.equal(sanitizeSvg('<style>.node { fill: red; }</style><script>bad()</script>'), '');
});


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
  const hangingPromise = renderMermaidSvgSafe('graph TD; Hang-->Infinity;', 'light', {
    hardLimitTimeoutMs: 60,
    renderFn: neverSettlingRenderFn,
  });

  // 2. Task 2: next task in queue should execute normally once hard limit releases the queue
  let task2Executed = false;
  const normalRenderFn = async () => {
    task2Executed = true;
    return { svg: '<svg id="diagram2">OK</svg>' };
  };
  const normalPromise = renderMermaidSvgSafe('graph TD; Next-->Done;', 'light', {
    hardLimitTimeoutMs: 60,
    renderFn: normalRenderFn,
  });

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

test('[M12] Mermaid 默认超时常量解耦（硬上限与调用方超时均为 15s，替代旧 60s/4s）', async () => {
  const mod = await import('../../src/services/mermaidService.ts');
  assert.equal(mod.MERMAID_DEFAULT_HARD_LIMIT_MS, 15000, '硬上限应缩短到 15s');
  assert.equal(mod.MERMAID_DEFAULT_CALLER_TIMEOUT_MS, 15000, '调用方超时默认应提升到 15s');
});

test('[M12] 慢于调用方超时的渲染：调用方超时报错，晚到成功写缓存并经 onLateSettled 兑现', async () => {
  const { renderMermaidSvgSafe, clearMermaidCache, getCachedMermaidSvg } =
    await import('../../src/services/mermaidService.ts');

  clearMermaidCache();

  const code = 'graph TD; Slow-->Late;';
  let resolveRender: (svg: string) => void = () => {};
  const controlledRenderFn = () =>
    new Promise<{ svg: string }>(resolve => {
      resolveRender = svg => resolve({ svg });
    });

  const lateResults: Array<{ success: boolean; svg?: string }> = [];
  const resultPromise = renderMermaidSvgSafe(code, 'light', {
    callerTimeoutMs: 40,
    hardLimitTimeoutMs: 10_000,
    renderFn: controlledRenderFn,
    onLateSettled: result => lateResults.push(result),
  });

  const timedOut = await resultPromise;
  assert.equal(timedOut.success, false);
  assert.equal(timedOut.error, 'render timed out');
  assert.equal(getCachedMermaidSvg(code, 'light'), null, '渲染未完成前不应有缓存');

  // 底层渲染晚到：结果必须写缓存（不被丢弃），并通过 onLateSettled 兑现给仍在等待的调用方
  resolveRender('<svg id="late-ok"><g/></svg>');
  await new Promise(resolve => setTimeout(resolve, 30));

  assert.equal(lateResults.length, 1, '晚到结果必须通过 onLateSettled 兑现而不是丢弃');
  assert.equal(lateResults[0].success, true);
  assert.ok(lateResults[0].svg?.includes('late-ok'));
  const cached = getCachedMermaidSvg(code, 'light');
  assert.ok(cached?.includes('late-ok'), '晚到的成功结果必须写入缓存');
});

test('[M12] 慢渲染未超调用方超时成功返回（超过旧 4s 阈值的等价缩放验证）', async () => {
  const { renderMermaidSvgSafe, clearMermaidCache } =
    await import('../../src/services/mermaidService.ts');

  clearMermaidCache();

  const delay = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
  const res = await renderMermaidSvgSafe('graph TD; SlowButFine-->Ok;', 'light', {
    // 旧实现硬编码 min(4000, hardLimit)；新实现默认 15s 且可配置。
    // 缩放验证：渲染 120ms 超过旧默认等价值（40ms），但小于配置的调用方超时 500ms。
    callerTimeoutMs: 500,
    hardLimitTimeoutMs: 2_000,
    renderFn: async () => {
      await delay(120);
      return { svg: '<svg id="slow-ok"><g/></svg>' };
    },
  });

  assert.equal(res.success, true, '慢于旧阈值但未超新超时的渲染应成功返回');
  assert.ok(res.svg?.includes('slow-ok'));
});

test('[M13] sanitizeSvg 摘出 <style> 并作用域化选择器（CSS 注入不再全文档生效）', async () => {
  const { sanitizeSvg } = await import('../../src/services/mermaidService.ts');

  const raw =
    '<svg xmlns="http://www.w3.org/2000/svg" id="d1"><style>.node { fill: red; } #d1 .edge { stroke: blue; }</style><g class="node"><rect /></g></svg>';
  const out = sanitizeSvg(raw);

  assert.ok(out.includes('[data-lumi-diagram] .node'), '类选择器必须带容器作用域前缀');
  assert.ok(out.includes('[data-lumi-diagram] #d1 .edge'), 'ID 后代选择器必须带容器作用域前缀');
  assert.ok(!out.includes('<style>.node'), '不得残留未经作用域化的裸选择器 style 块');
  assert.ok(out.includes('<g'), 'SVG 主体内容必须保留');
});

test('[M13] sanitizeSvg 剔除 @import 与远程 url() 引用（离线阻断远程回连）', async () => {
  const { sanitizeSvg } = await import('../../src/services/mermaidService.ts');

  const raw =
    '<svg xmlns="http://www.w3.org/2000/svg"><style>@import url("https://evil.example/x.css"); .node { fill: red; background: url(https://evil.example/bg.png); stroke: url(#grad); marker-end: url(data:image/png;base64,AAAA); }</style><g class="node" /></svg>';
  const out = sanitizeSvg(raw);

  assert.ok(!out.includes('evil.example'), '远程 url 引用必须剔除');
  assert.ok(!out.toLowerCase().includes('@import'), '@import 语句必须剔除');
  assert.ok(out.includes('fill: red'), '无害声明必须保留');
  assert.ok(out.includes('url(#grad)'), '本地 fragment url 必须保留');
  assert.ok(
    out.includes('url(data:image/png;base64,AAAA)'),
    'data: URI 必须保留（与远程回连无关）',
  );
});

test('[M13] sanitizeSvg :root 变量作用域化且无裸露全局选择器', async () => {
  const { sanitizeSvg } = await import('../../src/services/mermaidService.ts');

  const raw =
    '<svg xmlns="http://www.w3.org/2000/svg"><style>:root { --mermaid-font-family: monospace; } body { background: pink; } * { box-sizing: border-box; }</style><g /></svg>';
  const out = sanitizeSvg(raw);

  assert.ok(out.includes('[data-lumi-diagram] {'), ':root 必须重写为容器作用域选择器本身');
  assert.ok(out.includes('[data-lumi-diagram] body'), 'body 等全局选择器必须加前缀');
  assert.ok(out.includes('[data-lumi-diagram] *'), '通配选择器必须加前缀');
  assert.ok(!out.includes('} body') && !out.includes('; body'), '不得存在未前缀的全局选择器');
});

test('[M13] sanitizeSvg 重复净化幂等（MermaidModal 二次净化不双重前缀）', async () => {
  const { sanitizeSvg } = await import('../../src/services/mermaidService.ts');

  const raw =
    '<svg xmlns="http://www.w3.org/2000/svg"><style>.node { fill: red }</style><g class="node" /></svg>';
  const once = sanitizeSvg(raw);
  const twice = sanitizeSvg(once);

  assert.equal(twice, once, '已作用域化的 style 不应被二次加前缀');
});

test('[L27] sanitizeSvg 放行 foreignObject 但内部 HTML 负载被剥光（htmlLabels 通道锁定）', async () => {
  const { sanitizeSvg } = await import('../../src/services/mermaidService.ts');

  // Mermaid htmlLabels 会生成 foreignObject 内含 HTML。MERMAID_DOMPURIFY_CONFIG
  // 显式放行 foreignObject 标签，但内部 HTML 元素与事件属性不得穿透。
  const raw =
    '<svg xmlns="http://www.w3.org/2000/svg">' +
    '<foreignObject width="100" height="50">' +
    '<div xmlns="http://www.w3.org/1999/xhtml">' +
    '<img src="x" onerror="window.__xss=1">' +
    '<a href="javascript:alert(1)">click</a>' +
    '<script>window.__xss2=1</script>' +
    '<span>safe label</span>' +
    '</div>' +
    '</foreignObject>' +
    '</svg>';

  const out = sanitizeSvg(raw);

  assert.ok(!out.includes('onerror'), 'foreignObject 内的 onerror 必须被剥离');
  assert.ok(!out.includes('javascript:'), 'foreignObject 内的 javascript: URI 必须被剥离');
  assert.ok(!out.includes('<script'), 'foreignObject 内的 script 必须被剥离');
  assert.ok(!out.includes('<img'), 'svg profile 下 foreignObject 内的 img 标签必须被移除');
  assert.ok(out.includes('safe label'), '安全的标签文本应保留');
  assert.ok(out.includes('foreignObject'), 'foreignObject 容器本身按白名单保留');
});

test('[C-30] 缓存超出 24MB 字节预算时按 LRU 淘汰，最近读取的条目保留', async () => {
  clearMermaidCache();
  try {
    // 13 条 × ~1.9MB ≈ 24.7MB（十进制）= 23.6MiB，仍在 24MiB（25,165,824 字节）预算内。
    const codes = Array.from({ length: 13 }, (_, index) => `graph TD; C30-->${index};`);
    for (const code of codes) {
      await renderLargeSvg(code);
    }
    for (const code of codes) {
      assert.ok(getCachedMermaidSvg(code, 'light'), '预算内的条目必须全部缓存');
    }

    // 读取最旧条目，把它移到 LRU 的最近使用端。
    assert.ok(getCachedMermaidSvg(codes[0], 'light'));

    // 第 14 条使总量超过 24MiB → 必须淘汰最久未使用的 codes[1]（而不是刚读过的 codes[0]）。
    const newestCode = 'graph TD; C30-->newest;';
    await renderLargeSvg(newestCode);

    assert.equal(getCachedMermaidSvg(codes[1], 'light'), null, '最久未使用的条目必须被淘汰');
    assert.ok(getCachedMermaidSvg(codes[0], 'light'), '刚读取过的条目必须保留（LRU 而非 FIFO）');
    assert.ok(getCachedMermaidSvg(newestCode, 'light'), '新条目必须进入缓存');
  } finally {
    clearMermaidCache();
  }
});

test('[C-30] 单条超过 2MB 上限的 SVG 不进入缓存，也不淘汰已有条目', async () => {
  clearMermaidCache();
  try {
    const oversizedCode = 'graph TD; C30-->oversized;';
    const oversized = await renderLargeSvg(oversizedCode, 'light', 'x'.repeat(2_100_000));
    assert.equal(oversized.success, true);
    assert.equal(getCachedMermaidSvg(oversizedCode, 'light'), null, '超 2MB 的单条不得缓存');

    const normalCode = 'graph TD; C30-->normal;';
    await renderLargeSvg(normalCode, 'light', 'x'.repeat(1_000_000));
    assert.ok(getCachedMermaidSvg(normalCode, 'light'), '未超上限的条目必须缓存');
  } finally {
    clearMermaidCache();
  }
});

test('[C-30] clearMermaidCache 后 getCachedMermaidSvg 返回 null', async () => {
  clearMermaidCache();
  const code = 'graph TD; C30-->clear;';
  await renderMermaidSvgSafe(code, 'light', {
    renderFn: async () => ({ svg: '<svg id="c30-clear"><g/></svg>' }),
  });
  assert.ok(getCachedMermaidSvg(code, 'light'), '渲染成功后必须命中缓存');

  clearMermaidCache();
  assert.equal(getCachedMermaidSvg(code, 'light'), null);
});

test('[C-30] 同一源码在浅色/深色主题下分别缓存（cacheKey 含 theme）', async () => {
  clearMermaidCache();
  try {
    const code = 'graph TD; C30-->theme;';
    await renderLargeSvg(code, 'light', 'x'.repeat(16));
    await renderLargeSvg(code, 'dark', 'x'.repeat(16));
    assert.ok(getCachedMermaidSvg(code, 'light'));
    assert.ok(getCachedMermaidSvg(code, 'dark'));
    assert.ok(getCachedMermaidSvg(code, 'forest'), 'forest 归一化为深色主题缓存键');
  } finally {
    clearMermaidCache();
  }
});
