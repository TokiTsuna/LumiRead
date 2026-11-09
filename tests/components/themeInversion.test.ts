import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const readSource = (relativePath: string): string =>
  readFileSync(new URL(relativePath, import.meta.url), 'utf8');

interface JsdomEnv {
  dom: InstanceType<(typeof import('jsdom'))['JSDOM']>;
  restore(): void;
}

async function setupJsdomEnv(): Promise<JsdomEnv> {
  const { JSDOM } = await import('jsdom');
  const dom = new JSDOM(`<!doctype html><html><body></body></html>`);
  const keys = [
    'window',
    'document',
    'HTMLElement',
    'HTMLDivElement',
    'Node',
    'Element',
    'MutationObserver',
    'IS_REACT_ACT_ENVIRONMENT',
    'requestAnimationFrame',
    'cancelAnimationFrame',
  ];
  const previous: Record<string, unknown> = {};
  for (const key of keys) previous[key] = (globalThis as Record<string, unknown>)[key];

  (globalThis as Record<string, unknown>).window = dom.window;
  (globalThis as Record<string, unknown>).document = dom.window.document;
  (globalThis as Record<string, unknown>).HTMLElement = dom.window.HTMLElement;
  (globalThis as Record<string, unknown>).HTMLDivElement = dom.window.HTMLDivElement;
  (globalThis as Record<string, unknown>).Node = dom.window.Node;
  (globalThis as Record<string, unknown>).Element = dom.window.Element;
  (globalThis as Record<string, unknown>).MutationObserver = dom.window.MutationObserver;
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

  return {
    dom,
    restore: () => {
      for (const key of keys) {
        if (previous[key] === undefined) {
          delete (globalThis as Record<string, unknown>)[key];
        } else {
          (globalThis as Record<string, unknown>)[key] = previous[key];
        }
      }
    },
  };
}

