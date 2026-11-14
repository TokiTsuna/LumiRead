/**
 * Obsidian 高亮（==text==）预处理：渲染为带 Tailwind 样式的 <mark>。
 */
import { escapeHtml } from '../../utils/htmlUtils';
import { protectCodeBlocks } from './protectCodeBlocks';

export function processObsidianHighlights(markdown: string): string {
  const { processed, restore } = protectCodeBlocks(markdown, 'HL_CODE');
  return restore(transformObsidianHighlightsInProtected(processed));
}

/** Code placeholders survive escaping until the caller restores the shared protection. */
export function transformObsidianHighlightsInProtected(markdown: string): string {
  return markdown.replace(/==([^=\n\r]+?)==/g, (_, text) => {
    return `<mark class="obsidian-highlight bg-amber-400/25 dark:bg-amber-500/30 border-b-2 border-amber-500 text-inherit px-1 py-0.5 rounded-sm mx-0.5 font-medium transition-colors">${escapeHtml(text)}</mark>`;
  });
}
