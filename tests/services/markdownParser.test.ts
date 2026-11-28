import test, { before, type TestContext } from 'node:test';
import assert from 'node:assert/strict';

test('Markdown 按围栏语言加载高亮并显示规范化语言名', async () => {
  const { JSDOM } = await import('jsdom');
  const { parseMarkdown } = await import('../../src/services/markdownParser.ts');
  const examples = [
    ['JS', 'JavaScript', 'const value = 123;'],
    ['ts', 'TypeScript', 'interface Example { value: string }'],
    ['tsx', 'TSX', 'const element = <div>Hi</div>;'],
    ['jsx', 'JSX', 'const element = <div>Hi</div>;'],
    ['py', 'Python', 'def hello(): return 123'],
    ['rs', 'Rust', 'fn main() { let value = 123; }'],
    ['go', 'Go', 'package main'],
    ['java', 'Java', 'public class Demo {}'],
    ['c', 'C', 'int main(void) { return 0; }'],
    ['cpp', 'C++', 'int main() { return 0; }'],
    ['c++', 'C++', 'int main() { return 0; }'],
    ['cs', 'C#', 'public class Demo {}'],
    ['c#', 'C#', 'public class Demo {}'],
    ['sql', 'SQL', 'SELECT id FROM books;'],
    ['sh', 'Bash', 'echo "${HOME}"'],
    ['bash', 'Bash', 'echo "${HOME}"'],
    ['json', 'JSON', '{"hello": true}'],
    ['yml', 'YAML', 'hello: true'],
    ['yaml', 'YAML', 'hello: true'],
    ['html', 'HTML', '<p>Hello</p>'],
    ['css', 'CSS', 'p { color: red; }'],
    ['md', 'Markdown', '# Hello'],
    ['diff', 'Diff', '+a new line'],
    ['toml', 'TOML', '[server]\nport = 8080'],
    ['ini', 'INI', '[server]\nport = 8080'],
    ['dockerfile', 'Dockerfile', 'FROM alpine\nRUN echo "ready"'],
    ['graphql', 'GraphQL', 'query Books { books { id } }'],
    ['kotlin', 'Kotlin', 'val answer = 42'],
    ['swift', 'Swift', 'let answer = 42'],
    ['scss', 'SCSS', '$accent: #eee;\n.book { color: $accent; }'],
  ];
  const fence = '~'.repeat(3);
  const markdown = examples.map(([language, , code]) => `${fence}${language}\n${code}\n${fence}`);
  const { html } = await parseMarkdown(markdown.join('\n\n'));
  const blocks = JSDOM.fragment(html).querySelectorAll('.code-block-wrapper');
  assert.equal(blocks.length, examples.length);
  for (const [index, [language, label]] of examples.entries()) {
    const headerLabel = blocks[index].querySelector('.code-header > span');
    const code = blocks[index].querySelector('.code-pre > code');
    assert.equal(headerLabel?.textContent, label, language);
    assert.equal(headerLabel?.classList.contains('uppercase'), false);
    assert.equal(code?.className, `hljs language-${language.toLowerCase()}`);
    assert.match(code.innerHTML, /class="hljs-/, language);
    if (language === 'dockerfile') assert.ok(code.querySelector('.language-bash'));
  }
});

test('Markdown 在代码围栏内保留美元符号，遇到正文公式才加载 KaTeX', async () => {
  const { parseMarkdown } = await import('../../src/services/markdownParser.ts');
  const { isKatexReady, resetKatexForTests } = await import('../../src/services/markdown/math.ts');
  resetKatexForTests();
  await parseMarkdown('~~~text\n$x$\n~~~');
  assert.equal(isKatexReady(), false);
  assert.match((await parseMarkdown('公式 $x$')).html, /class="katex"/);
  assert.equal(isKatexReady(), true);
});

import { isExternalHref } from '../../src/utils/linkUtils.ts';

// B-20：KaTeX 是动态 chunk；解析管线同步，测试必须先显式预加载。
before(async () => {
  const { preloadKatex } = await import('../../src/services/markdown/math.ts');
  await preloadKatex();
});

test('Markdown 表格保留 GFM 对齐、表头语义、双层容器和列宽分类', async () => {
  const { JSDOM } = await import('jsdom');
  const { parseMarkdown, MARKDOWN_DOMPURIFY_CONFIG } =
    await import('../../src/services/markdownParser.ts');
  const { sanitizeSafe } = await import('../../src/utils/sanitizeFactory.ts');
  const { html } = await parseMarkdown(
    [
      '| ID | 视觉角色 | Description | Opt |',
      '| :--- | :---: | ---: | --- |',
      '| **ＡＢＣ** | 布局术语 | long-token-that-exceeds-twenty | a |',
      '| [ID](https://example.com/long-path) | 阅读模式 | long-token-that-exceeds-twenty | b |',
      '| &amp; | 配色方案 | long-token-that-exceeds-twenty | c |',
      '| `X` | 编辑视图 | long-token-that-exceeds-twenty | rare-unbroken-long-value |',
      '',
      '| 视觉角色 | Description |',
      '| --- | --- |',
      '| 阅读模式 | long-token-that-exceeds-twenty |',
    ].join('\n'),
  );
  assert.ok(MARKDOWN_DOMPURIFY_CONFIG.ADD_ATTR.includes('scope'));
  for (const markup of [html, sanitizeSafe(html, MARKDOWN_DOMPURIFY_CONFIG)]) {
    const fragment = JSDOM.fragment(markup);
    const tables = fragment.querySelectorAll('.table-wrapper > .table-scroll > table.lumi-table');
    assert.equal(tables.length, 2);
    assert.equal(tables[0].parentNode?.childNodes.length, 1, '滚动容器不插入额外文本节点');
    assert.equal(tables[0].getAttribute('data-cols'), '4');
    assert.equal(tables[1].getAttribute('data-cols'), '2');
    assert.equal(tables[1].querySelector('[class^="lumi-col--"]'), null);
    assert.equal(tables[0].querySelector('thead.uppercase, thead.tracking-wider'), null);
    assert.equal(tables[0].classList.contains('text-xs'), false);
    assert.equal(tables[0].querySelectorAll('thead th[scope="col"]').length, 4);

    for (const row of tables[0].querySelectorAll('tr')) {
      const cells = Array.from(row.children);
      assert.deepEqual(
        cells.map(cell => cell.getAttribute('data-align')),
        ['left', 'center', 'right', 'left'],
      );
      assert.deepEqual(
        cells.map(cell => cell.className),
        ['lumi-col--narrow', 'lumi-col--label', 'lumi-col--wide', ''],
      );
    }
    assert.equal(tables[0].querySelector('td code')?.textContent, 'X');
    assert.equal(tables[0].querySelector('td strong')?.textContent, 'ＡＢＣ');
  }
});

const PREPROCESSING_DOCUMENT = [
  '---',
  'title: 预处理顺序',
  '---',
  '# 公式 $x^2$ 与 `标题代码`',
  '',
  '正文 $a+b$ 与 $$c^2$$，==高亮 `code & <tag>` 与 $d$==。',
  '==[[笔记#小节|双链高亮]]== 与 [[笔记|==高亮别名==]]。',
  '行内 ``a ` b ==不转换== [[不转换]] $z$ [^note]``。',
  '首次引用[^note]、再次引用[^note] 与围栏脚注[^fence]。',
  '',
  '> [!TIP] 提示',
  '> ==提示高亮== 与 [[#小节]]。',
  '',
  '- [x] 已读',
  '',
  '````',
  '==代码高亮== [[代码双链]] $code$ [^note]',
  '```',
  '````',
  '',
  '[^note]: 定义 `code & <tag>` 与 ``a ` b``，==高亮 `嵌套代码`==、$e$ 和 [[笔记]]。',
  '[^fence]: 围栏定义',
  '    ~~~',
  '    ==原样== [[原样]] $raw$ [^note]',
  '    ~~~',
].join('\n');

function replaceModuleExport(
  context: TestContext,
  module: Record<string, unknown>,
  name: string,
  replacement: unknown,
): void {
  // vite-node exposes exports as getters, so replace their configurable descriptors.
  const descriptor = Object.getOwnPropertyDescriptor(module, name);
  assert.ok(descriptor);
  Object.defineProperty(module, name, { configurable: true, value: replacement });
  context.after(() => Object.defineProperty(module, name, descriptor));
}

test('Markdown 全特性文档只保护主文档一次', async context => {
  const protection = await import('../../src/services/markdown/protectCodeBlocks.ts');
  const { parseMarkdown, extractFrontmatter } =
    await import('../../src/services/markdownParser.ts');
  const scanner = context.mock.fn(protection.protectCodeBlocks);
  replaceModuleExport(context, protection, 'protectCodeBlocks', scanner);

  const result = await parseMarkdown(PREPROCESSING_DOCUMENT);

  assert.ok(result.html.includes('obsidian-footnotes'));
  assert.ok(result.html.includes('katex-inline-wrapper'));
  assert.equal(scanner.mock.callCount(), 1, 'Math、Highlight、WikiLink、Footnote 共用一次代码保护');
  assert.deepEqual(scanner.mock.calls[0].arguments, [
    (await extractFrontmatter(PREPROCESSING_DOCUMENT)).content,
    'MD_CODE',
  ]);
});

test('Markdown 单次保护的完整解析结果与独立预处理器分步执行一致', async context => {
  const { parseMarkdown } = await import('../../src/services/markdownParser.ts');
  const protection = await import('../../src/services/markdown/protectCodeBlocks.ts');
  const math = await import('../../src/services/markdown/math.ts');
  const highlights = await import('../../src/services/markdown/highlights.ts');
  const wikilinks = await import('../../src/services/markdown/wikilinks.ts');
  const footnotes = await import('../../src/services/markdown/footnotes.ts');
  const documents = [
    PREPROCESSING_DOCUMENT,
    '==代码 ``a ` b`` 与 [[笔记|别名]]==，[[笔记|==高亮别名==]] 与 $x$。',
    '正文[^code]。\n\n[^code]: ==高亮 `& <code>`== 与 ``a ` b``、$x$、[[笔记]]。',
    '正文[^note]。\n\n[^note]: 围栏\n    ```\n    $x$ ==原样==\n    ```',
    '正文 ==高亮==\n\n````\n==原样== [[原样]] $x$ [^note]',
    '行内 `%%LUMI_MD_CODE_literal_0%%` 与 %%LUMI_MD_CODE_literal_99%%、%%KATEX_INLINE_literal%%。',
  ].flatMap(document => [document, document.replace(/\n/g, '\r\n')]);
  const sharedResults = await Promise.all(documents.map(document => parseMarkdown(document)));
  const standaloneScanner = context.mock.fn(protection.protectCodeBlocks);

  // Reuse the same renderer with the original four self-protecting preprocessors as the oracle.
  replaceModuleExport(
    context,
    protection,
    'protectCodeBlocks',
    (text: string, namespace: string) =>
      namespace === 'MD_CODE'
        ? {
            processed: text,
            codeBlocks: [],
            fenceLanguages: new Set(),
            restore: (value: string) => value,
          }
        : standaloneScanner(text, namespace),
  );
  replaceModuleExport(context, math, 'transformMathInProtected', math.processMath);
  replaceModuleExport(
    context,
    highlights,
    'transformObsidianHighlightsInProtected',
    highlights.processObsidianHighlights,
  );
  replaceModuleExport(
    context,
    wikilinks,
    'transformWikiLinksInProtected',
    wikilinks.processWikiLinks,
  );
  replaceModuleExport(
    context,
    footnotes,
    'transformFootnotesInProtected',
    footnotes.processFootnotes,
  );

  for (const [index, document] of documents.entries()) {
    assert.deepEqual(sharedResults[index], await parseMarkdown(document), document);
  }
  assert.equal(standaloneScanner.mock.callCount(), documents.length * 4);
});

test('Markdown 共享保护在高亮和脚注中还原代码并保留代码内的扩展语法', async () => {
  const { JSDOM } = await import('jsdom');
  const { parseMarkdown } = await import('../../src/services/markdownParser.ts');
  const result = await parseMarkdown(PREPROCESSING_DOCUMENT);
  const fragment = JSDOM.fragment(result.html);

  assert.deepEqual(
    [...fragment.querySelectorAll('.obsidian-highlight code')].map(code => code.textContent),
    ['code & <tag>', '嵌套代码'],
  );
  assert.deepEqual(
    [...fragment.querySelectorAll('#fn-note code')].map(code => code.textContent),
    ['code & <tag>', 'a ` b', '嵌套代码'],
  );
  assert.equal(
    fragment.querySelector('.code-block-wrapper code')?.textContent,
    '==代码高亮== [[代码双链]] $code$ [^note]\n```',
  );
  assert.ok(fragment.querySelector('.obsidian-highlight .obsidian-wikilink'));
  assert.equal(fragment.querySelectorAll('.footnote-ref').length, 3);
  assert.equal(fragment.querySelectorAll('#fn-note .footnote-backref').length, 2);
  assert.ok(fragment.querySelector('#fn-fence')?.textContent?.includes('$raw$ [^note]'));
  assert.equal(
    fragment.querySelectorAll('#fn-fence .obsidian-highlight, #fn-fence .katex').length,
    0,
  );
  assert.equal(result.html.includes('%%LUMI_'), false);
  assert.equal(result.html.includes('%%KATEX_'), false);
});

test('Markdown 标题保留目录 ID，并生成净化和 Highlight 注入后稳定的标题 slug', async () => {
  const { JSDOM } = await import('jsdom');
  const { parseMarkdown } = await import('../../src/services/markdownParser.ts');
  const { injectHighlightsSafely } = await import('../../src/utils/documentStream.ts');
  const { MARKDOWN_DOMPURIFY_CONFIG } = await import('../../src/utils/sanitizeConfig.ts');
  const result = await parseMarkdown(
    '# 第三章   总结\n\n## Chapter\t 2\n\n### **A & "B"**\n\n#### Four\n\n##### Five\n\n###### Six',
  );
  const expectedSlugs = ['第三章-总结', 'chapter-2', 'a-&-"b"', 'four', 'five', 'six'];
  for (const html of [result.html, injectHighlightsSafely(result.html, [], '总结', 'markdown')]) {
    const headings = Array.from(JSDOM.fragment(html).querySelectorAll('h1,h2,h3,h4,h5,h6'));
    assert.deepEqual(
      headings.map(heading => heading.id),
      ['heading-0', 'heading-1', 'heading-2', 'heading-3', 'heading-4', 'heading-5'],
    );
    assert.deepEqual(
      headings.map(heading => heading.getAttribute('data-heading-slug')),
      expectedSlugs,
    );
    assert.equal(headings[2].attributes.length, headings[1].attributes.length);
  }
  assert.equal(result.toc[0].targetId, 'heading-0');
  assert.ok(MARKDOWN_DOMPURIFY_CONFIG.ADD_ATTR.includes('data-heading-slug'));
});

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

  const { frontmatter } = await extractFrontmatter(testDoc);
  assert.notEqual(frontmatter, null);
  assert.equal(frontmatter?.title, '测试 Obsidian 笔记');
  assert.deepEqual(frontmatter?.tags, ['Obsidian', '阅读器', '技术']);
  assert.equal(frontmatter?.author, 'LumiRead');
  assert.equal(frontmatter?.rating, 5);

  const result = await parseMarkdown(testDoc);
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
  // [F-D04-N02] fold button initial state must be announced as expanded
  assert.equal(result.html.includes('aria-expanded="true"'), true);
});

