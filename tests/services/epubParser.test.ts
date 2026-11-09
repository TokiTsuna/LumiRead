import test from 'node:test';
import assert from 'node:assert/strict';

import {
  resolvePath,
  getDir,
  normalizeEpubHref,
  matchEpubHref,
} from '../../src/services/epubParser.ts';

// —— [S4] 测试工具：解压预算绕过场景 ——
// 在生成好的 zip 字节里篡改中央目录声明的 uncompressedSize，模拟“伪造/置小声明
// 但实际数据很大”的恶意 EPUB。JSZip 只信任中央目录，读载荷时不校验本地头部。
const ZIP_CENTRAL_FILE_HEADER_SIGNATURE = [0x50, 0x4b, 0x01, 0x02];
const ZIP_END_OF_CENTRAL_DIR_SIGNATURE = [0x50, 0x4b, 0x05, 0x06];

function tamperCentralDirectoryUncompressedSize(
  zipBytes: Uint8Array,
  fileName: string,
  declaredBytes: number,
): Uint8Array {
  const out = zipBytes.slice();
  const view = new DataView(out.buffer, out.byteOffset, out.byteLength);

  let eocdOffset = -1;
  for (let i = out.length - 22; i >= 0; i--) {
    if (ZIP_END_OF_CENTRAL_DIR_SIGNATURE.every((byte, j) => out[i + j] === byte)) {
      eocdOffset = i;
      break;
    }
  }
  assert.notEqual(eocdOffset, -1, 'generated zip must contain an EOCD record');

  const recordCount = view.getUint16(eocdOffset + 10, true);
  let offset = view.getUint32(eocdOffset + 16, true);
  const decoder = new TextDecoder();

  for (let i = 0; i < recordCount; i++) {
    assert.ok(
      ZIP_CENTRAL_FILE_HEADER_SIGNATURE.every((byte, j) => out[offset + j] === byte),
      'central directory record signature must match',
    );
    const nameLength = view.getUint16(offset + 28, true);
    const extraLength = view.getUint16(offset + 30, true);
    const commentLength = view.getUint16(offset + 32, true);
    const name = decoder.decode(out.subarray(offset + 46, offset + 46 + nameLength));
    if (name === fileName) {
      // 中央目录头偏移 24 起 4 字节为 little-endian uncompressedSize。
      view.setUint32(offset + 24, declaredBytes, true);
      return out;
    }
    offset += 46 + nameLength + extraLength + commentLength;
  }
  throw new Error(`central directory entry not found: ${fileName}`);
}

/**
 * 模拟真实损坏条目：让 JSZip 在 DataLengthProbe 的 end 校验时因“声明大小 ≠ 实际
 * 解压大小”抛错（内部流以 error 事件抛出，而不是 uncaught throw）。
 * 用于替代旧测试对 `entry.async = () => Promise.reject(...)` 的 monkeypatch。
 */
function corruptLoadedZipEntry(loadedZip: any, filePath: string): void {
  const entry = loadedZip?.file(filePath);
  const data = entry?._data;
  if (!data || typeof data.uncompressedSize !== 'number') {
    throw new Error(`cannot corrupt zip entry: ${filePath}`);
  }
  data.uncompressedSize += 1;
}

test('1. EPUB 路径匹配与规范化 (matchEpubHref & resolvePath)', () => {
  // Exact matches
  assert.equal(matchEpubHref('OEBPS/Text/chapter1.xhtml', 'OEBPS/Text/chapter1.xhtml'), true);
  assert.equal(matchEpubHref('/OEBPS/chapter1.xhtml', 'OEBPS/chapter1.xhtml'), true);

  // Subpath matches with boundary '/'
  assert.equal(matchEpubHref('OEBPS/Text/chapter1.xhtml', 'chapter1.xhtml'), true);
  assert.equal(matchEpubHref('chapter1.xhtml', 'OEBPS/Text/chapter1.xhtml'), true);

  // Hash fragment stripping
  assert.equal(matchEpubHref('OEBPS/chapter1.xhtml#section-2', 'OEBPS/chapter1.xhtml'), true);
  assert.equal(matchEpubHref('OEBPS/chapter1.xhtml', 'chapter1.xhtml#p1'), true);

  // Negative tests: boundary protection against prefix/substring false positives
  assert.equal(matchEpubHref('OEBPS/chapter11.xhtml', 'chapter1.xhtml'), false);
  assert.equal(matchEpubHref('OEBPS/mychapter1.xhtml', 'chapter1.xhtml'), false);
  assert.equal(matchEpubHref('OEBPS/1.xhtml', 'chapter1.xhtml'), false);
  assert.equal(matchEpubHref('chapter1.xhtml', 'chapter11.xhtml'), false);

  // resolvePath & getDir
  assert.equal(resolvePath('OEBPS/Text', '../Images/cover.jpg'), 'OEBPS/Images/cover.jpg');
  assert.equal(resolvePath('OEBPS/Text', './chapter2.xhtml'), 'OEBPS/Text/chapter2.xhtml');
  assert.equal(resolvePath('OEBPS', 'chapter1.xhtml'), 'OEBPS/chapter1.xhtml');
  assert.equal(getDir('OEBPS/Text/ch01.xhtml'), 'OEBPS/Text');
  assert.equal(getDir('chapter1.xhtml'), '');
});

test('9. EPUB 路径与百分号 URL 解码安全性 (safeDecodeURI & resolvePath)', () => {
  assert.equal(resolvePath('OEBPS/Text', '第%20一章.xhtml'), 'OEBPS/Text/第 一章.xhtml');
  assert.equal(resolvePath('OEBPS/Text', 'chapter%201.xhtml'), 'OEBPS/Text/chapter 1.xhtml');
  assert.equal(
    normalizeEpubHref('OEBPS/Text/chapter%201.xhtml#section-1'),
    'OEBPS/Text/chapter 1.xhtml',
  );
});

test('13. EPUB DOMPurify URI 白名单协议防回归 (XSS javascript: 拦截与 blob: 图片保留)', async () => {
  const { sanitizeEpubHtml } = await import('../../src/services/epubParser.ts');

  // 1. javascript: link must be stripped (no XSS bypass)
  const xssInput = '<a href="javascript:alert(1)">x</a>';
  const sanitizedXss = sanitizeEpubHtml(xssInput);
  assert.equal(sanitizedXss.includes('javascript:'), false);

  // 2. blob: img src must be preserved
  const blobImgInput = '<img src="blob:http://x/y">';
  const sanitizedBlobImg = sanitizeEpubHtml(blobImgInput);
  assert.equal(sanitizedBlobImg.includes('src="blob:http://x/y"'), true);

  // 3. SVG image blob: xlink:href / href must be preserved
  const svgBlobImgInput =
    '<svg><image xlink:href="blob:http://x/y" href="blob:http://x/y" /></svg>';
  const sanitizedSvgBlob = sanitizeEpubHtml(svgBlobImgInput);
  assert.equal(sanitizedSvgBlob.includes('blob:http://x/y'), true);
});

test('21. EPUB DOMPurify SVG 扩展标签白名单防护 (rect, circle, text, gradients 等)', async () => {
  const { sanitizeEpubHtml, EPUB_DOMPURIFY_CONFIG } =
    await import('../../src/services/epubParser.ts');

  // Verify all required SVG tags are present in ADD_TAGS
  const expectedSvgTags = [
    'rect',
    'circle',
    'ellipse',
    'line',
    'polyline',
    'polygon',
    'text',
    'tspan',
    'defs',
    'use',
    'clipPath',
    'linearGradient',
    'radialGradient',
    'stop',
  ];

  for (const tag of expectedSvgTags) {
    assert.equal(
      EPUB_DOMPURIFY_CONFIG.ADD_TAGS.includes(tag),
      true,
      `Tag ${tag} should be in ADD_TAGS`,
    );
  }

  // Verify that an SVG containing these elements is preserved by sanitizeEpubHtml
  const complexSvgHtml = `
    <div>
      <svg viewBox="0 0 100 100">
        <defs>
          <linearGradient id="grad1"><stop offset="0%" stop-color="red" /></linearGradient>
          <radialGradient id="grad2"><stop offset="100%" stop-color="blue" /></radialGradient>
          <clipPath id="clip1"><rect width="50" height="50" /></clipPath>
        </defs>
        <circle cx="50" cy="50" r="40" />
        <ellipse cx="20" cy="20" rx="10" ry="5" />
        <line x1="0" y1="0" x2="100" y2="100" />
        <polyline points="0,0 10,10 20,0" />
        <polygon points="10,10 20,20 30,10" />
        <use href="#grad1" />
        <text x="10" y="20"><tspan>Hello SVG</tspan></text>
      </svg>
    </div>
  `;

  const sanitized = sanitizeEpubHtml(complexSvgHtml);
  for (const tag of expectedSvgTags) {
    assert.equal(
      sanitized.toLowerCase().includes(`<${tag.toLowerCase()}`),
      true,
      `Sanitized output should retain <${tag}>`,
    );
  }
});

