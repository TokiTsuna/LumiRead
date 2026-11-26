import test from 'node:test';
import assert from 'node:assert/strict';

test('Markdown 装饰标记显式放行，伪造标记不能绕过 HTML 净化', async () => {
  const { MARKDOWN_DOMPURIFY_CONFIG } = await import('../../src/utils/sanitizeConfig.ts');
  const { sanitizeSafe } = await import('../../src/utils/sanitizeFactory.ts');
  const { injectHighlightsSafely } = await import('../../src/utils/documentStream.ts');
  const { JSDOM } = await import('jsdom');
  const html =
    '<h4 data-lumi-decoration="true" onclick="evil()">' +
    '<a href="javascript:evil()">References</a>' +
    '<img src="https://evil.example/tracker" onerror="evil()">' +
    '<script>evil()</script></h4><p>needle</p>';
  const sanitized = sanitizeSafe(html, { ...MARKDOWN_DOMPURIFY_CONFIG, ALLOW_DATA_ATTR: false });
  const injected = injectHighlightsSafely(html, [], 'needle', 'markdown', 1);
  for (const output of [sanitized, injected]) {
    const content = JSDOM.fragment(output);
    const heading = content.querySelector('h4');
    assert.ok(heading);
    assert.equal(heading.getAttribute('data-lumi-decoration'), 'true');
    assert.equal(heading.textContent, 'References');
    assert.equal(content.querySelector('[onclick], [onerror], script'), null);
    assert.equal(content.querySelector('a')?.getAttribute('href'), null);
    assert.equal(content.querySelector('img')?.getAttribute('src'), null);
  }
  assert.equal(
    JSDOM.fragment(injected).querySelector('mark.search-highlight')?.textContent,
    'needle',
  );
});

test('sanitizeAndScopeEpubCss 保留章节安全排版并逐个作用域化选择器', async () => {
  const { sanitizeAndScopeEpubCss } = await import('../../src/utils/sanitizeConfig.ts');
  assert.equal(
    sanitizeAndScopeEpubCss(`
      /* publisher layout */
      .center, p.caption { text-align:center; position:fixed; margin:1em auto; }
      blockquote { border-left:2px solid; font-style:italic; text-indent:2em; }
    `),
    '.epub-content .center, .epub-content p.caption {text-align:center; margin:1em auto}\n' +
      '.epub-content blockquote {border-left:2px solid; font-style:italic; text-indent:2em}',
  );
});

test('sanitizeAndScopeEpubCss 剥离加载规则、覆盖属性与选择器逃逸', async () => {
  const { sanitizeAndScopeEpubCss } = await import('../../src/utils/sanitizeConfig.ts');
  const css = sanitizeAndScopeEpubCss(String.raw`
    @import "https://evil.example/style.css";
    @font-face { font-family:evil; src:url(https://evil.example/font); }
    @media screen { .nested { position:fixed; text-align:right; } }
    @keyframes evil { from { opacity:0; } to { opacity:1; } }
    @page { margin:0; }
    .safe {
      position:fixed; inset:0; z-index:999; transform:scale(100);
      width:expression(alert(1)); border-image:url(javascript:alert(1));
      background-image:url(https://evil.example/image);
      list-style-image:url(\\68ttps://evil.example/escape);
      text-indent:var(--untrusted); padding:1em !important;
      text-align:right; font-weight:700;
    }
    .epub-content + .toolbar, :is(.safe, body), #app, [class], * {
      text-align:left;
    }
  `);
  assert.equal(css, '.epub-content .safe {padding:1em; text-align:right; font-weight:700}');
  assert.equal(sanitizeAndScopeEpubCss('.safe { margin:1em }', '.chapter, body'), '');
  assert.equal(sanitizeAndScopeEpubCss('.safe { margin:1em }', '.chapter + .toolbar'), '');
});

test('sanitizeAndScopeEpubCss 尊重 ReaderSettings 并映射 XHTML 根元素', async () => {
  const { sanitizeAndScopeEpubCss } = await import('../../src/utils/sanitizeConfig.ts');
  const css = sanitizeAndScopeEpubCss(
    `
    html body { color:black; background:white; font:12px serif; font-size:12px;
      font-family:serif; line-height:1; text-align:center; }
    body.chapter > p.caption { background-color:#fff; font-size:10px;
      padding:1em; max-width:90%; border:1px solid; }
    .quote { font-size:8px; color:red; background-color:white; font-style:italic; }
  `,
    '.epub-content .chapter-one',
  );
  assert.equal(
    css,
    '.epub-content .chapter-one {text-align:center}\n' +
      '.epub-content .chapter-one.chapter > p.caption {padding:1em; max-width:90%; border:1px solid}\n' +
      '.epub-content .chapter-one .quote {font-style:italic}',
  );
});

