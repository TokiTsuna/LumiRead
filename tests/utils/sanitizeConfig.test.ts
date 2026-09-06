import test from 'node:test';
import assert from 'node:assert/strict';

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
  assert.deepEqual(shared.FORBID_TAGS, ['script', 'iframe', 'object', 'embed', 'form']);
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