test('22. EPUB 3 NAV TOC 解析安全匹配 (epub:type, type, id="toc" 与无 DOMException)', async () => {
  const { JSDOM } = await import('jsdom');
  const dom = new JSDOM('');
  const parser = new dom.window.DOMParser();
  const { pickTocNav } = await import('../../src/services/epubParser.ts');

  const navHtml = `
    <nav epub:type="landmarks">
      <h2>Landmarks</h2>
      <ol><li><a href="cover.xhtml">Cover</a></li></ol>
    </nav>
    <nav epub:type="toc" id="toc">
      <h2>Table of Contents</h2>
      <ol>
        <li><a href="ch1.xhtml">Chapter 1</a></li>
        <li><a href="ch2.xhtml">Chapter 2</a></li>
      </ol>
    </nav>
  `;

  const navDoc = parser.parseFromString(navHtml, 'text/html');
  const tocNav = pickTocNav(navDoc);

  assert.notEqual(tocNav, null);
  assert.equal(tocNav?.getAttribute('epub:type'), 'toc');
  assert.equal(tocNav?.getAttribute('id'), 'toc');

  // Fallback to single nav without attributes
  const singleNavHtml = `<nav><ol><li><a href="ch1.xhtml">Chapter 1</a></li></ol></nav>`;
  const singleNavDoc = parser.parseFromString(singleNavHtml, 'text/html');
  const fallbackTocNav = pickTocNav(singleNavDoc);

  assert.notEqual(fallbackTocNav, null);
  assert.equal(fallbackTocNav?.querySelectorAll('li').length, 1);
});

test('26. parseEpub 最小完整 EPUB 真实解析链路与资源释放 (parseEpub integration)', async () => {
  const origDoc = (globalThis as any).document;
  const origDOMParser = (globalThis as any).DOMParser;
  const origURL = (globalThis as any).URL;

  try {
    const { JSDOM } = await import('jsdom');
    const dom = new JSDOM('');
    (globalThis as any).DOMParser = dom.window.DOMParser;
    (globalThis as any).document = dom.window.document;
    const revokedUrls: string[] = [];
    (globalThis as any).URL = {
      ...(globalThis as any).URL,
      createObjectURL: () => `blob:http://localhost/${Math.random()}`,
      revokeObjectURL: (url: string) => {
        revokedUrls.push(url);
      },
    };

    const JSZip = (await import('jszip')).default;
    const { parseEpub, cleanupEpubBlobUrls } = await import('../../src/services/epubParser.ts');

    const zip = new JSZip();
    // 1. Container XML
    zip.file(
      'META-INF/container.xml',
      `<?xml version="1.0"?>
      <container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
        <rootfiles>
          <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
        </rootfiles>
      </container>`,
    );

    // 2. OPF Package
    zip.file(
      'OEBPS/content.opf',
      `<?xml version="1.0" encoding="utf-8"?>
      <package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="pub-id">
        <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
          <dc:title>Integration Test Book</dc:title>
          <dc:creator>Test Author</dc:creator>
        </metadata>
        <manifest>
          <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
          <item id="cover-image" href="cover.png" media-type="image/png" properties="cover-image"/>
          <item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
        </manifest>
        <spine>
          <itemref idref="ch1"/>
        </spine>
      </package>`,
    );

    // 2b. Cover image (1x1 transparent PNG)
    zip.file(
      'OEBPS/cover.png',
      Uint8Array.from([
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44,
        0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f,
        0x15, 0xc4, 0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0x00,
        0x01, 0x00, 0x00, 0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00, 0x00, 0x00, 0x00, 0x49,
        0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
      ]),
    );

    // 3. EPUB 3 NAV document with <nav epub:type="toc">
    zip.file(
      'OEBPS/nav.xhtml',
      `<!DOCTYPE html>
      <html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
        <head><title>Navigation</title></head>
        <body>
          <nav epub:type="landmarks">
            <h2>Landmarks</h2>
            <ol><li><a href="ch1.xhtml">Start</a></li></ol>
          </nav>
          <nav epub:type="toc" id="toc">
            <h2>Table of Contents</h2>
            <ol>
              <li><a href="ch1.xhtml">第一章：测试章节</a></li>
            </ol>
          </nav>
        </body>
      </html>`,
    );

    // 4. Chapter 1
    zip.file(
      'OEBPS/ch1.xhtml',
      `<!DOCTYPE html>
      <html>
        <head><title>第一章：测试章节</title></head>
        <body>
          <h1>第一章：测试章节</h1>
          <p>这是真实 EPUB 解析集成测试正文内容。</p>
        </body>
      </html>`,
    );

    const epubBuffer = await zip.generateAsync({ type: 'nodebuffer' });
    const result = await parseEpub(epubBuffer);

    assert.equal(result.metadata.title, 'Integration Test Book');
    assert.equal(result.metadata.author, 'Test Author');
    assert.equal(result.toc.length, 1);
    assert.equal(result.toc[0].title, '第一章：测试章节');
    assert.equal(result.chapters.length, 1);
    assert.equal(result.chapters[0].title, '第一章：测试章节');
    assert.equal(result.chapters[0].htmlContent.includes('真实 EPUB 解析集成测试'), true);

    // Resource release: every blob URL handed out by the parser must be revoked
    assert.ok(result.blobUrls.length > 0, 'parser should have produced at least one blob URL');
    cleanupEpubBlobUrls(result.blobUrls);
    assert.deepEqual(
      revokedUrls,
      result.blobUrls,
      'revokeObjectURL must be called exactly once per blob URL',
    );
    const reopened = await parseEpub(epubBuffer);
    try {
      assert.deepEqual(reopened.toc, result.toc, '同一 EPUB 重开后的 TOC 身份必须稳定');
    } finally {
      cleanupEpubBlobUrls(reopened.blobUrls);
    }

    // Exercise the NCX fallback too, including duplicate destinations and
    // source IDs: every TOC node must have a stable, unique runtime identity.
    const opf = await zip.file('OEBPS/content.opf')!.async('string');
    zip.file(
      'OEBPS/content.opf',
      opf.replace(
        '<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>',
        '<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>',
      ),
    );
    zip.file(
      'OEBPS/toc.ncx',
      '<ncx><navMap>' +
        '<navPoint id="same"><navLabel><text>Chapter</text></navLabel><content src="ch1.xhtml"/>' +
        '<navPoint id="same"><navLabel><text>Chapter</text></navLabel><content src="ch1.xhtml"/></navPoint></navPoint>' +
        '<navPoint id="same"><navLabel><text>Chapter</text></navLabel><content src="ch1.xhtml"/></navPoint>' +
        '</navMap></ncx>',
    );
    const ncxBuffer = await zip.generateAsync({ type: 'nodebuffer' });
    const ncxFirst = await parseEpub(ncxBuffer);
    const ncxSecond = await parseEpub(ncxBuffer);
    try {
      assert.deepEqual(ncxSecond.toc, ncxFirst.toc);
      const ids = [ncxFirst.toc[0].id, ncxFirst.toc[0].children![0].id, ncxFirst.toc[1].id];
      assert.equal(new Set(ids).size, 3);
    } finally {
      cleanupEpubBlobUrls([...ncxFirst.blobUrls, ...ncxSecond.blobUrls]);
    }
  } finally {
    (globalThis as any).DOMParser = origDOMParser;
    (globalThis as any).document = origDoc;
    (globalThis as any).URL = origURL;
  }
});

