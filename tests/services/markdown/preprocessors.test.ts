import test, { before } from 'node:test';
import assert from 'node:assert/strict';

// B-20：KaTeX 动态 chunk 必须在 parseMarkdown 前加载（本文件含未闭合公式用例）。
before(async () => {
  const { preloadKatex } = await import('../../../src/services/markdown/math.ts');
  await preloadKatex();
});

/**
 * Regression coverage for the shared Markdown code protection (F-D06-08) and
 * the single-pass placeholder backfill of the four preprocessors (F-D06-04).
 *
 * The preprocessors share one fence/inline-code scanner: >=3 same-character
 * fences (closing length >= opening length), same-length inline code pairing,
 * and unclosed fences protected through EOF. Code content must always be
 * restored byte-for-byte; `==`, `[[`, `$` and `[^1]` inside code must never be
 * rewritten by the highlight / wikilink / math / footnote passes.
 */

function extractCodePayloads(html: string): string[] {
  const payloads: string[] = [];
  const regex = /data-code="([^"]*)"/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(html)) !== null) {
    payloads.push(decodeURIComponent(match[1]));
  }
  return payloads;
}

test('[F-D06-08] 四个预处理模块复用共享保护：各种围栏内的 ==/[[/$/[^1] 原文逐字保留', async () => {
  const { parseMarkdown } = await import('../../../src/services/markdownParser.ts');

  const specialSyntax = '==不是高亮== [[不是双链]] $不是公式$ [^不是脚注]';

  const cases: { label: string; markdown: string; code: string }[] = [
    {
      label: '4 个反引号围栏',
      markdown: ['````markdown', specialSyntax, '````'].join('\n'),
      code: specialSyntax,
    },
    {
      label: '5 个反引号围栏（内容含 3 个反引号行）',
      markdown: ['`````markdown', '```', specialSyntax, '```', '`````'].join('\n'),
      code: '```\n' + specialSyntax + '\n```',
    },
    {
      label: '闭合围栏长度短于开启围栏时不闭合',
      markdown: ['````', specialSyntax, '```', '尾行内容', '````'].join('\n'),
      code: [specialSyntax, '```', '尾行内容'].join('\n'),
    },
    {
      label: '波浪线 4 连围栏',
      markdown: ['~~~~', specialSyntax, '~~~~'].join('\n'),
      code: specialSyntax,
    },
  ];

  for (const testCase of cases) {
    const result = await parseMarkdown(testCase.markdown);
    assert.equal(
      result.html.includes('obsidian-highlight'),
      false,
      `${testCase.label}：代码块内的 == 不得被改写为高亮`,
    );
    assert.equal(
      result.html.includes('obsidian-wikilink'),
      false,
      `${testCase.label}：代码块内的 [[ ]] 不得被改写为双链`,
    );
    assert.equal(
      result.html.includes('katex'),
      false,
      `${testCase.label}：代码块内的 $ 不得被改写为公式`,
    );
    assert.equal(
      result.html.includes('footnote-ref'),
      false,
      `${testCase.label}：代码块内的 [^1] 不得被改写为脚注引用`,
    );

    const payloads = extractCodePayloads(result.html);
    assert.equal(payloads.length, 1, `${testCase.label}：应恰好渲染一个代码块`);
    assert.equal(payloads[0], testCase.code, `${testCase.label}：代码块原文必须逐字保留`);
  }
});

test('[F-D06-08] 未闭合围栏保护到文末（旧实现只识别成对 3 反引号）', async () => {
  const { parseMarkdown } = await import('../../../src/services/markdownParser.ts');

  const trailing = '==未闭合高亮== [[未闭合双链]] $未闭合公式$ [^未闭合脚注]';
  const markdown = ['# 标题', '', '正常段落 ==真高亮==', '', '````', trailing].join('\n');
  const result = await parseMarkdown(markdown);

  // 围栏之前的内容正常处理
  assert.equal(result.html.includes('obsidian-highlight'), true);
  assert.equal(result.html.includes('真高亮'), true);

  // 围栏之后到文末的内容全部按代码原文保留
  assert.equal(result.html.includes('obsidian-wikilink'), false);
  assert.equal(result.html.includes('katex'), false);
  assert.equal(result.html.includes('footnote-ref'), false);

  const payloads = extractCodePayloads(result.html);
  assert.equal(payloads.length, 1, '未闭合围栏应渲染为唯一的代码块');
  assert.equal(payloads[0], trailing, '未闭合围栏内容必须逐字保留到文末');
});