test('sanitizeAndScopeEpubCss 畸形规则 fail-closed，声明不能闭合 style 标签', async () => {
  const { sanitizeAndScopeEpubCss } = await import('../../src/utils/sanitizeConfig.ts');
  assert.equal(sanitizeAndScopeEpubCss(''), '');
  assert.equal(sanitizeAndScopeEpubCss('.broken { text-align:center;'), '');
  assert.equal(sanitizeAndScopeEpubCss('.outer { p { text-align:center; } }'), '');
  assert.equal(sanitizeAndScopeEpubCss('.bad { border:"</style><script>evil</script>"; }'), '');
  assert.equal(
    sanitizeAndScopeEpubCss('.quote { border:";}"; text-align:center; } .next { margin:1em; }'),
    '.epub-content .quote {text-align:center}\n.epub-content .next {margin:1em}',
  );
  assert.equal(sanitizeAndScopeEpubCss('/* unclosed .bad { text-align:right; }'), '');
  assert.equal(
    sanitizeAndScopeEpubCss(
      '.local { background-image:url("blob:http://localhost/image"); }' +
        '.remote { background-image:image-set("https://evil.example/image" 1x); }',
    ),
    '.epub-content .local {background-image:url("blob:http://localhost/image")}',
  );
});

test('Markdown 只保留图片 data URI，剥离可执行文档链接', async () => {
  const { sanitizeSafe } = await import('../../src/utils/sanitizeFactory.ts');
  const { MARKDOWN_DOMPURIFY_CONFIG } = await import('../../src/utils/sanitizeConfig.ts');
  const html = sanitizeSafe(
    '<a href="data:text/html;base64,PHNjcmlwdD4=">bad</a><a href="data:application/xhtml+xml,evil">bad2</a><img src="data:image/png;base64,aGVsbG8=">',
    MARKDOWN_DOMPURIFY_CONFIG,
  );
  assert.ok(!html.includes('data:text/html'));
  assert.ok(!html.includes('data:application'));
  assert.ok(html.includes('data:image/png'));
});

test('94. [M10] 净化配置单一事实源：markdownParser 与 sanitizeConfig 使用同一常量（防漂移）', async () => {
  const sanitizeConfig = await import('../../src/utils/sanitizeConfig.ts');
  const { MARKDOWN_ALLOWED_URI_REGEXP } = await import('../../src/services/markdownParser.ts');

  // 1. sanitizeConfig 是 URI 白名单的唯一事实源，markdownParser 必须 re-export 同一引用
  assert.ok(
    typeof sanitizeConfig.MARKDOWN_ALLOWED_URI_REGEXP !== 'undefined',
    'sanitizeConfig must export MARKDOWN_ALLOWED_URI_REGEXP as the single source of truth',
  );
  assert.equal(
    MARKDOWN_ALLOWED_URI_REGEXP,
    sanitizeConfig.MARKDOWN_ALLOWED_URI_REGEXP,
    'markdownParser must reuse (not duplicate) the shared URI regexp',
  );

  // 2. 共享 markdown 净化配置包含 FORBID 清单与 URI 白名单
  const shared = sanitizeConfig.MARKDOWN_DOMPURIFY_CONFIG;
  assert.ok(shared, 'sanitizeConfig must export MARKDOWN_DOMPURIFY_CONFIG');
  assert.equal(shared.FORBID_TAGS, sanitizeConfig.SHARED_FORBID_TAGS);
  assert.deepEqual(shared.FORBID_ATTR, [
    'onerror',
    'onload',
    'onclick',
    'onmouseover',
    'onfocus',
    'onblur',
    'formaction',
  ]);
  assert.equal(shared.ALLOW_DATA_ATTR, true);
  assert.equal(shared.ALLOWED_URI_REGEXP, sanitizeConfig.MARKDOWN_ALLOWED_URI_REGEXP);
  assert.ok(shared.ADD_ATTR.includes('type'), 'checkbox type attribute must stay whitelisted');
  assert.ok(shared.ADD_ATTR.includes('checked'), 'checkbox checked must stay whitelisted');

  // 3. 白名单行为：协议放行与拦截
  assert.ok(sanitizeConfig.MARKDOWN_ALLOWED_URI_REGEXP.test('data:image/png;base64,123'));
  assert.ok(sanitizeConfig.MARKDOWN_ALLOWED_URI_REGEXP.test('blob:http://localhost/abc'));
  assert.ok(sanitizeConfig.MARKDOWN_ALLOWED_URI_REGEXP.test('mailto:user@example.com'));
  assert.ok(sanitizeConfig.MARKDOWN_ALLOWED_URI_REGEXP.test('tel:10086'));
  assert.ok(!sanitizeConfig.MARKDOWN_ALLOWED_URI_REGEXP.test('javascript:alert(1)'));
});