test('11. Markdown 行内公式非跨段落与 Mermaid 扩展 (Inline Math & Mermaid Containers)', async () => {
  const { parseMarkdown } = await import('../../src/services/markdownParser.ts');

  // Inline math should render on single line
  const mathDoc = '这里是 $E=mc^2$ 公式。\n\n这里是普通文本 $100 每件。\n\n下个段落 $200 每件。';
  const parsed = await parseMarkdown(mathDoc);
  assert.equal(parsed.html.includes('katex-inline-wrapper'), true);

  // Mermaid diagram with options
  const mermaidDoc = '```mermaid init={"theme":"dark"}\ngraph TD;\nA-->B;\n```';
  const parsedMermaid = await parseMarkdown(mermaidDoc);
  assert.equal(parsedMermaid.html.includes('lumi-mermaid-container'), true);
  // plainText must not contain Mermaid diagram placeholder text
  assert.equal(parsedMermaid.plainText.includes('MERMAID DIAGRAM'), false);
  assert.equal(parsedMermaid.plainText.includes('RENDERING DIAGRAM'), false);
});

test('Markdown 数学公式在解析和搜索高亮后保留 KaTeX 上下标、分式与根号的布局样式', async () => {
  const { JSDOM } = await import('jsdom');
  const { default: katex } = await import('katex');
  const { parseMarkdown } = await import('../../src/services/markdownParser.ts');
  const { injectHighlightsSafely } = await import('../../src/utils/documentStream.ts');
  const equations = [
    { equation: String.raw`e^{i\pi} + 1 = 0`, displayMode: true },
    {
      equation: String.raw`f(x) = \frac{1}{\sigma \sqrt{2\pi}} \exp\left(-\frac{(x-\mu)^2}{2\sigma^2}\right)`,
      displayMode: true,
    },
    { equation: 'E = mc^2', displayMode: false },
    { equation: 'a^2 + b^2 = c^2', displayMode: false },
    { equation: String.raw`S = k_B \ln \Omega`, displayMode: false },
    { equation: String.raw`\int_0^\infty e^{-x^2}dx=\frac{\sqrt\pi}{2}`, displayMode: true },
    { equation: String.raw`\begin{pmatrix}a&b\\c&d\end{pmatrix}`, displayMode: true },
    { equation: String.raw`\overbrace{a+b}^{n}\quad\hat{x}\quad\underline{y}`, displayMode: true },
  ];
  const layoutStyles = (html: string): string[] =>
    Array.from(JSDOM.fragment(html).querySelectorAll<HTMLElement>('.katex-html [style]')).map(
      element => element.style.cssText,
    );

  for (const { equation, displayMode } of equations) {
    const delimiter = displayMode ? '$$' : '$';
    const expectedStyles = layoutStyles(katex.renderToString(equation, { displayMode }));
    assert.ok(
      expectedStyles.some(style => /\btop:/.test(style)),
      '公式必须包含上下标或分式定位',
    );
    const result = await parseMarkdown(`前言\n\n${delimiter}${equation}${delimiter}\n\n后文`);
    assert.deepEqual(layoutStyles(result.html), expectedStyles, `解析保留公式布局：${equation}`);
    const highlighted = injectHighlightsSafely(result.html, [], '前言', 'markdown');
    assert.deepEqual(
      layoutStyles(highlighted),
      expectedStyles,
      `搜索高亮保留公式布局：${equation}`,
    );
  }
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

  const parsed = await parseMarkdown(docWithMath);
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

  const parsed = await parseMarkdown(docWithCodeFootnotes);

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
  assert.doesNotThrow(async () => {
    const res = await parseMarkdown(nestedTaskMd);
    assert.ok(res.html.includes('task-list-item'));
    assert.ok(!res.html.includes('disabled'), 'checkbox should not be disabled');
    assert.ok(res.html.includes('父任务'));
    assert.ok(res.html.includes('子步骤'));
  });

  // Case 2: Loose list separated by blank line
  const looseTaskMd = '- [ ] a\n\n- [ ] b';
  assert.doesNotThrow(async () => {
    const res = await parseMarkdown(looseTaskMd);
    assert.ok(res.html.includes('task-list-item'));
    assert.ok(!res.html.includes('disabled'), 'checkbox should not be disabled');
    assert.ok(res.html.includes('a'));
    assert.ok(res.html.includes('b'));
  });

  // Case 3: Regular task item
  const normalTaskMd = '- [ ] 普通';
  assert.doesNotThrow(async () => {
    const res = await parseMarkdown(normalTaskMd);
    assert.ok(res.html.includes('task-list-item'));
    assert.ok(!res.html.includes('disabled'), 'checkbox should not be disabled');
    assert.ok(res.html.includes('普通'));
  });

  // Case 4: Checked task item with line-through
  const checkedTaskMd = '- [x] 已完成';
  assert.doesNotThrow(async () => {
    const res = await parseMarkdown(checkedTaskMd);
    assert.ok(res.html.includes('task-list-item'));
    assert.ok(!res.html.includes('disabled'), 'checkbox should not be disabled');
    assert.ok(res.html.includes('checked'));
    assert.ok(res.html.includes('line-through opacity-60'));
    assert.ok(res.html.includes('已完成'));
  });
});

