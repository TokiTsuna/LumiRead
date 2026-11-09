/**
 * Obsidian 高亮（==text==）预处理：渲染为带 Tailwind 样式的 <mark>。
 */
import { escapeHtml } from '../../utils/htmlUtils';
import { protectCodeBlocks } from './protectCodeBlocks';

export function processObsidianHighlights(markdown: string): string {
  // Protect fenced/inline code with the shared single-pass scanner
  // (F-D06-08), then backfill all placeholders in one pass (F-D06-04).
  const { processed, restore } = protectCodeBlocks(markdown, 'HL_CODE');

  const withHighlights = processed.replace(/==([^=\n\r]+?)==/g, (_, text) => {
    return `<mark class="obsidian-highlight bg-amber-400/25 dark:bg-amber-500/30 border-b-2 border-amber-500 text-inherit px-1 py-0.5 rounded-sm mx-0.5 font-medium transition-colors">${escapeHtml(text)}</mark>`;
  });

  return restore(withHighlights);
}
