import test from 'node:test';
import assert from 'node:assert/strict';
import {
  findBestWikiTargetBook,
  normalizeHeadingSlug,
  normalizeWikiDocName,
} from '../../src/utils/wikiLinks';
import type { BookMetadata } from '../../src/types/reader';

function makeBook(id: string, title: string, sourcePath?: string): BookMetadata {
  return {
    id,
    title,
    sourcePath,
    format: 'markdown',
    fileSize: 1,
    addedAt: 1,
    lastReadAt: 1,
    readingProgress: 0,
  };
}

test('normalizeHeadingSlug 统一大小写与空白，保留中文和标点', () => {
  assert.equal(normalizeHeadingSlug('  Chapter\t 2\n Summary  '), 'chapter-2-summary');
  assert.equal(normalizeHeadingSlug(' 第三章\u3000 总结 '), '第三章-总结');
  assert.equal(normalizeHeadingSlug(' A & "B" '), 'a-&-"b"');
  assert.equal(normalizeHeadingSlug(' \t\n '), '');
});

test('WikiLink 文档名忽略路径、扩展名和大小写', () => {
  assert.equal(normalizeWikiDocName(' C:\\Notes\\MyNote.MD '), 'mynote');
  assert.equal(normalizeWikiDocName('notes/MyNote.markdown'), 'mynote');
  assert.equal(normalizeWikiDocName('NODE.js'), 'node.js');
});

test('WikiLink 书名按完整标题、文件名、词边界、唯一包含的顺序匹配', () => {
  const fuzzy = makeBook('fuzzy', 'Good Morning');
  const boundary = makeBook('boundary', 'Learning Go: Basics');
  const filename = makeBook('filename', 'Go.md');
  const exact = makeBook('exact', 'GO');
  assert.equal(findBestWikiTargetBook([fuzzy, boundary, filename, exact], ' go '), exact);
  assert.equal(findBestWikiTargetBook([fuzzy, boundary, filename], 'Go'), filename);
  assert.equal(findBestWikiTargetBook([fuzzy, boundary], 'Go'), boundary);
  assert.equal(findBestWikiTargetBook([fuzzy], 'Go'), fuzzy);
  assert.equal(findBestWikiTargetBook([fuzzy, makeBook('another', 'Good Night')], 'Go'), undefined);
  assert.equal(findBestWikiTargetBook([fuzzy], 'missing'), undefined);
  assert.equal(findBestWikiTargetBook([fuzzy], '   '), undefined);
});

test('WikiLink 文件名可从 sourcePath 解析，含正则标点的边界匹配保持字面含义', () => {
  const source = makeBook('source', '自定义标题', 'C:\\Notes\\Doc.MD');
  assert.equal(
    findBestWikiTargetBook([makeBook('prefix', 'Doc Guide'), source], 'notes/doc.md'),
    source,
  );
  const literal = makeBook('literal', 'Using C++: Examples');
  assert.equal(findBestWikiTargetBook([makeBook('other', 'XC++Y'), literal], 'C++'), literal);
});