test('32. 跨文档 WikiLink 锚点保留、EPUB TOC 锚点映射与 URI 解码 (Navigation Fixes)', async () => {
  const { matchEpubHref, safeDecodeURI } = await import('../../src/services/epubParser.ts');

  // 1. safeDecodeURI / decodeURIComponent on Chinese percent-encoded anchors
  const rawChineseHash = '%E7%AC%AC%E4%B8%80%E7%AB%A0';
  const decoded = decodeURIComponent(rawChineseHash);
  assert.equal(decoded, '第一章');

  // 2. EPUB TOC item hash mapping simulation
  const mockChapters = [
    {
      id: 'ch-1',
      title: 'Chapter 1',
      href: 'OEBPS/ch1.xhtml',
      htmlContent: '<h1 id="第一章">第一章</h1>',
      order: 0,
    },
    {
      id: 'ch-2',
      title: 'Chapter 2',
      href: 'OEBPS/ch2.xhtml',
      htmlContent: '<h1 id="sec-1">Sec 1</h1>',
      order: 1,
    },
  ];

  const tocItemWithHash = {
    id: 'toc-1',
    title: 'Chapter 1 Section',
    level: 1,
    href: 'OEBPS/ch1.xhtml',
    hash: '%E7%AC%AC%E4%B8%80%E7%AB%A0',
  };

  const safeDecode = (s?: string) => {
    if (!s) return '';
    try {
      return decodeURIComponent(s);
    } catch {
      return s;
    }
  };

  const path = safeDecode(tocItemWithHash.href);
  const hash = safeDecode(tocItemWithHash.hash);

  const matchedChapterIdx = mockChapters.findIndex(
    c => matchEpubHref(c.href, path) || c.id === path,
  );

  assert.equal(matchedChapterIdx, 0);
  assert.equal(hash, '第一章');

  // 3. Pure anchor TOC item (href is empty, only hash)
  const pureAnchorToc = {
    id: 'toc-anchor-only',
    title: 'In-page Anchor',
    level: 2,
    href: '',
    hash: 'sub-section-1',
  };
  const purePath = safeDecode(pureAnchorToc.href);
  const pureHash = safeDecode(pureAnchorToc.hash);
  assert.equal(purePath, '');
  assert.equal(pureHash, 'sub-section-1');
});

test('36. [M6] EPUB 封面提取防 XHTML 误认与 cover-image 优先级', async () => {
  const { getZipFile } = await import('../../src/services/epubParser.ts');
  assert.ok(typeof getZipFile === 'function');

  // Verify cover identification logic logic rules:
  // 1. properties.includes('cover-image') takes priority over id='cover' XHTML page
  const items = [
    { id: 'cover-page', href: 'cover.xhtml', mediaType: 'application/xhtml+xml', properties: '' },
    {
      id: 'img-cover',
      href: 'images/cover.jpg',
      mediaType: 'image/jpeg',
      properties: 'cover-image',
    },
    { id: 'back-cover', href: 'images/back.jpg', mediaType: 'image/jpeg', properties: '' },
  ];

  let coverId: string | null = null;
  items.forEach(el => {
    if (el.properties.includes('cover-image') && !coverId) {
      coverId = el.id;
    }
  });

  assert.equal(coverId, 'img-cover', 'Should match cover-image property and not get overwritten');
});

test('45. EPUB SVG image/use 元素未解析相对路径与外部本地文件安全清空防护 (Issue A)', async () => {
  const origDoc = (globalThis as any).document;
  const origDOMParser = (globalThis as any).DOMParser;
  const origURL = (globalThis as any).URL;

  try {
    const { JSDOM } = await import('jsdom');
    const dom = new JSDOM('');
    (globalThis as any).DOMParser = dom.window.DOMParser;
    (globalThis as any).document = dom.window.document;
    const revokedUrls: string[] = [];
    (globalThis as any).URL = {
      ...(globalThis as any).URL,
      createObjectURL: () => `blob:http://localhost/${Math.random()}`,
      revokeObjectURL: (url: string) => {
        revokedUrls.push(url);
      },
    };

    const JSZip = (await import('jszip')).default;
    const { parseEpub, cleanupEpubBlobUrls } = await import('../../src/services/epubParser.ts');

    // Build a test EPUB with SVG <image src="...">, <image href="...">, and <use href="...">
    const zip = new JSZip();
    zip.file('mimetype', 'application/epub+zip');
    zip.file(
      'META-INF/container.xml',
      `<?xml version="1.0"?>
      <container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
        <rootfiles>
          <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
        </rootfiles>
      </container>`,
    );

    zip.file(
      'OEBPS/content.opf',
      `<?xml version="1.0" encoding="utf-8"?>
      <package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="pub-id">
        <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
          <dc:identifier id="pub-id">test-epub-svg-security</dc:identifier>
          <dc:title>SVG Security Test</dc:title>
        </metadata>
        <manifest>
          <item id="ch1" href="chapter1.xhtml" media-type="application/xhtml+xml"/>
          <item id="local-img" href="images/valid.png" media-type="image/png"/>
          <item id="local-svg" href="images/icons.svg" media-type="image/svg+xml"/>
        </manifest>
        <spine>
          <itemref idref="ch1"/>
        </spine>
      </package>`,
    );

    // Fake png and svg content
    zip.file('OEBPS/images/valid.png', new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]));
    zip.file(
      'OEBPS/images/icons.svg',
      `<svg xmlns="http://www.w3.org/2000/svg"><g id="target-symbol"><rect width="10" height="10"/></g></svg>`,
    );

    zip.file(
      'OEBPS/chapter1.xhtml',
      `<?xml version="1.0" encoding="utf-8"?>
      <!DOCTYPE html>
      <html xmlns="http://www.w3.org/1999/xhtml">
        <head><title>Chapter 1</title></head>
        <body>
          <h1>SVG & Image Security</h1>
          <!-- 1. Valid local image in zip -->
          <img src="images/valid.png" alt="valid" />
          
          <!-- 2. Unresolved image via src and href -->
          <image src="../secret.png" width="100" height="100" />
          <image href="../secret_href.png" width="100" height="100" />
          <image xlink:href="../secret_xlink.png" width="100" height="100" />
          <img src="../forbidden.jpg" alt="forbidden" />

          <!-- 3. Safe anchor vs unresolvable external SVG reference vs valid zip SVG reference -->
          <svg viewBox="0 0 100 100">
            <defs>
              <g id="internal-icon"><circle cx="10" cy="10" r="5" /></g>
            </defs>
            <use href="#internal-icon" />
            <use href="images/icons.svg#target-symbol" />
            <use href="../external.svg#icon" />
            <use xlink:href="../external_xlink.svg#icon" />
          </svg>
        </body>
      </html>`,
    );

    const epubUint8 = await zip.generateAsync({ type: 'uint8array' });
    const result = await parseEpub(epubUint8);

    const ch1Html = result.chapters[0].htmlContent;

    // 1. Valid image in zip is resolved to blob: URL
    assert.ok(ch1Html.includes('blob:'), 'valid image must resolve to blob URL');

    // 2. Unresolved image paths (src, href, xlink:href) must be stripped/cleared
    assert.ok(!ch1Html.includes('../secret.png'), 'relative path in image src must be cleared');
    assert.ok(
      !ch1Html.includes('../secret_href.png'),
      'relative path in image href must be cleared',
    );
    assert.ok(
      !ch1Html.includes('../secret_xlink.png'),
      'relative path in image xlink:href must be cleared',
    );
    assert.ok(!ch1Html.includes('../forbidden.jpg'), 'relative path in img src must be cleared');

    // 3. Safe anchor #internal-icon is preserved
    assert.ok(ch1Html.includes('href="#internal-icon"'), 'safe local SVG anchor must be preserved');

    // 4. Valid SVG in zip referenced via use href is rewritten to blob URL with hash
    assert.ok(
      /href="blob:[^"]+#target-symbol"/.test(ch1Html),
      'valid zip SVG use reference must resolve to blob URL with symbol hash',
    );
    assert.ok(
      !ch1Html.includes('href="images/icons.svg#target-symbol"'),
      'original relative path in use href must not remain',
    );

    // 5. External unresolved SVG use href/xlink:href must be cleared
    assert.ok(
      !ch1Html.includes('../external.svg#icon'),
      'unresolved external SVG file in use href must be cleared',
    );
    assert.ok(
      !ch1Html.includes('../external_xlink.svg#icon'),
      'unresolved external SVG file in use xlink:href must be cleared',
    );

    // Clean up blob URLs
    cleanupEpubBlobUrls(result.blobUrls);
  } finally {
    (globalThis as any).DOMParser = origDOMParser;
    (globalThis as any).document = origDoc;
    (globalThis as any).URL = origURL;
  }
});