test('Markdown 无语言或未知语言代码块安全转义为纯文本并保留代码样式与复制内容', async () => {
  const { JSDOM } = await import('jsdom');
  const { parseMarkdown } = await import('../../src/services/markdownParser.ts');
  const source = 'const html = \'<img src="x" onerror="alert(1)">\';\nif (a < b && b > 0) {}';

  const examples = [
    ['', 'Text'],
    ['nix title="default.nix"', 'nix'],
    ['Custom<em>&"', 'Custom<em>&"'],
  ];
  for (const [info, label] of examples) {
    const result = await parseMarkdown(`\`\`\`${info}\n${source}\n\`\`\``);
    const fragment = JSDOM.fragment(result.html);
    const headerLabel = fragment.querySelector('.code-header > span');
    assert.equal(headerLabel?.textContent, label);
    assert.equal(headerLabel.childElementCount, 0);
    const code = fragment.querySelector(
      'div.code-block-wrapper > .code-body > pre.code-pre.overflow-x-auto > code',
    );
    assert.ok(code, '代码块保留受保护的 div 外层，且 pre 是滚动容器');
    assert.equal(code.className, 'hljs', '未知语言只保留 hljs 样式类');
    assert.equal(code.childElementCount, 0, '纯文本代码不得生成语法高亮 span 或 HTML 元素');
    assert.equal(code.textContent, source, 'HTML、引号与 & 必须作为原始代码显示');
    assert.equal(
      fragment.querySelector('.copy-code-btn')?.hasAttribute('data-code'),
      false,
      '复制按钮不得冗余塞入双份 URI 编码的 data-code 属性',
    );
  }
});

