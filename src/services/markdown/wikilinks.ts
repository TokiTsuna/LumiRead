/**
 * Obsidian WikiLink（[[doc#heading|alias]]）预处理：渲染为带 data-* 属性的
 * 占位 <a>（点击行为由 useMarkdownContentEvents 处理）。
 */
import { escapeHtml } from '../../utils/htmlUtils';
import { protectCodeBlocks } from './protectCodeBlocks';

export function processWikiLinks(markdown: string): string {
  const { processed, restore } = protectCodeBlocks(markdown, 'WL_CODE');
  return restore(transformWikiLinksInProtected(processed));
}

/** The caller keeps code protected while earlier preprocessors contribute inline syntax. */
export function transformWikiLinksInProtected(markdown: string): string {
  // Regex matching [[targetDoc#heading|alias]], [[targetDoc|alias]], [[#heading]], [[targetDoc]]
  return markdown.replace(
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

      return `<a class="obsidian-wikilink text-blue-600 dark:text-blue-400 hover:text-blue-500 dark:hover:text-blue-300 underline decoration-dotted underline-offset-4 cursor-pointer font-medium inline-flex items-center gap-0.5 group/wikilink" href="#" data-wikilink-doc="${encodeURIComponent(targetDoc)}" data-wikilink-heading="${encodeURIComponent(targetHeading)}" title="${safeTitleAttr}"><span aria-hidden="true" class="opacity-40 text-[10px] select-none font-mono group-hover/wikilink:opacity-80">[[</span><span>${safeDisplayLabel}</span><span aria-hidden="true" class="opacity-40 text-[10px] select-none font-mono group-hover/wikilink:opacity-80">]]</span></a>`;
    },
  );
}