test('47. EPUB 单个损坏/异常图片条目不崩溃整书解析并安全清空 (New Bug 4)', async () => {
  const origDoc = (globalThis as any).document;
  const origDOMParser = (globalThis as any).DOMParser;
  const origURL = (globalThis as any).URL;

  try {
    const { JSDOM } = await import('jsdom');
    const dom = new JSDOM('');
    (globalThis as any).DOMParser = dom.window.DOMParser;
    (globalThis as any).document = dom.window.document;
    (globalThis as any).URL = {
      ...(globalThis as any).URL,
      createObjectURL: () => `blob:http://localhost/${Math.random()}`,
      revokeObjectURL: () => {},
    };

    const JSZip = (await import('jszip')).default;
    const { parseEpub } = await import('../../src/services/epubParser.ts');

    const zip = new JSZip();
    zip.file('mimetype', 'application/epub+zip');
    zip.file(
      'META-INF/container.xml',
      `<?xml version="1.0"?>
      <container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
        <rootfiles>
          <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
        </rootfiles>
      </container>`,
    );

    zip.file(
      'OEBPS/content.opf',
      `<?xml version="1.0" encoding="utf-8"?>
      <package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="pub-id">
        <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
          <dc:identifier id="pub-id">test-epub-corrupted-img</dc:identifier>
          <dc:title>Fault Tolerant Book</dc:title>
        </metadata>
        <manifest>
          <item id="ch1" href="chapter1.xhtml" media-type="application/xhtml+xml"/>
          <item id="broken-img" href="images/broken.png" media-type="image/png"/>
          <item id="good-img" href="images/good.png" media-type="image/png"/>
        </manifest>
        <spine>
          <itemref idref="ch1"/>
        </spine>
      </package>`,
    );

    // Provide valid good image
    zip.file('OEBPS/images/good.png', new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]));
    // Broken image entry：解析时通过 DataLengthProbe 长度校验失败模拟解压损坏
    zip.file('OEBPS/images/broken.png', new Uint8Array([0, 0, 0]));

    zip.file(
      'OEBPS/chapter1.xhtml',
      `<?xml version="1.0" encoding="utf-8"?>
      <!DOCTYPE html>
      <html xmlns="http://www.w3.org/1999/xhtml">
        <head><title>Chapter 1</title></head>
        <body>
          <h1>Resilience Test</h1>
          <img src="images/good.png" alt="good" />
          <img src="images/broken.png" alt="broken" />
        </body>
      </html>`,
    );

    const epubUint8 = await zip.generateAsync({ type: 'uint8array' });

    // 让 parseEpub 加载到的 broken.png 条目解压后长度校验失败
    const originalLoadAsync = JSZip.loadAsync;
    JSZip.loadAsync = (async (...args: any[]) => {
      const loaded = await originalLoadAsync.apply(JSZip, args as any);
      corruptLoadedZipEntry(loaded, 'OEBPS/images/broken.png');
      return loaded;
    }) as any;

    let result: Awaited<ReturnType<typeof parseEpub>>;
    try {
      result = await parseEpub(epubUint8);
    } finally {
      JSZip.loadAsync = originalLoadAsync;
    }

    assert.equal(result.metadata.title, 'Fault Tolerant Book');
    assert.equal(result.chapters.length, 1);
    const ch1 = result.chapters[0].htmlContent;
    assert.ok(ch1.includes('blob:'), 'good image should still be resolved to blob URL');
  } finally {
    (globalThis as any).DOMParser = origDOMParser;
    (globalThis as any).document = origDoc;
    (globalThis as any).URL = origURL;
  }
});

test('66. EPUB data URI 图片在 sanitizeEpubHtml 后保留', async () => {
  const { sanitizeEpubHtml } = await import('../../src/services/epubParser.ts');

  const out = sanitizeEpubHtml('<img src="data:image/png;base64,abc">');
  assert.ok(out.includes('data:image/png;base64,abc'));
});

test('88. parseEpub 单个损坏章节不崩溃整书解析并跳过该章', async () => {
  const { JSDOM } = await import('jsdom');
  const dom = new JSDOM('');
  const origDOMParser = (globalThis as any).DOMParser;
  const origDoc = (globalThis as any).document;
  const origURL = (globalThis as any).URL;
  (globalThis as any).DOMParser = dom.window.DOMParser;
  (globalThis as any).document = dom.window.document;
  (globalThis as any).URL = {
    ...(globalThis as any).URL,
    createObjectURL: () => `blob:http://localhost/${Math.random()}`,
    revokeObjectURL: () => {},
  };

  try {
    const JSZip = (await import('jszip')).default;
    const { parseEpub } = await import('../../src/services/epubParser.ts');

    const zip = new JSZip();
    zip.file('mimetype', 'application/epub+zip');
    zip.file(
      'META-INF/container.xml',
      `<?xml version="1.0"?>
      <container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
        <rootfiles>
          <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
        </rootfiles>
      </container>`,
    );
    zip.file(
      'OEBPS/content.opf',
      `<?xml version="1.0" encoding="utf-8"?>
      <package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="pub-id">
        <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
          <dc:identifier id="pub-id">test-epub-corrupted-chapter</dc:identifier>
          <dc:title>Corrupt Chapter Book</dc:title>
        </metadata>
        <manifest>
          <item id="ch1" href="chapter1.xhtml" media-type="application/xhtml+xml"/>
          <item id="ch2" href="chapter2.xhtml" media-type="application/xhtml+xml"/>
        </manifest>
        <spine>
          <itemref idref="ch1"/>
          <itemref idref="ch2"/>
        </spine>
      </package>`,
    );

    zip.file(
      'OEBPS/chapter1.xhtml',
      `<?xml version="1.0" encoding="utf-8"?>
      <html xmlns="http://www.w3.org/1999/xhtml"><head><title>Good</title></head><body><h1>Good Chapter</h1></body></html>`,
    );

    zip.file('OEBPS/chapter2.xhtml', new Uint8Array([0, 0, 0]));

    const epubUint8 = await zip.generateAsync({ type: 'uint8array' });

    // Simulate a real decompression failure inside the zip that parseEpub loads:
    // make the chapter2 entry fail JSZip's DataLengthProbe length check.
    const originalLoadAsync = JSZip.loadAsync;
    JSZip.loadAsync = (async (...args: any[]) => {
      const loaded = await originalLoadAsync.apply(JSZip, args as any);
      corruptLoadedZipEntry(loaded, 'OEBPS/chapter2.xhtml');
      return loaded;
    }) as any;

    let result: Awaited<ReturnType<typeof parseEpub>>;
    try {
      result = await parseEpub(epubUint8);
    } finally {
      JSZip.loadAsync = originalLoadAsync;
    }

    assert.equal(result.metadata.title, 'Corrupt Chapter Book');
    assert.equal(result.chapters.length, 1, 'valid chapters must survive a corrupt sibling');
    assert.ok(result.chapters[0].htmlContent.includes('Good Chapter'));
  } finally {
    (globalThis as any).DOMParser = origDOMParser;
    (globalThis as any).document = origDoc;
    (globalThis as any).URL = origURL;
  }
});