test('31. 代码块单次高亮与 Mermaid 原始文本保留 (Code block single highlight & Mermaid text)', async () => {
  const { parseMarkdown } = await import('../../src/services/markdownParser.ts');

  // Case 1: JavaScript code block single highlight
  const jsDoc = '```js\nconst x = 1;\n```';
  const jsParsed = await parseMarkdown(jsDoc);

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
  const mermaidParsed = await parseMarkdown(mermaidDoc);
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
  const parsedCurrency = await parseMarkdown(currencyText);
  assert.ok(
    !parsedCurrency.html.includes('katex'),
    'Currency text should not contain katex elements',
  );
  assert.ok(parsedCurrency.html.includes('$5'), 'Should preserve $5 text');
  assert.ok(parsedCurrency.html.includes('$3'), 'Should preserve $3 text');

  // M1: Real math equations should be rendered as math
  const mathText = '质能方程为 $E=mc^2$。加法公式为 $a+b=c$。';
  const parsedMath = await parseMarkdown(mathText);
  assert.ok(
    parsedMath.html.includes('katex-inline-wrapper'),
    'Math text should contain katex-inline-wrapper',
  );

  // LOW 3: Footnote definitions without in-text reference should get sequential indices
  const footnoteText = '正文内容\n\n[^first]: 第一个未引用脚注\n[^second]: 第二个未引用脚注';
  const parsedFn = await parseMarkdown(footnoteText);
  assert.ok(parsedFn.html.includes('1.</span><div class="flex-1">第一个未引用脚注'));
  assert.ok(parsedFn.html.includes('2.</span><div class="flex-1">第二个未引用脚注'));

  // LOW 4: WikiLink & Footnote attribute escaping
  const xssWikiLink = '[[Doc" onmouseover="alert(1)|Title<script>]]';
  const parsedWl = await parseMarkdown(xssWikiLink);
  assert.ok(!parsedWl.html.includes('<script>'), 'WikiLink label should escape HTML tags');
  assert.ok(parsedWl.html.includes('&lt;script&gt;'), 'WikiLink label should be escaped');
  assert.ok(
    !parsedWl.html.includes('" onmouseover='),
    'WikiLink title attribute should not have unescaped quotes',
  );

  const safeFootnote = '正文 [^safe_id]\n\n[^safe_id]: 脚注内容';
  const parsedSafeFn = await parseMarkdown(safeFootnote);
  assert.ok(parsedSafeFn.html.includes('data-footnote-ref="safe_id"'));
  assert.ok(parsedSafeFn.html.includes('data-footnote-backref="safe_id"'));
  assert.ok(parsedSafeFn.html.includes('id="fn-safe_id"'));
});