test('[F-D06-08] 同长度行内代码配对：双反引号与单反引号互不干扰', async () => {
  const { parseMarkdown } = await import('../../../src/services/markdownParser.ts');

  // 双反引号行内代码可包含单个反引号与特殊语法；外面的 ==真高亮== 仍需转换
  const md = '双反引号 ``a ` b ==不转换==`` 与 ==真高亮==';
  const result = await parseMarkdown(md);

  const markCount = (result.html.match(/<mark class="obsidian-highlight/g) || []).length;
  assert.equal(markCount, 1, '仅代码外的 ==真高亮== 渲染为 mark');
  assert.equal(result.html.includes('==不转换=='), true, '双反引号行内代码内容必须原样保留');
});

test('[F-D06-04] 每个预处理器独立复用共享保护且输出逐字还原', async () => {
  const { processObsidianHighlights } =
    await import('../../../src/services/markdown/highlights.ts');
  const { processWikiLinks } = await import('../../../src/services/markdown/wikilinks.ts');
  const { processMath } = await import('../../../src/services/markdown/math.ts');
  const { processFootnotes } = await import('../../../src/services/markdown/footnotes.ts');

  const specialSyntax = '==x== [[doc#h|alias]] $y$ [^1]';
  const markdown = ['正文', '````js', specialSyntax, '````', '行内 `==z==` 与 ``[[in]]``'].join(
    '\n',
  );

  assert.equal(
    processObsidianHighlights(markdown),
    markdown,
    'highlights 预处理器必须逐字还原受保护代码',
  );
  assert.equal(processWikiLinks(markdown), markdown, 'wikilinks 预处理器必须逐字还原受保护代码');
  assert.equal(processMath(markdown).processed, markdown, 'math 预处理器必须逐字还原受保护代码');
  assert.equal(processFootnotes(markdown), markdown, 'footnotes 预处理器必须逐字还原受保护代码');
});

test('[F-D06-04] 大量代码块（含特殊语法）单次回填后输出一致', async () => {
  const { parseMarkdown } = await import('../../../src/services/markdownParser.ts');

  const blockCount = 40;
  const lines: string[] = ['# 多代码块文档', ''];
  const expectedPayloads: string[] = [];
  for (let i = 0; i < blockCount; i++) {
    const code = `const ${i} = "==h${i}== [[w${i}]] $m${i}$ [^f${i}]";`;
    expectedPayloads.push(code);
    if (i % 2 === 0) {
      lines.push('```js', code, '```', '');
    } else {
      lines.push('````ts', code, '````', '');
    }
  }
  lines.push('结尾 ==真高亮==');

  const result = await parseMarkdown(lines.join('\n'));

  const payloads = extractCodePayloads(result.html);
  assert.deepEqual(payloads, expectedPayloads, '全部代码块必须逐字保留且顺序不变');

  // 代码块外的真实语法仍生效，代码块内的语法不泄漏
  assert.equal(result.html.includes('obsidian-highlight'), true);
  assert.equal(result.html.includes('真高亮'), true);
  assert.equal(result.html.includes('obsidian-wikilink'), false);
  assert.equal(result.html.includes('katex'), false);
  assert.equal(result.html.includes('footnote-ref'), false);
});

test('Markdown 同一脚注多次引用的 DOM id 唯一且每个返回链接指向对应引用', async () => {
  const { parseMarkdown } = await import('../../../src/services/markdownParser.ts');
  const { JSDOM } = await import('jsdom');
  const result = await parseMarkdown(
    '首次[^1]、再次[^1]与第三次[^1]。\n\n[^1]: 同一条脚注。\n[^unused]: 未引用脚注。',
  );
  const fragment = JSDOM.fragment(result.html);
  const refs = [...fragment.querySelectorAll('.footnote-ref')];
  const ids = [...fragment.querySelectorAll('[id]')].map(element => element.id);

  assert.deepEqual(
    refs.map(ref => ref.id),
    ['fnref-1', 'fnref-1-2', 'fnref-1-3'],
  );
  assert.equal(new Set(ids).size, ids.length, '脚注与引用都拥有唯一的 DOM id');
  assert.deepEqual(
    refs.map(ref => ref.getAttribute('href')),
    ['#fn-1', '#fn-1', '#fn-1'],
  );
  assert.deepEqual(
    refs.map(ref => ref.textContent),
    ['[1]', '[1]', '[1]'],
  );
  const backrefs = [...fragment.querySelectorAll('#fn-1 .footnote-backref')];
  assert.deepEqual(
    backrefs.map(ref => ref.getAttribute('href')),
    ['#fnref-1', '#fnref-1-2', '#fnref-1-3'],
  );
  for (const ref of backrefs) {
    assert.equal(ref.getAttribute('href'), `#fnref-${ref.getAttribute('data-footnote-backref')}`);
  }
  assert.equal(fragment.querySelectorAll('#fn-unused .footnote-backref').length, 0);
});

test('Markdown 重复引用的 ID 后缀不与其他脚注标识符碰撞', async () => {
  const { parseMarkdown } = await import('../../../src/services/markdownParser.ts');
  const { JSDOM } = await import('jsdom');
  const result = await parseMarkdown(
    '正文[^foo][^foo][^foo-2][^foo-3][^foo]。\n\n[^foo]: 注一\n[^foo-2]: 注二\n[^foo-3]: 注三',
  );
  const fragment = JSDOM.fragment(result.html);
  const refs = [...fragment.querySelectorAll('.footnote-ref')];
  const ids = [...fragment.querySelectorAll('[id]')].map(element => element.id);

  assert.equal(new Set(ids).size, ids.length);
  assert.equal(refs[0].id, 'fnref-foo');
  assert.equal(refs[2].id, 'fnref-foo-2');
  assert.equal(refs[3].id, 'fnref-foo-3');
  for (const ref of fragment.querySelectorAll('.footnote-backref')) {
    const targetId = ref.getAttribute('href')?.slice(1);
    assert.ok(targetId && refs.some(ref => ref.id === targetId));
    assert.equal(ref.getAttribute('href'), `#fnref-${ref.getAttribute('data-footnote-backref')}`);
  }
});

test('Markdown 孤立的 $$ 不跨空段落或章节标题吞噬正文', async () => {
  const { processMath } = await import('../../../src/services/markdown/math.ts');
  const { parseMarkdown } = await import('../../../src/services/markdownParser.ts');
  const cases = [
    '脚本进程变量 $$ 的说明。\n\n后面的普通段落含 $$，不是公式。',
    '$$\n第一段小说正文。\n \t\n第二段小说正文。\n$$',
    '$$\n第一段小说正文。\n\n# 第二章\n\n后续正文。\n$$',
    ...Array.from(
      { length: 6 },
      (_, index) => `$$未闭合\n${'#'.repeat(index + 1)} 第二章\n后续正文$$`,
    ),
    '脚本变量 $$甲\n\n乙$$ 与 $z$。',
  ];

  for (const markdown of cases) {
    for (const newline of ['\n', '\r\n']) {
      const input = markdown.replace(/\n/g, newline);
      const math = processMath(input);
      const result = await parseMarkdown(input);
      assert.ok(
        ![...math.mathMap.values()].some(html => html.includes('katex-display-wrapper')),
        input,
      );
      assert.ok(!result.html.includes('katex-display-wrapper'), input);
      if (!input.includes('$z$')) {
        assert.equal(math.processed, input, '拒绝的 $$ 保留字面文本，不降级为行内公式');
        assert.equal(math.mathMap.size, 0);
      } else {
        assert.deepEqual([...math.mathTextMap.values()], ['z']);
      }
      if (input.includes('第二章')) {
        assert.equal(result.toc[0]?.title, '第二章', '章节标题仍进入 TocItem');
        assert.ok(result.searchText.includes('后续正文'), '章节正文仍可搜索');
      }
    }
  }
});

test('Markdown 独立围栏、段内多行展示公式与行内公式正常渲染且不吞掉相邻段落', async () => {
  const { processMath } = await import('../../../src/services/markdown/math.ts');
  const { parseMarkdown } = await import('../../../src/services/markdownParser.ts');
  const markdown = [
    '# 第一章',
    '',
    '  $$  ',
    'a + b = c',
    'x + y = z',
    '  $$  ',
    '',
    '正文 $$u +',
    'v$$ 与 $w$。',
    '',
    '# 第二章',
    '',
    '$$q^2$$',
    '',
    '后续正文。',
  ].join('\n');

  for (const newline of ['\n', '\r\n']) {
    const input = markdown.replace(/\n/g, newline);
    const math = processMath(input);
    const result = await parseMarkdown(input);
    assert.deepEqual(
      [...math.mathTextMap.values()].map(equation => equation.replace(/\r\n/g, '\n')).sort(),
      ['a + b = c\nx + y = z', 'q^2', 'u +\nv', 'w'].sort(),
    );
    assert.equal((result.html.match(/katex-display-wrapper/g) ?? []).length, 3);
    assert.equal((result.html.match(/katex-inline-wrapper/g) ?? []).length, 1);
    assert.deepEqual(
      result.toc.map(item => item.title),
      ['第一章', '第二章'],
    );
    assert.ok(result.searchText.includes('后续正文'));
  }
});
