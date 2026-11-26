/**
 * 脚注（[^1] / [^1]: 定义）预处理：收集定义、替换行内引用并在文末追加脚注区。
 */
import { Marked } from 'marked';
import { escapeHtml } from '../../utils/htmlUtils';
import { protectCodeBlocks } from './protectCodeBlocks';

export function processFootnotes(markdown: string): string {
  const { processed, restore } = protectCodeBlocks(markdown, 'FN_CODE');
  return restore(transformFootnotesInProtected(processed, restore));
}

/** Definitions need their code restored before inline parsing; the document stays protected. */
export function transformFootnotesInProtected(
  markdown: string,
  restoreCode: (text: string) => string,
): string {
  const footnoteDefs = new Map<string, string>();
  let noteIndex = 1;
  const noteIndexMap = new Map<string, number>();
  const refCounts = new Map<string, number>();

  // Extract footnote definitions: [^1]: definition text
  let cleaned = markdown.replace(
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
    return cleaned;
  }

  // Reserve the first-reference IDs so a repeated foo cannot collide with a real foo-2.
  const usedRefIds = new Set(footnoteDefs.keys());
  const refIds = new Map<string, string[]>();

  // Replace inline footnote references: [^1]
  cleaned = cleaned.replace(/(?<!\[)\[\^([a-zA-Z0-9_-]+)\](?!:)/g, (_, id) => {
    const safeId = id.replace(/[^\w-]/g, '');
    if (!safeId || !footnoteDefs.has(safeId)) return `[^${id}]`;
    if (!noteIndexMap.has(safeId)) {
      noteIndexMap.set(safeId, noteIndex++);
    }
    const idx = noteIndexMap.get(safeId)!;
    let count = (refCounts.get(safeId) ?? 0) + 1;
    const escapedId = escapeHtml(safeId);
    let refId = count === 1 ? safeId : `${safeId}-${count}`;
    while (count > 1 && usedRefIds.has(refId)) {
      refId = `${safeId}-${++count}`;
    }
    refCounts.set(safeId, count);
    usedRefIds.add(refId);
    const ids = refIds.get(safeId) ?? [];
    ids.push(refId);
    refIds.set(safeId, ids);
    return `<sup><a href="#fn-${escapedId}" id="fnref-${refId}" class="footnote-ref text-m3e-primary hover:underline font-mono text-[10px] font-bold px-0.5" data-footnote-ref="${escapedId}">[${idx}]</a></sup>`;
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
      const textWithCode = restoreCode(rawDefText);
      let parsedText = '';
      try {
        parsedText = inlineMarked.parseInline(textWithCode) as string;
      } catch {
        parsedText = escapeHtml(textWithCode);
      }
      const backrefs = (refIds.get(id) ?? [])
        .map((refId, index) => {
          const title = index === 0 ? '返回正文引用处' : `返回第 ${index + 1} 处正文引用`;
          return `<a href="#fnref-${refId}" class="footnote-backref text-m3e-primary ml-1.5 hover:underline inline-block" data-footnote-backref="${refId}" title="${title}">↩</a>`;
        })
        .join('');
      return `<li id="fn-${escapedId}" class="footnote-item group flex items-start gap-1.5 py-0.5"><span class="font-bold text-m3e-on-surface-variant min-w-[20px]">${idx}.</span><div class="flex-1">${parsedText}${backrefs}</div></li>`;
    })
    .join('');

  cleaned += `\n\n<div class="obsidian-footnotes mt-12 pt-6 border-t border-m3e-outline-variant/55 text-xs text-m3e-on-surface font-sans"><h4 data-lumi-decoration="true" class="text-xs uppercase font-bold tracking-wider mb-3 text-m3e-on-surface-variant">脚注 / Footnotes</h4><ol class="list-none space-y-1">${notesHtml}</ol></div>`;

  return cleaned;
}
