/**
 * 脚注（[^1] / [^1]: 定义）预处理：收集定义、替换行内引用并在文末追加脚注区。
 */
import { Marked } from 'marked';
import { escapeHtml } from '../../utils/htmlUtils';
import { generateRandomPrefix } from './randomPrefix';

export function processFootnotes(markdown: string): string {
  const randPrefix = generateRandomPrefix();
  // Protect fenced code (``` or ~~~) and inline code (`...`) from footnote matching
  const codeBlocks: string[] = [];
  const temp = markdown.replace(/(```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]+`)/g, match => {
    const token = `%%LUMI_FN_CODE_${randPrefix}_${codeBlocks.length}%%`;
    codeBlocks.push(match);
    return token;
  });

  const footnoteDefs = new Map<string, string>();
  let noteIndex = 1;
  const noteIndexMap = new Map<string, number>();

  // Extract footnote definitions: [^1]: definition text
  let cleaned = temp.replace(
    new RegExp(
      '(?:\\r?\\n|^)\\[\\^([a-zA-Z0-9_-]+)\\]:\\s*([^\\r\\n]+(?:\\r?\\n[ \\t]+[^\\r\\n]+)*)',
      'g',
    ),
    (_, id, text) => {
      const safeId = id.replace(/[^\w-]/g, '');
      if (safeId) {
        footnoteDefs.set(safeId, text.trim());
      }
      return '';
    },
  );

  if (footnoteDefs.size === 0) {
    codeBlocks.forEach((code, idx) => {
      cleaned = cleaned.replace(`%%LUMI_FN_CODE_${randPrefix}_${idx}%%`, () => code);
    });
    return cleaned;
  }

  // Replace inline footnote references: [^1]
  cleaned = cleaned.replace(/(?<!\[)\[\^([a-zA-Z0-9_-]+)\](?!:)/g, (_, id) => {
    const safeId = id.replace(/[^\w-]/g, '');
    if (!safeId || !footnoteDefs.has(safeId)) return `[^${id}]`;
    if (!noteIndexMap.has(safeId)) {
      noteIndexMap.set(safeId, noteIndex++);
    }
    const idx = noteIndexMap.get(safeId)!;
    const escapedId = escapeHtml(safeId);
    return `<sup><a href="#fn-${escapedId}" id="fnref-${escapedId}" class="footnote-ref text-swiss-red hover:underline font-mono text-[10px] font-bold px-0.5" data-footnote-ref="${escapedId}">[${idx}]</a></sup>`;
  });

  // Assign sequential index numbers for unreferenced footnote definitions
  for (const id of footnoteDefs.keys()) {
    if (!noteIndexMap.has(id)) {
      noteIndexMap.set(id, noteIndex++);
    }
  }

  // Append footnotes section at the bottom
  const inlineMarked = new Marked();
  const notesHtml = Array.from(footnoteDefs.entries())
    .map(([id, rawDefText]) => {
      const idx = noteIndexMap.get(id) || 1;
      const escapedId = escapeHtml(id);
      let textWithCode = rawDefText;
      codeBlocks.forEach((code, codeIdx) => {
        textWithCode = textWithCode.replace(
          `%%LUMI_FN_CODE_${randPrefix}_${codeIdx}%%`,
          () => code,
        );
      });
      let parsedText = '';
      try {
        parsedText = inlineMarked.parseInline(textWithCode) as string;
      } catch {
        parsedText = escapeHtml(textWithCode);
      }
      return `<li id="fn-${escapedId}" class="footnote-item group flex items-start gap-1.5 py-0.5"><span class="font-bold opacity-60 min-w-[20px]">${idx}.</span><div class="flex-1">${parsedText}<a href="#fnref-${escapedId}" class="footnote-backref text-swiss-red ml-1.5 opacity-60 group-hover:opacity-100 hover:underline inline-block" data-footnote-backref="${escapedId}" title="返回正文引用处">↩</a></div></li>`;
    })
    .join('');

  cleaned += `\n\n<div class="obsidian-footnotes mt-12 pt-6 border-t border-current/15 text-xs text-current/80 font-sans"><h4 class="text-xs uppercase font-bold tracking-wider mb-3 opacity-60">脚注 / Footnotes</h4><ol class="list-none space-y-1">${notesHtml}</ol></div>`;

  // Restore protected code blocks
  codeBlocks.forEach((code, idx) => {
    cleaned = cleaned.replace(`%%LUMI_FN_CODE_${randPrefix}_${idx}%%`, () => code);
  });

  return cleaned;
}
