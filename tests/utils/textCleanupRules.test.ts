import test from 'node:test';
import assert from 'node:assert/strict';
import { applyTextRules } from '@/utils/textCleanupRules';
import { renderPlainText } from '@/services/engine/renderPlainText';
import { renderMarkdown } from '@/services/engine/renderMarkdown';

test('字面量清洗保留正则元字符和替换串，跳过禁用项', () => {
  assert.equal(
    applyTextRules('a.*.*', [
      { find: '.*', replace: '$&', enabled: true },
      { find: 'a', replace: '', enabled: false },
    ]),
    'a$&$&',
  );
});
test('Markdown 与 TXT 将替换内容作为文本，Markdown 保留代码与公式', async () => {
  const rules = [{ find: 'abc', replace: '<em>x</em>', enabled: true }];
  assert.match(renderPlainText('abc', { textReplaceRules: rules }).html, /&lt;em&gt;/);
  const result = await renderMarkdown('abc `abc` $abc$\n\n```\nabc\n```', undefined, rules);
  const html = result.rawHtmlChunks.join('');
  assert.equal(html.split('&lt;em&gt;').length, 2);
  assert.match(html, /<code>abc<\/code>/);
});

test('Markdown 标题同步应用文本清洗规则到目录 TOC 并保护标题内公式', async () => {
  const rules = [{ find: '旧前缀', replace: '新标题', enabled: true }];
  const result = await renderMarkdown('# 旧前缀 $x+y$\n\n旧前缀正文', undefined, rules);
  assert.equal(result.toc[0]?.title, '新标题 x+y');
  const html = result.rawHtmlChunks.join('');
  assert.match(html, /新标题/);
  assert.match(html, /新标题正文/);
});
