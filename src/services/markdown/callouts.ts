/**
 * Obsidian Callout（> [!TYPE] 语法）HTML 后处理：基于平衡块引用扫描，
 * 支持嵌套 Callout 递归处理与 +/- 折叠语法（M5：仅锚定段首的 [!TYPE]）。
 */
import { escapeHtml } from '../../utils/htmlUtils';
import { OBSIDIAN_CALLOUT_STYLES } from './calloutStyles';

/**
 * M34：嵌套递归深度上限。畸形文档（数百层嵌套的 > [!note]）此前会让递归
 * 无限制下探直至 RangeError: Maximum call stack size exceeded，且调用点
 * 无兜底 → 整篇文档无法打开。超限后停止进一步 callout 化，按普通
 * blockquote 原样输出。
 */
export const MAX_CALLOUT_NESTING_DEPTH = 50;

export function processObsidianCallouts(html: string): string {
  return processCalloutsAtDepth(html, 0);
}

function processCalloutsAtDepth(html: string, nestingDepth: number): string {
  const openTag = '<blockquote>';
  const closeTag = '</blockquote>';
  let result = '';
  let searchFrom = 0;

  while (searchFrom < html.length) {
    const start = html.indexOf(openTag, searchFrom);
    if (start === -1) {
      result += html.slice(searchFrom);
      break;
    }
    result += html.slice(searchFrom, start);

    // Find the matching </blockquote> FIRST, counting nested blockquotes, so the
    // <p> probe below stays anchored inside this blockquote's own range.
    // M34：本变量原名 depth 会遮蔽函数参数 nestingDepth，导致深度上限失效——
    // 平衡计数与递归深度是两个概念，必须分开命名。
    let blockDepth = 1;
    let j = start + openTag.length;
    let end = -1;
    while (j < html.length) {
      const nextOpen = html.indexOf(openTag, j);
      const nextClose = html.indexOf(closeTag, j);
      if (nextClose === -1) break;
      if (nextOpen !== -1 && nextOpen < nextClose) {
        blockDepth++;
        j = nextOpen + openTag.length;
      } else {
        blockDepth--;
        j = nextClose + closeTag.length;
        if (blockDepth === 0) {
          end = j;
          break;
        }
      }
    }

    if (end === -1) {
      result += html.slice(start);
      break;
    }

    // Only treat this blockquote as a callout if its first <p> starts with [!TYPE].
    // The probe is restricted to [start, end): a blockquote without a <p> (e.g.
    // code fence / table only) must never borrow the next blockquote's paragraph.
    const pOpen = html.indexOf('<p>', start + openTag.length);
    const pClose = pOpen !== -1 && pOpen < end ? html.indexOf('</p>', pOpen) : -1;
    if (pOpen === -1 || pOpen >= end || pClose === -1 || pClose > end) {
      result += openTag;
      searchFrom = start + openTag.length;
      continue;
    }

    const firstPSource = html.slice(pOpen, pClose);
    // 锚定段首：仅当 <p> 开标签后（允许空白）紧跟 [!TYPE] 才视为 callout，
    // 段中出现的 [!XXX] 只是普通文本（M5）
    const markerMatch = firstPSource.match(
      /^<p(?:\s[^>]*)?>\s*\[!([a-zA-Z0-9_-]+)\]([+-])?(?:[ \t]+([^\r\n<]+))?/,
    );
    if (!markerMatch) {
      result += openTag;
      searchFrom = start + openTag.length;
      continue;
    }

    const contentStart = pClose + '</p>'.length;
    const contentEnd = end - closeTag.length;
    const afterMarkerInFirstP = firstPSource.slice(
      (markerMatch.index ?? 0) + markerMatch[0].length,
    );
    const content = afterMarkerInFirstP + html.slice(contentStart, contentEnd);
    // Recursively process nested callouts inside the content.
    // M34：超过深度上限后不再递归 callout 化，内容按原样输出（防栈溢出）。
    const processedContent =
      nestingDepth + 1 >= MAX_CALLOUT_NESTING_DEPTH
        ? content
        : processCalloutsAtDepth(content, nestingDepth + 1);

    const typeRaw = markerMatch[1];
    const foldSign = markerMatch[2];
    const customTitle = markerMatch[3];
    const type = typeRaw.toUpperCase();
    const style = OBSIDIAN_CALLOUT_STYLES[type] || OBSIDIAN_CALLOUT_STYLES.NOTE;
    const isFoldable = foldSign === '+' || foldSign === '-';
    const isDefaultOpen = foldSign !== '-';
    const displayTitle = customTitle?.trim() || style.title;

    if (isFoldable) {
      result += `
        <details class="obsidian-callout my-5 border-l-4 rounded-m3e-md overflow-hidden ${style.border} ${style.bg} font-sans shadow-m3e-1 transition-all" ${isDefaultOpen ? 'open' : ''}>
          <summary class="callout-header flex items-center justify-between px-4 py-2.5 cursor-pointer select-none font-bold text-xs ${style.text} hover:bg-m3e-state-hover transition-colors">
            <div class="flex items-center gap-2">
              ${style.icon}
              <span class="callout-title-text font-bold">${escapeHtml(displayTitle)}</span>
            </div>
            <span class="callout-fold-indicator text-[10px] text-m3e-on-surface-variant font-mono transition-transform duration-200">
              <svg aria-hidden="true" class="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 9l-7 7-7-7" /></svg>
            </span>
          </summary>
          <div class="callout-content px-4 pb-3.5 pt-2 text-xs leading-relaxed border-t border-m3e-outline-variant/40">
            ${processedContent}
          </div>
        </details>
      `;
    } else {
      result += `
        <div class="obsidian-callout my-5 border-l-4 rounded-m3e-md p-4 ${style.border} ${style.bg} font-sans shadow-m3e-1 transition-all">
          <div class="flex items-center gap-2 font-bold text-xs mb-1.5 ${style.text}">
            ${style.icon}
            <span class="callout-title-text font-bold">${escapeHtml(displayTitle)}</span>
          </div>
          <div class="callout-content text-xs leading-relaxed">
            ${processedContent}
          </div>
        </div>
      `;
    }

    searchFrom = end;
  }

  return result;
}
