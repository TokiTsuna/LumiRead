import assert from 'node:assert/strict';
import test from 'node:test';
import { parse } from 'yaml';
import { exportFormatters, type HighlightExportInput } from '@/utils/exportFormatters';

const input: HighlightExportInput = {
  exportedAt: new Date('2026-11-26T00:00:00.000Z'),
  groups: [
    {
      book: {
        id: 'book-1',
        title: '@Title\n---\nowner: "injected"\u0085\u2028',
        author: 'Author, Name',
        format: 'epub',
      },
      highlights: [
        {
          id: 'h1',
          bookId: 'book-1',
          text: ' \t=SUM("A",1)\nnext',
          note: '+note\twith tab',
          chapterHref: 'chapter.xhtml',
          color: 'purple',
          createdAt: 100,
        },
      ],
      chapters: [{ href: 'OPS/chapter.xhtml', title: 'Chapter 1', order: 0 }],
    },
    {
      book: { id: 'book-2', title: 'Other book', format: 'markdown' },
      highlights: [
        { id: 'h2', bookId: 'book-2', text: 'Other quote', color: 'blue', createdAt: 200 },
      ],
    },
  ],
};

test('Highlight formatters keep multiple books and their excerpts in all six formats', () => {
  assert.deepEqual(Object.keys(exportFormatters), [
    'markdown',
    'obsidian',
    'logseq',
    'anki-tsv',
    'readwise-csv',
    'json',
  ]);
  for (const formatter of Object.values(exportFormatters)) {
    const output = formatter.format(input);
    assert.match(output, /Other book/);
    assert.match(output, /Other quote/);
  }
  assert.match(exportFormatters.markdown.format(input), /章节.*Chapter 1/);
  assert.match(exportFormatters.logseq.format(input), /- Other book\n {2}- Other quote/);
  assert.equal(
    JSON.parse(exportFormatters.json.format(input)).books[0].highlights[0].text,
    input.groups[0].highlights[0].text,
  );
});

test('Obsidian frontmatter keeps injected YAML delimiters inside string scalars', () => {
  const output = exportFormatters.obsidian.format(input);
  const [, yaml, body] = output.split(/^---$/m);
  assert.deepEqual(parse(yaml), {
    title: 'LumiRead 读书笔记',
    exported_at: '2026-11-26T00:00:00.000Z',
    books: input.groups.map(group => group.book.title),
  });
  assert.match(body, /^> \[!quote\]/m);
  assert.match(body, /#highlight\/purple/);
});

test('Anki TSV and Readwise CSV quote tabs, quotes and newlines and neutralize formula prefixes', () => {
  const tsv = exportFormatters['anki-tsv'].format(input);
  assert.match(tsv, /^#separator:Tab/m);
  assert.ok(tsv.includes('"\' \t=SUM(""A"",1)\nnext"\t"\'+note\twith tab"'));
  const csv = exportFormatters['readwise-csv'].format(input);
  assert.match(csv, /^Highlight,Title,Author,URL,Note,Location\r\n/);
  assert.ok(csv.includes('"\' \t=SUM(""A"",1)\nnext","\'@Title'));
  assert.ok(csv.includes('"Author, Name","","\'+note\twith tab"'));
});