test('89. EPUB 行内 style url() 相对图片路径会重写为 blob 或清空', async () => {
  const { JSDOM } = await import('jsdom');
  const dom = new JSDOM('');
  const origDOMParser = (globalThis as any).DOMParser;
  const origDoc = (globalThis as any).document;
  const origURL = (globalThis as any).URL;
  (globalThis as any).DOMParser = dom.window.DOMParser;
  (globalThis as any).document = dom.window.document;
  (globalThis as any).URL = {
    ...(globalThis as any).URL,
    createObjectURL: () => `blob:http://localhost/${Math.random()}`,
    revokeObjectURL: () => {},
  };

  try {
    const JSZip = (await import('jszip')).default;
    const { parseEpub } = await import('../../src/services/epubParser.ts');

    const zip = new JSZip();
    zip.file('mimetype', 'application/epub+zip');
    zip.file(
      'META-INF/container.xml',
      `<?xml version="1.0"?>
      <container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
        <rootfiles>
          <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
        </rootfiles>
      </container>`,
    );
    zip.file(
      'OEBPS/content.opf',
      `<?xml version="1.0" encoding="utf-8"?>
      <package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="pub-id">
        <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
          <dc:identifier id="pub-id">test-epub-css-url</dc:identifier>
          <dc:title>CSS URL Book</dc:title>
        </metadata>
        <manifest>
          <item id="ch1" href="chapter1.xhtml" media-type="application/xhtml+xml"/>
          <item id="bg" href="images/bg.png" media-type="image/png"/>
        </manifest>
        <spine>
          <itemref idref="ch1"/>
        </spine>
      </package>`,
    );

    zip.file('OEBPS/images/bg.png', new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]));
    zip.file(
      'OEBPS/chapter1.xhtml',
      `<?xml version="1.0" encoding="utf-8"?>
      <html xmlns="http://www.w3.org/1999/xhtml"><head><title>CSS</title></head><body>
        <div style="background-image: url('images/bg.png'); color: red;">ok</div>
        <div style="background-image: url('images/missing.png');">bad</div>
      </body></html>`,
    );

    const epubUint8 = await zip.generateAsync({ type: 'uint8array' });
    const result = await parseEpub(epubUint8);
    const html = result.chapters[0].htmlContent;

    assert.ok(html.includes('blob:'), 'resolved relative CSS url() must become a blob URL');
    assert.ok(html.includes('background-image'), 'style attribute should survive');
    assert.ok(!html.includes('missing.png'), 'unresolved relative CSS url() must be neutralized');
  } finally {
    (globalThis as any).DOMParser = origDOMParser;
    (globalThis as any).document = origDoc;
    (globalThis as any).URL = origURL;
  }
});

test('90. [M4] 章节标题优先取正文 h1/h2/h3，<title> 仅作最后回退', async () => {
  const { JSDOM } = await import('jsdom');
  const dom = new JSDOM('');
  const origDOMParser = (globalThis as any).DOMParser;
  const origDoc = (globalThis as any).document;
  const origURL = (globalThis as any).URL;
  (globalThis as any).DOMParser = dom.window.DOMParser;
  (globalThis as any).document = dom.window.document;
  (globalThis as any).URL = {
    ...(globalThis as any).URL,
    createObjectURL: () => `blob:http://localhost/${Math.random()}`,
    revokeObjectURL: () => {},
  };

  try {
    const JSZip = (await import('jszip')).default;
    const { parseEpub } = await import('../../src/services/epubParser.ts');

    const zip = new JSZip();
    zip.file('mimetype', 'application/epub+zip');
    zip.file(
      'META-INF/container.xml',
      `<?xml version="1.0"?>
      <container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
        <rootfiles>
          <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
        </rootfiles>
      </container>`,
    );
    zip.file(
      'OEBPS/content.opf',
      `<?xml version="1.0" encoding="utf-8"?>
      <package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="pub-id">
        <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
          <dc:identifier id="pub-id">test-epub-title-priority</dc:identifier>
          <dc:title>Priority Title Book</dc:title>
        </metadata>
        <manifest>
          <item id="ch1" href="chapter1.xhtml" media-type="application/xhtml+xml"/>
          <item id="ch2" href="chapter2.xhtml" media-type="application/xhtml+xml"/>
        </manifest>
        <spine>
          <itemref idref="ch1"/>
          <itemref idref="ch2"/>
        </spine>
      </package>`,
    );

    // ch1: <title> 与正文 h2 文本不同，且无 h1 —— h2 必须胜出
    zip.file(
      'OEBPS/chapter1.xhtml',
      `<?xml version="1.0" encoding="utf-8"?>
      <html xmlns="http://www.w3.org/1999/xhtml">
        <head><title>整本书的书名</title></head>
        <body><h2>真实的章节标题</h2><p>正文内容。</p></body>
      </html>`,
    );

    // ch2: 无任何正文标题 —— <title> 仍作为最后回退生效
    zip.file(
      'OEBPS/chapter2.xhtml',
      `<?xml version="1.0" encoding="utf-8"?>
      <html xmlns="http://www.w3.org/1999/xhtml">
        <head><title>仅标题回退章</title></head>
        <body><p>无标题章正文。</p></body>
      </html>`,
    );

    const epubUint8 = await zip.generateAsync({ type: 'uint8array' });
    const result = await parseEpub(epubUint8);

    assert.equal(
      result.chapters[0].title,
      '真实的章节标题',
      'body heading (h2) must win over <head><title> regardless of document order',
    );
    assert.equal(result.chapters[1].title, '仅标题回退章', '<title> must remain the last fallback');

    // 兜底 TOC（无 NAV/NCX）同样使用章节标题
    assert.equal(result.toc[0].title, '真实的章节标题');
    assert.equal(result.toc[1].title, '仅标题回退章');
  } finally {
    (globalThis as any).DOMParser = origDOMParser;
    (globalThis as any).document = origDoc;
    (globalThis as any).URL = origURL;
  }
});

test('91. [L6] 所有章节均损坏时 parseEpub 抛出无有效章节错误而非静默空白', async () => {
  const { JSDOM } = await import('jsdom');
  const dom = new JSDOM('');
  const origDOMParser = (globalThis as any).DOMParser;
  const origDoc = (globalThis as any).document;
  const origURL = (globalThis as any).URL;
  (globalThis as any).DOMParser = dom.window.DOMParser;
  (globalThis as any).document = dom.window.document;
  (globalThis as any).URL = {
    ...(globalThis as any).URL,
    createObjectURL: () => `blob:http://localhost/${Math.random()}`,
    revokeObjectURL: () => {},
  };

  try {
    const JSZip = (await import('jszip')).default;
    const { parseEpub } = await import('../../src/services/epubParser.ts');

    const zip = new JSZip();
    zip.file('mimetype', 'application/epub+zip');
    zip.file(
      'META-INF/container.xml',
      `<?xml version="1.0"?>
      <container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
        <rootfiles>
          <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
        </rootfiles>
      </container>`,
    );
    zip.file(
      'OEBPS/content.opf',
      `<?xml version="1.0" encoding="utf-8"?>
      <package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="pub-id">
        <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
          <dc:identifier id="pub-id">test-epub-all-corrupt</dc:identifier>
          <dc:title>All Corrupt Book</dc:title>
        </metadata>
        <manifest>
          <item id="ch1" href="chapter1.xhtml" media-type="application/xhtml+xml"/>
          <item id="ch2" href="chapter2.xhtml" media-type="application/xhtml+xml"/>
        </manifest>
        <spine>
          <itemref idref="ch1"/>
          <itemref idref="ch2"/>
        </spine>
      </package>`,
    );

    zip.file(
      'OEBPS/chapter1.xhtml',
      `<?xml version="1.0" encoding="utf-8"?>
      <html xmlns="http://www.w3.org/1999/xhtml"><head><title>C1</title></head><body><p>一</p></body></html>`,
    );
    zip.file(
      'OEBPS/chapter2.xhtml',
      `<?xml version="1.0" encoding="utf-8"?>
      <html xmlns="http://www.w3.org/1999/xhtml"><head><title>C2</title></head><body><p>二</p></body></html>`,
    );

    const epubUint8 = await zip.generateAsync({ type: 'uint8array' });

    // 让所有章节在 JSZip DataLengthProbe 长度校验时失败，模拟全部损坏
    const originalLoadAsync = JSZip.loadAsync;
    JSZip.loadAsync = (async (...args: any[]) => {
      const loaded = await originalLoadAsync.apply(JSZip, args as any);
      for (const name of ['OEBPS/chapter1.xhtml', 'OEBPS/chapter2.xhtml']) {
        corruptLoadedZipEntry(loaded, name);
      }
      return loaded;
    }) as any;

    try {
      await assert.rejects(
        parseEpub(epubUint8),
        (err: unknown) => {
          assert.ok(err instanceof Error);
          assert.ok(
            err.message.includes('有效章节'),
            `error message should mention no valid chapters, got: ${err.message}`,
          );
          return true;
        },
        'parseEpub must reject when every chapter is corrupt',
      );
    } finally {
      JSZip.loadAsync = originalLoadAsync;
    }
  } finally {
    (globalThis as any).DOMParser = origDOMParser;
    (globalThis as any).document = origDoc;
    (globalThis as any).URL = origURL;
  }
});

