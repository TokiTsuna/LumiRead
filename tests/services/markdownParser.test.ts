import test from 'node:test';
import assert from 'node:assert/strict';

test('7. Obsidian Markdown 解析与扩展能力 (Frontmatter, Highlights, WikiLinks, Callouts, Footnotes)', async () => {
  const { parseMarkdown, extractFrontmatter } =
    await import('../../src/services/markdownParser.ts');

  const testDoc = `---
title: 测试 Obsidian 笔记
tags: [Obsidian, 阅读器, 技术]
author: LumiRead
rating: 5
---

# 第一章 概览

这里是一段含有 ==高亮内容== 的句子。
还有 [[#第二章 深入|点击跳转第二章]] 和 [[外部书籍#导论|查看外部书籍导论]]。

> [!TIP]+ 可折叠技巧
> 这是展开的提示内容。

> [!FAQ]- 常见问题解答
> 这是默认折叠的问题解答。

- [x] 已完成的任务项
- [ ] 待处理的任务项

这是一个尾注引用[^1]。

[^1]: 这是第一条尾注的详细说明。
`;

  const { content, frontmatter } = extractFrontmatter(testDoc);
  assert.notEqual(frontmatter, null);
  assert.equal(frontmatter?.title, '测试 Obsidian 笔记');
  assert.deepEqual(frontmatter?.tags, ['Obsidian', '阅读器', '技术']);
  assert.equal(frontmatter?.author, 'LumiRead');
  assert.equal(frontmatter?.rating, 5);

  const result = parseMarkdown(testDoc);
  assert.notEqual(result.frontmatter, null);
  assert.equal(result.frontmatter?.title, '测试 Obsidian 笔记');

  // Check Obsidian Highlights
  assert.equal(result.html.includes('<mark class="obsidian-highlight'), true);
  assert.equal(result.html.includes('高亮内容'), true);

  // Check WikiLinks
  assert.equal(result.html.includes('class="obsidian-wikilink'), true);
  assert.equal(
    result.html.includes(
      'data-wikilink-heading="%E7%AC%AC%E4%BA%8C%E7%AB%A0%20%E6%B7%B1%E5%85%A5"',
    ),
    true,
  );
  assert.equal(
    result.html.includes('data-wikilink-doc="%E5%A4%96%E9%83%A8%E4%B9%A6%E7%B1%8D"'),
    true,
  );

  // Check Callouts
  assert.equal(result.html.includes('<details class="obsidian-callout'), true);
  assert.equal(result.html.includes('可折叠技巧'), true);
  assert.equal(result.html.includes('常见问题解答'), true);

  // Check Task Lists
  assert.equal(result.html.includes('task-list-checkbox'), true);
  assert.equal(result.html.includes('checked'), true);

  // Check Footnotes
  assert.equal(result.html.includes('footnote-ref'), true);
  assert.equal(result.html.includes('footnote-backref'), true);
  assert.equal(result.html.includes('第一条尾注的详细说明'), true);

  // Check Section Folding button on Heading
  assert.equal(result.html.includes('heading-fold-btn'), true);
  assert.equal(result.html.includes('data-heading-level="1"'), true);
});

test('11. Markdown 行内公式非跨段落与 Mermaid 扩展 (Inline Math & Mermaid Containers)', async () => {
  const { parseMarkdown } = await import('../../src/services/markdownParser.ts');

  // Inline math should render on single line
  const mathDoc = '这里是 $E=mc^2$ 公式。\n\n这里是普通文本 $100 每件。\n\n下个段落 $200 每件。';
  const parsed = parseMarkdown(mathDoc);
  assert.equal(parsed.html.includes('katex-inline-wrapper'), true);

  // Mermaid diagram with options
  const mermaidDoc = '```mermaid init={"theme":"dark"}\ngraph TD;\nA-->B;\n```';
  const parsedMermaid = parseMarkdown(mermaidDoc);
  assert.equal(parsedMermaid.html.includes('lumi-mermaid-container'), true);
  // plainText must not contain Mermaid diagram placeholder text
  assert.equal(parsedMermaid.plainText.includes('MERMAID DIAGRAM'), false);
  assert.equal(parsedMermaid.plainText.includes('RENDERING DIAGRAM'), false);
});