test('95. [M10] documentStream 二次净化行为与共享配置一致（checkbox 保留 / XSS 拦截 / data: 保留）', async () => {
  const { injectHighlightsSafely } = await import('../../src/utils/documentStream.ts');
  const sanitizeConfig = await import('../../src/utils/sanitizeConfig.ts');

  // 历史修复语义不回归：二次净化必须保留 type="checkbox"（任务清单）
  const withCheckbox = injectHighlightsSafely(
    '<ul><li><input type="checkbox" checked> task</li></ul>',
    [],
    'task',
  );
  assert.ok(
    withCheckbox.includes('type="checkbox"'),
    'documentStream re-sanitization must keep type=checkbox (drift guard)',
  );
  assert.ok(withCheckbox.includes('checked'), 'checkbox checked state must survive');

  // XSS 协议拦截行为与共享白名单一致
  const xss = injectHighlightsSafely('<a href="javascript:alert(1)">x</a>', [], 'x');
  assert.ok(!xss.includes('javascript:'), 'javascript: URI must be stripped in documentStream');

  // data:/blob: 图片与链接行为一致
  const dataImg = injectHighlightsSafely(
    '<p>text</p><img src="data:image/png;base64,AAAA">',
    [],
    'text',
  );
  assert.ok(dataImg.includes('data:image/png'), 'data: image URI must survive');

  // FORBID_TAGS 行为一致（script 剥离）
  const scripty = injectHighlightsSafely('<p>text</p><script>evil()</script>', [], 'text');
  assert.ok(!scripty.includes('<script>'), 'script must be stripped in documentStream');

  // 共享配置常量与 sanitizeConfig 导出一致（防两处清单漂移）
  const { sanitizeSafe } = await import('../../src/utils/sanitizeFactory.ts');
  const sanitizedByShared = sanitizeSafe(
    '<input type="checkbox" checked><a href="javascript:alert(1)">x</a>',
    sanitizeConfig.MARKDOWN_DOMPURIFY_CONFIG,
  );
  assert.ok(sanitizedByShared.includes('type="checkbox"'));
  assert.ok(!sanitizedByShared.includes('javascript:'));
});

test('97. [M14] 远程自动加载资源被拦截：http(s) img/image/use/media 移除并标记', async () => {
  const sanitizeConfig = await import('../../src/utils/sanitizeConfig.ts');
  const { sanitizeSafe } = await import('../../src/utils/sanitizeFactory.ts');

  // 1. 远程 img src 被移除并标记
  const remoteImg = sanitizeSafe(
    '<p>text</p><img src="https://attacker.example/px?id=1" alt="x">',
    sanitizeConfig.MARKDOWN_DOMPURIFY_CONFIG,
  );
  assert.ok(
    !remoteImg.includes('attacker.example'),
    'remote http(s) img src must be stripped (no auto-loading beacon)',
  );
  assert.ok(
    remoteImg.includes('data-lumi-blocked-remote="true"'),
    'blocked element must carry the data-lumi-blocked-remote marker',
  );

  // 2. 本地 data: / blob: 图片不受影响
  const localImg = sanitizeSafe(
    '<p>text</p><img src="data:image/png;base64,AAAA"><img src="blob:http://localhost/abc">',
    sanitizeConfig.MARKDOWN_DOMPURIFY_CONFIG,
  );
  assert.ok(localImg.includes('data:image/png'), 'data: img src must survive');
  assert.ok(localImg.includes('blob:http://localhost/abc'), 'blob: img src must survive');

  // 3. <a href="https://..."> 仍保留（外链点击链路，不自动加载）
  const link = sanitizeSafe(
    '<a href="https://example.com/page">open</a>',
    sanitizeConfig.MARKDOWN_DOMPURIFY_CONFIG,
  );
  assert.ok(link.includes('href="https://example.com/page"'), 'https anchor href must survive');

  // 4. SVG image/use 远程引用同样拦截
  const svgRemote = sanitizeSafe(
    '<svg><image href="https://attacker.example/img.png"></image><use href="https://attacker.example/spr.svg#x"></use></svg>',
    sanitizeConfig.EPUB_DOMPURIFY_CONFIG,
  );
  assert.ok(
    !svgRemote.includes('attacker.example'),
    'remote svg image/use href must be stripped (EPUB chain)',
  );

  // 5. 视频/音频远程 src 拦截
  const media = sanitizeSafe(
    '<video src="http://attacker.example/v.mp4"></video><audio src="https://attacker.example/a.mp3"></audio>',
    sanitizeConfig.MARKDOWN_DOMPURIFY_CONFIG,
  );
  assert.ok(!media.includes('attacker.example'), 'remote video/audio src must be stripped');
});

