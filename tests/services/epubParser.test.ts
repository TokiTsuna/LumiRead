import { installDomGlobals } from '../helpers/jsdom.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import iconv from 'iconv-lite';
import { JSDOM } from 'jsdom';

import { createSampleEpubBlob } from '../../src/assets/sampleEpub.ts';
import { resolveEpubTocJump } from '../../src/hooks/useTocNavigation.ts';
import { findBestWikiTargetBook } from '../../src/utils/wikiLinks.ts';
import type { BookMetadata } from '../../src/types/reader.ts';
import {
  resolvePath,
  getDir,
  normalizeEpubHref,
  matchEpubHref,
  pickTocNav,
  sanitizeEpubHtml,
  parseEpub,
  cleanupEpubBlobUrls,
  EpubBudgetExceededError,
  EPUB_MAX_SINGLE_ENTRY_BYTES,
  EPUB_MAX_TOTAL_UNCOMPRESSED_BYTES,
  EPUB_DOMPURIFY_CONFIG,
  sanitizeAndScopeEpubCss,
} from '../../src/services/epubParser.ts';

// —— C-53：EPUB 夹具 helper ——
// 此前 10 个用例逐字复制 META-INF/container.xml 与 OEBPS/content.opf，字段已经开始
// 漂移。统一用 buildEpub() 只声明差异；浏览器桩统一用 installEpubBrowserStubs()。
interface EpubManifestItem {
  id: string;
  href: string;
  mediaType: string;
  properties?: string;
}

interface BuildEpubOptions {
  /** null 表示故意省略 dc:title，用于断言“未知书名”回退。 */
  title?: string | null;
  author?: string;
  description?: string;
  language?: string;
  version?: string;
  manifestItems?: EpubManifestItem[];
  spineIdrefs?: string[];
  /** 额外插入 <metadata> 的原始 XML（如 EPUB2 <meta name="cover" .../>）。 */
  metadataExtra?: string;
  /** 追加到 </package> 之后的原始 XML（S4 用注释撑大声明大小）。 */
  opfExtra?: string;
  /** 额外 zip 文件；同名文件覆盖 helper 生成的默认内容。 */
  files?: Record<string, string | Uint8Array>;
  includeMimetype?: boolean;
  compression?: 'STORE' | 'DEFLATE';
}

const EPUB_CONTAINER_XML = `<?xml version="1.0"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`;

/** 1x1 透明 PNG（真实可解码图片字节）。 */
const VALID_PNG_BYTES = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
  0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
  0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae,
  0x42, 0x60, 0x82,
]);

async function buildEpub(options: BuildEpubOptions = {}): Promise<Uint8Array> {
  const manifestItems = options.manifestItems ?? [
    { id: 'ch1', href: 'ch1.xhtml', mediaType: 'application/xhtml+xml' },
  ];
  const spineIdrefs = options.spineIdrefs ?? manifestItems.map(item => item.id);
  const zip = new JSZip();

  if (options.includeMimetype !== false) {
    zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });
  }
  zip.file('META-INF/container.xml', EPUB_CONTAINER_XML);

  const metadataLines: string[] = [];
  if (options.title !== null) {
    metadataLines.push(`<dc:title>${options.title ?? 'Fixture Book'}</dc:title>`);
  }
  if (options.author) metadataLines.push(`<dc:creator>${options.author}</dc:creator>`);
  if (options.description) {
    metadataLines.push(`<dc:description>${options.description}</dc:description>`);
  }
  metadataLines.push(`<dc:language>${options.language ?? 'zh-CN'}</dc:language>`);
  if (options.metadataExtra) metadataLines.push(options.metadataExtra);

  const manifestXml = manifestItems
    .map(item => {
      const propertiesAttr = item.properties ? ` properties="${item.properties}"` : '';
      return `<item id="${item.id}" href="${item.href}" media-type="${item.mediaType}"${propertiesAttr}/>`;
    })
    .join('\n      ');
  const spineXml = spineIdrefs.map(idref => `<itemref idref="${idref}"/>`).join('\n      ');

  zip.file(
    'OEBPS/content.opf',
    `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="${options.version ?? '3.0'}" unique-identifier="pub-id">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="pub-id">test-epub-fixture</dc:identifier>
    ${metadataLines.join('\n    ')}
  </metadata>
  <manifest>
    ${manifestXml}
  </manifest>
  <spine>
    ${spineXml}
  </spine>
</package>${options.opfExtra ?? ''}`,
  );

  // 自定义覆盖文件最后写入：同名路径覆盖 helper 生成的默认内容。
  for (const [path, content] of Object.entries(options.files ?? {})) {
    zip.file(path, content);
  }

  return zip.generateAsync({
    type: 'uint8array',
    compression: options.compression ?? 'STORE',
  });
}

interface EpubBrowserStubs {
  restore: () => void;
  createdUrls: string[];
  /** blob URL -> Blob 大小，用于断言解出来的是哪个 zip 资源。 */
  createdBlobSizes: Map<string, number>;
  createdBlobTypes: Map<string, string>;
  revokedUrls: string[];
}

async function installEpubBrowserStubs(): Promise<EpubBrowserStubs> {
  const env = await installDomGlobals({ globals: ['document', 'DOMParser'], html: '' });
  const createdUrls: string[] = [];
  const createdBlobSizes = new Map<string, number>();
  const createdBlobTypes = new Map<string, string>();
  const revokedUrls: string[] = [];
  env.patch(URL, {
    createObjectURL: (blob: Blob) => {
      const url = `blob:http://localhost/${createdUrls.length}`;
      createdUrls.push(url);
      createdBlobSizes.set(url, blob.size);
      createdBlobTypes.set(url, blob.type);
      return url;
    },
    revokeObjectURL: (url: string) => {
      revokedUrls.push(url);
    },
  });
  return { restore: env.restore, createdUrls, createdBlobSizes, createdBlobTypes, revokedUrls };
}

// —— [S4] 测试工具：解压预算绕过场景 ——
// 在生成的 zip 字节里篡改中央目录声明的 uncompressedSize，模拟“伪造/置小声明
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
function corruptLoadedZipEntry(loadedZip: JSZip, filePath: string): void {
  const entry = loadedZip?.file(filePath);
  const data: unknown = entry ? Reflect.get(entry, '_data') : undefined;
  if (
    typeof data !== 'object' ||
    data === null ||
    !('uncompressedSize' in data) ||
    typeof data.uncompressedSize !== 'number'
  ) {
    throw new Error(`cannot corrupt zip entry: ${filePath}`);
  }
  data.uncompressedSize += 1;
}

test('EPUB CSS 只在括号外分割选择器并保留 XHTML 根类名、伪类和子代组合器', () => {
  const scope = '.epub-content .chapter';
  assert.equal(
    sanitizeAndScopeEpubCss(
      `p:not(.a, .b), :is(h1, h2) { text-align:center; }
       body.dark > p, html body:not(.light, .paper) > p { margin:1em; }
       body:first-child > p { text-indent:2em; }
       .quote:not(:is(.a, .b), .c) { font-weight:700; }
       [data-tags="a, .sneak, b"], .safe { padding:1em; }`,
      scope,
    ),
    `${scope} p:not(.a, .b), ${scope} :is(h1, h2) {text-align:center}\n` +
      `${scope}.dark > p, ${scope}:not(.light, .paper) > p {margin:1em}\n` +
      `${scope}:first-child > p {text-indent:2em}\n` +
      `${scope} .quote:not(:is(.a, .b), .c) {font-weight:700}\n` +
      `${scope} .safe {padding:1em}`,
  );
  assert.equal(sanitizeAndScopeEpubCss('p:not(.a, .b { margin:1em; }', scope), '');
  assert.equal(sanitizeAndScopeEpubCss('p:not(.a, body) { margin:1em; }', scope), '');
  assert.equal(sanitizeAndScopeEpubCss('body.dark + .toolbar { margin:1em; }', scope), '');
});

test('EPUB3 脚注引用在章节净化后保留统一标记', async () => {
  const stubs = await installEpubBrowserStubs();
  try {
    const bytes = await buildEpub({
      files: {
        'OEBPS/ch1.xhtml': `<body><p>
          <a id="epub-type" epub:type="noteref" href="#note" onclick="alert(1)">1</a>
          <a id="aria-role" role="doc-noteref" href="ch1.xhtml#note">2</a>
          <a id="plain" href="#note">普通链接</a></p>
          <aside id="note" epub:type="footnote">脚注正文</aside></body>`,
      },
    });
    const book = await parseEpub(bytes);
    const body = JSDOM.fragment(book.chapters[0].htmlContent);
    assert.equal(body.querySelector('#epub-type')?.getAttribute('data-epub-noteref'), 'true');
    assert.equal(body.querySelector('#aria-role')?.getAttribute('data-epub-noteref'), 'true');
    assert.equal(body.querySelector('#plain')?.hasAttribute('data-epub-noteref'), false);
    assert.equal(body.querySelector('#epub-type')?.hasAttribute('onclick'), false);
    assert.equal(body.querySelector('#note')?.textContent, '脚注正文');
  } finally {
    stubs.restore();
  }
});

