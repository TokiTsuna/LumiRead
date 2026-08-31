/**
 * KaTeX 数学公式预处理：在 Marked 解析前把 $$...$$ 与 $...$ 渲染为占位符，
 * 避免公式内容与 Markdown 语法互相干扰。围栏/行内代码先被保护。
 */
import katex from 'katex';
import { escapeHtml } from '../../utils/htmlUtils';
import { makeProtectSpan } from '../../utils/protectTokens';
import { generateRandomPrefix } from './randomPrefix';

export function processMath(markdown: string): { processed: string; mathMap: Map<string, string> } {
  const mathMap = new Map<string, string>();
  const randPrefix = generateRandomPrefix();
  let placeholderCount = 0;

  // Protect fenced code blocks (``` or ~~~) and inline code (`...`) from math regex
  const protectedCodeBlocks: string[] = [];
  let processed = markdown.replace(/(```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]+`)/g, match => {
    const token = `%%LUMI_CODE_PROT_${randPrefix}_${protectedCodeBlocks.length}%%`;
    protectedCodeBlocks.push(match);
    return token;
  });

  // 1. Display math: $$...$$
  processed = processed.replace(/\$\$([\s\S]+?)\$\$/g, (_, equation) => {
    const placeholder = `%%KATEX_BLOCK_${randPrefix}_${placeholderCount++}%%`;
    try {
      const rendered = katex.renderToString(equation.trim(), {
        displayMode: true,
        throwOnError: false,
      });
      mathMap.set(
        placeholder,
        `<!--LUMI_KATEX_START-->${makeProtectSpan('katex', `<div class="katex-display-wrapper my-4 overflow-x-auto py-2 text-center">${rendered}</div>`)}<!--LUMI_KATEX_END-->`,
      );
    } catch {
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
    /(?<!\\)\$(?!\s)((?:[^\n$])+?)(?<![\s\\])\$(?!\d)/g,
    (_, equation) => {
      if (!equation.trim()) return '$' + equation + '$';
      const placeholder = `%%KATEX_INLINE_${randPrefix}_${placeholderCount++}%%`;
      try {
        const rendered = katex.renderToString(equation.trim(), {
          displayMode: false,
          throwOnError: false,
        });
        mathMap.set(
          placeholder,
          `<!--LUMI_KATEX_START-->${makeProtectSpan('katex', `<span class="katex-inline-wrapper">${rendered}</span>`)}<!--LUMI_KATEX_END-->`,
        );
      } catch {
        mathMap.set(
          placeholder,
          `<!--LUMI_KATEX_START-->${makeProtectSpan('katex', `<code class="katex-error text-red-500 text-xs">${escapeHtml(equation)}</code>`)}<!--LUMI_KATEX_END-->`,
        );
      }
      return placeholder;
    },
  );

  // 3. Restore protected code blocks
  protectedCodeBlocks.forEach((codeBlock, idx) => {
    const token = `%%LUMI_CODE_PROT_${randPrefix}_${idx}%%`;
    processed = processed.replace(token, () => codeBlock);
  });

  return { processed, mathMap };
}