test('15. Markdown plainText 剥离排除 KATEX 保护块以保证搜索与 DOM 流一致 (M6)', async () => {
  const { parseMarkdown } = await import('../../src/services/markdownParser.ts');

  const docWithMath = `
# 标题
前文说明。
$$
\int_0^1 f(x) dx = C
$$
后文总结与公式 $E=mc^2$ 解析。
  `;

  const parsed = parseMarkdown(docWithMath);
  // plainText must not contain raw MathML or KaTeX rendering markers
  assert.equal(parsed.plainText.includes('katex-display-wrapper'), false);
  assert.equal(parsed.plainText.includes('<!--LUMI_KATEX_START-->'), false);
  assert.equal(parsed.plainText.includes('前文说明'), true);
  assert.equal(parsed.plainText.includes('后文总结'), true);
});

test('23. Markdown 脚注解析代码块与行内代码保护 (processFootnotes code block protection)', async () => {
  const { parseMarkdown } = await import('../../src/services/markdownParser.ts');

  const docWithCodeFootnotes = `
# 代码块测试

这是一个正常脚注引用[^1]。

\`\`\`python
# 这里是代码块，内部语法不应被解析为脚注
def test():
    regex = r"[\^1]: something"
    val = arr[^2]
\`\`\`

~~~javascript
// 波浪线代码块
const ref = "[^3]";
~~~

行内代码包含 \`[^4]\` 或 \`[^4]: fake def\` 也必须保护。

[^1]: 正确的外部正文脚注定义。
`;

  const parsed = parseMarkdown(docWithCodeFootnotes);

  // 1. Footnote 1 should be parsed
  assert.equal(parsed.html.includes('data-footnote-ref="1"'), true);
  assert.equal(parsed.html.includes('正确的外部正文脚注定义'), true);

  // 2. Code blocks must retain their raw text and NOT produce fake footnote references
  assert.equal(parsed.html.includes('data-footnote-ref="2"'), false);
  assert.equal(parsed.html.includes('data-footnote-ref="3"'), false);
  assert.equal(parsed.html.includes('data-footnote-ref="4"'), false);
  assert.equal(parsed.html.includes('arr[^'), true);
  assert.equal(parsed.html.includes('[^3]'), true);
  assert.equal(parsed.html.includes('[^4]'), true);
});

test('30. 嵌套列表、松散任务列表与普通任务列表解析 (marked v15 listitem block token crash fix & no disabled regression)', async () => {
  const { parseMarkdown } = await import('../../src/services/markdownParser.ts');

  // Case 1: Nested list in task item
  const nestedTaskMd = '- [ ] 父任务\n  - 子步骤';
  assert.doesNotThrow(() => {
    const res = parseMarkdown(nestedTaskMd);
    assert.ok(res.html.includes('task-list-item'));
    assert.ok(!res.html.includes('disabled'), 'checkbox should not be disabled');
    assert.ok(res.html.includes('父任务'));
    assert.ok(res.html.includes('子步骤'));
  });

  // Case 2: Loose list separated by blank line
  const looseTaskMd = '- [ ] a\n\n- [ ] b';
  assert.doesNotThrow(() => {
    const res = parseMarkdown(looseTaskMd);
    assert.ok(res.html.includes('task-list-item'));
    assert.ok(!res.html.includes('disabled'), 'checkbox should not be disabled');
    assert.ok(res.html.includes('a'));
    assert.ok(res.html.includes('b'));
  });

  // Case 3: Regular task item
  const normalTaskMd = '- [ ] 普通';
  assert.doesNotThrow(() => {
    const res = parseMarkdown(normalTaskMd);
    assert.ok(res.html.includes('task-list-item'));
    assert.ok(!res.html.includes('disabled'), 'checkbox should not be disabled');
    assert.ok(res.html.includes('普通'));
  });

  // Case 4: Checked task item with line-through
  const checkedTaskMd = '- [x] 已完成';
  assert.doesNotThrow(() => {
    const res = parseMarkdown(checkedTaskMd);
    assert.ok(res.html.includes('task-list-item'));
    assert.ok(!res.html.includes('disabled'), 'checkbox should not be disabled');
    assert.ok(res.html.includes('checked'));
    assert.ok(res.html.includes('line-through opacity-60'));
    assert.ok(res.html.includes('已完成'));
  });
});