test('EPUB SVG 封面和章节图片 Blob 保留 manifest MIME，未声明资源保持空类型', async () => {
  const stubs = await installEpubBrowserStubs();
  try {
    const bytes = await buildEpub({
      manifestItems: [
        { id: 'chapter', href: 'text/chapter.xhtml', mediaType: 'application/xhtml+xml' },
        {
          id: 'cover',
          href: 'images/art%20work.bin',
          mediaType: 'image/svg+xml',
          properties: 'cover-image',
        },
        { id: 'png', href: 'images/picture.png', mediaType: 'image/png' },
      ],
      spineIdrefs: ['chapter'],
      files: {
        'OEBPS/text/chapter.xhtml':
          '<body><img alt="svg" src="../images/art%20work.bin"><img alt="png" src="../images/picture.png"><img alt="unknown" src="../images/unknown.bin"></body>',
        'OEBPS/images/art work.bin':
          '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"><rect width="1" height="1"/></svg>',
        'OEBPS/images/picture.png': VALID_PNG_BYTES,
        'OEBPS/images/unknown.bin': new Uint8Array([1, 2, 3]),
      },
    });
    const result = await parseEpub(bytes);
    const fragment = JSDOM.fragment(result.chapters[0].htmlContent);
    for (const [alt, expected] of [
      ['svg', 'image/svg+xml'],
      ['png', 'image/png'],
      ['unknown', ''],
    ]) {
      const url = fragment.querySelector(`img[alt="${alt}"]`)?.getAttribute('src');
      assert.ok(url?.startsWith('blob:'), `${alt} must resolve to a Blob URL`);
      assert.equal(stubs.createdBlobTypes.get(url!), expected, `${alt} MIME`);
    }
    assert.equal(stubs.createdBlobTypes.get(result.coverBlobUrl!), 'image/svg+xml');
    assert.equal(stubs.createdUrls.length, 3, '封面与章节引用共享同一个 Blob');
  } finally {
    stubs.restore();
  }
});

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
  const domEnvironment = await installDomGlobals({ html: '' });
  const dom = domEnvironment.dom;
  try {
    const parser = new dom.window.DOMParser();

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
  } finally {
    domEnvironment.restore();
  }
});

test('26. parseEpub 最小完整 EPUB 真实解析链路与资源释放 (parseEpub integration)', async () => {
  const stubs = await installEpubBrowserStubs();
  const { revokedUrls } = stubs;

  try {
    const navXhtml = `<!DOCTYPE html>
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
      </html>`;
    const chapter1Xhtml = `<!DOCTYPE html>
      <html>
        <head><title>第一章：测试章节</title></head>
        <body>
          <h1>第一章：测试章节</h1>
          <p>这是真实 EPUB 解析集成测试正文内容。</p>
        </body>
      </html>`;

    const epubBuffer = await buildEpub({
      title: 'Integration Test Book',
      author: 'Test Author',
      manifestItems: [
        { id: 'nav', href: 'nav.xhtml', mediaType: 'application/xhtml+xml', properties: 'nav' },
        {
          id: 'cover-image',
          href: 'cover.png',
          mediaType: 'image/png',
          properties: 'cover-image',
        },
        { id: 'ch1', href: 'ch1.xhtml', mediaType: 'application/xhtml+xml' },
      ],
      spineIdrefs: ['ch1'],
      files: {
        'OEBPS/cover.png': VALID_PNG_BYTES,
        'OEBPS/nav.xhtml': navXhtml,
        'OEBPS/ch1.xhtml': chapter1Xhtml,
      },
    });
    const result = await parseEpub(epubBuffer);

    assert.equal(result.metadata.title, 'Integration Test Book');
    assert.equal(result.metadata.author, 'Test Author');
    assert.equal(result.toc.length, 1);
    assert.equal(result.toc[0].title, '第一章：测试章节');
    assert.equal(result.chapters.length, 1);
    assert.equal(result.chapters[0].title, '第一章：测试章节');
    assert.equal(result.chapters[0].htmlContent.includes('真实 EPUB 解析集成测试'), true);

    // B-39：封面必须走真实解码链路，metadata.coverUrl 与 coverBlobUrl 一致且为 blob URL。
    assert.equal(result.metadata.coverUrl, result.coverBlobUrl);
    assert.ok(result.metadata.coverUrl?.startsWith('blob:'), 'cover URL must be a blob: URL');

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
    const ncxBuffer = await buildEpub({
      title: 'Integration Test Book',
      author: 'Test Author',
      manifestItems: [
        {
          id: 'cover-image',
          href: 'cover.png',
          mediaType: 'image/png',
          properties: 'cover-image',
        },
        { id: 'ncx', href: 'toc.ncx', mediaType: 'application/x-dtbncx+xml' },
        { id: 'ch1', href: 'ch1.xhtml', mediaType: 'application/xhtml+xml' },
      ],
      spineIdrefs: ['ch1'],
      files: {
        'OEBPS/cover.png': VALID_PNG_BYTES,
        'OEBPS/ch1.xhtml': chapter1Xhtml,
        'OEBPS/toc.ncx':
          '<ncx><navMap>' +
          '<navPoint id="same"><navLabel><text>Chapter</text></navLabel><content src="ch1.xhtml"/>' +
          '<navPoint id="same"><navLabel><text>Chapter</text></navLabel><content src="ch1.xhtml"/></navPoint></navPoint>' +
          '<navPoint id="same"><navLabel><text>Chapter</text></navLabel><content src="ch1.xhtml"/></navPoint>' +
          '</navMap></ncx>',
      },
    });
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
    stubs.restore();
  }
});

test('跨文档 WikiLink 解析书架文档，并在加载完成后交接解码的中文锚点', async () => {
  const { createDomHarness } = await import('../helpers/jsdomHarness.ts');
  const harness = await createDomHarness();
  try {
    const React = await import('react');
    const { parseMarkdown } = await import('../../src/services/markdownParser.ts');
    const { useMarkdownContentEvents } =
      await import('../../src/hooks/useMarkdownContentEvents.ts');
    const currentBook: BookMetadata = {
      id: 'current-note',
      title: '当前笔记',
      format: 'markdown',
      fileSize: 100,
      addedAt: 0,
      lastReadAt: 0,
      readingProgress: 0,
    };
    const targetBook: BookMetadata = {
      ...currentBook,
      id: 'target-note',
      title: '阅读笔记',
      sourcePath: 'C:\\books\\笔记\\目标笔记.md',
    };
    const books = [currentBook, targetBook];
    assert.equal(findBestWikiTargetBook(books, '笔记/目标笔记.md'), targetBook);
    const parsed = await parseMarkdown('[[笔记/目标笔记.md#第一节 细节|跳转]]');
    const selections: { bookId: string; opts?: { keepPendingAnchor?: boolean } }[] = [];
    const anchors: (string | null)[] = [];
    let completeBookLoad!: () => void;
    const bookLoad = new Promise<void>(resolve => {
      completeBookLoad = resolve;
    });

    function Harness() {
      const contentRef = React.useRef<HTMLDivElement | null>(null);
      useMarkdownContentEvents({
        contentRef,
        books,
        currentBook,
        onSelectBook: async (bookId, opts) => {
          selections.push({ bookId, opts });
          await bookLoad;
        },
        setPendingAnchor: anchor => anchors.push(anchor),
        settings: { theme: 'paper', enableMermaid: false },
        hydrateMermaidContainers: async () => {},
        openMermaidModal: () => {},
        showToast: () => {},
        toggleFold: () => {},
        handleTaskChange: () => {},
      });
      return React.createElement('div', {
        ref: contentRef,
        dangerouslySetInnerHTML: { __html: parsed.html },
      });
    }

    await harness.render(React.createElement(Harness));
    const link = harness.container.querySelector<HTMLAnchorElement>('.obsidian-wikilink');
    assert.ok(link, '必须挂载真实 Markdown 解析器生成的 WikiLink');
    assert.equal(
      link.getAttribute('data-wikilink-heading'),
      '%E7%AC%AC%E4%B8%80%E8%8A%82%20%E7%BB%86%E8%8A%82',
    );
    await harness.run(() => link.click());
    assert.deepEqual(selections, [{ bookId: 'target-note', opts: { keepPendingAnchor: true } }]);
    assert.deepEqual(anchors, [], '目标文档加载前不得让旧文档消费锚点');
    await harness.run(async () => {
      completeBookLoad();
      await bookLoad;
    });
    assert.deepEqual(anchors, ['第一节-细节'], '跨文档跳转必须交接解码并规范化的锚点');
  } finally {
    await harness.close();
  }
});

test('resolveEpubTocJump 将中文编码路径映射到真实 EPUB 章节并解码锚点', async () => {
  const stubs = await installEpubBrowserStubs();
  try {
    const bytes = await buildEpub({
      manifestItems: [
        { id: 'intro', href: 'intro.xhtml', mediaType: 'application/xhtml+xml' },
        { id: 'chapter-one', href: '第一章.xhtml', mediaType: 'application/xhtml+xml' },
      ],
      files: {
        'OEBPS/intro.xhtml': '<html><body><h1>前言</h1></body></html>',
        'OEBPS/第一章.xhtml':
          '<html><body><h1 id="section-1">第一章</h1><h2 id="第一节">第一节</h2></body></html>',
      },
    });
    const result = await parseEpub(bytes);
    try {
      const item = { id: 'toc-encoded', title: '第一节', level: 2 };
      assert.equal(result.chapters[1]?.href, 'OEBPS/第一章.xhtml');
      assert.deepEqual(
        resolveEpubTocJump(
          { ...item, href: '%E7%AC%AC%E4%B8%80%E7%AB%A0.xhtml#section-1' },
          result,
        ),
        { chapterIndex: 1, hash: 'section-1' },
      );
      assert.deepEqual(
        resolveEpubTocJump(
          {
            ...item,
            href: '%E7%AC%AC%E4%B8%80%E7%AB%A0.xhtml',
            hash: '%E7%AC%AC%E4%B8%80%E8%8A%82',
          },
          result,
        ),
        { chapterIndex: 1, hash: '第一节' },
      );
      assert.deepEqual(
        resolveEpubTocJump({ ...item, href: '#%E7%AC%AC%E4%B8%80%E8%8A%82' }, result),
        { hash: '第一节' },
        '纯锚点导航不得额外切换章节',
      );
      assert.equal(resolveEpubTocJump({ ...item, href: 'missing.xhtml#section-1' }, result), null);
    } finally {
      cleanupEpubBlobUrls(result.blobUrls);
    }
  } finally {
    stubs.restore();
  }
});

