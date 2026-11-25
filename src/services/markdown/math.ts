/**
 * KaTeX 数学公式预处理：在 Marked 解析前把 $$...$$ 与 $...$ 渲染为占位符，
 * 避免公式内容与 Markdown 语法互相干扰。围栏/行内代码先被保护。
 *
 * 同步预处理遇到公式时要求 KaTeX 已加载。Markdown 解析器捕获未就绪错误，
 * 按需加载公式渲染器和样式后重试。
 */
import { escapeHtml } from '../../utils/htmlUtils';
import { makeProtectSpan } from '../../utils/protectTokens';
import { generateRandomPrefix } from './randomPrefix';
import { protectCodeBlocks } from './protectCodeBlocks';

type KatexModule = typeof import('katex');
type KatexApi = KatexModule['default'];

let katexApi: KatexApi | null = null;
let katexLoadPromise: Promise<KatexApi> | null = null;

/** 解析管线在公式出现前未完成预加载时抛出的可识别错误。 */
export class KatexNotReadyError extends Error {
  constructor() {
    super('KaTeX 尚未预加载：请在解析 Markdown 前 await preloadKatex()');
    this.name = 'KatexNotReadyError';
  }
}

/** 动态 import KaTeX 并缓存模块；并发调用共享同一个 Promise。 */
export function preloadKatex(): Promise<void> {
  if (katexApi) return Promise.resolve();
  katexLoadPromise ??= Promise.all([import('katex'), import('katex/dist/katex.min.css')])
    .then(([mod]) => {
      katexApi = mod.default;
      return mod.default;
    })
    .catch(err => {
      // 失败不永久缓存，允许后续重试。
      katexLoadPromise = null;
      throw err;
    });
  return katexLoadPromise.then(() => undefined);
}

/** 是否已完成 KaTeX 预加载（用于调用方快速判断/测试）。 */
export function isKatexReady(): boolean {
  return katexApi !== null;
}

/** 测试隔离：卸载已加载模块，恢复「未预加载」状态。 */
export function resetKatexForTests(): void {
  katexApi = null;
  katexLoadPromise = null;
}

function requireKatex(): KatexApi {
  if (!katexApi) throw new KatexNotReadyError();
  return katexApi;
}

export function processMath(markdown: string): {
  processed: string;
  mathMap: Map<string, string>;
  mathTextMap: Map<string, string>;
} {
  const { processed, restore } = protectCodeBlocks(markdown, 'CODE_PROT');
  const result = transformMathInProtected(processed);
  return { ...result, processed: restore(result.processed) };
}

/** The caller owns code protection so the parser can share it across preprocessors. */
export function transformMathInProtected(markdown: string): {
  processed: string;
  mathMap: Map<string, string>;
  mathTextMap: Map<string, string>;
} {
  const mathMap = new Map<string, string>();
  // Token -> original equation text (used for TOC titles: no KaTeX HTML in titles).
  const mathTextMap = new Map<string, string>();
  const randPrefix = generateRandomPrefix();
  let placeholderCount = 0;

  let processed = markdown;

  // 1. Display math: independent $$ fences or $$...$$ within one paragraph.
  // Blank lines and Markdown headings terminate a candidate, including an unclosed fence.
  const displayMath =
    /(?<![\\$])\$\$(?!\$)((?:(?!\$\$|\r?\n[^\S\n]*\r?\n|\r?\n[ \t]*#{1,6}[ \t])[\s\S])+?)\$\$(?!\$)/g;
  processed = processed.replace(displayMath, (_, equation) => {
    const placeholder = `%%KATEX_BLOCK_${randPrefix}_${placeholderCount++}%%`;
    mathTextMap.set(placeholder, equation.trim());
    try {
      const rendered = requireKatex().renderToString(equation.trim(), {
        displayMode: true,
        throwOnError: false,
      });
      mathMap.set(
        placeholder,
        `<!--LUMI_KATEX_START-->${makeProtectSpan('katex', `<div class="katex-display-wrapper my-4 overflow-x-auto py-2 text-center">${rendered}</div>`)}<!--LUMI_KATEX_END-->`,
      );
    } catch (err) {
      if (err instanceof KatexNotReadyError) throw err;
      mathMap.set(
        placeholder,
        `<!--LUMI_KATEX_START-->${makeProtectSpan('katex', `<pre class="katex-error text-red-500 font-mono text-xs">${escapeHtml(equation)}</pre>`)}<!--LUMI_KATEX_END-->`,
      );
    }
    return placeholder;
  });

  // 2. Inline math: $...$ (strictly single line, no cross-paragraph matching, Pandoc tight constraints;
  //    the closing $ must not be followed by a digit, so CJK price text like 成本$5，售价$10 stays literal)
  processed = processed.replace(
    /(?<![\\$])\$(?![$\s])((?:[^\r\n$])+?)(?<![\s\\])\$(?![$\d])/g,
    (_, equation) => {
      if (!equation.trim()) return '$' + equation + '$';
      const placeholder = `%%KATEX_INLINE_${randPrefix}_${placeholderCount++}%%`;
      mathTextMap.set(placeholder, equation.trim());
      try {
        const rendered = requireKatex().renderToString(equation.trim(), {
          displayMode: false,
          throwOnError: false,
        });
        mathMap.set(
          placeholder,
          `<!--LUMI_KATEX_START-->${makeProtectSpan('katex', `<span class="katex-inline-wrapper">${rendered}</span>`)}<!--LUMI_KATEX_END-->`,
        );
      } catch (err) {
        if (err instanceof KatexNotReadyError) throw err;
        mathMap.set(
          placeholder,
          `<!--LUMI_KATEX_START-->${makeProtectSpan('katex', `<code class="katex-error text-red-500 text-xs">${escapeHtml(equation)}</code>`)}<!--LUMI_KATEX_END-->`,
        );
      }
      return placeholder;
    },
  );

  return { processed, mathMap, mathTextMap };
}