test('94. 行内数学闭合 $ 后紧跟数字不渲染为公式（CJK 无空格价格场景）', async () => {
  const { parseMarkdown } = await import('../../src/services/markdownParser.ts');

  // Pandoc 规则：闭合 $ 不能紧跟数字。无空格 CJK 文本中 成本$5，售价$10
  // 的第二个 $ 前是非空白（售价）且后是数字（1），不能作为公式闭合定界符。
  const priceText = '成本$5，售价$10，均为人民币。';
  const parsedPrice = await parseMarkdown(priceText);
  assert.ok(
    !parsedPrice.html.includes('katex'),
    'CJK price text without spaces should not be rendered as math',
  );
  assert.ok(parsedPrice.html.includes('$5'), 'Should preserve $5 literal text');
  assert.ok(parsedPrice.html.includes('$10'), 'Should preserve $10 literal text');

  // 真实公式不受影响（闭合 $ 后不是数字）
  const mathText = '质能方程为$E=mc^2$，动量为$p=mv$。';
  const parsedMath = await parseMarkdown(mathText);
  assert.ok(
    parsedMath.html.includes('katex-inline-wrapper'),
    'Real math with CJK surroundings should still render',
  );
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

  const parsed = await parseMarkdown(textWithLiteralTokens);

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

  const parsed = await parseMarkdown(dangerousMarkdown);

  // Whitelisted URLs must be kept
  assert.ok(parsed.html.includes('href="https://example.com"'));
  assert.ok(parsed.html.includes('href="mailto:test@example.com"'));
  assert.ok(parsed.html.includes('href="tel:+123456789"'));
  assert.ok(!parsed.html.includes('href="data:text/html,test"'), 'data 文档链接不得放行');
  assert.ok(parsed.html.includes('href="blob:http://localhost/test"'));
  assert.ok(parsed.html.includes('href="#section-1"'));
  // [M14] Remote http(s) img src is now stripped (offline-first: no auto-loading);
  // the element is kept with a data-lumi-blocked-remote marker for UI hinting.
  assert.ok(!parsed.html.includes('src="https://example.com/safe.png"'));
  assert.ok(parsed.html.includes('data-lumi-blocked-remote="true"'));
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

  // C-51: assert the production link-scheme matcher (src/utils/linkUtils.ts),
  // never a test-local reimplementation. Production normalizes the scheme to
  // lowercase and validates it, so 'MAILTO:' is external while javascript:/file:
  // URLs are not.
  assert.equal(isExternalHref('MAILTO:a@b'), true, 'scheme matching must be case-insensitive');
  assert.equal(isExternalHref('javascript:alert(1)'), false, 'javascript: is not external');
  assert.equal(isExternalHref('file:///etc/passwd'), false, 'file: is not external');
});

test('56. 脚注中的 Markdown 语法解析渲染 (New Bug 4.4)', async () => {
  const { parseMarkdown } = await import('../../src/services/markdownParser.ts');

  const mdWithRichFootnotes = `
正文内容引用[^fn1]。

[^fn1]: 这是包含 **加粗文本**、[链接](https://example.com) 与 \`inline_code\` 的脚注定义。
`;

  const parsed = await parseMarkdown(mdWithRichFootnotes);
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

  const res = await parseMarkdown('- [x] 已完成\n- [ ] 未完成');
  assert.ok(res.html.includes('type="checkbox"'), 'task checkbox must keep type="checkbox"');
  assert.ok(res.html.includes('checked'), 'checked task must keep checked state');
});

test('73. 嵌套 Obsidian Callout 能完整解析并保留内部内容', async () => {
  const { parseMarkdown } = await import('../../src/services/markdownParser.ts');

  const md = `> [!NOTE] Outer
>
> > [!WARNING] Inner
> > inner content`;
  const res = await parseMarkdown(md);
  assert.ok(res.html.includes('obsidian-callout'), 'should render callout');
  assert.equal(
    (res.html.match(/obsidian-callout/g) || []).length,
    2,
    'should render both outer and inner callouts',
  );
  assert.ok(res.html.includes('inner content'), 'inner callout content must be preserved');
});