test('36. [M6] EPUB 封面提取真实行为：cover-image 顺序、EPUB2 meta 与 XHTML 误认防护', async () => {
  const stubs = await installEpubBrowserStubs();

  try {
    const firstCoverBytes = VALID_PNG_BYTES;
    const secondCoverBytes = Uint8Array.from([...VALID_PNG_BYTES, 0xde, 0xad]);
    const epub2CoverBytes = Uint8Array.from([...VALID_PNG_BYTES, 0xbe, 0xef, 0x01]);
    const coverXhtml =
      '<html xmlns="http://www.w3.org/1999/xhtml"><body><h1>封面</h1></body></html>';
    const chapterXhtml =
      '<html xmlns="http://www.w3.org/1999/xhtml"><body><h1>正文</h1></body></html>';

    // 1. 两个 properties="cover-image"：EPUB 规范不允许重复声明，实现按 manifest
    //    顺序“后者覆盖前者”（last-wins）。锁定该行为：改成 first-wins 会让用例变红。
    const epub3Buffer = await buildEpub({
      title: 'Cover Priority Book',
      manifestItems: [
        { id: 'cover-page', href: 'cover.xhtml', mediaType: 'application/xhtml+xml' },
        {
          id: 'first-cover',
          href: 'images/first.png',
          mediaType: 'image/png',
          properties: 'cover-image',
        },
        {
          id: 'second-cover',
          href: 'images/second.png',
          mediaType: 'image/png',
          properties: 'cover-image',
        },
        { id: 'ch1', href: 'ch1.xhtml', mediaType: 'application/xhtml+xml' },
      ],
      spineIdrefs: ['cover-page', 'ch1'],
      files: {
        'OEBPS/cover.xhtml': coverXhtml,
        'OEBPS/images/first.png': firstCoverBytes,
        'OEBPS/images/second.png': secondCoverBytes,
        'OEBPS/ch1.xhtml': chapterXhtml,
      },
    });
    const epub3 = await parseEpub(epub3Buffer);
    assert.equal(epub3.metadata.coverUrl, epub3.coverBlobUrl);
    assert.ok(epub3.metadata.coverUrl?.startsWith('blob:'), 'cover must decode to a blob URL');
    assert.equal(
      stubs.createdBlobSizes.get(epub3.metadata.coverUrl!),
      secondCoverBytes.length,
      'duplicate cover-image items must resolve in manifest order (last wins)',
    );
    assert.equal(
      stubs.createdUrls.length,
      1,
      '封面 XHTML 页面不得被当作图片解码（只允许解码一个真实封面图片）',
    );

    // 2. EPUB2 约定：<meta name="cover" content="..."> 指向 manifest 中的图片项。
    stubs.createdUrls.length = 0;
    stubs.createdBlobSizes.clear();
    const epub2Buffer = await buildEpub({
      title: 'EPUB2 Cover Book',
      version: '2.0',
      metadataExtra: '<meta name="cover" content="epub2-cover"/>',
      manifestItems: [
        { id: 'cover-page', href: 'cover.xhtml', mediaType: 'application/xhtml+xml' },
        { id: 'epub2-cover', href: 'images/epub2-cover.png', mediaType: 'image/png' },
        { id: 'ch1', href: 'ch1.xhtml', mediaType: 'application/xhtml+xml' },
      ],
      spineIdrefs: ['cover-page', 'ch1'],
      files: {
        'OEBPS/cover.xhtml': coverXhtml,
        'OEBPS/images/epub2-cover.png': epub2CoverBytes,
        'OEBPS/ch1.xhtml': chapterXhtml,
      },
    });
    const epub2 = await parseEpub(epub2Buffer);
    assert.equal(epub2.metadata.coverUrl, epub2.coverBlobUrl);
    assert.ok(epub2.metadata.coverUrl?.startsWith('blob:'));
    assert.equal(
      stubs.createdBlobSizes.get(epub2.metadata.coverUrl!),
      epub2CoverBytes.length,
      'EPUB2 meta name="cover" must point at the referenced image item',
    );

    // 3. 只有名为 cover 的 XHTML 页面、没有任何图片封面时，不得把 XHTML 当图片解码。
    stubs.createdUrls.length = 0;
    stubs.createdBlobSizes.clear();
    const noCoverBuffer = await buildEpub({
      title: 'No Cover Book',
      manifestItems: [
        { id: 'cover', href: 'cover.xhtml', mediaType: 'application/xhtml+xml' },
        { id: 'ch1', href: 'ch1.xhtml', mediaType: 'application/xhtml+xml' },
      ],
      spineIdrefs: ['cover', 'ch1'],
      files: {
        'OEBPS/cover.xhtml': coverXhtml,
        'OEBPS/ch1.xhtml': chapterXhtml,
      },
    });
    const noCover = await parseEpub(noCoverBuffer);
    assert.equal(noCover.metadata.coverUrl, undefined);
    assert.equal(noCover.coverBlobUrl, undefined);
    assert.deepEqual(stubs.createdUrls, [], '无图片封面时不得创建任何 blob URL');
  } finally {
    stubs.restore();
  }
});