test('31. 代码块单次高亮与 Mermaid 原始文本保留 (Code block single highlight & Mermaid text)', async () => {
  const { parseMarkdown } = await import('../../src/services/markdownParser.ts');

  // Case 1: JavaScript code block single highlight
  const jsDoc = '```js\nconst x = 1;\n```';
  const jsParsed = parseMarkdown(jsDoc);

  // <code> should contain actual <span class="..."> tags, NOT literal &lt;span
  assert.ok(
    jsParsed.html.includes('<span class="hljs-keyword">const</span>') ||
      jsParsed.html.includes('<span class="hljs-'),
    'code should contain hljs span tags',
  );
  assert.equal(
    jsParsed.html.includes('&lt;span'),
    false,
    'code should NOT contain escaped &lt;span literal text',
  );

  // Case 2: Mermaid diagram code preservation
  const mermaidDoc = '```mermaid\ngraph TD;\nA-->B;\n```';
  const mermaidParsed = parseMarkdown(mermaidDoc);
  assert.ok(mermaidParsed.html.includes('lumi-mermaid-container'));
  const encodedMatch = mermaidParsed.html.match(/data-mermaid-code="([^"]+)"/);
  assert.ok(encodedMatch, 'should have data-mermaid-code attribute');
  const decodedCode = decodeURIComponent(encodedMatch![1]);
  assert.equal(decodedCode, 'graph TD;\nA-->B;');
});

test('33. [M1 & LOW 3 & LOW 4] 行内公式紧贴约束、未引用脚注序号分配与 HTML 转义', async () => {
  const { parseMarkdown } = await import('../../src/services/markdownParser.ts');

  // M1: Currency amounts should NOT be rendered as math
  const currencyText = '价格是 $5,成本 $3,净利润 $2。';
  const parsedCurrency = parseMarkdown(currencyText);
  assert.ok(
    !parsedCurrency.html.includes('katex'),
    'Currency text should not contain katex elements',
  );
  assert.ok(parsedCurrency.html.includes('$5'), 'Should preserve $5 text');
  assert.ok(parsedCurrency.html.includes('$3'), 'Should preserve $3 text');

  // M1: Real math equations should be rendered as math
  const mathText = '质能方程为 $E=mc^2$。加法公式为 $a+b=c$。';
  const parsedMath = parseMarkdown(mathText);
  assert.ok(
    parsedMath.html.includes('katex-inline-wrapper'),
    'Math text should contain katex-inline-wrapper',
  );

  // LOW 3: Footnote definitions without in-text reference should get sequential indices
  const footnoteText = '正文内容\n\n[^first]: 第一个未引用脚注\n[^second]: 第二个未引用脚注';
  const parsedFn = parseMarkdown(footnoteText);
  assert.ok(parsedFn.html.includes('1.</span><div class="flex-1">第一个未引用脚注'));
  assert.ok(parsedFn.html.includes('2.</span><div class="flex-1">第二个未引用脚注'));

  // LOW 4: WikiLink & Footnote attribute escaping
  const xssWikiLink = '[[Doc" onmouseover="alert(1)|Title<script>]]';
  const parsedWl = parseMarkdown(xssWikiLink);
  assert.ok(!parsedWl.html.includes('<script>'), 'WikiLink label should escape HTML tags');
  assert.ok(parsedWl.html.includes('&lt;script&gt;'), 'WikiLink label should be escaped');
  assert.ok(
    !parsedWl.html.includes('" onmouseover='),
    'WikiLink title attribute should not have unescaped quotes',
  );

  const safeFootnote = '正文 [^safe_id]\n\n[^safe_id]: 脚注内容';
  const parsedSafeFn = parseMarkdown(safeFootnote);
  assert.ok(parsedSafeFn.html.includes('data-footnote-ref="safe_id"'));
  assert.ok(parsedSafeFn.html.includes('data-footnote-backref="safe_id"'));
  assert.ok(parsedSafeFn.html.includes('id="fn-safe_id"'));
});

test('41. Markdown 预处理唯一 Token 防字面量占位符冲突 (Item 12)', async () => {
  const { parseMarkdown } = await import('../../src/services/markdownParser.ts');

  const textWithLiteralTokens = `
# 测试文档

这里是正文字面量：
%%LUMI_HL_CODE_0%%
%%LUMI_WL_CODE_0%%
%%LUMI_FN_CODE_0%%
%%KATEX_BLOCK_0%%

\`\`\`javascript
const x = 1;
\`\`\`

==真实高亮==
[[真实文档#真实章节|真实链接]]
[^1]

[^1]: 真实脚注内容。
`;

  const parsed = parseMarkdown(textWithLiteralTokens);

  // Literal placeholder strings in user content must NOT be overwritten or corrupted
  assert.ok(
    parsed.html.includes('%%LUMI_HL_CODE_0%%'),
    'literal %%LUMI_HL_CODE_0%% must be preserved',
  );
  assert.ok(
    parsed.html.includes('%%LUMI_WL_CODE_0%%'),
    'literal %%LUMI_WL_CODE_0%% must be preserved',
  );
  assert.ok(
    parsed.html.includes('%%LUMI_FN_CODE_0%%'),
    'literal %%LUMI_FN_CODE_0%% must be preserved',
  );
  assert.ok(
    parsed.html.includes('%%KATEX_BLOCK_0%%'),
    'literal %%KATEX_BLOCK_0%% must be preserved',
  );

  // Real features must still work properly
  assert.ok(parsed.html.includes('obsidian-highlight'));
  assert.ok(parsed.html.includes('obsidian-wikilink'));
  assert.ok(parsed.html.includes('footnote-ref'));
});

