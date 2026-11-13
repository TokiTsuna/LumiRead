import type { MarkdownParseResult } from '@/services/markdownParser';
import type { TocItem } from '@/types/reader';
import { escapeHtml } from '@/utils/htmlUtils';
import { buildMatchCorpus } from '@/utils/documentStream';
import { sanitizeSafe } from '@/utils/sanitizeFactory';
import { MARKDOWN_DOMPURIFY_CONFIG } from '@/utils/sanitizeConfig';

interface PlainTextParseOptions {
  heuristicUnwrap?: boolean;
  cjkCornerQuotes?: boolean;
}

const VOLUME_HEADING =
  /^(?:第[零一二三四五六七八九十百千万0-9〇两]+[卷部集篇]|(?:卷|Part|Book|Volume)\s*[零一二三四五六七八九十百千万0-9]+)(?:[\s：:、._-].*)?$/i;
const CHAPTER_HEADING =
  /^(?:第[零一二三四五六七八九十百千万0-9〇两]+[章节回折]|(?:Chapter|Section)\s*\d+|楔子|序章|序言|引子|前言|尾声|番外|后记|终章)(?:[\s：:、._-].*)?$/i;

function headingLevel(line: string): 1 | 2 | null {
  if (line.length > 60 || /[。！.!]$/.test(line)) return null;
  if (VOLUME_HEADING.test(line)) return 1;
  return CHAPTER_HEADING.test(line) ? 2 : null;
}

function appendHeading(
  toc: TocItem[],
  stack: TocItem[],
  title: string,
  level: 1 | 2,
  id: string,
): void {
  const item: TocItem = { id, title, level, targetId: id, children: [] };
  while (stack.length > 0 && stack[stack.length - 1].level >= level) {
    stack.pop();
  }
  const parent = stack[stack.length - 1];
  if (parent) {
    parent.children?.push(item);
  } else {
    toc.push(item);
  }
  stack.push(item);
}

function shouldUnwrap(previousLine: string, line: string): boolean {
  return (
    previousLine.length >= 22 &&
    !/[。！？…；：”’」』）).!?]$/.test(previousLine) &&
    !/^(?:[ \t]*　| {2,})/.test(line)
  );
}

function replacePairedQuotes(
  text: string,
  opening: string,
  closing: string,
  cornerOpening: string,
  cornerClosing: string,
): string {
  const characters = text.split('');
  const openings: number[] = [];
  for (let index = 0; index < text.length; index++) {
    if (text[index] === opening) {
      openings.push(index);
    } else if (text[index] === closing) {
      const start = openings.pop();
      if (start !== undefined) {
        characters[start] = cornerOpening;
        characters[index] = cornerClosing;
      }
    }
  }
  return characters.join('');
}

/**
 * TXT 保留 Markdown 语法的字面文本，提取卷章标题，输出 MarkdownParseResult，
 * 直接接入 MarkdownViewer 的目录、搜索、TTS 与进度管线。
 */
export function parsePlainText(
  rawText: string,
  options?: PlainTextParseOptions,
): MarkdownParseResult {
  let normalized = rawText.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  if (options?.cjkCornerQuotes === true) {
    // 仅替换已配对的 UTF-16 字符，保留落单引号和后续搜索偏移。
    normalized = replacePairedQuotes(normalized, '“', '”', '「', '」');
    normalized = replacePairedQuotes(normalized, '‘', '’', '『', '』');
  }
  const blocks: string[] = [];
  const toc: TocItem[] = [];
  const headingStack: TocItem[] = [];
  let headingCount = 0;
  let paragraph: string[] = [];
  let previousLine = '';
  const flushParagraph = () => {
    if (paragraph.length === 0) return;
    blocks.push(`<p>${escapeHtml(paragraph.join(''))}</p>`);
    paragraph = [];
    previousLine = '';
  };

  for (const line of normalized.split('\n')) {
    const title = line.trim();
    const level = headingLevel(title);
    if (!title) {
      flushParagraph();
    } else if (level !== null) {
      flushParagraph();
      const id = `txt-heading-${headingCount++}`;
      appendHeading(toc, headingStack, title, level, id);
      blocks.push(
        `<h${level} id="${id}" class="reader-heading scroll-mt-20" data-heading-level="${level}" data-heading-id="${id}">${escapeHtml(title)}</h${level}>`,
      );
    } else {
      if (paragraph.length > 0) {
        const unwrap = options?.heuristicUnwrap !== false && shouldUnwrap(previousLine, line);
        if (!unwrap) flushParagraph();
      }
      if (paragraph.length > 0) {
        // 英文单词之间保留一个空格，中文断行直接相接。
        if (/[a-zA-Z0-9]$/.test(previousLine) && /^[a-zA-Z0-9]/.test(title)) {
          paragraph.push(' ');
        }
        paragraph.push(title);
      } else {
        // 段首缩进是明确的段落边界，应保留在渲染文本中。
        paragraph.push(line.trimEnd());
      }
      // 使用上一条物理行，而非合并后的段落长度，连续定宽行才能全部拼接。
      previousLine = title;
    }
  }
  flushParagraph();
  const html = sanitizeSafe(blocks.join('\n'), MARKDOWN_DOMPURIFY_CONFIG);
  // C-16：从净化后的标题与段落生成语料，与搜索高亮注入共享块边界和实体偏移。
  const searchText = buildMatchCorpus(html, 'markdown');
  const plainText = searchText.replace(/\s+/g, ' ').trim();

  // 字数统计口径与 parseMarkdown 一致：CJK 按字符计，其余按词计。
  const cjkCount = (plainText.match(/[\u4e00-\u9fa5]/g) || []).length;
  const englishWords = (plainText.replace(/[\u4e00-\u9fa5]/g, ' ').match(/[a-zA-Z0-9_-]+/g) || [])
    .length;
  const wordCount = cjkCount + englishWords;

  return {
    html,
    toc,
    wordCount,
    readingTimeMinutes: Math.max(1, Math.ceil(wordCount / 300)),
    plainText,
    searchText,
    frontmatter: null,
  };
}