test('[M34] 超限嵌套 Callout 不再栈溢出，整篇文档降级可读', async () => {
  const { parseMarkdown } = await import('../../src/services/markdownParser.ts');
  const { MAX_CALLOUT_NESTING_DEPTH } = await import('../../src/services/markdown/callouts.ts');

  // 构造 200 层嵌套 callout（旧实现递归无上限，RangeError 后整篇无法打开）
  const lines: string[] = [];
  for (let i = 1; i <= 200; i++) {
    lines.push('> '.repeat(i) + `[!note] 第 ${i} 层`);
  }
  const md = lines.join('\n');

  const res = await parseMarkdown(md); // 必须不抛异常
  assert.ok(res.html.length > 0, '超限嵌套的文档仍必须可打开');

  const calloutCount = (res.html.match(/obsidian-callout/g) || []).length;
  assert.ok(
    calloutCount <= MAX_CALLOUT_NESTING_DEPTH,
    `callout 化必须止步于深度上限（${MAX_CALLOUT_NESTING_DEPTH}），实际 ${calloutCount}`,
  );
  assert.ok(calloutCount > 0, '上限内的正常嵌套仍应渲染为 callout');
  assert.ok(res.html.includes('第 1 层'), '外层内容必须保留');
});

test('75. Frontmatter 支持行内注释剥离', async () => {
  const { parseMarkdown } = await import('../../src/services/markdownParser.ts');

  const md = `---
title: Hello # 这是注释
tags: [a, b] # tags
count: 3
---
正文`;
  const res = await parseMarkdown(md);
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
  const res = await parseMarkdown(md);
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
  const res = await parseMarkdown(md);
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

  const res = await parseMarkdown(md);
  assert.equal(res.frontmatter?.title, '复杂文档');
  assert.equal(res.frontmatter?.description, '第一行\n第二行\n');
  assert.deepEqual(res.frontmatter?.tags, ['a', 'b']);
  const meta = res.frontmatter?.['meta'] as
    { author?: unknown; nested?: { enabled?: unknown } } | undefined;
  assert.equal(meta?.author, 'Lumi');
  assert.equal(meta?.nested?.enabled, true);
});

