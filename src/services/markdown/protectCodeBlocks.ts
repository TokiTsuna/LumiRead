/**
 * Shared single-pass code protection for the Markdown preprocessors
 * (highlights / wikilinks / math / footnotes — F-D06-08 / F-D06-04).
 *
 * The four preprocessors replace inline syntax (`==`, `[[`, `$`, `[^1]`) with
 * HTML/placeholders before Marked runs, so fenced and inline code must be
 * masked first. The previous implementations each duplicated one regex that
 * only understood exactly 3 backticks, which leaked syntax rewriting into
 * 4+ fence blocks and unclosed fences.
 *
 * This module:
 * - scans the document in one linear pass (no per-block full-document replace);
 * - recognises fences by line: >=3 same-character backticks/tildes, a closing
 *   fence must use the same character and be at least as long as the opener;
 * - treats an unclosed fence as code through the end of the document;
 * - pairs inline code spans by equal-length backtick runs (double/triple
 *   backticks included);
 * - returns a `restore` that backfills all placeholders with a single global
 *   regex callback, so restoring m blocks is O(n + m) instead of O(m x n).
 */
import { generateRandomPrefix } from './randomPrefix';

export interface CodeProtection {
  /** Markdown with every protected code span replaced by a unique placeholder. */
  processed: string;
  /** Original code spans in document order (delimiters included). */
  codeBlocks: readonly string[];
  /** Info strings from fence openers encountered during protection. */
  fenceLanguages: ReadonlySet<string>;
  /** Single-pass regex backfill; unknown tokens are preserved verbatim. */
  restore(text: string): string;
}

interface LineRange {
  start: number;
  contentEnd: number;
}

interface ProtectedRange {
  start: number;
  end: number;
}

interface FenceMarker {
  prefixLength: number;
  char: string;
  length: number;
  info: string;
}

/** Blockquote markers / indentation allowed before a fence. */
const FENCE_LINE_PREFIX = /^[ \t>]*/;

function parseFenceLine(line: string): FenceMarker | null {
  const prefix = FENCE_LINE_PREFIX.exec(line);
  const prefixLength = prefix ? prefix[0].length : 0;
  const rest = line.slice(prefixLength);
  const run = /^(`{3,}|~{3,})/.exec(rest);
  if (!run) return null;
  return {
    prefixLength,
    char: run[0][0],
    length: run[0].length,
    info: rest.slice(run[0].length),
  };
}

/** CommonMark: a backtick fence info string may not contain backticks. */
function isOpeningFence(marker: FenceMarker): boolean {
  return marker.char === '~' || !marker.info.includes('`');
}

function isClosingFence(marker: FenceMarker, opening: FenceMarker): boolean {
  return (
    marker.char === opening.char && marker.length >= opening.length && marker.info.trim() === ''
  );
}

function collectLines(text: string): LineRange[] {
  const lines: LineRange[] = [];
  let start = 0;
  while (start <= text.length) {
    const newlineIndex = text.indexOf('\n', start);
    if (newlineIndex === -1) {
      lines.push({ start, contentEnd: text.length });
      break;
    }
    const contentEnd =
      newlineIndex > start && text.charCodeAt(newlineIndex - 1) === 13
        ? newlineIndex - 1
        : newlineIndex;
    lines.push({ start, contentEnd });
    start = newlineIndex + 1;
  }
  return lines;
}

/**
 * Pairs backtick runs inside a single line: an opening run is protected up to
 * the next run of the exact same length (``a ` b`` protects the inner backtick).
 */
function collectInlineCodeRanges(line: string, lineStart: number): ProtectedRange[] {
  const runs: { start: number; length: number }[] = [];
  for (let i = 0; i < line.length; i++) {
    if (line[i] !== '`') continue;
    let end = i + 1;
    while (end < line.length && line[end] === '`') end++;
    runs.push({ start: lineStart + i, length: end - i });
    i = end - 1;
  }

  const ranges: ProtectedRange[] = [];
  const used: boolean[] = new Array(runs.length).fill(false);
  for (let i = 0; i < runs.length; i++) {
    if (used[i]) continue;
    for (let j = i + 1; j < runs.length; j++) {
      if (!used[j] && runs[j].length === runs[i].length) {
        ranges.push({ start: runs[i].start, end: runs[j].start + runs[j].length });
        used[i] = true;
        used[j] = true;
        break;
      }
    }
  }
  return ranges;
}

function collectProtectedRanges(markdown: string, fenceLanguages: Set<string>): ProtectedRange[] {
  const ranges: ProtectedRange[] = [];
  const lines = collectLines(markdown);

  let lineIndex = 0;
  while (lineIndex < lines.length) {
    const line = lines[lineIndex];
    const content = markdown.slice(line.start, line.contentEnd);
    const opening = parseFenceLine(content);

    if (opening && isOpeningFence(opening)) {
      const language = opening.info.trim().split(/\s+/, 1)[0];
      if (language) fenceLanguages.add(language);
      const blockStart = line.start + opening.prefixLength;
      let blockEnd = markdown.length;
      let closeLineIndex = lineIndex + 1;
      for (; closeLineIndex < lines.length; closeLineIndex++) {
        const closeLine = lines[closeLineIndex];
        const closeContent = markdown.slice(closeLine.start, closeLine.contentEnd);
        const closing = parseFenceLine(closeContent);
        if (closing && isClosingFence(closing, opening)) {
          blockEnd = closeLine.start + closing.prefixLength + closing.length;
          break;
        }
      }
      ranges.push({ start: blockStart, end: blockEnd });
      if (closeLineIndex >= lines.length) {
        // Unclosed fence: everything through EOF is code.
        break;
      }
      lineIndex = closeLineIndex + 1;
      continue;
    }

    for (const range of collectInlineCodeRanges(content, line.start)) {
      ranges.push(range);
    }
    lineIndex++;
  }

  return ranges;
}

/**
 * Masks fenced code blocks and inline code with unique placeholders.
 *
 * @param markdown raw Markdown document
 * @param tokenNamespace unique namespace for this preprocessor, e.g. `HL_CODE`
 *   (the full token shape stays `%%LUMI_<namespace>_<random>_<index>%%`)
 */
export function protectCodeBlocks(markdown: string, tokenNamespace: string): CodeProtection {
  const randPrefix = generateRandomPrefix();
  const tokenPrefix = `%%LUMI_${tokenNamespace}_${randPrefix}_`;
  const codeBlocks: string[] = [];
  const fenceLanguages = new Set<string>();
  const ranges = collectProtectedRanges(markdown, fenceLanguages);

  let processed = '';
  let cursor = 0;
  for (const range of ranges) {
    if (range.start < cursor) continue;
    processed += markdown.slice(cursor, range.start);
    processed += `${tokenPrefix}${codeBlocks.length}%%`;
    codeBlocks.push(markdown.slice(range.start, range.end));
    cursor = range.end;
  }
  processed += markdown.slice(cursor);

  const placeholderRegex = new RegExp(`${tokenPrefix}(\\d+)%%`, 'g');
  const restore = (text: string): string =>
    text.replace(placeholderRegex, (token, index: string) => codeBlocks[Number(index)] ?? token);

  return { processed, codeBlocks, fenceLanguages, restore };
}