test('42. Markdown 协议白名单安全净化防护 (Item 1)', async () => {
  const { parseMarkdown } = await import('../../src/services/markdownParser.ts');

  const dangerousMarkdown = `
[Safe Link](https://example.com)
[Mailto Link](mailto:test@example.com)
[Tel Link](tel:+123456789)
[Data Link](data:text/html,test)
[Blob Link](blob:http://localhost/test)
[Anchor Link](#section-1)
[Dangerous File Link](file:///C:/Windows/System32/cmd.exe)
[Dangerous JS Link](javascript:alert(1))

<img src="file:///C:/secret.png" alt="secret" />
<img src="https://example.com/safe.png" alt="safe" />
<img src="data:image/png;base64,abc" alt="data" />
`;

  const parsed = parseMarkdown(dangerousMarkdown);

  // Whitelisted URLs must be kept
  assert.ok(parsed.html.includes('href="https://example.com"'));
  assert.ok(parsed.html.includes('href="mailto:test@example.com"'));
  assert.ok(parsed.html.includes('href="tel:+123456789"'));
  assert.ok(parsed.html.includes('href="data:text/html,test"'));
  assert.ok(parsed.html.includes('href="blob:http://localhost/test"'));
  assert.ok(parsed.html.includes('href="#section-1"'));
  assert.ok(parsed.html.includes('src="https://example.com/safe.png"'));
  assert.ok(parsed.html.includes('src="data:image/png;base64,abc"'));

  // Disallowed URLs must be stripped
  assert.ok(!parsed.html.includes('file:///C:/Windows/System32/cmd.exe'));
  assert.ok(!parsed.html.includes('file:///C:/secret.png'));
  assert.ok(!parsed.html.includes('javascript:alert(1)'));
});

test('46. Markdown 解析与链接点击协议支持 mailto: 与 tel: (New Bug 1)', async () => {
  const { parseMarkdown } = await import('../../src/services/markdownParser.ts');
  const md = '[联系客服](mailto:support@example.com) 或者 [拨打电话](tel:+8613800000000)';
  const { html } = await parseMarkdown(md);

  assert.ok(
    html.includes('href="mailto:support@example.com"'),
    'mailto URI must be preserved in HTML',
  );
  assert.ok(html.includes('href="tel:+8613800000000"'), 'tel URI must be preserved in HTML');

  // Verify external link protocol matcher
  const isExternalOrAppUrl = (url: string) =>
    url.startsWith('http://') ||
    url.startsWith('https://') ||
    url.startsWith('mailto:') ||
    url.startsWith('tel:');

  assert.equal(isExternalOrAppUrl('mailto:support@example.com'), true);
  assert.equal(isExternalOrAppUrl('tel:+8613800000000'), true);
  assert.equal(isExternalOrAppUrl('https://example.com'), true);
  assert.equal(isExternalOrAppUrl('javascript:alert(1)'), false);
  assert.equal(isExternalOrAppUrl('file:///etc/passwd'), false);
});

test('56. 脚注中的 Markdown 语法解析渲染 (New Bug 4.4)', async () => {
  const { parseMarkdown } = await import('../../src/services/markdownParser.ts');

  const mdWithRichFootnotes = `
正文内容引用[^fn1]。

[^fn1]: 这是包含 **加粗文本**、[链接](https://example.com) 与 \`inline_code\` 的脚注定义。
`;

  const parsed = parseMarkdown(mdWithRichFootnotes);
  assert.ok(
    parsed.html.includes('<strong>加粗文本</strong>'),
    'Footnote bold text must be parsed into <strong>',
  );
  assert.ok(
    parsed.html.includes('<a href="https://example.com">链接</a>') ||
      parsed.html.includes('href="https://example.com"'),
    'Footnote link must be parsed into <a>',
  );
  assert.ok(
    parsed.html.includes('<code>inline_code</code>'),
    'Footnote code must be parsed into <code>',
  );
});