test('82. Obsidian 高亮中的 HTML 标签应按文本转义而不是破坏 mark 结构', async () => {
  const { parseMarkdown } = await import('../../src/services/markdownParser.ts');

  const res = await parseMarkdown('==<b>bold==');
  assert.ok(res.html.includes('&lt;b&gt;bold'), 'HTML-like highlight text must be escaped');
  const markCount = (res.html.match(/<mark class="obsidian-highlight/g) || []).length;
  assert.equal(markCount, 1, 'highlight should remain a single mark element');

  const scriptRes = await parseMarkdown('==<script>alert(1)</script>==');
  assert.ok(!scriptRes.html.includes('<script>'), 'script content must not survive as a tag');
  assert.ok(
    scriptRes.html.includes('alert(1)'),
    'highlighted text should still be readable after sanitization',
  );
});

test('83. [M6] Frontmatter 解析失败或非 mapping 时原文整体保留（不吞 --- 区块）', async () => {
  const { extractFrontmatter, parseMarkdown } =
    await import('../../src/services/markdownParser.ts');

  // 1. 非 YAML 内容（解析结果非 object）→ 原文整体保留
  const broken = '---\njust a line\n---\n正文';
  const r1 = await extractFrontmatter(broken);
  assert.equal(r1.frontmatter, null);
  assert.equal(r1.content, broken, 'unparseable frontmatter block must be preserved verbatim');

  // 2. YAML 合法但为数组（非 mapping）→ 原文整体保留
  const arr = '---\n- a\n- b\n---\n正文';
  const r2 = await extractFrontmatter(arr);
  assert.equal(r2.frontmatter, null);
  assert.equal(r2.content, arr, 'non-mapping frontmatter must be preserved verbatim');

  // 3. YAML 解析抛错 → 原文整体保留
  const throwing = '---\na: [unclosed\n---\n正文';
  const r3 = await extractFrontmatter(throwing);
  assert.equal(r3.frontmatter, null);
  assert.equal(r3.content, throwing, 'YAML-error frontmatter must be preserved verbatim');

  // 4. parseMarkdown 层面：区块文本不被吞
  const res = await parseMarkdown(broken);
  assert.ok(res.html.includes('just a line'), 'frontmatter-block text must still render');

  // 5. 正常 frontmatter 行为不回归
  const ok = '---\ntitle: t\n---\n正文';
  const r5 = await extractFrontmatter(ok);
  assert.equal(r5.frontmatter?.title, 't');
  assert.equal(r5.content.trim(), '正文');
});

test('84. [M5] 引用正文段中的 [!XXX] 不触发 Callout 且无文本丢失', async () => {
  const { parseMarkdown } = await import('../../src/services/markdownParser.ts');

  // 反向：标记出现在段中 → 保持普通 blockquote，前文不丢
  const md = '> 普通引用文本提到 [!NOTE] 语法示例';
  const res = await parseMarkdown(md);
  assert.ok(
    !res.html.includes('obsidian-callout'),
    'mid-paragraph marker must not create a callout',
  );
  assert.ok(res.html.includes('<blockquote>'), 'blockquote must be preserved');
  assert.ok(res.html.includes('普通引用文本提到'), 'leading text must not be dropped');
  assert.ok(res.html.includes('语法示例'), 'trailing text must not be dropped');

  // 反向变体：段中标记 + 引用多行
  const multi = '> 引用首行\n> 段中说明 [!warning] 不是标记';
  const multiRes = await parseMarkdown(multi);
  assert.ok(
    !multiRes.html.includes('obsidian-callout'),
    'mid-paragraph marker in multi-line quote must not create a callout',
  );
  assert.ok(multiRes.html.includes('引用首行'), 'multi-line quote text must be preserved');

  // 正向：段首标记仍生成 callout（防回归）
  const positive = '> [!TIP]+ 提示标题\n> 展开内容';
  const pos = await parseMarkdown(positive);
  assert.ok(pos.html.includes('obsidian-callout'), 'anchored marker must still create a callout');
  assert.ok(pos.html.includes('提示标题'), 'custom title preserved');
  assert.ok(pos.html.includes('展开内容'), 'callout body preserved');
});

test('[复审-1] callout 的 <p> 探测锚定在当前 blockquote 内：无 <p> 的代码引用块不误判', async () => {
  const { parseMarkdown } = await import('../../src/services/markdownParser.ts');

  // 复现输入：第一个引用块只含代码栅栏（无 <p>），紧邻一个正常 callout。
  // 修复前第一个块会越过自身闭合边界抓取下一个块的首段，导致误判 + 内容重复。
  const md = '> ```\n> code line\n> ```\n\n> [!NOTE]\n> hello world';
  const res = await parseMarkdown(md);

  assert.equal(
    (res.html.match(/hello world/g) || []).length,
    1,
    'hello world 只能出现一次，不得被前一个引用块窃取',
  );
  assert.ok(
    res.html.includes('>code line</code>'),
    '代码引用块内容必须完整保留（pre > code 正文）',
  );
  assert.ok(res.html.includes('<blockquote>'), '无 <p> 的引用块必须原样透传');
  assert.equal(
    (res.html.match(/obsidian-callout/g) || []).length,
    1,
    '只有带 [!NOTE] 的引用块渲染为 callout',
  );

  // 回归：连续两个正常 callout 均正常渲染，互不串扰
  const consecutive = '> [!NOTE]\n> first note\n\n> [!WARNING]\n> second warning';
  const con = await parseMarkdown(consecutive);
  assert.equal(
    (con.html.match(/obsidian-callout/g) || []).length,
    2,
    '连续 callout 必须各自独立渲染',
  );
  assert.ok(con.html.includes('first note'));
  assert.ok(con.html.includes('second warning'));

  // 回归：嵌套 callout 不回归（既有行为）
  const nested = '> [!NOTE] Outer\n>\n> > [!WARNING] Inner\n> > inner body';
  const nes = await parseMarkdown(nested);
  assert.equal((nes.html.match(/obsidian-callout/g) || []).length, 2, '嵌套 callout 必须双层渲染');
  assert.ok(nes.html.includes('inner body'));
});

// [F-D11-04] parseMarkdown().toc 是 Sidebar 目录与标题跳转的唯一数据源。
// 以下用例锁定 heading 树构造（含 >= 弹栈边界）以及 id / targetId /
// data-heading-id 三者的对应关系。预期值一律按文档字面推导，不从实现反算。

interface TocNodeLike {
  id: string;
  title: string;
  level: number;
  targetId?: string;
  children?: TocNodeLike[];
}

/** Pre-order 展平：父节点先于子节点，同级按文档顺序。 */
function flattenToc(items: TocNodeLike[]): TocNodeLike[] {
  const flat: TocNodeLike[] = [];
  for (const item of items) {
    flat.push(item);
    flat.push(...flattenToc(item.children ?? []));
  }
  return flat;
}

const NESTED_TOC_DOC = '# 甲\n\n## 甲1\n\n### 甲1a\n\n## 甲2\n\n# 乙';

test('[F-D11-04] Markdown toc 嵌套层级与 targetId 契约（完整树 deepEqual）', async () => {
  const { parseMarkdown } = await import('../../src/services/markdownParser.ts');

  const result = await parseMarkdown(NESTED_TOC_DOC);

  // 完整树：level、targetId、children 层级与叶子 children: [] 全部锁定。
  assert.deepEqual(result.toc, [
    {
      id: 'heading-0',
      title: '甲',
      level: 1,
      targetId: 'heading-0',
      children: [
        {
          id: 'heading-1',
          title: '甲1',
          level: 2,
          targetId: 'heading-1',
          children: [
            {
              id: 'heading-2',
              title: '甲1a',
              level: 3,
              targetId: 'heading-2',
              children: [],
            },
          ],
        },
        {
          id: 'heading-3',
          title: '甲2',
          level: 2,
          targetId: 'heading-3',
          children: [],
        },
      ],
    },
    {
      id: 'heading-4',
      title: '乙',
      level: 1,
      targetId: 'heading-4',
      children: [],
    },
  ]);

  // 文档顺序的层级序列：甲(1) → 甲1(2) → 甲1a(3) → 甲2(2) → 乙(1)。
  assert.deepEqual(
    flattenToc(result.toc).map(node => node.level),
    [1, 2, 3, 2, 1],
  );

  // 显式嵌套断言，失败时给出比整树 deepEqual 更直观的位置信息。
  assert.equal(result.toc.length, 2, '甲 / 乙 必须是两个根节点');
  assert.deepEqual(
    result.toc.map(node => node.title),
    ['甲', '乙'],
  );
  const jia = result.toc[0];
  assert.ok(jia, '首个根节点必须是甲');
  assert.deepEqual(
    jia.children?.map(node => node.title),
    ['甲1', '甲2'],
    '甲1 / 甲2 必须是甲的兄弟子节点',
  );
  assert.deepEqual(
    jia.children?.[0]?.children?.map(node => node.title),
    ['甲1a'],
    '甲1a 必须嵌在甲1之下',
  );
  assert.deepEqual(jia.children?.[1]?.children, [], '甲2 是叶子，children 为空数组');

  // Markdown 的 toc 节点 targetId 必须与 id 相同（标题跳转的点击目标）。
  const nodes = flattenToc(result.toc);
  assert.equal(nodes.length, 5);
  for (const node of nodes) {
    assert.equal(node.targetId, node.id, `节点 ${node.id} 的 targetId 必须等于 id`);
  }
});

test('[F-D11-04] Markdown toc 边界：跳级标题不产生幻影父节点', async () => {
  const { parseMarkdown } = await import('../../src/services/markdownParser.ts');

  // 首个标题即 h3，随后直接回到 h1：两者都必须是根，丙不能被挂到不存在的 h2 下。
  const skipped = await parseMarkdown('### 丙\n\n# 丁');
  assert.deepEqual(skipped.toc, [
    { id: 'heading-0', title: '丙', level: 3, targetId: 'heading-0', children: [] },
    { id: 'heading-1', title: '丁', level: 1, targetId: 'heading-1', children: [] },
  ]);

  // 反向跳级：h1 后直接 h3。孙必须以父为父节点，而不是被提升为根。
  const down = await parseMarkdown('# 父\n\n### 孙');
  assert.deepEqual(down.toc, [
    {
      id: 'heading-0',
      title: '父',
      level: 1,
      targetId: 'heading-0',
      children: [{ id: 'heading-1', title: '孙', level: 3, targetId: 'heading-1', children: [] }],
    },
  ]);
});

test('[F-D11-04] Markdown toc 边界：连续同级标题保持兄弟关系', async () => {
  const { parseMarkdown } = await import('../../src/services/markdownParser.ts');

  const result = await parseMarkdown('# 父\n\n## 一\n\n## 二\n\n## 三');
  assert.equal(result.toc.length, 1, '只应有一个根节点');
  const parent = result.toc[0];
  assert.ok(parent, '根节点必须存在');
  assert.deepEqual(
    parent.children?.map(child => child.title),
    ['一', '二', '三'],
    '同级标题必须按顺序平铺为兄弟',
  );
  assert.deepEqual(
    parent.children?.map(child => [child.level, child.targetId]),
    [
      [2, 'heading-1'],
      [2, 'heading-2'],
      [2, 'heading-3'],
    ],
  );
  for (const child of parent.children ?? []) {
    assert.deepEqual(child.children, [], '同级叶子节点不得互相嵌套');
  }
});

test('[F-D11-04] Markdown toc targetId 全部出现在 html data-heading-id 中（防 id 漂移）', async () => {
  const { parseMarkdown } = await import('../../src/services/markdownParser.ts');

  const result = await parseMarkdown(NESTED_TOC_DOC);
  const tocTargetIds = flattenToc(result.toc).map(node => {
    assert.ok(node.targetId, `toc 节点 ${node.id} 缺少 targetId`);
    return node.targetId;
  });
  assert.equal(tocTargetIds.length, 5);

  const htmlHeadingIds = new Set<string>();
  for (const match of result.html.matchAll(/data-heading-id="([^"]+)"/g)) {
    htmlHeadingIds.add(match[1]);
  }

  // 每个 targetId 必须能在 html 的 data-heading-id 上找到，否则侧栏点击无反应。
  for (const targetId of tocTargetIds) {
    assert.ok(
      htmlHeadingIds.has(targetId),
      `toc targetId "${targetId}" 在 html 中找不到 data-heading-id`,
    );
  }
  // 唯一 id 数量必须一致：多出来说明 toc 漏节点，少说明 id 漂移。
  assert.equal(htmlHeadingIds.size, tocTargetIds.length);
  assert.deepEqual([...htmlHeadingIds].sort(), [...tocTargetIds].sort());
});

test('[F-D06-05] Markdown toc 标题解码实体并回填数学占位符（Q&A / 公式可读）', async () => {
  const { parseMarkdown } = await import('../../src/services/markdownParser.ts');

  // 覆盖 & 实体、字面 <、行内代码、行内公式 $...$、展示公式 $$...$$。
  const doc = [
    '# Q&A 与 x < y',
    '',
    '## 行内代码 `a & b` 与公式 $E=mc^2$',
    '',
    '### 展示公式 $$x^2 + y^2$$',
    '',
    '## <em>强调</em>标题',
  ].join('\n');
  const result = await parseMarkdown(doc);

  // 目录标题必须是可读纯文本：实体解码、数学占位符回填为原始公式文本。
  assert.equal(result.toc[0].title, 'Q&A 与 x < y');
  assert.equal(result.toc[0].children?.[0]?.title, '行内代码 a & b 与公式 E=mc^2');
  assert.equal(result.toc[0].children?.[0]?.children?.[0]?.title, '展示公式 x^2 + y^2');
  assert.equal(result.toc[0].children?.[1]?.title, '强调标题');

  const allTitles = JSON.stringify(result.toc);
  assert.equal(allTitles.includes('&amp;'), false, 'toc 标题不得残留 HTML 实体');
  assert.equal(allTitles.includes('&lt;'), false, 'toc 标题不得残留 HTML 实体');
  assert.equal(allTitles.includes('%%KATEX'), false, 'toc 标题不得残留 KaTeX 占位符');
  assert.equal(allTitles.includes('katex-display-wrapper'), false, '不得把 KaTeX HTML 当标题');

  // 正文 HTML 路径不变：标题里的行内代码/数学仍正常渲染，实体仍按 marked 输出。
  assert.ok(result.html.includes('<code>a &amp; b</code>'), '标题行内代码必须原样渲染');
  assert.ok(result.html.includes('Q&amp;A 与 x &lt; y'), '正文标题实体输出保持不变');
  assert.ok(result.html.includes('katex-inline-wrapper'), '标题行内公式仍渲染为 KaTeX');
  assert.ok(result.html.includes('katex-display-wrapper'), '标题展示公式仍渲染为 KaTeX');
  assert.equal(result.toc[0].targetId, result.toc[0].id, 'targetId 契约不受标题修复影响');
});
