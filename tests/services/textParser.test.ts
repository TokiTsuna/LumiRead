import test from 'node:test';
import assert from 'node:assert/strict';

test('98. [第五轮] parsePlainText 转义 HTML 特殊字符并按空行段落化', async () => {
  const { parsePlainText } = await import('../../src/services/textParser.ts');

  const raw = '第一章\r\n\r\n价格 <b>5元</b> & "折扣" ==高亮== _下划线_ #井号\n第二段落\n换行保留';
  const result = parsePlainText(raw);

  // Markdown 语法与 HTML 标签一律按字面文本转义，不触发渲染
  assert.ok(
    result.html.includes('&lt;b&gt;5元&lt;/b&gt;'),
    'HTML tags must be escaped, not rendered',
  );
  assert.ok(result.html.includes('==高亮=='), 'Obsidian highlight syntax stays literal');
  assert.ok(result.html.includes('_下划线_'), 'underscore emphasis stays literal');
  assert.ok(result.html.includes('#井号'), 'heading syntax stays literal');
  assert.ok(!result.html.includes('<h1>'), 'no heading element may be produced');

  // 段落化：空行分段，段内 \n 转为 <br>
  assert.equal(result.html.match(/<p>/g)?.length, 2, 'blank line separates paragraphs');
  assert.ok(result.html.includes('<br>'), 'single newline becomes <br>');

  // 元数据与 Markdown 管线同构
  assert.equal(result.toc.length, 0, 'plain text has no TOC');
  assert.equal(result.frontmatter, null, 'plain text has no frontmatter');
  assert.ok(result.wordCount > 0, 'word count is computed');
  assert.ok(result.readingTimeMinutes >= 1, 'reading time is at least 1 minute');
  assert.equal(result.searchText, result.plainText, 'search text mirrors plain text');
});

test('99. [第五轮] parsePlainText 空文本与空白文本返回空结果', async () => {
  const { parsePlainText } = await import('../../src/services/textParser.ts');

  const empty = parsePlainText('');
  assert.equal(empty.html, '');
  assert.equal(empty.plainText, '');
  assert.equal(empty.wordCount, 0);
  assert.ok(empty.readingTimeMinutes >= 1, 'reading time floors at 1 minute');

  const blank = parsePlainText('  \n\n  \t ');
  assert.equal(blank.html, '');
  assert.equal(blank.plainText, '');
});
