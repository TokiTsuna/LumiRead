import { BookMetadata, Highlight } from '../types/reader';
import { sanitizeFilename } from './htmlUtils';

export function exportHighlightsToMarkdown(book: BookMetadata, highlights: Highlight[]): boolean {
  if (!book || highlights.length === 0) return false;

  let mdText = `# 《${book.title}》 读书笔记与划词摘录\n\n`;
  mdText += `- **作者**：${book.author || '未知'}\n`;
  mdText += `- **格式**：${book.format.toUpperCase()}\n`;
  mdText += `- **导出时间**：${new Date().toLocaleString()}\n`;
  mdText += `- **高亮总数**：${highlights.length} 条\n\n---\n\n`;

  highlights.forEach((h, idx) => {
    mdText += `### 摘录 ${idx + 1} [${h.color.toUpperCase()}]\n\n`;
    const quotedText = (h.text || '')
      .split(/\r?\n/)
      .map(line => `> ${line}`)
      .join('\n');
    mdText += `${quotedText}\n\n`;
    if (h.note) {
      const formattedNote = h.note
        .split(/\r?\n/)
        .map(line => `> ✍️ ${line}`)
        .join('\n');
      mdText += `**批注**：\n${formattedNote}\n\n`;
    }
    mdText += `*标记时间：${new Date(h.createdAt).toLocaleString()}*\n\n---\n\n`;
  });

  const blob = new Blob([mdText], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.style.display = 'none';
  a.href = url;
  const safeTitle = sanitizeFilename(book.title);
  a.download = `${safeTitle}_读书笔记.md`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => {
    try {
      URL.revokeObjectURL(url);
    } catch {
      // Ignore
    }
  }, 120000);
  return true;
}