test('98. [M14] EPUB 与 documentStream 链路拦截远程资源且不误伤本地 blob:/data:', async () => {
  const { sanitizeEpubHtml } = await import('../../src/services/epubParser.ts');
  const { injectHighlightsSafely } = await import('../../src/utils/documentStream.ts');

  // 1. EPUB 链路：远程 img 拦截 + 标记；blob:（解析器重写的本地资源）不受影响
  const epubHtml = sanitizeEpubHtml(
    '<p>c</p><img src="https://attacker.example/t.png"><img src="blob:http://localhost/x"><svg><image xlink:href="blob:http://localhost/y"></image></svg>',
  );
  assert.ok(!epubHtml.includes('attacker.example'), 'remote img must be blocked in EPUB chain');
  assert.ok(epubHtml.includes('data-lumi-blocked-remote="true"'), 'EPUB chain must add marker');
  assert.ok(epubHtml.includes('blob:http://localhost/x'), 'rewritten local blob: img must survive');
  assert.ok(
    epubHtml.includes('blob:http://localhost/y'),
    'rewritten local blob: svg image must survive',
  );

  // 2. EPUB 链路外链保留
  const epubLink = sanitizeEpubHtml('<a href="https://example.com/doc">ext</a>');
  assert.ok(
    epubLink.includes('href="https://example.com/doc"'),
    'EPUB external anchor must survive (click-through feature)',
  );

  // 3. documentStream 二次净化链路同样拦截
  const streamed = injectHighlightsSafely(
    '<p>text</p><img src="https://attacker.example/px">',
    [],
    'text',
  );
  assert.ok(
    !streamed.includes('attacker.example'),
    'documentStream re-sanitization must block remote img too',
  );
  assert.ok(streamed.includes('data-lumi-blocked-remote="true"'));
});

test('[复审-2] 协议相对 //host 与 srcset/poster 自动加载属性同样被拦截且不误伤本地资源', async () => {
  const sanitizeConfig = await import('../../src/utils/sanitizeConfig.ts');
  const { sanitizeSafe } = await import('../../src/utils/sanitizeFactory.ts');

  // 1. 协议相对 //evil.example/x.png 绕过修复：img src 必须被剥离并标记
  const protocolRelative = sanitizeSafe(
    '<p>text</p><img src="//evil.example/x.png" alt="x">',
    sanitizeConfig.MARKDOWN_DOMPURIFY_CONFIG,
  );
  assert.ok(
    !protocolRelative.includes('evil.example'),
    'protocol-relative //host img src must be stripped (beacon equivalent to https)',
  );
  assert.ok(
    protocolRelative.includes('data-lumi-blocked-remote="true"'),
    'protocol-relative blocked img must carry the marker',
  );

  // 2. srcset 中任一候选远程 → 整个 srcset 剥离并标记（img / source）
  const srcsetImg = sanitizeSafe(
    '<p>t</p><img src="/local.png" srcset="/local.png 1x, https://evil.example/hd.png 2x">',
    sanitizeConfig.MARKDOWN_DOMPURIFY_CONFIG,
  );
  assert.ok(!srcsetImg.includes('evil.example'), 'remote srcset candidate must be stripped');
  assert.ok(!srcsetImg.includes('srcset'), 'srcset with remote candidate must be removed whole');
  assert.ok(srcsetImg.includes('data-lumi-blocked-remote="true"'));

  const srcsetSource = sanitizeSafe(
    '<video><source src="local.mp4" srcset="//evil.example/p.webp"></video>',
    sanitizeConfig.MARKDOWN_DOMPURIFY_CONFIG,
  );
  assert.ok(!srcsetSource.includes('evil.example'), 'source srcset remote must be stripped');

  // 3. video poster 远程 → 剥离并标记；本地 poster 保留
  const posterRemote = sanitizeSafe(
    '<video poster="//evil.example/poster.jpg" src="local.mp4"></video>',
    sanitizeConfig.MARKDOWN_DOMPURIFY_CONFIG,
  );
  assert.ok(!posterRemote.includes('evil.example'), 'remote video poster must be stripped');
  assert.ok(posterRemote.includes('data-lumi-blocked-remote="true"'));

  const posterLocal = sanitizeSafe(
    '<video poster="/local-poster.jpg" src="local.mp4"></video>',
    sanitizeConfig.MARKDOWN_DOMPURIFY_CONFIG,
  );
  assert.ok(
    posterLocal.includes('poster="/local-poster.jpg"'),
    'single-slash relative poster must survive',
  );

  // 4. 单斜杠相对路径 / data: / blob: 不误伤，也不得携带屏蔽标记
  const localImg = sanitizeSafe(
    '<p>t</p><img src="/img.png"><img src="data:image/png;base64,AAAA"><img src="blob:http://localhost/abc">',
    sanitizeConfig.MARKDOWN_DOMPURIFY_CONFIG,
  );
  assert.ok(localImg.includes('src="/img.png"'), 'single-slash relative img src must survive');
  assert.ok(localImg.includes('data:image/png'), 'data: img src must survive');
  assert.ok(localImg.includes('blob:http://localhost/abc'), 'blob: img src must survive');
  assert.ok(
    !localImg.includes('data-lumi-blocked-remote'),
    'local resources must not carry the blocked marker',
  );

  // 5. 本地 srcset 保留（不误伤）
  const localSrcset = sanitizeSafe(
    '<p>t</p><img src="/a.png" srcset="/a.png 1x, /b.png 2x">',
    sanitizeConfig.MARKDOWN_DOMPURIFY_CONFIG,
  );
  assert.ok(localSrcset.includes('srcset="/a.png 1x, /b.png 2x"'), 'local-only srcset survives');

  // 6. <a href> 不受影响（设计如此：点击才加载）——协议相对与 https 均保留
  const anchors = sanitizeSafe(
    '<a href="//ext.example/page">a</a><a href="https://ext.example/p">b</a>',
    sanitizeConfig.MARKDOWN_DOMPURIFY_CONFIG,
  );
  assert.ok(
    anchors.includes('href="//ext.example/page"'),
    'anchor protocol-relative href survives',
  );
  assert.ok(anchors.includes('href="https://ext.example/p"'), 'anchor https href survives');
  assert.ok(!anchors.includes('data-lumi-blocked-remote'), 'anchors must never be marked blocked');
});