test('45. EPUB SVG image/use 元素未解析相对路径与外部本地文件安全清空防护 (Issue A)', async () => {
  const stubs = await installEpubBrowserStubs();
  const { revokedUrls } = stubs;

  try {
    // Build a test EPUB with SVG <image src="...">, <image href="...">, and <use href="...">
    const epubUint8 = await buildEpub({
      title: 'SVG Security Test',
      manifestItems: [
        { id: 'ch1', href: 'chapter1.xhtml', mediaType: 'application/xhtml+xml' },
        { id: 'local-img', href: 'images/valid.png', mediaType: 'image/png' },
        { id: 'local-svg', href: 'images/icons.svg', mediaType: 'image/svg+xml' },
      ],
      spineIdrefs: ['ch1'],
      files: {
        'OEBPS/images/valid.png': new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
        'OEBPS/images/icons.svg': `<svg xmlns="http://www.w3.org/2000/svg"><g id="target-symbol"><rect width="10" height="10"/></g></svg>`,
        'OEBPS/chapter1.xhtml': `<?xml version="1.0" encoding="utf-8"?>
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
      },
    });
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

    // C-52：已建立但从未断言的 revokedUrls 接上断言 —— 每个 blob URL 恰好回收一次。
    cleanupEpubBlobUrls(result.blobUrls);
    assert.deepEqual(revokedUrls, result.blobUrls, '每个 blob URL 必须被恰好回收一次');
  } finally {
    stubs.restore();
  }
});

test('47. EPUB 单个损坏/异常图片条目不崩溃整书解析并安全清空 (New Bug 4)', async () => {
  const stubs = await installEpubBrowserStubs();

  try {
    const epubUint8 = await buildEpub({
      title: 'Fault Tolerant Book',
      manifestItems: [
        { id: 'ch1', href: 'chapter1.xhtml', mediaType: 'application/xhtml+xml' },
        { id: 'broken-img', href: 'images/broken.png', mediaType: 'image/png' },
        { id: 'good-img', href: 'images/good.png', mediaType: 'image/png' },
      ],
      spineIdrefs: ['ch1'],
      files: {
        // Provide valid good image
        'OEBPS/images/good.png': new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
        // Broken image entry：解析时通过 DataLengthProbe 长度校验失败模拟解压损坏
        'OEBPS/images/broken.png': new Uint8Array([0, 0, 0]),
        'OEBPS/chapter1.xhtml': `<?xml version="1.0" encoding="utf-8"?>
      <!DOCTYPE html>
      <html xmlns="http://www.w3.org/1999/xhtml">
        <head><title>Chapter 1</title></head>
        <body>
          <h1>Resilience Test</h1>
          <img src="images/good.png" alt="good" />
          <img src="images/broken.png" alt="broken" />
        </body>
      </html>`,
      },
    });

    // 让 parseEpub 加载到的 broken.png 条目解压后长度校验失败。
    const originalLoadAsync = JSZip.loadAsync;
    JSZip.loadAsync = async (...args: Parameters<typeof JSZip.loadAsync>) => {
      const loaded = await originalLoadAsync.apply(JSZip, args);
      corruptLoadedZipEntry(loaded, 'OEBPS/images/broken.png');
      return loaded;
    };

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
    stubs.restore();
  }
});

test('66. EPUB data URI 图片在 sanitizeEpubHtml 后保留', async () => {
  const out = sanitizeEpubHtml('<img src="data:image/png;base64,abc">');
  assert.ok(out.includes('data:image/png;base64,abc'));
});

test('88. parseEpub 单个损坏章节不崩溃整书解析并跳过该章', async () => {
  const stubs = await installEpubBrowserStubs();

  try {
    const epubUint8 = await buildEpub({
      title: 'Corrupt Chapter Book',
      manifestItems: [
        { id: 'ch1', href: 'chapter1.xhtml', mediaType: 'application/xhtml+xml' },
        { id: 'ch2', href: 'chapter2.xhtml', mediaType: 'application/xhtml+xml' },
      ],
      spineIdrefs: ['ch1', 'ch2'],
      files: {
        'OEBPS/chapter1.xhtml': `<?xml version="1.0" encoding="utf-8"?>
      <html xmlns="http://www.w3.org/1999/xhtml"><head><title>Good</title></head><body><h1>Good Chapter</h1></body></html>`,
        'OEBPS/chapter2.xhtml': new Uint8Array([0, 0, 0]),
      },
    });

    // Simulate a real decompression failure inside the zip that parseEpub loads:
    // make the chapter2 entry fail JSZip's DataLengthProbe length check.
    const originalLoadAsync = JSZip.loadAsync;
    JSZip.loadAsync = async (...args: Parameters<typeof JSZip.loadAsync>) => {
      const loaded = await originalLoadAsync.apply(JSZip, args);
      corruptLoadedZipEntry(loaded, 'OEBPS/chapter2.xhtml');
      return loaded;
    };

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
    stubs.restore();
  }
});

test('89. EPUB 行内 style url() 相对图片路径会重写为 blob 或清空', async () => {
  const stubs = await installEpubBrowserStubs();

  try {
    const epubUint8 = await buildEpub({
      title: 'CSS URL Book',
      manifestItems: [
        { id: 'ch1', href: 'chapter1.xhtml', mediaType: 'application/xhtml+xml' },
        { id: 'bg', href: 'images/bg.png', mediaType: 'image/png' },
      ],
      spineIdrefs: ['ch1'],
      files: {
        'OEBPS/images/bg.png': new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
        'OEBPS/chapter1.xhtml': `<?xml version="1.0" encoding="utf-8"?>
      <html xmlns="http://www.w3.org/1999/xhtml"><head><title>CSS</title></head><body>
        <div style="background-image: url('images/bg.png'); color: red;">ok</div>
        <div style="background-image: url('images/missing.png');">bad</div>
      </body></html>`,
      },
    });
    const result = await parseEpub(epubUint8);
    const html = result.chapters[0].htmlContent;

    assert.ok(html.includes('blob:'), 'resolved relative CSS url() must become a blob URL');
    assert.ok(html.includes('background-image'), 'style attribute should survive');
    assert.ok(!html.includes('missing.png'), 'unresolved relative CSS url() must be neutralized');
  } finally {
    stubs.restore();
  }
});

test('90. [M4] 章节标题优先取正文 h1/h2/h3，<title> 仅作最后回退', async () => {
  const stubs = await installEpubBrowserStubs();

  try {
    const epubUint8 = await buildEpub({
      title: 'Priority Title Book',
      manifestItems: [
        { id: 'ch1', href: 'chapter1.xhtml', mediaType: 'application/xhtml+xml' },
        { id: 'ch2', href: 'chapter2.xhtml', mediaType: 'application/xhtml+xml' },
      ],
      spineIdrefs: ['ch1', 'ch2'],
      files: {
        // ch1: <title> 与正文 h2 文本不同，且无 h1 —— h2 必须胜出
        'OEBPS/chapter1.xhtml': `<?xml version="1.0" encoding="utf-8"?>
      <html xmlns="http://www.w3.org/1999/xhtml">
        <head><title>整本书的书名</title></head>
        <body><h2>真实的章节标题</h2><p>正文内容。</p></body>
      </html>`,
        // ch2: 无任何正文标题 —— <title> 仍作为最后回退生效
        'OEBPS/chapter2.xhtml': `<?xml version="1.0" encoding="utf-8"?>
      <html xmlns="http://www.w3.org/1999/xhtml">
        <head><title>仅标题回退章</title></head>
        <body><p>无标题章正文。</p></body>
      </html>`,
      },
    });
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
    stubs.restore();
  }
});

test('91. [L6] 所有章节均损坏时 parseEpub 抛出无有效章节错误而非静默空白', async () => {
  const stubs = await installEpubBrowserStubs();

  try {
    const epubUint8 = await buildEpub({
      title: 'All Corrupt Book',
      manifestItems: [
        { id: 'ch1', href: 'chapter1.xhtml', mediaType: 'application/xhtml+xml' },
        { id: 'ch2', href: 'chapter2.xhtml', mediaType: 'application/xhtml+xml' },
        {
          id: 'cover-image',
          href: 'cover.png',
          mediaType: 'image/png',
          properties: 'cover-image',
        },
        { id: 'ch1-image', href: 'images/ch1.png', mediaType: 'image/png' },
      ],
      spineIdrefs: ['ch1', 'ch2'],
      files: {
        'OEBPS/cover.png': VALID_PNG_BYTES,
        'OEBPS/images/ch1.png': new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
        'OEBPS/chapter1.xhtml': `<?xml version="1.0" encoding="utf-8"?>
      <html xmlns="http://www.w3.org/1999/xhtml"><head><title>C1</title></head><body><p>一</p><img src="images/ch1.png"/></body></html>`,
        'OEBPS/chapter2.xhtml': `<?xml version="1.0" encoding="utf-8"?>
      <html xmlns="http://www.w3.org/1999/xhtml"><head><title>C2</title></head><body><p>二</p></body></html>`,
      },
    });

    // 让所有章节在 JSZip DataLengthProbe 长度校验时失败，模拟全部损坏
    const originalLoadAsync = JSZip.loadAsync;
    JSZip.loadAsync = async (...args: Parameters<typeof JSZip.loadAsync>) => {
      const loaded = await originalLoadAsync.apply(JSZip, args);
      for (const name of ['OEBPS/chapter1.xhtml', 'OEBPS/chapter2.xhtml']) {
        corruptLoadedZipEntry(loaded, name);
      }
      return loaded;
    };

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

    // C-52：封面在章节解析前已经解码出 blob URL。失败回收路径必须把它恰好回收一次。
    // —— 删除 parseEpub catch 中的 cleanupEpubBlobUrls 会让本用例失败。
    assert.ok(
      stubs.createdUrls.length > 0,
      '夹具必须先产生 blob URL（封面），才能覆盖“已产生 blob 后失败”的回收路径',
    );
    assert.deepEqual(
      new Set(stubs.revokedUrls),
      new Set(stubs.createdUrls),
      '解析失败后所有已创建的 blob URL 必须被回收',
    );
    assert.equal(
      stubs.revokedUrls.length,
      stubs.createdUrls.length,
      '每个 blob URL 必须恰好回收一次',
    );
  } finally {
    stubs.restore();
  }
});

test('[C-52] 章节图片已生成 blob 后预算中止，失败路径仍回收全部 blob URL', async () => {
  const stubs = await installEpubBrowserStubs();

  try {
    const bigText = 'x'.repeat(300 * 1024);
    const epubUint8 = await buildEpub({
      title: 'Blob Cleanup Book',
      manifestItems: [
        { id: 'ch1', href: 'chapter1.xhtml', mediaType: 'application/xhtml+xml' },
        { id: 'ch2', href: 'chapter2.xhtml', mediaType: 'application/xhtml+xml' },
        { id: 'ch1-image', href: 'images/ch1.png', mediaType: 'image/png' },
      ],
      spineIdrefs: ['ch1', 'ch2'],
      files: {
        'OEBPS/images/ch1.png': new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
        'OEBPS/chapter1.xhtml': `<html xmlns="http://www.w3.org/1999/xhtml"><head><title>第一章</title></head><body><h1>第一章</h1><img src="images/ch1.png"/></body></html>`,
        'OEBPS/chapter2.xhtml': `<html xmlns="http://www.w3.org/1999/xhtml"><head><title>第二章</title></head><body><h1>第二章</h1><p>${bigText}</p></body></html>`,
      },
    });

    await assert.rejects(
      parseEpub(epubUint8, {
        maxSingleEntryBytes: 10 * 1024 * 1024,
        maxTotalUncompressedBytes: 64 * 1024,
      }),
      (err: unknown) => {
        assert.ok(
          err instanceof EpubBudgetExceededError,
          `expected budget error, got ${String(err)}`,
        );
        return true;
      },
      '第二章解压超总量预算必须中止整书',
    );

    assert.ok(stubs.createdUrls.length > 0, '第一章图片必须在预算中止前已解码出 blob URL');
    assert.deepEqual(
      new Set(stubs.revokedUrls),
      new Set(stubs.createdUrls),
      '预算中止路径必须回收所有已创建的 blob URL',
    );
    assert.equal(
      stubs.revokedUrls.length,
      stubs.createdUrls.length,
      '每个 blob URL 必须恰好回收一次',
    );
  } finally {
    stubs.restore();
  }
});

test('92. [L8] resolvePath 契约：baseDir 不二次解码，relativePath 单次解码', async () => {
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
  const stubs = await installEpubBrowserStubs();

  try {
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

    // ch1：GBK 编码且带 XML 声明（声明提示路径）
    const ch1Xml = `<?xml version="1.0" encoding="gbk"?>
      <html xmlns="http://www.w3.org/1999/xhtml">
        <head><title>第一章标题</title></head>
        <body><h1>第一章标题</h1><p>这是GBK编码的章节正文内容。</p></body>
      </html>`;

    // ch2：GBK 编码但无 XML 声明（探测回退路径）
    const ch2Xml = `<html xmlns="http://www.w3.org/1999/xhtml">
      <head><title>第二章标题</title></head>
      <body><h1>第二章标题</h1><p>这段较长的中文正文用于验证编码探测回退链路可以正确识别GBK字节，避免整章乱码。</p></body>
    </html>`;

    // buildEpub 先写标准 UTF-8 夹具，再用 GBK 字节覆盖 OPF 与章节（同名覆盖）。
    const epubUint8 = await buildEpub({
      files: {
        'OEBPS/content.opf': iconv.encode(opfXml, 'gbk'),
        'OEBPS/chapter1.xhtml': iconv.encode(ch1Xml, 'gbk'),
        'OEBPS/chapter2.xhtml': iconv.encode(ch2Xml, 'gbk'),
      },
    });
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
    stubs.restore();
  }
});

// —— 第五轮审计（2026-09-01）回归测试 ——

test('96. [第五轮] EPUB spine 重复 idref 时章节 id 保持唯一', async () => {
  const stubs = await installEpubBrowserStubs();

  try {
    const epubUint8 = await buildEpub({
      title: 'Duplicate Spine Book',
      manifestItems: [
        { id: 'cover-page', href: 'cover.xhtml', mediaType: 'application/xhtml+xml' },
        { id: 'ch1', href: 'ch1.xhtml', mediaType: 'application/xhtml+xml' },
      ],
      spineIdrefs: ['cover-page', 'ch1', 'cover-page'],
      files: {
        'OEBPS/cover.xhtml': `<html xmlns="http://www.w3.org/1999/xhtml"><body><h1>扉页</h1><p>重复出现的扉页。</p></body></html>`,
        'OEBPS/ch1.xhtml': `<html xmlns="http://www.w3.org/1999/xhtml"><body><h1>第一章</h1><p>正文。</p></body></html>`,
      },
    });
    const result = await parseEpub(epubUint8);

    assert.equal(result.chapters.length, 3, 'all three spine entries must become chapters');
    const ids = result.chapters.map(c => c.id);
    assert.equal(new Set(ids).size, 3, 'chapter ids must be unique across duplicate idref');
    assert.equal(ids[0], 'cover-page', 'first occurrence keeps the manifest id');
    assert.equal(ids[2], 'cover-page-spine-2', 'duplicate occurrence gets a unique derived id');
  } finally {
    stubs.restore();
  }
});

test('97. [第五轮] EPUB 图片按需解码：未引用的 manifest 图片不产生 blob URL', async () => {
  const stubs = await installEpubBrowserStubs();

  try {
    const pngBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
    const epubUint8 = await buildEpub({
      title: 'On-Demand Image Book',
      manifestItems: [
        { id: 'ch1', href: 'ch1.xhtml', mediaType: 'application/xhtml+xml' },
        { id: 'img-a', href: 'images/a.png', mediaType: 'image/png' },
        { id: 'img-b', href: 'images/b.png', mediaType: 'image/png' },
        { id: 'img-c', href: 'images/c.png', mediaType: 'image/png' },
      ],
      spineIdrefs: ['ch1'],
      files: {
        'OEBPS/images/a.png': pngBytes,
        'OEBPS/images/b.png': pngBytes,
        'OEBPS/images/c.png': pngBytes,
        'OEBPS/ch1.xhtml': `<html xmlns="http://www.w3.org/1999/xhtml"><head><title>C1</title></head><body>
        <img src="images/a.png" alt="a"/>
        <div style="background-image: url('images/b.png')">styled</div>
      </body></html>`,
      },
    });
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
    stubs.restore();
  }
});

test('[S4] EPUB 解压炸弹防护：按实际解压字节记账，超限中止整书', async () => {
  const stubs = await installEpubBrowserStubs();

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

    // 显式 DEFLATE：解压炸弹依赖高压缩比，同时让测试夹具保持很小
    const compression = 'DEFLATE' as const;
    const bigText = 'x'.repeat(2 * 1024 * 1024); // 2MB，高压缩比
    const chapter = (n: number, content: string) =>
      `<!DOCTYPE html><html><head><title>第${n}章</title></head><body><h1>第${n}章</h1><p>${content}</p></body></html>`;

    // 1. 声明值快速失败（仅作提示）：OPF 声明 2MB、单条目上限 1KB → 解压前中止
    const singleBomb = await buildEpub({
      title: 'Bomb Test',
      compression,
      opfExtra: `<!-- ${bigText} -->`,
      files: { 'OEBPS/ch1.xhtml': chapter(1, '正常内容') },
    });
    await assert.rejects(
      parseEpub(singleBomb, { maxSingleEntryBytes: 1024 }),
      isBudgetError('single-entry', 'declared-hint'),
      '单条目声明超限必须在解压前快速中止解析',
    );

    // 2. 诚实总量超限：三个 2MB 章节、总量上限 5MB。
    //    新语义：预算超限是整书安全中止（EpubBudgetExceededError），不再跳过超限章节
    //    返回“部分书籍”。
    const totalBomb = await buildEpub({
      title: 'Bomb Test',
      compression,
      manifestItems: [
        { id: 'ch1', href: 'ch1.xhtml', mediaType: 'application/xhtml+xml' },
        { id: 'ch2', href: 'ch2.xhtml', mediaType: 'application/xhtml+xml' },
        { id: 'ch3', href: 'ch3.xhtml', mediaType: 'application/xhtml+xml' },
      ],
      spineIdrefs: ['ch1', 'ch2', 'ch3'],
      files: {
        'OEBPS/ch1.xhtml': chapter(1, bigText),
        'OEBPS/ch2.xhtml': chapter(2, bigText),
        'OEBPS/ch3.xhtml': chapter(3, bigText),
      },
    });
    await assert.rejects(
      parseEpub(totalBomb, {
        maxSingleEntryBytes: 10 * 1024 * 1024,
        maxTotalUncompressedBytes: 5 * 1024 * 1024,
      }),
      (err: unknown) => {
        isBudgetError('total', 'actual-bytes')(err);
        // 前两章各 2MB 已提交，第三章流式读取中途触发上限
        assert.equal(
          (err as InstanceType<typeof EpubBudgetExceededError>).entryLabel,
          'OEBPS/ch3.xhtml',
        );
        return true;
      },
      '总量超限必须中止整本书，而不是跳过超限章节返回部分书籍',
    );

    // 3. 篡改中央目录声明为小值 + 实际大条目：声明值不可信，预算必须按实际字节中止。
    //    单条目预算：声明 512B、实际约 2MB、上限 64KB。
    const tamperedChapterZip = tamperCentralDirectoryUncompressedSize(
      await buildEpub({
        title: 'Bomb Test',
        compression,
        files: { 'OEBPS/ch1.xhtml': chapter(1, bigText) },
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
        assert.ok(
          !(err instanceof EpubBudgetExceededError),
          'damaged entry must not be a budget error',
        );
        assert.match(err.message, /有效章节/);
        return true;
      },
      '条目损坏（长度校验失败）必须与解压预算超限分开',
    );

    // 3d. 封面图片不得被 catch 静默降级：伪造封面声明小值 + 实际大图 → 整书中止
    const coverBombZip = tamperCentralDirectoryUncompressedSize(
      await buildEpub({
        title: 'Bomb Test',
        compression,
        manifestItems: [
          { id: 'ch1', href: 'ch1.xhtml', mediaType: 'application/xhtml+xml' },
          {
            id: 'cover',
            href: 'images/cover.png',
            mediaType: 'image/png',
            properties: 'cover-image',
          },
        ],
        spineIdrefs: ['ch1'],
        files: {
          'OEBPS/ch1.xhtml': chapter(1, '正常内容'),
          'OEBPS/images/cover.png': new Uint8Array(2 * 1024 * 1024).fill(7),
        },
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
      await buildEpub({
        title: 'Bomb Test',
        compression,
        files: { 'OEBPS/ch1.xhtml': chapter(1, bigText) },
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
    const normal = await buildEpub({
      title: 'Bomb Test',
      files: { 'OEBPS/ch1.xhtml': chapter(1, '普通章节内容') },
    });
    const normalResult = await parseEpub(normal);
    assert.equal(normalResult.chapters.length, 1);
  } finally {
    stubs.restore();
  }
});

test('[S4] 失败图片重复引用不重复记账：损坏条目字节回滚，不误触发总量预算', async () => {
  const stubs = await installEpubBrowserStubs();

  try {
    const brokenImageBytes = new Uint8Array(300 * 1024).fill(7);
    const goodImageBytes = new Uint8Array(200 * 1024).fill(9);

    // 失败图片：实际 300KB；解析时把声明大小改成 300KB+1 → JSZip 解压结束时
    // 长度校验失败（真实损坏条目语义，且声明值约等于实际值，能守住“按实际字节
    // 记账”的实现：旧实现按声明值累计两次 300KB 就会误触发总量预算）。
    const epubBytes = await buildEpub({
      title: 'Accounting Test',
      compression: 'DEFLATE',
      manifestItems: [
        { id: 'ch1', href: 'ch1.xhtml', mediaType: 'application/xhtml+xml' },
        { id: 'ch2', href: 'ch2.xhtml', mediaType: 'application/xhtml+xml' },
        { id: 'broken', href: 'images/broken.png', mediaType: 'image/png' },
        { id: 'good', href: 'images/good.png', mediaType: 'image/png' },
      ],
      spineIdrefs: ['ch1', 'ch2'],
      files: {
        'OEBPS/images/broken.png': brokenImageBytes,
        'OEBPS/images/good.png': goodImageBytes,
        'OEBPS/ch1.xhtml': `<html xmlns="http://www.w3.org/1999/xhtml"><head><title>C1</title></head><body>
        <h1>重复引用</h1>
        <img src="images/broken.png" alt="broken-1"/>
        <img src="images/broken.png" alt="broken-2"/>
        <img src="images/good.png" alt="good-1"/>
        <img src="images/good.png" alt="good-2"/>
      </body></html>`,
        'OEBPS/ch2.xhtml': `<html xmlns="http://www.w3.org/1999/xhtml"><head><title>C2</title></head><body><h1>第二章</h1><p>${'y'.repeat(150 * 1024)}</p><p>CH2_MARKER</p></body></html>`,
      },
    });
    const originalLoadAsync = JSZip.loadAsync;
    const originalWarn = console.warn;
    const warnMessages: string[] = [];
    let result: Awaited<ReturnType<typeof parseEpub>>;
    try {
      JSZip.loadAsync = async (...args: Parameters<typeof JSZip.loadAsync>) => {
        const loaded = await originalLoadAsync.apply(JSZip, args);
        corruptLoadedZipEntry(loaded, 'OEBPS/images/broken.png');
        return loaded;
      };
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
    stubs.restore();
  }
});

// —— 2026-11-09 审计修复（B-16/B-17/B-26/B-39/C-02/C-09/C-21/C-52/C-53/C-71）——

test('[C-53] 缺 dc:title 时元数据回退为「未知书名」', async () => {
  const stubs = await installEpubBrowserStubs();

  try {
    const epubUint8 = await buildEpub({
      title: null,
      files: {
        'OEBPS/ch1.xhtml': `<html xmlns="http://www.w3.org/1999/xhtml"><head><title>无题</title></head><body><h1>第一章</h1></body></html>`,
      },
    });
    const result = await parseEpub(epubUint8);

    assert.equal(result.metadata.title, '未知书名', '缺少 dc:title 时必须回退到未知书名');
    assert.equal(result.metadata.author, '未知作者', '缺少 dc:creator 时必须回退到未知作者');
  } finally {
    stubs.restore();
  }
});

test('B-16/B-17 示例 EPUB 样式内联生效（无 head <link>、含 border-left）', async () => {
  const stubs = await installEpubBrowserStubs();

  try {
    const sampleBlob = await createSampleEpubBlob();
    const sampleBytes = new Uint8Array(await sampleBlob.arrayBuffer());
    const result = await parseEpub(sampleBytes);

    assert.equal(result.chapters.length, 5, '示例 EPUB 必须解析出 5 章');
    assert.equal(result.chapters[0].title, '第一篇 始计篇');

    const firstHtml = result.chapters[0].htmlContent;
    // B-16：全部排版改为内联 style（.original 的边框底色、.commentary 弱化、首行缩进）
    assert.ok(
      firstHtml.includes('border-left:4px solid #d97706'),
      '示例书 .original 边框必须以内联样式出现在章节 HTML 中',
    );
    assert.ok(firstHtml.includes('class="original"'), '.original 类名保留');
    assert.ok(firstHtml.includes('font-size:0.95em'), '.commentary 弱化样式必须内联');
    assert.ok(firstHtml.includes('text-indent:2em'), '段落首行缩进必须内联');
    // 不再依赖 head <link> 与 style.css（死代码已删除）
    assert.ok(!firstHtml.includes('<link'), '章节不再包含 head <link> 样式表引用');
    assert.ok(!firstHtml.includes('style.css'), 'style.css 不再被引用');

    // C-21：第四篇引文全部改为“不可胜”，不得再出现“赢”
    const chapter4Html = result.chapters[3].htmlContent;
    assert.ok(chapter4Html.includes('先为不可胜'), '第四篇引文必须是原文「先为不可胜」');
    assert.ok(!chapter4Html.includes('不可赢'));
    assert.ok(!chapter4Html.includes('可赢'));
  } finally {
    stubs.restore();
  }
});

test('B-02/B-17 EPUB head 样式经 sanitizeAndScopeEpubCss 过滤并与正文分离', async () => {
  const stubs = await installEpubBrowserStubs();

  try {
    const bookCss = `
      body { font-size: 18px; text-align: center; }
      p { color: #333333; text-indent: 2em; }
      .original { border-left: 4px solid #d97706; position: fixed; inset: 0; z-index: 999; }
      @import url("https://evil.example/evil.css");
      .remote { background: url(https://evil.example/x.png); }
      .evil { width: expression(alert(1)); }
      .local-bg { background-image: url("../images/bg.png"); }
      .missing { background-image: url("../images/missing.png"); }
      @media (min-width: 600px) { p { font-size: 20px; } }
    `;
    const epubUint8 = await buildEpub({
      title: 'Stylesheet Book',
      manifestItems: [
        { id: 'ch1', href: 'chapter1.xhtml', mediaType: 'application/xhtml+xml' },
        { id: 'css', href: 'styles/book.css', mediaType: 'text/css' },
        { id: 'bg', href: 'images/bg.png', mediaType: 'image/png' },
      ],
      spineIdrefs: ['ch1'],
      files: {
        'OEBPS/styles/book.css': bookCss,
        'OEBPS/images/bg.png': new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
        'OEBPS/chapter1.xhtml': `<?xml version="1.0" encoding="utf-8"?>
      <html xmlns="http://www.w3.org/1999/xhtml">
        <head>
          <title>样式</title>
          <link rel="stylesheet" type="text/css" href="styles/book.css"/>
          <link rel="stylesheet" href="https://evil.example/remote.css"/>
          <link rel="stylesheet" href="styles/missing.css"/>
          <style>h1 { color: #ff0000; font-weight: 700; } :root { --lumi: 1; }</style>
        </head>
        <body><h1>样式</h1><p class="original local-bg missing">正文</p></body>
      </html>`,
      },
    });
    const result = await parseEpub(epubUint8);
    const html = result.chapters[0].htmlContent;

    // CSS 不参与正文搜索/高亮二次净化，由 EpubViewer 单独挂载。
    const scope = '.epub-content .epub-chapter-0';
    assert.ok(!html.includes('<style>'), '样式必须与章节正文分离');
    assert.ok(
      html.includes('class="epub-chapter-0"'),
      '章节内容必须包裹在 data-epub-chapter 作用域容器中',
    );

    const styleText = result.chapters[0].scopedCss ?? '';
    assert.ok(styleText, '必须保留净化后的章节样式');

    // 每个规则块的选择器都必须作用域化，html/body 映射到容器自身。
    assert.ok(styleText.includes(`${scope} {`), 'body 规则必须映射到作用域容器自身');
    assert.ok(styleText.includes(`${scope} p`), 'p 规则必须作用域化');
    assert.ok(styleText.includes(`${scope} .original`), 'class 规则必须作用域化');
    for (const rulePrelude of Array.from(styleText.matchAll(/([^{}]+)\{/g))) {
      const prelude = rulePrelude[1].trim();
      if (!prelude || prelude.startsWith('@')) continue;
      assert.ok(prelude.includes(scope), `未作用域的全局选择器泄漏： ${prelude}`);
    }
    assert.ok(!styleText.includes('@media'), '仅保留安全的普通规则块');
    assert.ok(!/position|inset|z-index|font-size|color:|--lumi/.test(styleText));
    const expectedRule = '.epub-content .epub-chapter-0 .original {border-left: 4px solid #d97706}';
    assert.equal(
      sanitizeAndScopeEpubCss('.original { border-left: 4px solid #d97706; }', scope),
      expectedRule,
    );
    assert.ok(styleText.includes(expectedRule));

    // 危险 CSS 剥离：@import、远程 url()、expression()
    assert.ok(!styleText.includes('@import'), '@import 必须删除');
    assert.ok(!styleText.includes('evil.example'), '远程 url()/样式表必须剥离');
    assert.ok(!styleText.includes('expression('), 'expression() 必须剥离');
    // zip 内相对 url() 改写为 blob:；无法解析的 url() 声明整条删除
    assert.ok(/url\("blob:/.test(styleText), 'zip 内背景图必须改写为 blob URL');
    assert.ok(!styleText.includes('missing.png'), '无法解析的 url() 声明必须删除');
    assert.ok(styleText.includes('background-image'), '可解析的样式声明必须保留');

    // 内联 style 属性与 class 不受影响（既有行为回归）
    assert.ok(html.includes('class="original local-bg missing"'));
  } finally {
    stubs.restore();
  }
});

test('EPUB 章节 CSS 保留来源顺序、相对路径和根类名，剥离正文中的未净化样式', async () => {
  const stubs = await installEpubBrowserStubs();
  try {
    const bytes = await buildEpub({
      manifestItems: [
        { id: 'one', href: 'text/one.xhtml', mediaType: 'application/xhtml+xml' },
        { id: 'two', href: 'text/two.xhtml', mediaType: 'application/xhtml+xml' },
      ],
      files: {
        'OEBPS/styles/book layout.css': '.center { text-align:right; }',
        'OEBPS/text/one.xhtml': `<html><head>
          <style>.center { text-align:left; }</style>
          <link rel="STYLESHEET" href="../styles/book%20layout.css?v=1#sheet">
          <style>body.frontmatter > p.center { text-align:center; }</style>
        </head><body class="frontmatter"><p class="center">章节正文</p>
          <style>body { position:fixed; }</style>
          <svg><style>.toolbar { position:fixed; }</style></svg>
        </body></html>`,
        'OEBPS/text/two.xhtml':
          '<head><style>.center { text-align:justify; }</style></head><body><p class="center">下一章</p></body>',
      },
    });
    const result = await parseEpub(bytes);
    const [one, two] = result.chapters;
    const css = one.scopedCss ?? '';
    assert.ok(css.indexOf('text-align:left') < css.indexOf('text-align:right'));
    assert.ok(css.indexOf('text-align:right') < css.indexOf('text-align:center'));
    assert.ok(one.htmlContent.includes('class="epub-chapter-0 frontmatter"'));
    assert.ok(css.includes('.epub-content .epub-chapter-0.frontmatter > p.center'));
    assert.ok(two.scopedCss?.includes('.epub-content .epub-chapter-1 .center'));
    assert.ok(!css.includes('justify'), '其他章节的规则不能合并进当前章节');
    assert.ok(!one.htmlContent.includes('<style'), '正文与 SVG 中的原始 style 标签不得进入渲染');
    assert.ok(!one.htmlContent.includes('position:fixed'));
    const { buildMatchCorpus } = await import('../../src/utils/documentStream.ts');
    const corpus = buildMatchCorpus(one.htmlContent, 'epub');
    assert.ok(corpus.includes('章节正文'));
    assert.ok(!/text-align|position|\.center/.test(corpus), 'CSS 不得进入章节搜索语料');
  } finally {
    stubs.restore();
  }
});

test('C-02 EPUB srcset/poster/background 相对引用统一重写或删除', async () => {
  const stubs = await installEpubBrowserStubs();

  try {
    const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
    const epubUint8 = await buildEpub({
      title: 'Resource URL Book',
      manifestItems: [
        { id: 'ch1', href: 'chapter1.xhtml', mediaType: 'application/xhtml+xml' },
        { id: 'a', href: 'images/a.png', mediaType: 'image/png' },
        { id: 'b', href: 'images/b.png', mediaType: 'image/png' },
        { id: 'c', href: 'images/c.png', mediaType: 'image/png' },
        { id: 'clip', href: 'media/clip.mp4', mediaType: 'video/mp4' },
      ],
      spineIdrefs: ['ch1'],
      files: {
        'OEBPS/images/a.png': png,
        'OEBPS/images/b.png': png,
        'OEBPS/images/c.png': png,
        'OEBPS/media/clip.mp4': new Uint8Array([0, 1, 2, 3, 4, 5]),
        'OEBPS/chapter1.xhtml': `<html xmlns="http://www.w3.org/1999/xhtml">
        <head><title>C1</title></head>
        <body>
          <h1>资源 URL</h1>
          <img src="images/a.png" srcset="images/a.png 1x, images/b.png 2x"/>
          <img srcset="images/missing.png 1x, images/c.png 2x"/>
          <video src="media/clip.mp4" poster="images/a.png">
            <source src="media/clip.mp4" srcset="images/b.png 2x"/>
          </video>
          <audio src="media/clip.mp4" poster="images/missing-poster.png"></audio>
          <table background="images/b.png"><tr><td background="../outside.png">x</td></tr></table>
        </body>
        </html>`,
      },
    });
    const result = await parseEpub(epubUint8);
    const html = result.chapters[0].htmlContent;

    // img 的 srcset 相对候选：两个候选都改写为 blob URL 并保留 descriptor
    assert.ok(
      /srcset="blob:[^"]+ 1x, blob:[^"]+ 2x"/.test(html),
      'srcset 相对候选必须改写为 blob URL 并保留 descriptor',
    );
    // srcset 中无法解析的候选被删除，可解析候选保留
    assert.ok(!html.includes('missing.png'), 'srcset 中无法解析的候选必须删除');
    assert.ok(/srcset="blob:[^"]+ 2x"/.test(html), 'srcset 中可解析候选必须保留');
    // video/audio/source 的 src 与 poster 相对引用
    assert.ok(/<video[^>]+src="blob:[^"]+"/.test(html), 'video src 必须改写为 blob URL');
    assert.ok(/<video[^>]+poster="blob:[^"]+"/.test(html), 'video poster 必须改写为 blob URL');
    assert.ok(/<source[^>]+src="blob:[^"]+"/.test(html), 'source src 必须改写为 blob URL');
    assert.ok(/<source[^>]+srcset="blob:[^"]+ 2x"/.test(html), 'source srcset 必须改写为 blob URL');
    assert.ok(!html.includes('missing-poster.png'), '无法解析的 poster 必须删除');
    // background 属性
    assert.ok(/background="blob:[^"]+"/.test(html), 'table background 必须改写为 blob URL');
    assert.ok(!html.includes('../outside.png'), '无法解析的 background 必须删除');
  } finally {
    stubs.restore();
  }
});

test('C-09 正文中 encoding= 文本不得劫持 UTF-8 解码', async () => {
  const stubs = await installEpubBrowserStubs();

  try {
    // UTF-8 正文在前 512 字节内出现 encoding="windows-1252" 示例文本。
    // 旧实现会把整章按 windows-1252 解码成乱码。
    const chapterXhtml = `<?xml version="1.0" encoding="utf-8"?>
      <html xmlns="http://www.w3.org/1999/xhtml">
        <head><title>编码</title></head>
        <body><h1>编码</h1><p>正文示例：encoding="windows-1252" 不应影响解码，中文不能乱码</p></body>
      </html>`;
    const epubUint8 = await buildEpub({
      title: 'Encoding Book',
      manifestItems: [{ id: 'ch1', href: 'chapter1.xhtml', mediaType: 'application/xhtml+xml' }],
      files: { 'OEBPS/chapter1.xhtml': chapterXhtml },
    });
    const result = await parseEpub(epubUint8);
    const html = result.chapters[0].htmlContent;

    assert.equal(result.chapters[0].title, '编码');
    assert.ok(html.includes('中文不能乱码'), 'UTF-8 正文必须按 UTF-8 解码（不得被正文示例劫持）');
    assert.ok(html.includes('windows-1252'), '正文中的示例文本本身必须保留');
  } finally {
    stubs.restore();
  }
});

test('C-09 <meta charset> 提示在 UTF-8 失败后生效（GBK 正章）', async () => {
  const stubs = await installEpubBrowserStubs();

  try {
    // GBK 编码、无 XML 声明，仅靠 head 内 <meta charset="gbk"> 提示。
    // 正文里又出现 encoding="windows-1252" 示例（旧实现会误采信它）。
    const chapterXhtml = `<html xmlns="http://www.w3.org/1999/xhtml">
      <head><meta charset="gbk"/><title>元信息编码章</title></head>
      <body><h1>元信息编码章</h1><p>这段中文以GBK编码写入，正文里出现 encoding="windows-1252" 也不能让整章按错误编码解码。</p></body>
    </html>`;
    const epubUint8 = await buildEpub({
      title: 'Meta Charset Book',
      manifestItems: [{ id: 'ch1', href: 'chapter1.xhtml', mediaType: 'application/xhtml+xml' }],
      files: { 'OEBPS/chapter1.xhtml': iconv.encode(chapterXhtml, 'gbk') },
    });
    const result = await parseEpub(epubUint8);
    const html = result.chapters[0].htmlContent;

    assert.equal(result.chapters[0].title, '元信息编码章');
    assert.ok(html.includes('这段中文以GBK编码写入'), 'meta charset 提示必须用于 GBK 解码');
    assert.ok(html.includes('windows-1252'), '正文示例文本必须保留');
  } finally {
    stubs.restore();
  }
});

test('C-71 NAV 解码失败降级到 NCX，不中止整书解析', async () => {
  const stubs = await installEpubBrowserStubs();

  try {
    const originalWarn = console.warn;
    const warnMessages: string[] = [];

    const epubUint8 = await buildEpub({
      title: 'NAV Fallback Book',
      manifestItems: [
        { id: 'nav', href: 'nav.xhtml', mediaType: 'application/xhtml+xml', properties: 'nav' },
        { id: 'ncx', href: 'toc.ncx', mediaType: 'application/x-dtbncx+xml' },
        { id: 'ch1', href: 'ch1.xhtml', mediaType: 'application/xhtml+xml' },
      ],
      spineIdrefs: ['ch1'],
      files: {
        'OEBPS/nav.xhtml': `<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><body><nav epub:type="toc"><ol><li><a href="ch1.xhtml">NAV 标题</a></li></ol></nav></body></html>`,
        'OEBPS/toc.ncx': `<ncx><navMap><navPoint id="n1"><navLabel><text>NCX 第一</text></navLabel><content src="ch1.xhtml"/></navPoint><navPoint id="n2"><navLabel><text>NCX 第二</text></navLabel><content src="ch1.xhtml"/></navPoint></navMap></ncx>`,
        'OEBPS/ch1.xhtml': `<html xmlns="http://www.w3.org/1999/xhtml"><head><title>章</title></head><body><h1>正文</h1></body></html>`,
      },
    });

    const originalLoadAsync = JSZip.loadAsync;
    JSZip.loadAsync = async (...args: Parameters<typeof JSZip.loadAsync>) => {
      const loaded = await originalLoadAsync.apply(JSZip, args);
      corruptLoadedZipEntry(loaded, 'OEBPS/nav.xhtml');
      return loaded;
    };

    let result: Awaited<ReturnType<typeof parseEpub>>;
    try {
      console.warn = (...args: unknown[]) => {
        warnMessages.push(args.map(arg => String(arg)).join(' '));
      };
      result = await parseEpub(epubUint8);
    } finally {
      JSZip.loadAsync = originalLoadAsync;
      console.warn = originalWarn;
    }

    assert.equal(result.chapters.length, 1, 'NAV 损坏不得中止整书');
    assert.equal(result.toc.length, 2, 'NAV 失败后必须降级使用 NCX 目录');
    assert.equal(result.toc[0].title, 'NCX 第一');
    assert.ok(
      warnMessages.some(message => message.includes('Failed to decode EPUB navigation document')),
      'NAV 解码失败必须告警后降级',
    );
  } finally {
    stubs.restore();
  }
});

test('C-71 NCX 解码失败降级到 spine TOC，不中止整书解析', async () => {
  const stubs = await installEpubBrowserStubs();

  try {
    const epubUint8 = await buildEpub({
      title: 'NCX Fallback Book',
      manifestItems: [
        { id: 'ncx', href: 'toc.ncx', mediaType: 'application/x-dtbncx+xml' },
        { id: 'ch1', href: 'ch1.xhtml', mediaType: 'application/xhtml+xml' },
      ],
      spineIdrefs: ['ch1'],
      files: {
        'OEBPS/toc.ncx': `<ncx><navMap><navPoint id="n1"><navLabel><text>NCX</text></navLabel><content src="ch1.xhtml"/></navPoint></navMap></ncx>`,
        'OEBPS/ch1.xhtml': `<html xmlns="http://www.w3.org/1999/xhtml"><head><title>第一章</title></head><body><h1>第一章</h1></body></html>`,
      },
    });

    const originalLoadAsync = JSZip.loadAsync;
    JSZip.loadAsync = async (...args: Parameters<typeof JSZip.loadAsync>) => {
      const loaded = await originalLoadAsync.apply(JSZip, args);
      corruptLoadedZipEntry(loaded, 'OEBPS/toc.ncx');
      return loaded;
    };

    let result: Awaited<ReturnType<typeof parseEpub>>;
    try {
      result = await parseEpub(epubUint8);
    } finally {
      JSZip.loadAsync = originalLoadAsync;
    }

    assert.equal(result.chapters.length, 1, 'NCX 损坏不得中止整书');
    assert.equal(result.toc.length, 1, 'NCX 失败后必须降级到 spine TOC');
    assert.equal(result.toc[0].title, '第一章');
  } finally {
    stubs.restore();
  }
});

test('C-71 目录嵌套超过深度上限时停止下钻且不抛 RangeError', async () => {
  const stubs = await installEpubBrowserStubs();

  try {
    const nestingDepth = 300;
    let nestedList = `<li><a href="ch1.xhtml">Level ${nestingDepth}</a></li>`;
    for (let level = nestingDepth - 1; level >= 1; level--) {
      nestedList = `<li><a href="ch1.xhtml">Level ${level}</a><ol>${nestedList}</ol></li>`;
    }
    const navXhtml = `<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><body><nav epub:type="toc"><ol>${nestedList}</ol></nav></body></html>`;

    const epubUint8 = await buildEpub({
      title: 'Deep TOC Book',
      manifestItems: [
        { id: 'nav', href: 'nav.xhtml', mediaType: 'application/xhtml+xml', properties: 'nav' },
        { id: 'ch1', href: 'ch1.xhtml', mediaType: 'application/xhtml+xml' },
      ],
      spineIdrefs: ['ch1'],
      files: {
        'OEBPS/nav.xhtml': navXhtml,
        'OEBPS/ch1.xhtml': `<html xmlns="http://www.w3.org/1999/xhtml"><head><title>章</title></head><body><h1>正文</h1></body></html>`,
      },
    });

    // >200 层嵌套不得抛 RangeError（旧实现无深度上限地递归）。
    const result = await parseEpub(epubUint8);
    assert.equal(result.chapters.length, 1);
    assert.ok(result.toc.length > 0, '深层目录仍须产出可用条目');

    let maxLevel = 0;
    const walkToc = (items: typeof result.toc): void => {
      for (const item of items) {
        maxLevel = Math.max(maxLevel, item.level);
        if (item.children) walkToc(item.children);
      }
    };
    walkToc(result.toc);
    assert.ok(maxLevel <= 50, `目录深度必须被上限截断（50 层），实际 ${maxLevel}`);
    assert.equal(maxLevel, 50, '应完整展开到深度上限而不是提前中止');

    let lastNode = result.toc[0];
    for (let level = 1; level < 50; level++) {
      assert.ok(lastNode.children && lastNode.children.length > 0, `第 ${level} 层必须继续下钻`);
      lastNode = lastNode.children![0];
    }
    assert.equal(lastNode.level, 50);
    assert.equal(lastNode.children, undefined, '达到深度上限后必须停止下钻（按普通条目输出）');
  } finally {
    stubs.restore();
  }
});

test('B-26 多图章节引用去重解码、失败引用只告警一次', async () => {
  const stubs = await installEpubBrowserStubs();

  try {
    const originalWarn = console.warn;
    const warnMessages: string[] = [];

    const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
    const epubUint8 = await buildEpub({
      title: 'Dedupe Book',
      manifestItems: [
        { id: 'ch1', href: 'chapter1.xhtml', mediaType: 'application/xhtml+xml' },
        { id: 'a', href: 'images/a.png', mediaType: 'image/png' },
        { id: 'b', href: 'images/b.png', mediaType: 'image/png' },
        { id: 'c', href: 'images/c.png', mediaType: 'image/png' },
        { id: 'd', href: 'images/d.png', mediaType: 'image/png' },
        { id: 'e', href: 'images/e.png', mediaType: 'image/png' },
        { id: 'f', href: 'images/f.png', mediaType: 'image/png' },
        { id: 'broken', href: 'images/broken.png', mediaType: 'image/png' },
      ],
      spineIdrefs: ['ch1'],
      files: {
        'OEBPS/images/a.png': png,
        'OEBPS/images/b.png': png,
        'OEBPS/images/c.png': png,
        'OEBPS/images/d.png': png,
        'OEBPS/images/e.png': png,
        'OEBPS/images/f.png': png,
        'OEBPS/images/broken.png': new Uint8Array([0, 0, 0]),
        'OEBPS/chapter1.xhtml': `<html xmlns="http://www.w3.org/1999/xhtml"><head><title>C1</title></head><body>
          <h1>去重</h1>
          <img src="images/a.png" alt="a1"/>
          <img src="./images/a.png" alt="a2"/>
          <img src="images/b.png" alt="b1"/>
          <img src="images/b.png" alt="b2"/>
          <div style="background-image:url('images/c.png')">c</div>
          <img src="images/d.png" srcset="images/d.png 1x, images/e.png 2x" alt="de"/>
          <img src="images/f.png" alt="f"/>
          <img src="images/broken.png" alt="broken1"/>
          <img src="images/broken.png" alt="broken2"/>
        </body></html>`,
      },
    });

    const originalLoadAsync = JSZip.loadAsync;
    JSZip.loadAsync = async (...args: Parameters<typeof JSZip.loadAsync>) => {
      const loaded = await originalLoadAsync.apply(JSZip, args);
      corruptLoadedZipEntry(loaded, 'OEBPS/images/broken.png');
      return loaded;
    };

    let result: Awaited<ReturnType<typeof parseEpub>>;
    try {
      console.warn = (...args: unknown[]) => {
        warnMessages.push(args.map(arg => String(arg)).join(' '));
      };
      result = await parseEpub(epubUint8);
    } finally {
      JSZip.loadAsync = originalLoadAsync;
      console.warn = originalWarn;
    }

    // 6 张唯一可解析图片（a,b,c,d,e,f）：每张只创建一个 blob URL
    assert.equal(result.blobUrls.length, 6, '唯一图片只解码一次');
    assert.equal(stubs.createdUrls.length, 6, 'createObjectURL 不得因重复引用而重复调用');
    // 损坏图片被重复引用两次：只尝试解码/告警一次
    assert.equal(
      warnMessages.filter(message => message.includes('Failed to decode image resource')).length,
      1,
      '失败图片重复引用应命中失败缓存，只告警一次',
    );
    assert.ok(!result.chapters[0].htmlContent.includes('broken.png'), '失败图片引用必须清空');
  } finally {
    stubs.restore();
  }
});

test('B-26 100 章 × 20 图规模：分批并发解码且唯一图片只解码一次（记录实测）', async t => {
  const stubs = await installEpubBrowserStubs();

  try {
    const imageCount = 20;
    const chapterCount = 100;
    const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

    const manifestItems: EpubManifestItem[] = [];
    const files: Record<string, string | Uint8Array> = {};
    for (let index = 0; index < imageCount; index++) {
      manifestItems.push({
        id: `img-${index}`,
        href: `images/img-${index}.png`,
        mediaType: 'image/png',
      });
      files[`OEBPS/images/img-${index}.png`] = png;
    }
    const imageTags = Array.from(
      { length: imageCount },
      (_, index) => `<img src="images/img-${index}.png" alt="img-${index}"/>`,
    ).join('');
    for (let index = 0; index < chapterCount; index++) {
      manifestItems.push({
        id: `ch-${index}`,
        href: `ch-${index}.xhtml`,
        mediaType: 'application/xhtml+xml',
      });
      files[`OEBPS/ch-${index}.xhtml`] =
        `<html xmlns="http://www.w3.org/1999/xhtml"><head><title>第${index + 1} 章</title></head><body><h1>第${index + 1} 章</h1>${imageTags}</body></html>`;
    }

    const epubUint8 = await buildEpub({
      title: 'Scale Book',
      manifestItems,
      spineIdrefs: Array.from({ length: chapterCount }, (_, index) => `ch-${index}`),
      files,
    });

    const startedAt = Date.now();
    const result = await parseEpub(epubUint8);
    const elapsedMs = Date.now() - startedAt;

    assert.equal(result.chapters.length, chapterCount);
    assert.equal(result.blobUrls.length, imageCount, '跨章复用的图片只解码一次');
    assert.equal(stubs.createdUrls.length, imageCount, 'createObjectURL 调用次数等于唯一图片数');
    t.diagnostic(
      `[B-26] ${chapterCount} 章 × ${imageCount} 图实测 ${elapsedMs}ms, blob URLs=${result.blobUrls.length}`,
    );
  } finally {
    stubs.restore();
  }
});

test('parseEpub 提取 EPUB2 Calibre 与 EPUB3 belongs-to-collection 丛书及卷号（含小数）', async () => {
  const stubs = await installEpubBrowserStubs();
  try {
    // 1. EPUB2 Calibre 惯例
    const epub2Bytes = await buildEpub({
      version: '2.0',
      title: '黑暗森林',
      metadataExtra: `
        <meta name="calibre:series" content="三体" />
        <meta name="calibre:series_index" content="2.5" />
      `,
      files: {
        'OEBPS/ch1.xhtml': '<html><body><p>第二部</p></body></html>',
      },
    });
    const epub2 = await parseEpub(epub2Bytes);
    try {
      assert.equal(epub2.metadata.series, '三体');
      assert.equal(epub2.metadata.seriesIndex, 2.5);
    } finally {
      cleanupEpubBlobUrls(epub2.blobUrls);
    }

    // 2. EPUB3 belongs-to-collection：优先 collection-type="series" 并关联 group-position
    const epub3Bytes = await buildEpub({
      version: '3.0',
      title: '函数式编程思维',
      metadataExtra: `
        <meta property="belongs-to-collection" id="set-1">年度精装套装</meta>
        <meta refines="#set-1" property="collection-type">set</meta>
        <meta refines="#set-1" property="group-position">9</meta>
        <meta property="belongs-to-collection" id="series-1">架构进阶丛书</meta>
        <meta refines="#series-1" property="collection-type">series</meta>
        <meta refines="#series-1" property="group-position">3.5</meta>
      `,
      files: {
        'OEBPS/ch1.xhtml': '<html><body><p>正文</p></body></html>',
      },
    });
    const epub3 = await parseEpub(epub3Bytes);
    try {
      assert.equal(epub3.metadata.series, '架构进阶丛书');
      assert.equal(epub3.metadata.seriesIndex, 3.5);
    } finally {
      cleanupEpubBlobUrls(epub3.blobUrls);
    }

    // 3. EPUB3 无 collection-type 修饰时仍回退解析 belongs-to-collection 与 group-position
    const epub3FallbackBytes = await buildEpub({
      version: '3.0',
      title: '第一卷',
      metadataExtra: `
        <meta property="belongs-to-collection" id="c1">银河帝国</meta>
        <meta refines="#c1" property="group-position">1</meta>
      `,
      files: {
        'OEBPS/ch1.xhtml': '<html><body><p>序章</p></body></html>',
      },
    });
    const epub3Fallback = await parseEpub(epub3FallbackBytes);
    try {
      assert.equal(epub3Fallback.metadata.series, '银河帝国');
      assert.equal(epub3Fallback.metadata.seriesIndex, 1);
    } finally {
      cleanupEpubBlobUrls(epub3Fallback.blobUrls);
    }
  } finally {
    stubs.restore();
  }
});
