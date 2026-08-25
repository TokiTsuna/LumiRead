import test from 'node:test';
import assert from 'node:assert/strict';

test('101. [L5] Frontmatter 数组值渲染：重复值不丢失且无 React key 告警', async () => {
  const { JSDOM } = await import('jsdom');
  const dom = new JSDOM(`<!doctype html><html><body></body></html>`);

  const previousGlobals = {
    window: (globalThis as any).window,
    document: (globalThis as any).document,
    HTMLElement: (globalThis as any).HTMLElement,
    Node: (globalThis as any).Node,
    MutationObserver: (globalThis as any).MutationObserver,
    IS_REACT_ACT_ENVIRONMENT: (globalThis as any).IS_REACT_ACT_ENVIRONMENT,
    requestAnimationFrame: (globalThis as any).requestAnimationFrame,
    cancelAnimationFrame: (globalThis as any).cancelAnimationFrame,
  };
  (globalThis as any).window = dom.window;
  (globalThis as any).document = dom.window.document;
  (globalThis as any).HTMLElement = dom.window.HTMLElement;
  (globalThis as any).Node = dom.window.Node;
  (globalThis as any).MutationObserver = dom.window.MutationObserver;
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  (globalThis as any).requestAnimationFrame = () => 1;
  (globalThis as any).cancelAnimationFrame = () => {};

  // 捕获 React 的 duplicate-key / missing-key 告警
  const originalConsoleError = console.error;
  const keyWarnings: string[] = [];
  console.error = (...args: unknown[]) => {
    const msg = args.map(String).join(' ');
    if (msg.includes('key') || msg.includes('Encountered two children')) {
      keyWarnings.push(msg);
    }
  };

  try {
    const React = (await import('react')).default;
    const { createRoot } = await import('react-dom/client');
    const { act } = React;
    const { FrontmatterPropertiesCard } =
      await import('../../src/components/markdown/FrontmatterPropertiesCard.tsx');

    const container = dom.window.document.createElement('div');
    dom.window.document.body.appendChild(container);
    const root = createRoot(container);

    const baseFrontmatter = {
      title: '标题',
      tags: ['react', 'react', 'typescript'],
      authors: ['作者甲', '作者乙'],
    };

    await act(async () => {
      root.render(React.createElement(FrontmatterPropertiesCard, { frontmatter: baseFrontmatter }));
    });

    const tagSpans = Array.from(container.querySelectorAll('span.rounded-full.select-all'));
    assert.equal(tagSpans.length, 3, 'duplicate tag values must all render (3 tags)');
    assert.ok(
      tagSpans.filter(s => s.textContent?.includes('react')).length === 2,
      'both duplicate react tags must render',
    );
    assert.ok(tagSpans.some(s => s.textContent?.includes('typescript')));
    assert.ok(container.textContent?.includes('作者甲'));
    assert.ok(container.textContent?.includes('作者乙'));

    // 重渲染：从中间删除一个 tag（数组长度变化）→ DOM 正确更新且无 key 告警
    await act(async () => {
      root.render(
        React.createElement(FrontmatterPropertiesCard, {
          frontmatter: { ...baseFrontmatter, tags: ['react', 'typescript'] },
        }),
      );
    });
    const updatedTags = Array.from(container.querySelectorAll('span.rounded-full.select-all'));
    assert.equal(updatedTags.length, 2, 'updated tag list must render exactly two tags');
    assert.ok(
      updatedTags.every(
        s => s.textContent?.includes('react') || s.textContent?.includes('typescript'),
      ),
    );

    // 空 frontmatter：不渲染
    await act(async () => {
      root.render(React.createElement(FrontmatterPropertiesCard, { frontmatter: {} }));
    });
    assert.equal(
      container.querySelector('.obsidian-properties-card'),
      null,
      'empty frontmatter renders nothing',
    );

    await act(async () => {
      root.unmount();
    });

    assert.deepEqual(keyWarnings, [], 'no React key warnings (duplicate/missing keys)');
  } finally {
    console.error = originalConsoleError;
    for (const [key, value] of Object.entries(previousGlobals)) {
      if (value === undefined) {
        delete (globalThis as any)[key];
      } else {
        (globalThis as any)[key] = value;
      }
    }
  }
});