test('[M10-2] MARKDOWN 与 EPUB 净化配置共享同一 FORBID 集合（防御深度一致）', async () => {
  const sanitizeConfig = await import('../../src/utils/sanitizeConfig.ts');

  // 1. 共享常量存在且内容固定
  assert.deepEqual(sanitizeConfig.SHARED_FORBID_TAGS, [
    'script',
    'iframe',
    'object',
    'embed',
    'form',
    'annotation-xml',
  ]);
  assert.deepEqual(sanitizeConfig.SHARED_FORBID_ATTR, [
    'onerror',
    'onload',
    'onclick',
    'onmouseover',
    'onfocus',
    'onblur',
    'formaction',
  ]);

  // 2. 两份配置必须引用同一常量（防漂移），不得各自维护副本
  assert.equal(
    sanitizeConfig.MARKDOWN_DOMPURIFY_CONFIG.FORBID_TAGS,
    sanitizeConfig.SHARED_FORBID_TAGS,
    'MARKDOWN 配置必须引用共享 FORBID_TAGS',
  );
  assert.equal(
    sanitizeConfig.EPUB_DOMPURIFY_CONFIG.FORBID_TAGS,
    sanitizeConfig.SHARED_FORBID_TAGS,
    'EPUB 配置必须引用共享 FORBID_TAGS（此前缺失，依赖默认值）',
  );
  assert.equal(
    sanitizeConfig.MARKDOWN_DOMPURIFY_CONFIG.FORBID_ATTR,
    sanitizeConfig.SHARED_FORBID_ATTR,
  );
  assert.equal(
    sanitizeConfig.EPUB_DOMPURIFY_CONFIG.FORBID_ATTR,
    sanitizeConfig.SHARED_FORBID_ATTR,
    'EPUB 配置必须引用共享 FORBID_ATTR（此前缺失，依赖默认值）',
  );

  // 3. 行为验证：EPUB 路径对 FORBID 标签与事件属性硬拦截
  const { sanitizeSafe } = await import('../../src/utils/sanitizeFactory.ts');
  const dirty =
    '<p>ok</p><form><input></form><iframe src="https://x"></iframe>' +
    '<img src="blob:x/y" onerror="alert(1)" formaction="https://evil">';
  const out = sanitizeSafe(dirty, sanitizeConfig.EPUB_DOMPURIFY_CONFIG);
  assert.ok(!out.includes('<form'), 'EPUB 净化必须移除 form');
  assert.ok(!out.includes('<iframe'), 'EPUB 净化必须移除 iframe');
  assert.ok(!out.includes('onerror'), 'EPUB 净化必须移除 onerror');
  assert.ok(!out.includes('formaction'), 'EPUB 净化必须移除 formaction');
  assert.ok(out.includes('ok'), '正常内容保留');
});