test('59. data: / blob: 链接协议与安全拦截 (New Bug 4.9)', async () => {
  const { MARKDOWN_ALLOWED_URI_REGEXP } = await import('../../src/services/markdownParser.ts');

  assert.ok(MARKDOWN_ALLOWED_URI_REGEXP.test('data:image/png;base64,123'));
  assert.ok(MARKDOWN_ALLOWED_URI_REGEXP.test('blob:http://localhost/abc'));
  assert.ok(MARKDOWN_ALLOWED_URI_REGEXP.test('mailto:user@example.com'));
  assert.ok(MARKDOWN_ALLOWED_URI_REGEXP.test('tel:10086'));
  assert.ok(!MARKDOWN_ALLOWED_URI_REGEXP.test('javascript:alert(1)'));
});

test('68. Markdown 任务清单保留 checkbox type 标记 (选中/未选中不消失)', async () => {
  const { parseMarkdown } = await import('../../src/services/markdownParser.ts');

  const res = parseMarkdown('- [x] 已完成\n- [ ] 未完成');
  assert.ok(res.html.includes('type="checkbox"'), 'task checkbox must keep type="checkbox"');
  assert.ok(res.html.includes('checked'), 'checked task must keep checked state');
});

test('73. 嵌套 Obsidian Callout 能完整解析并保留内部内容', async () => {
  const { parseMarkdown } = await import('../../src/services/markdownParser.ts');

  const md = `> [!NOTE] Outer
>
> > [!WARNING] Inner
> > inner content`;
  const res = parseMarkdown(md);
  assert.ok(res.html.includes('obsidian-callout'), 'should render callout');
  assert.equal(
    (res.html.match(/obsidian-callout/g) || []).length,
    2,
    'should render both outer and inner callouts',
  );
  assert.ok(res.html.includes('inner content'), 'inner callout content must be preserved');
});

test('75. Frontmatter 支持行内注释剥离', async () => {
  const { parseMarkdown } = await import('../../src/services/markdownParser.ts');

  const md = `---
title: Hello # 这是注释
tags: [a, b] # tags
count: 3
---
正文`;
  const res = parseMarkdown(md);
  assert.equal(res.frontmatter?.title, 'Hello');
  assert.deepEqual(res.frontmatter?.tags, ['a', 'b']);
  assert.equal(res.frontmatter?.count, 3);
});

test('76. Frontmatter 支持基础嵌套对象', async () => {
  const { parseMarkdown } = await import('../../src/services/markdownParser.ts');

  const md = `---
author:
  name: Lumi
  role: reader
tags:
  - a
  - b
---
正文`;
  const res = parseMarkdown(md);
  assert.deepEqual(res.frontmatter?.author, { name: 'Lumi', role: 'reader' });
  assert.deepEqual(res.frontmatter?.tags, ['a', 'b']);
});

test('77. Frontmatter 引号内的 # 不应被当作注释剥离', async () => {
  const { parseMarkdown } = await import('../../src/services/markdownParser.ts');

  const md = `---
title: "使用 # 标签"
note: '保留 a # b'
url: https://example.com/path#fragment
---
正文`;
  const res = parseMarkdown(md);
  assert.equal(res.frontmatter?.title, '使用 # 标签');
  assert.equal(res.frontmatter?.note, '保留 a # b');
  assert.equal(res.frontmatter?.url, 'https://example.com/path#fragment');
});

test('80. Frontmatter 完整 YAML 解析（多行字符串/嵌套/复杂类型）', async () => {
  const { parseMarkdown } = await import('../../src/services/markdownParser.ts');

  const md = `---
title: 复杂文档
description: |
  第一行
  第二行
tags:
  - a
  - b
meta:
  author: Lumi
  nested:
    enabled: true
---
正文`;

  const res = parseMarkdown(md);
  assert.equal(res.frontmatter?.title, '复杂文档');
  assert.equal(res.frontmatter?.description, '第一行\n第二行\n');
  assert.deepEqual(res.frontmatter?.tags, ['a', 'b']);
  assert.equal(res.frontmatter?.meta.author, 'Lumi');
  assert.equal(res.frontmatter?.meta.nested.enabled, true);
});

test('82. Obsidian 高亮中的 HTML 标签应按文本转义而不是破坏 mark 结构', async () => {
  const { parseMarkdown } = await import('../../src/services/markdownParser.ts');

  const res = parseMarkdown('==<b>bold==');
  assert.ok(res.html.includes('&lt;b&gt;bold'), 'HTML-like highlight text must be escaped');
  const markCount = (res.html.match(/<mark class="obsidian-highlight/g) || []).length;
  assert.equal(markCount, 1, 'highlight should remain a single mark element');

  const scriptRes = parseMarkdown('==<script>alert(1)</script>==');
  assert.ok(!scriptRes.html.includes('<script>'), 'script content must not survive as a tag');
  assert.ok(
    scriptRes.html.includes('alert(1)'),
    'highlighted text should still be readable after sanitization',
  );
});
