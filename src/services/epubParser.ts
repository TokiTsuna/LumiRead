import JSZip from 'jszip';
import { EpubChapter, TocItem, BookMetadata } from '../types/reader';
import { sanitizeSafe } from '../utils/sanitizeFactory';
import { EPUB_DOMPURIFY_CONFIG } from '../utils/sanitizeConfig';
import { decodeTextBuffer } from '../../shared/textEncoding';

export { EPUB_DOMPURIFY_CONFIG };

// S4：解压炸弹防护。主进程只校验压缩包文件本身大小（500MB，main.ts），不校验
// 解压后体积；ZIP 对高度重复内容的压缩比可达 1000:1，恶意 EPUB 可在解压阶段
// 耗尽内存（OOM 崩溃渲染进程）。对每个待读取条目在解压前校验声明大小，并对
// 解压总量做预算。
export const EPUB_MAX_SINGLE_ENTRY_BYTES = 64 * 1024 * 1024; // 64 MB
export const EPUB_MAX_TOTAL_UNCOMPRESSED_BYTES = 1024 * 1024 * 1024; // 1 GB

export interface EpubDecompressionLimits {
  /** 单个 zip 条目解压后大小上限（默认 64MB）。 */
  maxSingleEntryBytes?: number;
  /** 全部已读取条目解压后总量上限（默认 1GB）。 */
  maxTotalUncompressedBytes?: number;
}

export interface EpubParseResult {
  metadata: BookMetadata;
  chapters: EpubChapter[];
  toc: TocItem[];
  coverBlobUrl?: string;
  blobUrls: string[]; // Keep track to revoke on unload
}

// Utility: Safely decode URI components with fallback
export function safeDecodeURI(uri: string): string {
  if (!uri) return '';
  try {
    return decodeURIComponent(uri);
  } catch {
    return uri;
  }
}

// Utility: Normalize path relative to base directory.
// Contract: `baseDir` MUST already be decoded (e.g. output of getDir/resolvePath);
// only `relativePath` is decoded here (exactly once) — baseDir is never re-decoded (L8).
export function resolvePath(baseDir: string, relativePath: string): string {
  const cleanRel = safeDecodeURI(relativePath);
  const cleanBase = baseDir;
  if (cleanRel.startsWith('/')) return cleanRel.slice(1);
  const stack = cleanBase ? cleanBase.split('/').filter(Boolean) : [];
  const parts = cleanRel.split('/');

  for (const part of parts) {
    if (part === '.' || part === '') continue;
    if (part === '..') {
      if (stack.length > 0) stack.pop();
    } else {
      stack.push(part);
    }
  }
  return stack.join('/');
}

// Helper: Get file from JSZip with encoded and decoded fallback
export function getZipFile(zip: JSZip, filePath: string) {
  const decoded = safeDecodeURI(filePath);
  return (
    zip.file(filePath) ||
    zip.file(decoded) ||
    (decoded !== filePath ? zip.file(encodeURI(decoded)) : null)
  );
}

// Get directory name of a file path
export function getDir(path: string): string {
  const parts = safeDecodeURI(path).split('/');
  parts.pop();
  return parts.join('/');
}

// Normalize EPUB href for robust comparison (strips hash and leading slashes)
export function normalizeEpubHref(href: string): string {
  if (!href) return '';
  const hashIdx = href.indexOf('#');
  const rawPath = hashIdx !== -1 ? href.slice(0, hashIdx) : href;
  const clean = safeDecodeURI(rawPath).replace(/\\/g, '/');
  return clean.startsWith('/') ? clean.slice(1) : clean;
}

// Strictly compare two EPUB hrefs with path boundary protection (avoids ch1 matching ch11)
export function matchEpubHref(
  hrefA: string | null | undefined,
  hrefB: string | null | undefined,
): boolean {
  if (!hrefA || !hrefB) return false;
  const normA = normalizeEpubHref(hrefA);
  const normB = normalizeEpubHref(hrefB);
  if (!normA || !normB) return false;
  if (normA === normB) return true;

  // Suffix matching with '/' boundary
  if (normA.endsWith('/' + normB) || normB.endsWith('/' + normA)) {
    return true;
  }

  // Fallback to comparing last filename component only if at least one path is a bare filename
  const fileA = normA.split('/').pop();
  const fileB = normB.split('/').pop();
  if (fileA && fileB && fileA === fileB && (!normA.includes('/') || !normB.includes('/'))) {
    return true;
  }

  return false;
}

