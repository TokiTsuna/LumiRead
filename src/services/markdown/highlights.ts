/**
 * Obsidian 高亮（==text==）预处理：渲染为带 Tailwind 样式的 <mark>。
 */
import { escapeHtml } from '../../utils/htmlUtils';
import { generateRandomPrefix } from './randomPrefix';

export function processObsidianHighlights(markdown: string): string {
  const randPrefix = generateRandomPrefix();
  // Protect fenced code and inline code
  const codeBlocks: string[] = [];
  let temp = markdown.replace(/(```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]+`)/g, match => {
    const token = `%%LUMI_HL_CODE_${randPrefix}_${codeBlocks.length}%%`;
    codeBlocks.push(match);
    return token;
  });

  temp = temp.replace(/==([^=\n\r]+?)==/g, (_, text) => {
    return `<mark class="obsidian-highlight bg-amber-400/25 dark:bg-amber-500/30 border-b-2 border-amber-500 text-inherit px-1 py-0.5 rounded-sm mx-0.5 font-medium transition-colors">${escapeHtml(text)}</mark>`;
  });

  codeBlocks.forEach((code, idx) => {
    temp = temp.replace(`%%LUMI_HL_CODE_${randPrefix}_${idx}%%`, () => code);
  });

  return temp;
}
