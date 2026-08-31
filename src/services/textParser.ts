import { MarkdownParseResult } from './markdownParser';
import { escapeHtml } from '../utils/htmlUtils';

/**
 * 纯文本（.txt）解析管线（第五轮审计第 7 项）。
 *
 * 此前 .txt 与 .md 共用 parseMarkdown，TXT 中的 `_下划线_`、`#`、`==高亮==`
 * 等 ASCII 序列会被误渲染为 Markdown 语法。纯文本管线只做 HTML 转义 + 段落化，
 * 返回与 MarkdownParseResult 相同形状的结果，因此 MarkdownViewer、搜索、
 * 高亮注入、TTS 与进度管线无需感知格式差异：
 * - toc 为空（纯文本无标题层级）；
 * - frontmatter 为 null（不剥离任何区块）；
 * - searchText 与 plainText 相同（无保护块，不存在跨块边界）。
 */
export function parsePlainText(rawText: string): MarkdownParseResult {
  const normalized = rawText.replace(/\r\n/g, '\n').replace(/\r/g, '\n');

  const paragraphs = normalized
    .split(/\n{2,}/)
    .map(p => p.trim())
    .filter(p => p.length > 0);
  const html = paragraphs.map(p => `<p>${escapeHtml(p).replace(/\n/g, '<br>')}</p>`).join('\n');

  const plainText = normalized.replace(/\s+/g, ' ').trim();

  // 字数统计口径与 parseMarkdown 一致：CJK 按字符计，其余按词计。
  const cjkCount = (plainText.match(/[\u4e00-\u9fa5]/g) || []).length;
  const englishWords = (plainText.replace(/[\u4e00-\u9fa5]/g, ' ').match(/[a-zA-Z0-9_-]+/g) || [])
    .length;
  const wordCount = cjkCount + englishWords;

  return {
    html,
    toc: [],
    wordCount,
    readingTimeMinutes: Math.max(1, Math.ceil(wordCount / 300)),
    plainText,
    searchText: plainText,
    frontmatter: null,
  };
}