test('[B-02] 内联 style 声明级白名单：覆盖式布局属性被剥离，展示属性保留', async () => {
  const { sanitizeSafe } = await import('../../src/utils/sanitizeFactory.ts');
  const { MARKDOWN_DOMPURIFY_CONFIG } = await import('../../src/utils/sanitizeConfig.ts');

  const html = sanitizeSafe(
    '<div style="position:fixed;inset:0;z-index:99999;background:#000;color:red">overlay</div>' +
      '<p style="color:blue;font-weight:700;text-decoration:underline;line-height:1.6;background-color:rgba(0,0,0,0.5)">body</p>',
    MARKDOWN_DOMPURIFY_CONFIG,
  );

  // 覆盖/伪装 UI 的定位属性必须整条声明被丢弃
  assert.ok(!html.includes('position'), 'position:fixed must be stripped');
  assert.ok(!html.includes('inset'), 'inset must be stripped');
  assert.ok(!html.includes('z-index'), 'z-index must be stripped');

  // 展示属性保留（属性名小写化，保留作者书写的冒号后间距）
  assert.match(html, /background:\s*#000/, 'background must survive');
  assert.match(html, /color:\s*red/, 'color must survive');
  assert.match(html, /color:\s*blue/);
  assert.match(html, /font-weight:\s*700/);
  assert.match(html, /text-decoration:\s*underline/);
  assert.match(html, /line-height:\s*1\.6/);
  assert.match(html, /background-color:\s*rgba\(0,0,0,0\.5\)/);
  assert.ok(!html.includes('data-lumi-blocked-remote'), 'local content must not be marked blocked');
});

test('[B-02] sanitizeCssDeclarations 纯函数：转义/远程 url 与畸形声明 fail-closed', async () => {
  const { sanitizeCssDeclarations } = await import('../../src/utils/sanitizeConfig.ts');

  assert.equal(sanitizeCssDeclarations(''), '', 'empty style → empty string');
  assert.equal(sanitizeCssDeclarations('not a declaration'), '', 'no colon → empty string');
  assert.equal(
    sanitizeCssDeclarations('position:fixed;inset:0;z-index:1;display:block'),
    '',
    'layout/overlay declarations are all rejected',
  );
  assert.equal(
    sanitizeCssDeclarations('background-image:url(\\68ttps://evil.example/x.png)'),
    '',
    'CSS backslash escape must be rejected',
  );
  assert.equal(
    sanitizeCssDeclarations('background-image:url(https://attacker.example/x.png)'),
    '',
    'remote url() payload must be rejected',
  );
  assert.equal(
    sanitizeCssDeclarations('background-image:url(data:image/png;base64'),
    '',
    'malformed / unclosed url() must be rejected',
  );
  assert.equal(
    sanitizeCssDeclarations('background-image:url(javascript:alert(1))'),
    '',
    'javascript: payload must be rejected',
  );

  // 正常声明与 url() 内的分号不得破坏拆分
  const kept = sanitizeCssDeclarations(
    'color:red;font-family:"Times New Roman";text-decoration:underline;background-image:url(data:image/png;base64,AAAA)',
  );
  assert.match(kept, /color:\s*red/);
  assert.match(kept, /font-family:\s*"Times New Roman"/);
  assert.match(kept, /text-decoration:\s*underline/);
  assert.match(kept, /data:image\/png;base64,AAAA/);
  // 属性名归一化，但作者书写的紧排形式保留（EPUB 内联样式断言依赖）
  assert.ok(kept.startsWith('color:red;'), 'authored colon spacing must be preserved');

  const blobUrl = sanitizeCssDeclarations('background-image:url("blob:http://localhost/x")');
  assert.match(blobUrl, /blob:http:\/\/localhost\/x/);
});

test('[B-02] background-image 仅放行 data:/blob:，远程与 javascript: 声明被剥离且不留文本', async () => {
  const { sanitizeSafe } = await import('../../src/utils/sanitizeFactory.ts');
  const { MARKDOWN_DOMPURIFY_CONFIG } = await import('../../src/utils/sanitizeConfig.ts');

  const html = sanitizeSafe(
    '<div style="background-image:url(blob:http://localhost/abc);background-color:#fff">local</div>' +
      '<div style="background-image:url(https://attacker.example/t.png);color:red">remote</div>' +
      '<div style="background-image:url(javascript:alert(1))">js</div>',
    MARKDOWN_DOMPURIFY_CONFIG,
  );

  assert.ok(html.includes('blob:http://localhost/abc'), 'blob: background-image must survive');
  assert.match(html, /background-color:\s*#fff/);
  assert.ok(!html.includes('attacker.example'), 'remote background-image URL must be gone');
  assert.ok(!html.includes('javascript:'), 'javascript: declaration must be gone');
  assert.match(html, /color:\s*red/, 'other declarations in the same style survive');
});

test('[B-02] EPUB 内联样式（边框/背景/字体/缩进）保留，覆盖式定位属性被剥离', async () => {
  const { sanitizeSafe } = await import('../../src/utils/sanitizeFactory.ts');
  const { EPUB_DOMPURIFY_CONFIG } = await import('../../src/utils/sanitizeConfig.ts');

  const html = sanitizeSafe(
    '<p style="color:red;font-style:italic;text-indent:2em;border-left:4px solid #d97706;' +
      'background-color:rgba(0,0,0,0.03);padding-bottom:.5rem;margin-bottom:1.2rem;line-height:1.8;' +
      'text-align:center;width:100%;height:auto;vertical-align:middle;fill:#fff;stroke:#000">epub text</p>' +
      '<div style="position:absolute;inset:0;z-index:9999;top:0;left:0;background:rgba(0,0,0,.9);' +
      'width:100%;height:100%;display:block;visibility:visible">overlay</div>' +
      '<p style="background-image:url(\'blob:http://localhost/img.png\')">bg</p>' +
      '<mark class="lumi-highlight" style="background-color:#fff3bf">marked</mark>',
    EPUB_DOMPURIFY_CONFIG,
  );

  // 典型 EPUB 行内样式全部保留
  assert.match(html, /color:\s*red/);
  assert.match(html, /font-style:\s*italic/);
  assert.match(html, /text-indent:\s*2em/);
  assert.match(html, /border-left:\s*4px solid #d97706/);
  assert.match(html, /background-color:\s*rgba\(0,0,0,0\.03\)/);
  assert.match(html, /padding-bottom:\s*\.5rem/);
  assert.match(html, /margin-bottom:\s*1\.2rem/);
  assert.match(html, /line-height:\s*1\.8/);
  assert.match(html, /text-align:\s*center/);
  assert.match(html, /width:\s*100%/);
  assert.match(html, /height:\s*auto/);
  assert.match(html, /vertical-align:\s*middle/);
  assert.match(html, /fill:\s*#fff/);
  assert.match(html, /stroke:\s*#000/);
  assert.ok(
    html.includes('border-left:4px solid #d97706'),
    'authored inline-style form must survive verbatim (B-16 guard)',
  );
  assert.ok(html.includes('blob:http://localhost/img.png'), 'blob: background-image must survive');

  // 覆盖式定位/可见性声明全部剥离，背景仍保留
  assert.ok(!html.includes('position'), 'position must be stripped');
  assert.ok(!html.includes('inset'), 'inset must be stripped');
  assert.ok(!html.includes('z-index'), 'z-index must be stripped');
  assert.ok(!html.includes('display:'), 'display must be stripped');
  assert.ok(!html.includes('visibility:'), 'visibility must be stripped');
  assert.match(html, /background:\s*rgba\(0,0,0,\.9\)/);

  // 高亮 mark 仍通过 class 表达样式（不依赖 style 属性）
  assert.ok(html.includes('class="lumi-highlight"'), 'highlight mark class must survive');
});

test('[B-02] 示例 EPUB 内联样式形态保持（与 epubParser B-16 断言等价）', async () => {
  const { sanitizeSafe } = await import('../../src/utils/sanitizeFactory.ts');
  const { EPUB_DOMPURIFY_CONFIG } = await import('../../src/utils/sanitizeConfig.ts');

  // 取自 src/assets/sampleEpub.ts 的 .original / .commentary 内联样式形态。
  const html = sanitizeSafe(
    '<div class="original" style="font-weight:500;padding:1rem;background:rgba(0,0,0,0.03);' +
      'border-left:4px solid #d97706;border-radius:0.375rem;margin-bottom:1.2rem;text-indent:0;">原文</div>' +
      '<p class="commentary" style="margin-bottom:1.2rem;text-indent:2em;font-size:0.95em;opacity:0.9;">释义</p>',
    EPUB_DOMPURIFY_CONFIG,
  );

  assert.ok(html.includes('class="original"'), '.original 类名保留');
  assert.ok(
    html.includes('border-left:4px solid #d97706'),
    '示例书 .original 边框必须以原样内联样式出现在章节 HTML 中（B-16 等价）',
  );
  assert.ok(html.includes('font-size:0.95em'), '.commentary 弱化样式必须内联（B-16 等价）');
  assert.ok(html.includes('text-indent:2em'), '段落首行缩进必须内联（B-16 等价）');
});

test('[C-03] 远程判定覆盖内部空白/https:host/反斜杠 UNC/NUL，且不误伤本地路径', async () => {
  const { sanitizeSafe } = await import('../../src/utils/sanitizeFactory.ts');
  const { MARKDOWN_DOMPURIFY_CONFIG, EPUB_DOMPURIFY_CONFIG } =
    await import('../../src/utils/sanitizeConfig.ts');

  // 1. 内部制表符：浏览器 URL 解析会移除，必须拦截
  const tabbed = sanitizeSafe(
    '<p>t</p><img src="ht\ttps://evil.example/x.png" alt="x">',
    MARKDOWN_DOMPURIFY_CONFIG,
  );
  assert.ok(!tabbed.includes('evil.example'), 'internal-tab remote src must be stripped');
  assert.ok(tabbed.includes('data-lumi-blocked-remote="true"'), 'tab bypass must add marker');

  // 2. 前导 NUL（HTML 解析后成为 U+FFFD）：同样必须拦截
  const nulPrefixed = sanitizeSafe(
    '<p>t</p><img src="\u0000https://evil.example/nul.png">',
    MARKDOWN_DOMPURIFY_CONFIG,
  );
  assert.ok(!nulPrefixed.includes('evil.example'), 'leading-NUL remote src must be stripped');
  assert.ok(nulPrefixed.includes('data-lumi-blocked-remote="true"'), 'NUL bypass must add marker');

  // 3. https:host 无 //：按绝对特殊 URL 解析，必须拦截
  const noSlashes = sanitizeSafe(
    '<p>t</p><img src="https:evil.example/x.png">',
    MARKDOWN_DOMPURIFY_CONFIG,
  );
  assert.ok(!noSlashes.includes('evil.example'), 'https:host without // must be stripped');
  assert.ok(noSlashes.includes('data-lumi-blocked-remote="true"'));

  // 4. 反斜杠 UNC 与协议相对 //host
  const unc = sanitizeSafe(
    '<p>t</p><img src="\\\\evil.example\\x.png">',
    MARKDOWN_DOMPURIFY_CONFIG,
  );
  assert.ok(!unc.includes('evil.example'), 'backslash UNC src must be stripped');
  assert.ok(unc.includes('data-lumi-blocked-remote="true"'));

  const protocolRelative = sanitizeSafe(
    '<p>t</p><img src="//evil.example/x.png">',
    MARKDOWN_DOMPURIFY_CONFIG,
  );
  assert.ok(!protocolRelative.includes('evil.example'), 'protocol-relative src must be stripped');
  assert.ok(protocolRelative.includes('data-lumi-blocked-remote="true"'));

  // 5. 本地路径（含单反斜杠相对路径）/ data: / blob: 均保留且不携带标记
  const local = sanitizeSafe(
    '<p>t</p><img src="/img.png"><img src="img.png"><img src="\\img.png">' +
      '<img src="data:image/png;base64,AAAA"><img src="blob:http://localhost/abc">',
    MARKDOWN_DOMPURIFY_CONFIG,
  );
  assert.ok(local.includes('src="/img.png"'), 'single-slash relative src must survive');
  assert.ok(local.includes('src="img.png"'), 'plain relative src must survive');
  assert.ok(local.includes('src="\\img.png"'), 'single-backslash relative src must survive');
  assert.ok(local.includes('data:image/png;base64,AAAA'), 'data: src must survive');
  assert.ok(local.includes('blob:http://localhost/abc'), 'blob: src must survive');
  assert.ok(
    !local.includes('data-lumi-blocked-remote'),
    'local resources must not carry the blocked marker',
  );

  // 6. input[type=image] 的 src 自动加载；其他 input type 不受影响
  const imageInput = sanitizeSafe(
    '<input type="image" src="https://evil.example/i.png">',
    MARKDOWN_DOMPURIFY_CONFIG,
  );
  assert.ok(!imageInput.includes('evil.example'), 'input[type=image] remote src must be stripped');
  assert.ok(imageInput.includes('data-lumi-blocked-remote="true"'));

  const textInput = sanitizeSafe('<input type="text" src="/local.png">', MARKDOWN_DOMPURIFY_CONFIG);
  assert.ok(textInput.includes('src="/local.png"'), 'input[type=text] src must survive');
  assert.ok(!textInput.includes('data-lumi-blocked-remote'), 'input[type=text] must not be marked');

  // 7. SVG feImage 的 href/xlink:href 自动加载，必须拦截
  const feImage = sanitizeSafe(
    '<svg><feImage href="https://evil.example/a.png" xlink:href="https://evil.example/b.png"></feImage></svg>',
    EPUB_DOMPURIFY_CONFIG,
  );
  assert.ok(!feImage.includes('evil.example'), 'remote feImage href/xlink:href must be stripped');
  assert.ok(feImage.includes('data-lumi-blocked-remote="true"'), 'feImage bypass must add marker');

  // 8. <a href> 行为不变（点击才加载）
  const anchor = sanitizeSafe(
    '<a href="https://example.com/doc">open</a>',
    MARKDOWN_DOMPURIFY_CONFIG,
  );
  assert.ok(anchor.includes('href="https://example.com/doc"'), 'anchor href must survive');
  assert.ok(!anchor.includes('data-lumi-blocked-remote'), 'anchor must never be marked blocked');
});
