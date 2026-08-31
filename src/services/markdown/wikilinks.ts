/**
 * Obsidian WikiLink（[[doc#heading|alias]]）预处理：渲染为带 data-* 属性的
 * 占位 <a>（点击行为由 useMarkdownContentEvents 处理）。
 */
import { escapeHtml } from '../../utils/htmlUtils';
import { generateRandomPrefix } from './randomPrefix';

export function processWikiLinks(markdown: string): string {
  const randPrefix = generateRandomPrefix();
  // Protect fenced code and inline code
  const codeBlocks: string[] = [];
  let temp = markdown.replace(/(```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]+`)/g, match => {
    const token = `%%LUMI_WL_CODE_${randPrefix}_${codeBlocks.length}%%`;
    codeBlocks.push(match);
    return token;
  });

  // Regex matching [[targetDoc#heading|alias]], [[targetDoc|alias]], [[#heading]], [[targetDoc]]
  temp = temp.replace(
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

  codeBlocks.forEach((code, idx) => {
    temp = temp.replace(`%%LUMI_WL_CODE_${randPrefix}_${idx}%%`, () => code);
  });

  return temp;
}