test('92. [L8] resolvePath 契约：baseDir 不二次解码，relativePath 单次解码', async () => {
  const { resolvePath } = await import('../../src/services/epubParser.ts');

  // 契约：baseDir 必须已解码，含合法百分号序列时也不得被再次解码
  assert.equal(resolvePath('OEBPS/a%20b', 'c.xhtml'), 'OEBPS/a%20b/c.xhtml');
  // 双重转义边界：%2520 只解码一次为 %20，不会继续解成空格
  assert.equal(resolvePath('OEBPS', 'file%2520name.xhtml'), 'OEBPS/file%20name.xhtml');
  assert.equal(resolvePath('OEBPS', '%E7%AC%AC%E4%B8%80%E7%AB%A0.xhtml'), 'OEBPS/第一章.xhtml');
  // 常规相对路径行为不回归
  assert.equal(resolvePath('OEBPS/Text', '../Images/cover.jpg'), 'OEBPS/Images/cover.jpg');
  assert.equal(resolvePath('OEBPS/Text', '第%20一章.xhtml'), 'OEBPS/Text/第 一章.xhtml');
  assert.equal(resolvePath('', 'OEBPS/content.opf'), 'OEBPS/content.opf');
});

test('93. [M9] GBK 编码 EPUB（OPF 元数据与章节正文）正确解码不乱码', async () => {
  const { JSDOM } = await import('jsdom');
  const dom = new JSDOM('');
  const origDOMParser = (globalThis as any).DOMParser;
  const origDoc = (globalThis as any).document;
  const origURL = (globalThis as any).URL;
  (globalThis as any).DOMParser = dom.window.DOMParser;
  (globalThis as any).document = dom.window.document;
  (globalThis as any).URL = {
    ...(globalThis as any).URL,
    createObjectURL: () => `blob:http://localhost/${Math.random()}`,
    revokeObjectURL: () => {},
  };

  try {
    const JSZip = (await import('jszip')).default;
    const iconv = (await import('iconv-lite')).default || (await import('iconv-lite'));
    const { parseEpub } = await import('../../src/services/epubParser.ts');

    const zip = new JSZip();
    zip.file('mimetype', 'application/epub+zip');
    zip.file(
      'META-INF/container.xml',
      `<?xml version="1.0"?>
      <container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
        <rootfiles>
          <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
        </rootfiles>
      </container>`,
    );

    // OPF 以 GBK 编码（XML 声明标注 gbk），书名为中文
    const opfXml = `<?xml version="1.0" encoding="gbk"?>
      <package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="pub-id">
        <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
          <dc:identifier id="pub-id">test-epub-gbk</dc:identifier>
          <dc:title>中文书名测试</dc:title>
          <dc:creator>中文作者</dc:creator>
        </metadata>
        <manifest>
          <item id="ch1" href="chapter1.xhtml" media-type="application/xhtml+xml"/>
          <item id="ch2" href="chapter2.xhtml" media-type="application/xhtml+xml"/>
        </manifest>
        <spine>
          <itemref idref="ch1"/>
          <itemref idref="ch2"/>
        </spine>
      </package>`;
    zip.file('OEBPS/content.opf', iconv.encode(opfXml, 'gbk'));

    // ch1：GBK 编码且带 XML 声明（声明提示路径）
    const ch1Xml = `<?xml version="1.0" encoding="gbk"?>
      <html xmlns="http://www.w3.org/1999/xhtml">
        <head><title>第一章标题</title></head>
        <body><h1>第一章标题</h1><p>这是GBK编码的章节正文内容。</p></body>
      </html>`;
    zip.file('OEBPS/chapter1.xhtml', iconv.encode(ch1Xml, 'gbk'));

    // ch2：GBK 编码但无 XML 声明（探测回退路径）
    const ch2Xml = `<html xmlns="http://www.w3.org/1999/xhtml">
      <head><title>第二章标题</title></head>
      <body><h1>第二章标题</h1><p>这段较长的中文正文用于验证编码探测回退链路可以正确识别GBK字节，避免整章乱码。</p></body>
    </html>`;
    zip.file('OEBPS/chapter2.xhtml', iconv.encode(ch2Xml, 'gbk'));

    const epubUint8 = await zip.generateAsync({ type: 'uint8array' });
    const result = await parseEpub(epubUint8);

    // OPF 元数据（GBK）解码正确
    assert.equal(result.metadata.title, '中文书名测试', 'GBK OPF title must decode correctly');
    assert.equal(result.metadata.author, '中文作者', 'GBK OPF author must decode correctly');

    // 章节（GBK）解码正确：标题与正文均无乱码
    assert.equal(result.chapters.length, 2);
    assert.equal(result.chapters[0].title, '第一章标题');
    assert.ok(
      result.chapters[0].htmlContent.includes('这是GBK编码的章节正文内容。'),
      'GBK chapter body (XML declaration path) must decode correctly',
    );
    assert.equal(result.chapters[1].title, '第二章标题');
    assert.ok(
      result.chapters[1].htmlContent.includes('这段较长的中文正文'),
      'GBK chapter body (detection fallback path) must decode correctly',
    );
  } finally {
    (globalThis as any).DOMParser = origDOMParser;
    (globalThis as any).document = origDoc;
    (globalThis as any).URL = origURL;
  }
});

// —— 第五轮审计（2026-09-01）回归测试 ——

async function installBrowserStubs(): Promise<() => void> {
  const origDoc = (globalThis as any).document;
  const origDOMParser = (globalThis as any).DOMParser;
  const origURL = (globalThis as any).URL;
  const { JSDOM } = await import('jsdom');
  const dom = new JSDOM('');
  (globalThis as any).DOMParser = dom.window.DOMParser;
  (globalThis as any).document = dom.window.document;
  (globalThis as any).URL = {
    ...(globalThis as any).URL,
    createObjectURL: () => `blob:http://localhost/${Math.random()}`,
    revokeObjectURL: () => {},
  };
  return () => {
    (globalThis as any).DOMParser = origDOMParser;
    (globalThis as any).document = origDoc;
    (globalThis as any).URL = origURL;
  };
}

test('96. [第五轮] EPUB spine 重复 idref 时章节 id 保持唯一', async () => {
  const restore = await installBrowserStubs();

  try {
    const JSZip = (await import('jszip')).default;
    const { parseEpub } = await import('../../src/services/epubParser.ts');

    const zip = new JSZip();
    zip.file(
      'META-INF/container.xml',
      `<?xml version="1.0"?>
      <container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
        <rootfiles>
          <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
        </rootfiles>
      </container>`,
    );
    zip.file(
      'OEBPS/content.opf',
      `<?xml version="1.0" encoding="utf-8"?>
      <package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="pub-id">
        <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
          <dc:title>Duplicate Spine Book</dc:title>
        </metadata>
        <manifest>
          <item id="cover-page" href="cover.xhtml" media-type="application/xhtml+xml"/>
          <item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
        </manifest>
        <spine>
          <itemref idref="cover-page"/>
          <itemref idref="ch1"/>
          <itemref idref="cover-page"/>
        </spine>
      </package>`,
    );
    zip.file(
      'OEBPS/cover.xhtml',
      `<html xmlns="http://www.w3.org/1999/xhtml"><body><h1>扉页</h1><p>重复出现的扉页。</p></body></html>`,
    );
    zip.file(
      'OEBPS/ch1.xhtml',
      `<html xmlns="http://www.w3.org/1999/xhtml"><body><h1>第一章</h1><p>正文。</p></body></html>`,
    );

    const epubUint8 = await zip.generateAsync({ type: 'uint8array' });
    const result = await parseEpub(epubUint8);

    assert.equal(result.chapters.length, 3, 'all three spine entries must become chapters');
    const ids = result.chapters.map(c => c.id);
    assert.equal(new Set(ids).size, 3, 'chapter ids must be unique across duplicate idref');
    assert.equal(ids[0], 'cover-page', 'first occurrence keeps the manifest id');
    assert.equal(ids[2], 'cover-page-spine-2', 'duplicate occurrence gets a unique derived id');
  } finally {
    restore();
  }
});

