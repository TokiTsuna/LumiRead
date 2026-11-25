import type { BookMetadata, EpubChapter, Highlight } from '@/types/reader';
import { matchEpubHref } from '@/utils/epubPaths';

export interface HighlightExportGroup {
  book: Pick<BookMetadata, 'id' | 'title' | 'author' | 'format'>;
  highlights: readonly Highlight[];
  chapters?: readonly Pick<EpubChapter, 'href' | 'title' | 'order'>[];
}

export interface HighlightExportInput {
  groups: readonly HighlightExportGroup[];
  exportedAt: Date;
}

// Persisted colors are a closed union, but legacy/dirty data can carry anything;
// anything outside the whitelist must not become a heading suffix.
const HIGHLIGHT_COLORS = new Set<Highlight['color']>(['yellow', 'green', 'blue', 'pink', 'purple']);

/**
 * Escape free-form metadata (book title/author) so it cannot inject Markdown
 * structure into the exported note. Multi-line EPUB metadata stays on one line.
 */
export function escapeMarkdownText(text: string): string {
  if (!text) return '';
  return text
    .replace(/\s*[\r\n\u2028\u2029]+\s*/g, ' ')
    .replace(/&/g, '&amp;')
    .replace(/[\\\x60*_[\]{}()<>#+\-.!|~=]/g, '\\$&');
}

function quoteMarkdownText(text: string, prefix = ''): string {
  return text
    .split(/\r\n?|\n|\u2028|\u2029/)
    .map(line => `> ${prefix}${escapeMarkdownText(line)}`)
    .join('\n');
}

function orderedHighlights({ chapters = [], highlights }: HighlightExportGroup) {
  const orderedChapters = [...chapters].sort((a, b) => a.order - b.order);
  return highlights
    .map(highlight => {
      const offset = highlight.range?.startOffset;
      const chapterIndex = orderedChapters.findIndex(chapter =>
        matchEpubHref(chapter.href, highlight.chapterHref),
      );
      return {
        highlight,
        chapter: orderedChapters[chapterIndex],
        chapterIndex: chapterIndex < 0 ? Infinity : chapterIndex,
        offset: offset !== undefined && Number.isFinite(offset) ? offset : Infinity,
        createdAt: Number.isFinite(highlight.createdAt) ? highlight.createdAt : Infinity,
      };
    })
    .sort(
      (a, b) => a.chapterIndex - b.chapterIndex || a.offset - b.offset || a.createdAt - b.createdAt,
    );
}

function formatMarkdown(group: HighlightExportGroup, exportedAt: Date): string {
  const { book, highlights } = group;
  let mdText = `# 《${escapeMarkdownText(book.title)}》 读书笔记与划词摘录\n\n`;
  mdText += `- **作者**：${book.author ? escapeMarkdownText(book.author) : '未知'}\n`;
  mdText += `- **格式**：${book.format.toUpperCase()}\n`;
  mdText += `- **导出时间**：${exportedAt.toLocaleString()}\n`;
  mdText += `- **高亮总数**：${highlights.length} 条\n\n---\n\n`;

  orderedHighlights(group).forEach(({ highlight: h, chapter }, idx) => {
    const color = HIGHLIGHT_COLORS.has(h.color) ? h.color.toUpperCase() : 'YELLOW';
    mdText += `### 摘录 ${idx + 1} [${color}]\n\n`;
    const chapterTitle = chapter?.title || h.chapterHref;
    if (chapterTitle) mdText += `**章节**：${escapeMarkdownText(chapterTitle)}\n\n`;
    const quotedText = quoteMarkdownText(h.text || '');
    mdText += `${quotedText}\n\n`;
    if (h.note) {
      const formattedNote = quoteMarkdownText(h.note, '✍️ ');
      mdText += `**批注**：\n${formattedNote}\n\n`;
    }
    const markedAt = new Date(h.createdAt);
    const markedAtText = Number.isFinite(markedAt.getTime()) ? markedAt.toLocaleString() : '未知';
    mdText += `*标记时间：${markedAtText}*\n\n---\n\n`;
  });

  return mdText;
}

function yamlScalar(value: string): string {
  return JSON.stringify(value).replace(
    /[\u007f-\u009f\u2028\u2029]/g,
    character => '\\u' + character.charCodeAt(0).toString(16).padStart(4, '0'),
  );
}

function formatObsidian({ groups, exportedAt }: HighlightExportInput): string {
  const titles = groups.map(group => '  - ' + yamlScalar(group.book.title));
  const header = [
    '---',
    'title: ' + yamlScalar(groups.length === 1 ? groups[0].book.title : 'LumiRead 读书笔记'),
    'exported_at: ' + yamlScalar(exportedAt.toISOString()),
    ...(titles.length ? ['books:', ...titles] : ['books: []']),
    '---',
    '',
  ];
  const sections = groups.map(group => {
    const quotes = orderedHighlights(group).map(({ highlight, chapter }) => {
      const color = HIGHLIGHT_COLORS.has(highlight.color) ? highlight.color : 'yellow';
      const location = chapter?.title || highlight.chapterHref;
      return [
        '> [!quote]',
        quoteMarkdownText(highlight.text),
        ...(highlight.note ? ['>', quoteMarkdownText(highlight.note, '✍️ ')] : []),
        '',
        [location && escapeMarkdownText(location), '#highlight/' + color]
          .filter(Boolean)
          .join(' · '),
      ].join('\n');
    });
    const author = group.book.author ? escapeMarkdownText(group.book.author) : '';
    return ['## ' + escapeMarkdownText(group.book.title), author, ...quotes]
      .filter(Boolean)
      .join('\n\n');
  });
  return [...header, sections.join('\n\n')].join('\n');
}

function formatLogseq({ groups }: HighlightExportInput): string {
  return groups
    .flatMap(group => [
      '- ' + escapeMarkdownText(group.book.title),
      ...orderedHighlights(group).flatMap(({ highlight, chapter }) => [
        '  - ' + escapeMarkdownText(highlight.text),
        ...(highlight.note ? ['    - 批注：' + escapeMarkdownText(highlight.note)] : []),
        ...(chapter?.title || highlight.chapterHref
          ? ['    - 章节：' + escapeMarkdownText(chapter?.title || highlight.chapterHref || '')]
          : []),
      ]),
    ])
    .join('\n');
}

function quoteDelimitedField(value: string): string {
  const neutralized = /^[\s\p{Cc}]*[=+@-]/u.test(value) ? "'" + value : value;
  return '"' + neutralized.replace(/"/g, '""') + '"';
}

function formatDelimited(
  { groups }: HighlightExportInput,
  delimiter: ',' | '\t',
  header: string,
  fields: (group: HighlightExportGroup, highlight: Highlight, index: number) => string[],
): string {
  const rows = groups.flatMap(group =>
    orderedHighlights(group).map(({ highlight }, index) =>
      fields(group, highlight, index).map(quoteDelimitedField).join(delimiter),
    ),
  );
  return [header, ...rows].join('\r\n') + '\r\n';
}

function formatJson({ groups, exportedAt }: HighlightExportInput): string {
  return JSON.stringify(
    {
      schemaVersion: 1,
      exportedAt: exportedAt.toISOString(),
      books: groups.map(group => {
        const { id, title, author, format } = group.book;
        return {
          id,
          title,
          author,
          format,
          highlights: orderedHighlights(group).map(({ highlight, chapter }) => ({
            ...highlight,
            chapterTitle: chapter?.title,
          })),
        };
      }),
    },
    null,
    2,
  );
}

interface HighlightFormatter {
  label: string;
  extension: string;
  mimeType: string;
  format: (input: HighlightExportInput) => string;
}

const MARKDOWN_MIME = 'text/markdown;charset=utf-8';

export const exportFormatters = {
  markdown: {
    label: 'Markdown',
    extension: 'md',
    mimeType: MARKDOWN_MIME,
    format: ({ groups, exportedAt }) =>
      groups.map(group => formatMarkdown(group, exportedAt)).join('\n'),
  },
  obsidian: { label: 'Obsidian', extension: 'md', mimeType: MARKDOWN_MIME, format: formatObsidian },
  logseq: { label: 'Logseq', extension: 'md', mimeType: MARKDOWN_MIME, format: formatLogseq },
  'anki-tsv': {
    label: 'Anki (TSV)',
    extension: 'tsv',
    mimeType: 'text/tab-separated-values;charset=utf-8',
    format: input =>
      formatDelimited(
        input,
        '\t',
        '#separator:Tab\r\n#html:false\r\n#columns:Front\tBack\tSource',
        ({ book }, h) => [h.text, h.note || book.title, book.title],
      ),
  },
  'readwise-csv': {
    label: 'Readwise (CSV)',
    extension: 'csv',
    mimeType: 'text/csv;charset=utf-8',
    format: input =>
      formatDelimited(
        input,
        ',',
        'Highlight,Title,Author,URL,Note,Location',
        ({ book }, h, index) => [
          h.text,
          book.title,
          book.author ?? '',
          '',
          h.note ?? '',
          String(index + 1),
        ],
      ),
  },
  json: {
    label: 'JSON',
    extension: 'json',
    mimeType: 'application/json;charset=utf-8',
    format: formatJson,
  },
} satisfies Record<string, HighlightFormatter>;

export type HighlightExportFormat = keyof typeof exportFormatters;
