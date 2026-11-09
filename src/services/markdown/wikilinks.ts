/**
 * Obsidian WikiLink（[[doc#heading|alias]]）预处理：渲染为带 data-* 属性的
 * 占位 <a>（点击行为由 useMarkdownContentEvents 处理）。
 */
import { escapeHtml } from '../../utils/htmlUtils';
import { protectCodeBlocks } from './protectCodeBlocks';

export function processWikiLinks(markdown: string): string {
  // Protect fenced/inline code with the shared single-pass scanner
  // (F-D06-08), then backfill all placeholders in one pass (F-D06-04).
  const { processed, restore } = protectCodeBlocks(markdown, 'WL_CODE');

  // Regex matching [[targetDoc#heading|alias]], [[targetDoc|alias]], [[#heading]], [[targetDoc]]
  const withWikiLinks = processed.replace(
    /\[\[([^\]|#\r\n]+)?(?:#([^\]|\r\n]+))?(?:\|([^\]\r\n]+))?\]\]/g,
    (_, doc, heading, alias) => {
      const targetDoc = (doc || '').trim();
      const targetHeading = (heading || '').trim();
      const targetAlias = (alias || '').trim();

      let displayLabel = targetAlias;
      if (!displayLabel) {
        if (targetDoc && targetHeading) {
          displayLabel = `${targetDoc} > ${targetHeading}`;
        } else if (targetDoc) {
          displayLabel = targetDoc;
        } else {
          displayLabel = `#${targetHeading}`;
        }
      }

      const titleAttr = targetDoc
        ? targetHeading
          ? `${targetDoc} #${targetHeading}`
          : targetDoc
        : `#${targetHeading}`;
      const safeTitleAttr = escapeHtml(titleAttr);
      const safeDisplayLabel = escapeHtml(displayLabel);

      return `<a class="obsidian-wikilink text-blue-600 dark:text-blue-400 hover:text-blue-500 dark:hover:text-blue-300 underline decoration-dotted underline-offset-4 cursor-pointer font-medium inline-flex items-center gap-0.5 group/wikilink" data-wikilink-doc="${encodeURIComponent(targetDoc)}" data-wikilink-heading="${encodeURIComponent(targetHeading)}" title="${safeTitleAttr}"><span class="opacity-40 text-[10px] select-none font-mono group-hover/wikilink:opacity-80">[[</span><span>${safeDisplayLabel}</span><span class="opacity-40 text-[10px] select-none font-mono group-hover/wikilink:opacity-80">]]</span></a>`;
    },
  );

  return restore(withWikiLinks);
}