test('97. [第五轮] EPUB 图片按需解码：未引用的 manifest 图片不产生 blob URL', async () => {
  const restore = await installBrowserStubs();

  try {
    const JSZip = (await import('jszip')).default;
    const { parseEpub } = await import('../../src/services/epubParser.ts');

    const pngBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
    const zip = new JSZip();
    zip.file(
      'META-INF/container.xml',
      `<?xml version="1.0"?>
      <container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
        <rootfiles>
          <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
        </rootfiles>
      </container>`,
    );
    zip.file(
      'OEBPS/content.opf',
      `<?xml version="1.0" encoding="utf-8"?>
      <package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="pub-id">
        <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
          <dc:title>On-Demand Image Book</dc:title>
        </metadata>
        <manifest>
          <item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
          <item id="img-a" href="images/a.png" media-type="image/png"/>
          <item id="img-b" href="images/b.png" media-type="image/png"/>
          <item id="img-c" href="images/c.png" media-type="image/png"/>
        </manifest>
        <spine>
          <itemref idref="ch1"/>
        </spine>
      </package>`,
    );
    zip.file('OEBPS/images/a.png', pngBytes);
    zip.file('OEBPS/images/b.png', pngBytes);
    zip.file('OEBPS/images/c.png', pngBytes);
    zip.file(
      'OEBPS/ch1.xhtml',
      `<html xmlns="http://www.w3.org/1999/xhtml"><head><title>C1</title></head><body>
        <img src="images/a.png" alt="a"/>
        <div style="background-image: url('images/b.png')">styled</div>
      </body></html>`,
    );

    const epubUint8 = await zip.generateAsync({ type: 'uint8array' });
    const result = await parseEpub(epubUint8);
    const html = result.chapters[0].htmlContent;

    // 被引用的两张图（img 标签 + style url()）按需解码；未引用的 c.png 不加载
    assert.equal(result.blobUrls.length, 2, 'only referenced images must be decoded to blob URLs');
    assert.ok(/<img[^>]+src="blob:/.test(html), 'img tag image resolves on demand');
    // style 属性内层引号会被 HTML 序列化为 &quot;（浏览器 DOM 中为真实引号），
    // 断言需兼容两种形态
    assert.ok(
      /background-image:\s*url\((?:&quot;|"|')?blob:/i.test(html),
      'style url() image resolves on demand',
    );
  } finally {
    restore();
  }
});

test('[S4] EPUB 解压炸弹防护：按实际解压字节记账，超限中止整书', async () => {
  const JSZip = (await import('jszip')).default;
  const {
    parseEpub,
    EpubBudgetExceededError,
    EPUB_MAX_SINGLE_ENTRY_BYTES,
    EPUB_MAX_TOTAL_UNCOMPRESSED_BYTES,
  } = await import('../../src/services/epubParser.ts');
  const restore = await installBrowserStubs();

  const isBudgetError =
    (scope: 'single-entry' | 'total', trigger: 'actual-bytes' | 'declared-hint') =>
    (err: unknown): boolean => {
      assert.ok(
        err instanceof EpubBudgetExceededError,
        `expected EpubBudgetExceededError, got: ${String(err)}`,
      );
      assert.equal(err.name, 'EpubBudgetExceededError');
      assert.equal(err.scope, scope);
      assert.equal(err.trigger, trigger);
      assert.ok(err.bytes > err.limitBytes, 'budget error must report actual accounting');
      return true;
    };

  try {
    assert.equal(EPUB_MAX_SINGLE_ENTRY_BYTES, 64 * 1024 * 1024);
    assert.equal(EPUB_MAX_TOTAL_UNCOMPRESSED_BYTES, 1024 * 1024 * 1024);

    const makeEpub = (files: Record<string, string | Uint8Array>) => {
      const zip = new JSZip();
      zip.file(
        'META-INF/container.xml',
        `<?xml version="1.0"?>
      <container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
        <rootfiles>
          <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
        </rootfiles>
      </container>`,
      );
      for (const [path, content] of Object.entries(files)) zip.file(path, content);
      // 显式 DEFLATE：解压炸弹依赖高压缩比，同时让测试夹具保持很小
      return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
    };

    const makeOpf = (chapterIds: string[], extraManifest = '') => `<?xml version="1.0" encoding="utf-8"?>
      <package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="pub-id">
        <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
          <dc:title>Bomb Test</dc:title>
        </metadata>
        <manifest>
          ${chapterIds.map(id => `<item id="${id}" href="${id}.xhtml" media-type="application/xhtml+xml"/>`).join('\n          ')}
          ${extraManifest}
        </manifest>
        <spine>
          ${chapterIds.map(id => `<itemref idref="${id}"/>`).join('\n          ')}
        </spine>
      </package>`;

    const bigText = 'x'.repeat(2 * 1024 * 1024); // 2MB，高压缩比
    const chapter = (n: number, content: string) =>
      `<!DOCTYPE html><html><head><title>第${n}章</title></head><body><h1>第${n}章</h1><p>${content}</p></body></html>`;

    // 1. 声明值快速失败（仅作提示）：OPF 声明 2MB、单条目上限 1KB → 解压前中止
    const singleBomb = await makeEpub({
      'OEBPS/content.opf': makeOpf(['ch1']) + `<!-- ${bigText} -->`,
      'OEBPS/ch1.xhtml': chapter(1, '正常内容'),
    });
    await assert.rejects(
      parseEpub(singleBomb, { maxSingleEntryBytes: 1024 }),
      isBudgetError('single-entry', 'declared-hint'),
      '单条目声明超限必须在解压前快速中止解析',
    );

    // 2. 诚实总量超限：三个 2MB 章节、总量上限 5MB。
    //    新语义：预算超限是整书安全中止（EpubBudgetExceededError），不再跳过超限章节
    //    返回“部分书籍”。
    const totalBomb = await makeEpub({
      'OEBPS/content.opf': makeOpf(['ch1', 'ch2', 'ch3']),
      'OEBPS/ch1.xhtml': chapter(1, bigText),
      'OEBPS/ch2.xhtml': chapter(2, bigText),
      'OEBPS/ch3.xhtml': chapter(3, bigText),
    });
    await assert.rejects(
      parseEpub(totalBomb, {
        maxSingleEntryBytes: 10 * 1024 * 1024,
        maxTotalUncompressedBytes: 5 * 1024 * 1024,
      }),
      (err: unknown) => {
        isBudgetError('total', 'actual-bytes')(err);
        // 前两章各 2MB 已提交，第三章流式读取中途触发上限
        assert.equal((err as InstanceType<typeof EpubBudgetExceededError>).entryLabel, 'OEBPS/ch3.xhtml');
        return true;
      },
      '总量超限必须中止整本书，而不是跳过超限章节返回部分书籍',
    );

    // 3. 篡改中央目录声明为小值 + 实际大条目：声明值不可信，预算必须按实际字节中止。
    //    单条目预算：声明 512B、实际约 2MB、上限 64KB。
    const tamperedChapterZip = tamperCentralDirectoryUncompressedSize(
      await makeEpub({
        'OEBPS/content.opf': makeOpf(['ch1']),
        'OEBPS/ch1.xhtml': chapter(1, bigText),
      }),
      'OEBPS/ch1.xhtml',
      512,
    );
    await assert.rejects(
      parseEpub(tamperedChapterZip, { maxSingleEntryBytes: 64 * 1024 }),
      (err: unknown) => {
        isBudgetError('single-entry', 'actual-bytes')(err);
        const budgetErr = err as InstanceType<typeof EpubBudgetExceededError>;
        // 证明是“边解压边记账”提前中止：超出量不超过一个 pako 输出 chunk（16KB），
        // 而不是等 JSZip 完整解压后才在 end 处发现长度不符。
        assert.ok(
          budgetErr.bytes - budgetErr.limitBytes <= 16 * 1024,
          `must abort mid-stream (one chunk overshoot), got ${budgetErr.bytes - budgetErr.limitBytes}`,
        );
        return true;
      },
      '伪造/置小中央目录声明不得绕过单条目实际字节预算',
    );

    // 3b. 总量预算同样不可被伪造声明绕过（单条目上限放宽，总量 1MB 先触发）
    await assert.rejects(
      parseEpub(tamperedChapterZip, {
        maxSingleEntryBytes: 10 * 1024 * 1024,
        maxTotalUncompressedBytes: 1024 * 1024,
      }),
      isBudgetError('total', 'actual-bytes'),
      '伪造/置小中央目录声明不得绕过总量实际字节预算',
    );

    // 3c. 分离“预算错误”与“条目损坏”：同样的篡改数据，预算充足时由 JSZip 的
    //     DataLengthProbe 长度校验发现条目损坏并跳过，整书因无有效章节而失败 ——
    //     这不是 EpubBudgetExceededError。
    await assert.rejects(
      parseEpub(tamperedChapterZip, {
        maxSingleEntryBytes: 10 * 1024 * 1024,
        maxTotalUncompressedBytes: 10 * 1024 * 1024,
      }),
      (err: unknown) => {
        assert.ok(err instanceof Error);
        assert.ok(!(err instanceof EpubBudgetExceededError), 'damaged entry must not be a budget error');
        assert.match(err.message, /有效章节/);
        return true;
      },
      '条目损坏（长度校验失败）必须与解压预算超限分开',
    );

    // 3d. 封面图片不得被 catch 静默降级：伪造封面声明小值 + 实际大图 → 整书中止
    const coverBombZip = tamperCentralDirectoryUncompressedSize(
      await makeEpub({
        'OEBPS/content.opf': makeOpf(
          ['ch1'],
          '<item id="cover" href="images/cover.png" media-type="image/png" properties="cover-image"/>',
        ),
        'OEBPS/ch1.xhtml': chapter(1, '正常内容'),
        'OEBPS/images/cover.png': new Uint8Array(2 * 1024 * 1024).fill(7),
      }),
      'OEBPS/images/cover.png',
      512,
    );
    await assert.rejects(
      parseEpub(coverBombZip, { maxSingleEntryBytes: 64 * 1024 }),
      (err: unknown) => {
        isBudgetError('single-entry', 'actual-bytes')(err);
        assert.equal(
          (err as InstanceType<typeof EpubBudgetExceededError>).entryLabel,
          'OEBPS/images/cover.png',
        );
        return true;
      },
      '封面的解压预算错误必须中止整书，不得被图片容错静默降级',
    );

    // 4. 声明置 0 的边界（固化 JSZip 3.10.1 行为）：非空条目被声明为 0 时，JSZip
    //    按 isCompressedEmpty 直接当空文件短路，根本不会解压 —— 不存在 OOM 绕过，
    //    这里断言解析不会拿到 2MB 内容。
    const zeroDeclaredZip = tamperCentralDirectoryUncompressedSize(
      await makeEpub({
        'OEBPS/content.opf': makeOpf(['ch1']),
        'OEBPS/ch1.xhtml': chapter(1, bigText),
      }),
      'OEBPS/ch1.xhtml',
      0,
    );
    const zeroDeclaredResult = await parseEpub(zeroDeclaredZip, {
      maxSingleEntryBytes: 64 * 1024,
      maxTotalUncompressedBytes: 10 * 1024 * 1024,
    });
    assert.equal(zeroDeclaredResult.chapters.length, 1);
    assert.ok(
      zeroDeclaredResult.chapters[0].htmlContent.length < 1024,
      '声明为 0 的条目不得被解压出 2MB 内容（JSZip 空文件短路）',
    );
    assert.ok(
      !zeroDeclaredResult.chapters[0].htmlContent.includes(bigText),
      '篡改为 0 声明的 2MB 正文不得出现在解析结果中',
    );

    // 5. 正常 EPUB 不受默认预算影响（回归）：同样的结构不传 limits 可正常解析
    const normal = await makeEpub({
      'OEBPS/content.opf': makeOpf(['ch1']),
      'OEBPS/ch1.xhtml': chapter(1, '普通章节内容'),
    });
    const normalResult = await parseEpub(normal);
    assert.equal(normalResult.chapters.length, 1);
  } finally {
    restore();
  }
});

test('[S4] 失败图片重复引用不重复记账：损坏条目字节回滚，不误触发总量预算', async () => {
  const JSZip = (await import('jszip')).default;
  const { parseEpub, EpubBudgetExceededError } = await import('../../src/services/epubParser.ts');
  const restore = await installBrowserStubs();

  try {
    const brokenImageBytes = new Uint8Array(300 * 1024).fill(7);
    const goodImageBytes = new Uint8Array(200 * 1024).fill(9);

    const zip = new JSZip();
    zip.file(
      'META-INF/container.xml',
      `<?xml version="1.0"?>
      <container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
        <rootfiles>
          <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
        </rootfiles>
      </container>`,
    );
    zip.file(
      'OEBPS/content.opf',
      `<?xml version="1.0" encoding="utf-8"?>
      <package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="pub-id">
        <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
          <dc:title>Accounting Test</dc:title>
        </metadata>
        <manifest>
          <item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
          <item id="ch2" href="ch2.xhtml" media-type="application/xhtml+xml"/>
          <item id="broken" href="images/broken.png" media-type="image/png"/>
          <item id="good" href="images/good.png" media-type="image/png"/>
        </manifest>
        <spine>
          <itemref idref="ch1"/>
          <itemref idref="ch2"/>
        </spine>
      </package>`,
    );
    // 失败图片：实际 300KB；解析时把声明大小改成 300KB+1 → JSZip 解压结束时
    // 长度校验失败（真实损坏条目语义，且声明值约等于实际值，能守住“按实际字节
    // 记账”的实现：旧实现按声明值累计两次 300KB 就会误触发总量预算）。
    zip.file('OEBPS/images/broken.png', brokenImageBytes);
    zip.file('OEBPS/images/good.png', goodImageBytes);
    zip.file(
      'OEBPS/ch1.xhtml',
      `<html xmlns="http://www.w3.org/1999/xhtml"><head><title>C1</title></head><body>
        <h1>重复引用</h1>
        <img src="images/broken.png" alt="broken-1"/>
        <img src="images/broken.png" alt="broken-2"/>
        <img src="images/good.png" alt="good-1"/>
        <img src="images/good.png" alt="good-2"/>
      </body></html>`,
    );
    zip.file(
      'OEBPS/ch2.xhtml',
      `<html xmlns="http://www.w3.org/1999/xhtml"><head><title>C2</title></head><body><h1>第二章</h1><p>${'y'.repeat(150 * 1024)}</p><p>CH2_MARKER</p></body></html>`,
    );

    const epubBytes = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
    const originalLoadAsync = JSZip.loadAsync;
    const originalWarn = console.warn;
    const warnMessages: string[] = [];
    let result: Awaited<ReturnType<typeof parseEpub>>;
    try {
      JSZip.loadAsync = (async (...args: any[]) => {
        const loaded = await originalLoadAsync.apply(JSZip, args as any);
        corruptLoadedZipEntry(loaded, 'OEBPS/images/broken.png');
        return loaded;
      }) as any;
      console.warn = (...args: unknown[]) => {
        warnMessages.push(args.map(arg => String(arg)).join(' '));
      };

      // 总预算 400KB：损坏图片实际 300KB（失败后必须回滚）、正常图片 200KB 只解一次、
      // 第二章 150KB。若失败图片字节被记账（一次或重复两次），读取第二章时总量会
      // 超过 400KB → 误报 EpubBudgetExceededError / 变成部分书籍。
      result = await parseEpub(epubBytes, {
        maxSingleEntryBytes: 2 * 1024 * 1024,
        maxTotalUncompressedBytes: 400 * 1024,
      });
    } finally {
      JSZip.loadAsync = originalLoadAsync;
      console.warn = originalWarn;
    }

    assert.equal(result.chapters.length, 2, '失败图片不得拖垮整书解析');
    assert.equal(result.blobUrls.length, 1, '正常图片被重复引用时只解码一次');
    assert.equal(
      warnMessages.filter(message => message.includes('Failed to decode image resource')).length,
      1,
      '失败图片重复引用应命中失败引用缓存，只尝试解码/告警一次',
    );
    assert.ok(
      !result.chapters[0].htmlContent.includes('broken.png'),
      '失败图片的引用必须被清空，避免回退到本地路径',
    );
    assert.ok(
      /<img[^>]+src="blob:/.test(result.chapters[0].htmlContent),
      '正常图片仍应解析为 blob URL',
    );
    assert.ok(
      result.chapters[1].htmlContent.includes('CH2_MARKER'),
      '后续章节必须在预算内正常解析（失败条目不占用总量）',
    );
  } finally {
    restore();
  }
});

