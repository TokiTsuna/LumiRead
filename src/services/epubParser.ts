import JSZip from 'jszip';
import { EpubChapter, TocItem, BookMetadata } from '../types/reader';
import { sanitizeSafe } from '../utils/sanitizeFactory';
import { EPUB_DOMPURIFY_CONFIG } from '../utils/sanitizeConfig';
import { decodeTextBuffer } from '../utils/encodingUtils';

export { EPUB_DOMPURIFY_CONFIG };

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

/**
 * Read a text entry (chapter XHTML, OPF, NAV, NCX…) from the EPUB zip and
 * decode it with encoding awareness: XML declaration hint first, then the
 * shared detection/decode pipeline in encodingUtils (M9).
 */
async function decodeZipText(file: JSZip.JSZipObject, label: string): Promise<string> {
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
): Promise<EpubParseResult> {
  const blobUrls: string[] = [];
  try {
    const zip = await JSZip.loadAsync(fileOrBlob);

    // 1. Read META-INF/container.xml to find OPF path
    const containerFile = getZipFile(zip, 'META-INF/container.xml');
    const containerXmlStr = containerFile
      ? await decodeZipText(containerFile, 'META-INF/container.xml')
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
    const opfXmlStr = opfFile ? await decodeZipText(opfFile, opfPath) : undefined;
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

    // Extract cover image
    let coverBlobUrl: string | undefined;
    if (coverId && manifestItems.has(coverId)) {
      const item = manifestItems.get(coverId)!;
      if (item.mediaType.startsWith('image/')) {
        const fullCoverPath = resolvePath(opfDir, item.href);
        const coverZipFile = getZipFile(zip, fullCoverPath);
        if (coverZipFile) {
          try {
            const coverBlob = await coverZipFile.async('blob');
            coverBlobUrl = URL.createObjectURL(coverBlob);
            blobUrls.push(coverBlobUrl);
          } catch (err) {
            console.warn(`Failed to decode cover image "${fullCoverPath}" from EPUB:`, err);
          }
        }
      }
    }

    // 4. Preload all image assets into Object URLs map concurrently with Promise.all
    const imageMap = new Map<string, string>(); // relative/full path -> blob URL
    const imageEntries: { itemHref: string; fullPath: string; zipFile: JSZip.JSZipObject }[] = [];

    for (const [, item] of manifestItems.entries()) {
      if (item.mediaType.startsWith('image/')) {
        const fullPath = resolvePath(opfDir, item.href);
        const imgFile = getZipFile(zip, fullPath);
        if (imgFile) {
          imageEntries.push({ itemHref: item.href, fullPath, zipFile: imgFile });
        }
      }
    }

    const loadedImages = await Promise.all(
      imageEntries.map(async entry => {
        try {
          const blob = await entry.zipFile.async('blob');
          const url = URL.createObjectURL(blob);
          blobUrls.push(url);
          return { ...entry, url };
        } catch (err) {
          console.warn(`Failed to decode image resource "${entry.fullPath}" from EPUB zip:`, err);
          return null;
        }
      }),
    );

    for (const item of loadedImages) {
      if (!item) continue;
      const { itemHref, fullPath, url } = item;
      imageMap.set(fullPath, url);
      imageMap.set(itemHref, url);
      imageMap.set(safeDecodeURI(fullPath), url);
      imageMap.set(safeDecodeURI(itemHref), url);
    }

    // 5. Parse TOC (EPUB 3 NAV or EPUB 2 NCX)
    let toc: TocItem[] = [];

    // Try EPUB 3 NAV
    if (navHref) {
      const fullNavPath = resolvePath(opfDir, navHref);
      const navFile = getZipFile(zip, fullNavPath);
      const navXml = navFile ? await decodeZipText(navFile, fullNavPath) : undefined;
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
                id: `toc-nav-${level}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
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
      const ncxXml = ncxFile ? await decodeZipText(ncxFile, fullNcxPath) : undefined;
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
              id:
                pointEl.getAttribute('id') ||
                `ncx-${level}-${Math.random().toString(36).slice(2, 6)}`,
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
        rawHtml = await decodeZipText(chapterFile, fullChapterPath);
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
          let blobUrl =
            imageMap.get(resolved) ||
            imageMap.get(src) ||
            imageMap.get(rawSrc) ||
            imageMap.get(safeDecodeURI(resolved)) ||
            imageMap.get(safeDecodeURI(src));

          if (!blobUrl) {
            const imgZipFile = getZipFile(zip, resolved) || getZipFile(zip, src);
            if (imgZipFile) {
              try {
                const blob = await imgZipFile.async('blob');
                blobUrl = URL.createObjectURL(blob);
                blobUrls.push(blobUrl);
                imageMap.set(resolved, blobUrl);
                imageMap.set(src, blobUrl);
              } catch (err) {
                console.warn(
                  `Failed to dynamically decode image "${resolved}" from EPUB zip:`,
                  err,
                );
              }
            }
          }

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
          let blobUrl =
            imageMap.get(resolvedFile) ||
            imageMap.get(filePath) ||
            imageMap.get(safeDecodeURI(resolvedFile)) ||
            imageMap.get(safeDecodeURI(filePath));

          if (!blobUrl) {
            const svgZipFile = getZipFile(zip, resolvedFile) || getZipFile(zip, filePath);
            if (svgZipFile) {
              try {
                const blob = await svgZipFile.async('blob');
                blobUrl = URL.createObjectURL(blob);
                blobUrls.push(blobUrl);
                imageMap.set(resolvedFile, blobUrl);
                imageMap.set(filePath, blobUrl);
              } catch (err) {
                console.warn(
                  `Failed to dynamically decode SVG resource "${resolvedFile}" from EPUB zip:`,
                  err,
                );
              }
            }
          }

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
      // become blob URLs; unresolved relative paths are neutralized so they do
      // not resolve against the app origin.
      const styledElements = Array.from(chapterDoc.querySelectorAll('[style]'));
      for (const el of styledElements) {
        const style = el.getAttribute('style') || '';
        const rewrittenStyle = style.replace(
          /url\(\s*(['"]?)([^'")]+)\1\s*\)/gi,
          (match, _quote, ref) => {
            const trimmed = (ref || '').trim();
            if (!trimmed) return match;
            if (/^(?:data:|blob:|https?:|#)/i.test(trimmed)) return match;

            const resolved = resolvePath(chapterDir, trimmed);
            const blobUrl =
              imageMap.get(resolved) ||
              imageMap.get(trimmed) ||
              imageMap.get(safeDecodeURI(resolved)) ||
              imageMap.get(safeDecodeURI(trimmed));

            if (blobUrl) return `url("${blobUrl}")`;
            return 'url("")';
          },
        );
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

      chapters.push({
        id: idref,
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