test('[C-25] 五套主题都暴露 --theme-bg/--theme-fg 反色令牌，且反色类不再同色', () => {
  const css = readSource('../../src/index.css');

  for (const theme of ['paper', 'sepia', 'dark', 'forest', 'amber']) {
    const blockMatch = css.match(new RegExp(`\\.theme-${theme}\\s*\\{[\\s\\S]*?\\n\\}`));
    assert.ok(blockMatch, `index.css 必须包含 .theme-${theme} 主题块`);
    assert.match(blockMatch![0], /--theme-bg:\s*var\(--color-[a-z]+-bg\)/, `${theme} 必须定义 --theme-bg`);
    assert.match(blockMatch![0], /--theme-fg:\s*var\(--color-[a-z]+-text\)/, `${theme} 必须定义 --theme-fg`);
    assert.match(blockMatch![0], /--theme-surface:/, `${theme} 必须定义 --theme-surface`);
    assert.match(blockMatch![0], /--theme-overlay:/, `${theme} 必须定义 --theme-overlay`);
  }

  // 反色按钮：背景取 --theme-fg，文字取 --theme-bg（真正互换，而非都解析成同一色）。
  const invertMatch = css.match(/\.theme-invert\s*\{[\s\S]*?\n\}/);
  assert.ok(invertMatch, 'index.css 必须定义 .theme-invert');
  assert.match(invertMatch![0], /background-color:\s*var\(--theme-fg/);
  assert.match(invertMatch![0], /color:\s*var\(--theme-bg/);
  assert.match(css, /\.group:hover \.theme-invert-on-group/, 'DropZone 悬停反色必须由 group hover 规则驱动');
  assert.match(css, /\.theme-invert-hover:hover/, '独立按钮悬停反色规则必须存在');
  assert.match(css, /\.theme-surface\s*\{[\s\S]*?background-color:\s*var\(--theme-surface/);
  assert.match(css, /\.theme-overlay\s*\{[\s\S]*?background-color:\s*var\(--theme-overlay/);
});

test('[C-25] 反色使用点改用主题令牌，不再出现 bg-current + text-theme-paper-bg 组合', () => {
  const dropZone = readSource('../../src/components/DropZone.tsx');
  const errorBoundary = readSource('../../src/components/ErrorBoundary.tsx');
  const helpModal = readSource('../../src/components/HelpModal.tsx');
  const settingsModal = readSource('../../src/components/SettingsModal.tsx');

  assert.match(dropZone, /theme-invert-on-group/, 'DropZone 上传图标容器必须使用 group 反色类');
  assert.match(errorBoundary, /theme-invert\b/, 'ErrorBoundary「重试」必须使用 theme-invert');
  assert.match(errorBoundary, /theme-surface/, 'ErrorBoundary 面板必须使用主题表面');
  assert.match(helpModal, /theme-invert\b/, 'HelpModal「关闭」必须使用 theme-invert');
  assert.match(helpModal, /theme-invert-hover/, 'HelpModal 图标关闭按钮必须使用悬停反色类');
  assert.match(helpModal, /theme-overlay/, 'HelpModal 遮罩必须使用主题遮罩');
  assert.match(helpModal, /theme-surface/, 'HelpModal 面板必须使用主题表面');
  assert.match(settingsModal, /theme-overlay/, 'SettingsModal 遮罩必须使用主题遮罩');
  assert.match(settingsModal, /theme-surface/, 'SettingsModal 面板必须使用主题表面');

  for (const [name, source] of Object.entries({ dropZone, errorBoundary, helpModal, settingsModal })) {
    assert.ok(
      !source.includes('text-theme-paper-bg'),
      `${name} 不得再使用固定 paper 背景色做反色文字（暗色主题下会与背景同色）`,
    );
    assert.ok(
      !/bg-current[^"']*text-theme-paper-bg/.test(source),
      `${name} 不得同时用 bg-current 与固定 paper 文字色`,
    );
  }
  assert.ok(
    !/isLightTheme\s*\?/.test(settingsModal),
    'SettingsModal 不得再用 isLightTheme 在 bg-white / bg-inherit 之间切换',
  );
});

test('[C-25] ErrorBoundary 与 HelpModal 的暗色/亮色表面依赖主题令牌（组件级）', async () => {
  const env = await setupJsdomEnv();
  const originalConsoleError = console.error;
  console.error = () => {};
  try {
    const React = (await import('react')).default;
    const { createRoot } = await import('react-dom/client');
    const { act } = React;
    const { ErrorBoundary } = await import('../../src/components/ErrorBoundary.tsx');
    const { HelpModal } = await import('../../src/components/HelpModal.tsx');
    const { UIContext } = await import('../../src/contexts/UIContext.tsx');

    const rootContainer = env.dom.window.document.createElement('div');
    env.dom.window.document.body.appendChild(rootContainer);
    const root = createRoot(rootContainer);

    const Boom = () => {
      throw new Error('theme-inversion-test');
    };

    await act(async () => {
      root.render(React.createElement(ErrorBoundary, null, React.createElement(Boom)));
    });
    const retry = Array.from(rootContainer.querySelectorAll('button')).find(button =>
      (button.textContent ?? '').includes('重试'),
    );
    assert.ok(retry, '错误边界必须渲染「重试」按钮');
    assert.ok(retry!.classList.contains('theme-invert'), '「重试」按钮必须使用 theme-invert');
    const errorPanel = retry!.closest('.theme-surface');
    assert.ok(errorPanel, '错误边界面板必须使用 theme-surface（不能继承遮罩背景）');

    type UIContextValue = import('../../src/contexts/UIContext.tsx').UIContextType;
    const uiValue = {
      isHelpOpen: true,
      setIsHelpOpen: () => {},
      registerModal: () => () => {},
    } as unknown as UIContextValue;

    await act(async () => {
      root.render(
        React.createElement(
          UIContext.Provider,
          { value: uiValue },
          React.createElement(HelpModal),
        ),
      );
    });

    const modal = rootContainer.querySelector('[data-modal="help"]');
    assert.ok(modal, 'HelpModal 必须渲染');
    assert.ok(modal!.classList.contains('theme-overlay'), 'HelpModal 遮罩必须使用 theme-overlay');
    const closeButtons = Array.from(modal!.querySelectorAll('button'));
    const iconClose = closeButtons.find(button => (button.textContent ?? '').trim() === '✕');
    const textClose = closeButtons.find(button => (button.textContent ?? '').includes('关闭'));
    assert.ok(iconClose?.classList.contains('theme-invert-hover'), '图标关闭按钮必须悬停反色');
    assert.ok(textClose?.classList.contains('theme-invert'), '「关闭」按钮必须静态反色');

    await act(async () => {
      root.unmount();
    });
  } finally {
    console.error = originalConsoleError;
    env.restore();
  }
});

test('[B-31] 衬线字体链路改系统 CJK 栈并删除内置 OTF/Playfair', () => {
  const css = readSource('../../src/index.css');
  const tailwind = readSource('../../tailwind.config.js');
  const main = readSource('../../src/main.tsx');
  const settingsTab = readSource('../../src/components/settings/SettingsTypographyTab.tsx');

  assert.ok(!css.includes('Chill Jinshu Song Pro'), 'index.css 不得再引用已删除的寒蝉锦书宋');
  assert.ok(!/\.otf['"]/.test(css), 'index.css 不得再 @font-face 引用 .otf 文件');

  assert.ok(!tailwind.includes('Chill Jinshu Song Pro'), 'tailwind serif 栈不得再引用内置 OTF');
  assert.match(tailwind, /'"Songti SC"'/, 'serif 栈必须包含系统宋体 Songti SC');
  assert.match(tailwind, /'"SimSun"'/, 'serif 栈必须包含 Windows 系统宋体 SimSun');
  assert.match(tailwind, /'"Noto Serif CJK SC"'/, 'serif 栈必须包含 Linux 思源宋体');

  assert.ok(!main.includes("@fontsource/playfair-display"), 'main.tsx 不得再导入 Playfair Display');

  // 设置面板可见名称保持不变（映射而非改名）。
  assert.ok(settingsTab.includes("enName: 'Source Serif 4'"), '设置面板衬线名称必须保持不变');

  // 衬线标题字重上限 600，且禁止合成粗体。
  const serifHeading = css.match(/\.reader-content\.font-serif h1,[\s\S]*?\n\}/);
  assert.ok(serifHeading, '必须存在衬线标题规则');
  assert.match(serifHeading![0], /font-synthesis-weight:\s*none/);
  const weightMatch = css.match(/\.reader-content\.font-serif h1,\s*\n\.reader-content\.font-serif h2 \{[\s\S]*?\n\}/);
  assert.ok(weightMatch, '衬线 h1/h2 字重规则必须存在');
  assert.match(weightMatch![0], /font-weight:\s*600/);
  assert.ok(!/\.reader-content\.font-serif h1[\s\S]{0,200}font-weight:\s*700/.test(css), '衬线大标题不得再要求 700（无 700 face 会合成粗体）');
});