/**
 * Safely extracts the Table of Contents <nav> element from an EPUB 3 navigation document.
 */
export function pickTocNav(navDoc: Document): Element | null {
  const allNavs = Array.from(navDoc.querySelectorAll('nav'));
  return (
    allNavs.find(nav => {
      const epubType = (nav.getAttribute('epub:type') || '').toLowerCase();
      const type = (nav.getAttribute('type') || '').toLowerCase();
      const id = (nav.getAttribute('id') || '').toLowerCase();
      return epubType.includes('toc') || type.includes('toc') || id === 'toc';
    }) ||
    allNavs[0] ||
    null
  );
}

export function sanitizeEpubHtml(html: string): string {
  return sanitizeSafe(html, EPUB_DOMPURIFY_CONFIG);
}

/**
 * Extract an encoding hint from the leading XML declaration / <meta charset>
 * of a document. Both constructs are ASCII-safe, so scanning raw bytes works
 * regardless of the actual encoding (M9).
 */
function extractXmlEncodingHint(bytes: Uint8Array): string | null {
  const headLen = Math.min(bytes.length, 512);
  let head = '';
  for (let i = 0; i < headLen; i++) {
    head += String.fromCharCode(bytes[i]);
  }
  const match = head.match(/encoding\s*=\s*["']([a-zA-Z0-9_.\-]+)["']/);
  return match ? match[1] : null;
}

/** S4：读取 JSZip 条目声明的解压后大小（中央目录元数据，不触发解压）。 */
function getDeclaredUncompressedSize(file: JSZip.JSZipObject): number {
  const data = (file as unknown as { _data?: { uncompressedSize?: number } })._data;
  return typeof data?.uncompressedSize === 'number' && data.uncompressedSize > 0
    ? data.uncompressedSize
    : 0;
}

/** S4：解压预算跟踪器。在解压前校验单条目声明大小，并累计总量。 */
function createDecompressionBudget(limits: Required<EpubDecompressionLimits>) {
  let uncompressedTotal = 0;
  return function registerEntry(file: JSZip.JSZipObject, label: string): void {
    const declared = getDeclaredUncompressedSize(file);
    if (declared > limits.maxSingleEntryBytes) {
      const sizeMb = (declared / (1024 * 1024)).toFixed(1);
      const limitMb = (limits.maxSingleEntryBytes / (1024 * 1024)).toFixed(0);
      throw new Error(
        `EPUB 条目 "${label}" 解压后约 ${sizeMb} MB，超过单文件 ${limitMb}MB 上限，已中止解析`,
      );
    }
    uncompressedTotal += declared;
    if (uncompressedTotal > limits.maxTotalUncompressedBytes) {
      const limitMb = (limits.maxTotalUncompressedBytes / (1024 * 1024)).toFixed(0);
      throw new Error(`EPUB 解压后总体积超过 ${limitMb}MB 上限，已中止解析`);
    }
  };
}

/**
 * Read a text entry (chapter XHTML, OPF, NAV, NCX…) from the EPUB zip and
 * decode it with encoding awareness: XML declaration hint first, then the
 * shared detection/decode pipeline in shared/textEncoding (M9).
 */
async function decodeZipText(
  file: JSZip.JSZipObject,
  label: string,
  registerEntry?: (file: JSZip.JSZipObject, label: string) => void,
): Promise<string> {
  // S4：解压前先校验条目声明大小并计入总量预算（不触发解压）。
  registerEntry?.(file, label);
  const bytes = await file.async('uint8array');

  const hint = extractXmlEncodingHint(bytes);
  if (hint) {
    try {
      return new TextDecoder(hint, { fatal: true }).decode(bytes);
    } catch {
      // Invalid/lying hint or not a TextDecoder label — fall through to detection
    }
  }

  const { text } = decodeTextBuffer(bytes);
  const replacementCount = (text.match(/\uFFFD/g) || []).length;
  if (replacementCount > 10) {
    console.warn(`EPUB ${label} 解码出现 ${replacementCount} 个替换字符（U+FFFD），内容可能乱码`);
  }
  return text;
}

export async function parseEpub(
  fileOrBlob: File | Blob | ArrayBuffer | Uint8Array,
  decompressionLimits?: EpubDecompressionLimits,
): Promise<EpubParseResult> {
  const blobUrls: string[] = [];
  try {
    const zip = await JSZip.loadAsync(fileOrBlob);

    // S4：解压预算（默认 64MB 单条目 / 1GB 总量），注入小阈值便于测试。
    const registerEntry = createDecompressionBudget({
      maxSingleEntryBytes: decompressionLimits?.maxSingleEntryBytes ?? EPUB_MAX_SINGLE_ENTRY_BYTES,
      maxTotalUncompressedBytes:
        decompressionLimits?.maxTotalUncompressedBytes ?? EPUB_MAX_TOTAL_UNCOMPRESSED_BYTES,
    });

    // 1. Read META-INF/container.xml to find OPF path
    const containerFile = getZipFile(zip, 'META-INF/container.xml');
    const containerXmlStr = containerFile
      ? await decodeZipText(containerFile, 'META-INF/container.xml', registerEntry)
      : undefined;
    if (!containerXmlStr) {
      throw new Error('无效的 EPUB 文件：未找到 META-INF/container.xml');
    }

    const parser = new DOMParser();
    const containerDoc = parser.parseFromString(containerXmlStr, 'application/xml');
    const rootfileEl =
      containerDoc.querySelector('rootfile') || containerDoc.getElementsByTagName('rootfile')[0];
    const rawOpfPath = rootfileEl?.getAttribute('full-path');
    if (!rawOpfPath) {
      throw new Error('无效的 EPUB 文件：未找到 rootfile full-path');
    }

    const opfPath = resolvePath('', rawOpfPath);
    const opfDir = getDir(opfPath);

    // 2. Read OPF file
    const opfFile = getZipFile(zip, opfPath);
    const opfXmlStr = opfFile ? await decodeZipText(opfFile, opfPath, registerEntry) : undefined;
    if (!opfXmlStr) {
      throw new Error(`无法读取 OPF 文件: ${opfPath}`);
    }

    const opfDoc = parser.parseFromString(opfXmlStr, 'application/xml');

    // Extract Metadata
    const titleEl =
      opfDoc.querySelector('metadata > title, metadata > dc\\:title') ||
      opfDoc.getElementsByTagName('title')[0] ||
      opfDoc.getElementsByTagName('dc:title')[0];
    const authorEl =
      opfDoc.querySelector('metadata > creator, metadata > dc\\:creator') ||
      opfDoc.getElementsByTagName('creator')[0] ||
      opfDoc.getElementsByTagName('dc:creator')[0];
    const descEl =
      opfDoc.querySelector('metadata > description, metadata > dc\\:description') ||
      opfDoc.getElementsByTagName('description')[0] ||
      opfDoc.getElementsByTagName('dc:description')[0];

    const title = titleEl?.textContent?.trim() || '未知书名';
    const author = authorEl?.textContent?.trim() || '未知作者';
    const description = descEl?.textContent?.trim();

    // 3. Extract Manifest (id -> { href, mediaType, properties })
    const manifestItems = new Map<
      string,
      { id: string; href: string; mediaType: string; properties?: string }
    >();
    const manifestItemEls = Array.from(
      opfDoc.querySelectorAll('manifest > item').length > 0
        ? opfDoc.querySelectorAll('manifest > item')
        : opfDoc.getElementsByTagName('item'),
    );

    let coverId: string | null = null;
    let navHref: string | null = null;
    let ncxHref: string | null = null;

    for (const item of manifestItemEls) {
      const id = item.getAttribute('id') || '';
      const href = item.getAttribute('href') || '';
      const mediaType = item.getAttribute('media-type') || '';
      const properties = item.getAttribute('properties') || '';

      if (id && href) {
        manifestItems.set(id, { id, href, mediaType, properties });

        // EPUB 3 cover-image property (Highest priority)
        if (properties.split(/\s+/).includes('cover-image') && mediaType.startsWith('image/')) {
          coverId = id;
        }
        if (properties.split(/\s+/).includes('nav')) {
          navHref = href;
        }
        if (mediaType === 'application/x-dtbncx+xml' || id === 'ncx') {
          ncxHref = href;
        }
      }
    }

    // Check meta tag for cover (EPUB 2 convention)
    if (!coverId) {
      const metaCover = opfDoc.querySelector('metadata > meta[name="cover"]');
      if (metaCover) {
        coverId = metaCover.getAttribute('content');
      }
    }

    // Heuristic fallback: image item with id containing 'cover'
    if (!coverId) {
      for (const [, item] of manifestItems.entries()) {
        if (item.mediaType.startsWith('image/') && item.id.toLowerCase().includes('cover')) {
          coverId = item.id;
          break;
        }
      }
    }

    // 4. Image assets are decoded on demand (per reference found in chapters
    // below) instead of eagerly preloading every manifest image: illustration-
    // heavy EPUBs (up to the 500MB cap) would otherwise balloon memory with
    // blob URLs for images the reader may never open. The map stays the shared
    // cache across chapters, so each unique image decodes at most once.
    const imageMap = new Map<string, string>(); // resolved/raw path -> blob URL

    const ensureImageBlobUrl = async (
      resolvedPath: string,
      rawRef: string,
    ): Promise<string | null> => {
      const cached =
        imageMap.get(resolvedPath) ||
        imageMap.get(rawRef) ||
        imageMap.get(safeDecodeURI(resolvedPath)) ||
        imageMap.get(safeDecodeURI(rawRef));
      if (cached) return cached;

      const imgZipFile = getZipFile(zip, resolvedPath) || getZipFile(zip, rawRef);
      if (!imgZipFile) return null;
      try {
        // S4：图片条目同样计入解压预算（超限条目按解码失败处理，不拖垮整书）。
        registerEntry(imgZipFile, resolvedPath);
        const blob = await imgZipFile.async('blob');
        const url = URL.createObjectURL(blob);
        blobUrls.push(url);
        imageMap.set(resolvedPath, url);
        imageMap.set(rawRef, url);
        imageMap.set(safeDecodeURI(resolvedPath), url);
        imageMap.set(safeDecodeURI(rawRef), url);
        return url;
      } catch (err) {
        console.warn(`Failed to decode image resource "${resolvedPath}" from EPUB zip:`, err);
        return null;
      }
    };

    // Extract cover image
    let coverBlobUrl: string | undefined;
    if (coverId && manifestItems.has(coverId)) {
      const item = manifestItems.get(coverId)!;
      if (item.mediaType.startsWith('image/')) {
        const fullCoverPath = resolvePath(opfDir, item.href);
        coverBlobUrl = (await ensureImageBlobUrl(fullCoverPath, item.href)) ?? undefined;
      }
    }

    // 5. Parse TOC (EPUB 3 NAV or EPUB 2 NCX)
    let toc: TocItem[] = [];
    const tocIdCounts = new Map<string, number>();
    const makeTocId = (kind: string, href: string, hash: string, title: string): string => {
      const identity = `${kind}-${encodeURIComponent(JSON.stringify([href, hash, title]))}`;
      const occurrence = tocIdCounts.get(identity) ?? 0;
      tocIdCounts.set(identity, occurrence + 1);
      return `${identity}-${occurrence}`;
    };

    // Try EPUB 3 NAV
    if (navHref) {
      const fullNavPath = resolvePath(opfDir, navHref);
      const navFile = getZipFile(zip, fullNavPath);
      const navXml = navFile ? await decodeZipText(navFile, fullNavPath, registerEntry) : undefined;
      if (navXml) {
        const navDoc = parser.parseFromString(navXml, 'text/html');
        const tocNav = pickTocNav(navDoc);

        if (tocNav) {
          const parseNavList = (olEl: Element, level = 1): TocItem[] => {
            const items: TocItem[] = [];
            const liEls = Array.from(olEl.children).filter(c => c.tagName.toLowerCase() === 'li');

            liEls.forEach((li, idx) => {
              const a = li.querySelector(':scope > a, :scope > span > a');
              const title =
                a?.textContent?.trim() || li.textContent?.trim() || `Chapter ${idx + 1}`;
              const rawHref = a?.getAttribute('href') || '';
              const hashIdx = rawHref.indexOf('#');
              const rawPath = hashIdx !== -1 ? rawHref.slice(0, hashIdx) : rawHref;
              const rawHash = hashIdx !== -1 ? rawHref.slice(hashIdx + 1) : '';
              const normalizedHref = rawPath ? resolvePath(getDir(fullNavPath), rawPath) : '';

              const nestedOl = li.querySelector(':scope > ol, :scope > ul');
              const children = nestedOl ? parseNavList(nestedOl, level + 1) : undefined;

              items.push({
                id: makeTocId('toc-nav', normalizedHref, rawHash, title),
                title,
                level,
                href: normalizedHref,
                hash: rawHash || undefined,
                children,
              });
            });
            return items;
          };

          const rootOl = tocNav.querySelector('ol, ul');
          if (rootOl) {
            toc = parseNavList(rootOl);
          }
        }
      }
    }

    // Fallback to EPUB 2 NCX
    if (toc.length === 0 && ncxHref) {
      const fullNcxPath = resolvePath(opfDir, ncxHref);
      const ncxFile = getZipFile(zip, fullNcxPath);
      const ncxXml = ncxFile ? await decodeZipText(ncxFile, fullNcxPath, registerEntry) : undefined;
      if (ncxXml) {
        const ncxDoc = parser.parseFromString(ncxXml, 'application/xml');
        const navMap = ncxDoc.querySelector('navMap');

        if (navMap) {
          const parseNcxPoint = (pointEl: Element, level = 1): TocItem => {
            const textEl = pointEl.querySelector(':scope > navLabel > text');
            const title = textEl?.textContent?.trim() || 'Untitled';
            const contentEl = pointEl.querySelector(':scope > content');
            const rawSrc = contentEl?.getAttribute('src') || '';
            const hashIdx = rawSrc.indexOf('#');
            const rawPath = hashIdx !== -1 ? rawSrc.slice(0, hashIdx) : rawSrc;
            const rawHash = hashIdx !== -1 ? rawSrc.slice(hashIdx + 1) : '';
            const normalizedHref = rawPath ? resolvePath(getDir(fullNcxPath), rawPath) : '';

            const childPoints = Array.from(pointEl.querySelectorAll(':scope > navPoint'));
            const children =
              childPoints.length > 0
                ? childPoints.map(p => parseNcxPoint(p, level + 1))
                : undefined;

            return {
              id: makeTocId('toc-ncx', normalizedHref, rawHash, title),
              title,
              level,
              href: normalizedHref,
              hash: rawHash || undefined,
              children,
            };
          };

          const rootPoints = Array.from(navMap.querySelectorAll(':scope > navPoint'));
          toc = rootPoints.map(p => parseNcxPoint(p, 1));
        }
      }
    }

    // 6. Parse Spine to extract chapters in order
    const spineEls = Array.from(
      opfDoc.querySelectorAll('spine > itemref').length > 0
        ? opfDoc.querySelectorAll('spine > itemref')
        : opfDoc.getElementsByTagName('itemref'),
    );
    const chapters: EpubChapter[] = [];
    const seenChapterIds = new Set<string>();
    let order = 0;

    for (const itemref of spineEls) {
      const idref = itemref.getAttribute('idref');
      if (!idref || !manifestItems.has(idref)) continue;

      const manifestItem = manifestItems.get(idref)!;
      const fullChapterPath = resolvePath(opfDir, manifestItem.href);
      const chapterDir = getDir(fullChapterPath);
      const chapterFile = getZipFile(zip, fullChapterPath);

      if (!chapterFile) continue;

      let rawHtml: string;
      try {
        rawHtml = await decodeZipText(chapterFile, fullChapterPath, registerEntry);
      } catch (err) {
        console.warn(`Skipping corrupt EPUB chapter "${fullChapterPath}":`, err);
        continue;
      }
      const chapterDoc = parser.parseFromString(rawHtml, 'text/html');

      // Extract title from chapter body headings first; <title> (usually the book
      // name or file name) is only a last-resort fallback. Document order would
      // otherwise always pick <head><title> over body headings (M4).
      const chapterTitleEl =
        chapterDoc.querySelector('h1') ??
        chapterDoc.querySelector('h2') ??
        chapterDoc.querySelector('h3') ??
        chapterDoc.querySelector('title');
      const chapterTitle = chapterTitleEl?.textContent?.trim() || `第 ${order + 1} 节`;

      // Replace relative image URLs with generated Blob URLs, or clear unresolved relative paths
      const imgElements = Array.from(chapterDoc.querySelectorAll('img, image'));
      for (const img of imgElements) {
        const isSvgImage = img.tagName.toLowerCase() === 'image';
        const rawSrc =
          img.getAttribute('src') ||
          img.getAttribute('href') ||
          img.getAttribute('xlink:href') ||
          '';
        const src = safeDecodeURI(rawSrc);
        const isExternalOrBlob =
          src.startsWith('data:') ||
          src.startsWith('http://') ||
          src.startsWith('https://') ||
          src.startsWith('blob:');

        if (src && !isExternalOrBlob) {
          const resolved = resolvePath(chapterDir, src);
          const blobUrl = await ensureImageBlobUrl(resolved, src);

          if (blobUrl) {
            if (isSvgImage) {
              img.setAttribute('href', blobUrl);
              img.setAttribute('xlink:href', blobUrl);
              if (img.hasAttribute('src')) img.removeAttribute('src');
            } else {
              img.setAttribute('src', blobUrl);
              if (img.hasAttribute('href')) img.removeAttribute('href');
              if (img.hasAttribute('xlink:href')) img.removeAttribute('xlink:href');
            }
          } else {
            // Block unresolved relative local paths to prevent local file reads
            img.setAttribute('src', '');
            img.setAttribute('href', '');
            img.setAttribute('xlink:href', '');
          }
        }
      }

      // Handle SVG <use> elements: rewrite zip-internal SVG references to Blob URLs or clear if unresolvable
      const useElements = Array.from(chapterDoc.querySelectorAll('use'));
      for (const useEl of useElements) {
        const rawRef = useEl.getAttribute('href') || useEl.getAttribute('xlink:href') || '';
        const ref = safeDecodeURI(rawRef);
        const isSafeProtocolOrAnchor =
          ref.startsWith('#') ||
          ref.startsWith('data:') ||
          ref.startsWith('http://') ||
          ref.startsWith('https://') ||
          ref.startsWith('blob:');

        if (ref && !isSafeProtocolOrAnchor) {
          const hashIdx = ref.indexOf('#');
          const filePath = hashIdx !== -1 ? ref.substring(0, hashIdx) : ref;
          const hashPart = hashIdx !== -1 ? ref.substring(hashIdx) : '';

          const resolvedFile = resolvePath(chapterDir, filePath);
          const blobUrl = await ensureImageBlobUrl(resolvedFile, filePath);

          if (blobUrl) {
            useEl.setAttribute('href', `${blobUrl}${hashPart}`);
            useEl.setAttribute('xlink:href', `${blobUrl}${hashPart}`);
          } else {
            useEl.setAttribute('href', '');
            useEl.setAttribute('xlink:href', '');
          }
        }
      }

      // Rewrite inline style url() references to zip images. Resolved images
      // become blob URLs (decoded on demand); unresolved relative paths are
      // neutralized so they do not resolve against the app origin.
      const styledElements = Array.from(chapterDoc.querySelectorAll('[style]'));
      for (const el of styledElements) {
        const style = el.getAttribute('style') || '';
        // Pre-resolve refs asynchronously, then rewrite synchronously: the
        // on-demand decode needs await, which replace() callbacks cannot do.
        const urlRefPattern = /url\(\s*(['"]?)([^'")]+)\1\s*\)/gi;
        const localRefs = new Set<string>();
        for (const m of style.matchAll(urlRefPattern)) {
          const trimmed = (m[2] || '').trim();
          if (trimmed && !/^(?:data:|blob:|https?:|#)/i.test(trimmed)) {
            localRefs.add(trimmed);
          }
        }
        const resolvedUrlByRef = new Map<string, string | null>();
        for (const ref of localRefs) {
          resolvedUrlByRef.set(ref, await ensureImageBlobUrl(resolvePath(chapterDir, ref), ref));
        }
        const rewrittenStyle = style.replace(urlRefPattern, (match, _quote, ref) => {
          const trimmed = (ref || '').trim();
          if (!trimmed) return match;
          if (/^(?:data:|blob:|https?:|#)/i.test(trimmed)) return match;

          const blobUrl = resolvedUrlByRef.get(trimmed);
          return blobUrl ? `url("${blobUrl}")` : 'url("")';
        });
        if (rewrittenStyle !== style) {
          el.setAttribute('style', rewrittenStyle);
        }
      }

      // Clean inline stylesheets or keep scoped body with robust fallback
      let bodyContent = '';
      if (chapterDoc.body) {
        bodyContent = chapterDoc.body.innerHTML;
      } else {
        const docBody = chapterDoc.documentElement?.querySelector('body');
        if (docBody) {
          bodyContent = docBody.innerHTML;
        } else if (chapterDoc.documentElement) {
          bodyContent = chapterDoc.documentElement.innerHTML.replace(
            /<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>/gi,
            '',
          );
        }
        if (!bodyContent.trim()) {
          console.warn(`EPUB chapter body parsing failed for href: ${fullChapterPath}`);
          bodyContent = '<p class="opacity-60 text-center my-8">（本章内容解析失败）</p>';
        }
      }

      // Sanitize chapter body HTML using URI whitelist with blob: protocol support
      const sanitizedHtml = sanitizeEpubHtml(bodyContent);

      // EPUB 允许同一 manifest item 在 spine 中出现多次（重排扉页、重复版权页）。
      // 章节 id 必须唯一，否则搜索缓存键与 React key 冲突。
      const chapterId = seenChapterIds.has(idref) ? `${idref}-spine-${order}` : idref;
      seenChapterIds.add(chapterId);

      chapters.push({
        id: chapterId,
        title: chapterTitle,
        href: fullChapterPath,
        htmlContent: sanitizedHtml,
        order: order++,
      });
    }

    // Every spine chapter was missing or corrupt — surface an explicit error
    // instead of silently rendering an empty book (L6).
    if (chapters.length === 0) {
      throw new Error('EPUB 中未找到有效章节（所有章节均缺失或损坏）');
    }

    // If no TOC was found from NAV/NCX, build default TOC from spine chapters
    if (toc.length === 0) {
      toc = chapters.map((ch, idx) => ({
        id: `spine-toc-${idx}`,
        title: ch.title,
        level: 1,
        href: ch.href,
      }));
    }

    const fileSize =
      'size' in fileOrBlob
        ? fileOrBlob.size
        : 'byteLength' in fileOrBlob
          ? fileOrBlob.byteLength
          : 0;

    const metadata: BookMetadata = {
      id: `epub-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      title,
      author,
      description,
      format: 'epub',
      fileSize,
      coverUrl: coverBlobUrl,
      addedAt: Date.now(),
      lastReadAt: Date.now(),
      readingProgress: 0,
      totalChapters: chapters.length,
      currentChapterIndex: 0,
    };

    return {
      metadata,
      chapters,
      toc,
      coverBlobUrl,
      blobUrls,
    };
  } catch (err) {
    cleanupEpubBlobUrls(blobUrls);
    throw err;
  }
}

/**
 * Release all Blob Object URLs created during EPUB parsing to prevent memory leaks
 */
export function cleanupEpubBlobUrls(blobUrls: string[] | undefined): void {
  if (!blobUrls || !blobUrls.length) return;
  blobUrls.forEach(url => {
    try {
      URL.revokeObjectURL(url);
    } catch {
      // Ignore if already revoked
    }
  });
}
