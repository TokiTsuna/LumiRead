import { installDomGlobals } from './jsdom.ts';

// 在独立进程中先安装 DOM 再加载 Mermaid，让其内部 DOMPurify 按浏览器方式初始化。
const env = await installDomGlobals();
globalThis.CSSStyleSheet = env.window.CSSStyleSheet;
// JSDOM 不实现 SVG 文字测量；解析、绘图和净化仍走真实管线。
Object.defineProperties(env.window.SVGElement.prototype, {
  getBBox: {
    value() {
      return { x: 0, y: 0, width: (this.textContent?.length || 1) * 8, height: 20 };
    },
  },
  getComputedTextLength: {
    value() {
      return (this.textContent?.length || 1) * 8;
    },
  },
});

try {
  const { renderMermaidSvgSafe } = await import('../../src/services/mermaidService.ts');
  const code = [
    '---',
    'title: 阅读流程',
    'config:',
    '  theme: neutral',
    '  look: classic',
    '  securityLevel: loose',
    '  htmlLabels: true',
    '---',
    '%%{init: {"flowchart":{"htmlLabels":true},"themeVariables":{"primaryColor":"#000000"}}}%%',
    'flowchart TD',
    '  A[开始阅读] -->|下一步| B[完成阅读]',
  ].join('\n');
  const results = [];
  for (const [theme, look] of [
    ['paper', 'classic'],
    ['forest', 'handDrawn'],
  ] as const) {
    results.push(await renderMermaidSvgSafe(code, theme, { look }));
  }
  console.log(JSON.stringify(results));
} finally {
  env.restore();
}
