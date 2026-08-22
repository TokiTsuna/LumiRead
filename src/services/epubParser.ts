import JSZip from 'jszip';
import { EpubChapter, TocItem, BookMetadata } from '../types/reader';
import { sanitizeSafe } from '../utils/sanitizeFactory';
import { EPUB_ALLOWED_URI_REGEXP } from '../utils/sanitizeConfig';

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

// Utility: Normalize path relative to base directory
export function resolvePath(baseDir: string, relativePath: string): string {
  const cleanRel = safeDecodeURI(relativePath);
  const cleanBase = safeDecodeURI(baseDir);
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
  return zip.file(filePath) || zip.file(decoded) || (decoded !== filePath ? zip.file(encodeURI(decoded)) : null);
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
  const clean = safeDecodeURI(href.split('#')[0]).replace(/\\/g, '/');
  return clean.startsWith('/') ? clean.slice(1) : clean;
}

// Strictly compare two EPUB hrefs with path boundary protection (avoids ch1 matching ch11)
export function matchEpubHref(
  hrefA: string | null | undefined,
  hrefB: string | null | undefined
): boolean {
  if (!hrefA || !hrefB) return false;
  const normA = normalizeEpubHref(hrefA);
  const normB = normalizeEpubHref(hrefB);
  if (!normA || !normB) return false;
  if (normA === normB) return true;
  if (normA.endsWith('/' + normB) || normB.endsWith('/' + normA)) return true;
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

export const EPUB_DOMPURIFY_CONFIG = {
  ADD_TAGS: [
    'svg',
    'image',
    'path',
    'g',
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
  ],
  ADD_ATTR: ['src', 'href', 'xlink:href', 'class', 'id', 'style', 'viewBox', 'width', 'height', 'xmlns'],
  ALLOWED_URI_REGEXP: EPUB_ALLOWED_URI_REGEXP,
};

export function sanitizeEpubHtml(html: string): string {
  return sanitizeSafe(html, EPUB_DOMPURIFY_CONFIG);
}

export async function parseEpub(
  fileOrBlob: File | Blob | ArrayBuffer | Uint8Array
): Promise<EpubParseResult> {
  const blobUrls: string[] = [];
  try {
    const zip = await JSZip.loadAsync(fileOrBlob);

    // 1. Read META-INF/container.xml to find OPF path
    const containerFile = getZipFile(zip, 'META-INF/container.xml');
    const containerXmlStr = await containerFile?.async('text');
  if (!containerXmlStr) {
    throw new Error('无效的 EPUB 文件：未找到 META-INF/container.xml');
  }

  const parser = new DOMParser();
  const containerDoc = parser.parseFromString(containerXmlStr, 'application/xml');
  const rootfileEl = containerDoc.querySelector('rootfile') || containerDoc.getElementsByTagName('rootfile')[0];
  const rawOpfPath = rootfileEl?.getAttribute('full-path');
  const opfPath = rawOpfPath ? safeDecodeURI(rawOpfPath) : null;

  const opfFile = opfPath ? getZipFile(zip, opfPath) : null;
  if (!opfPath || !opfFile) {
    throw new Error('无效的 EPUB 文件：未找到 OPF 描述文件');
  }

  const opfDir = getDir(opfPath);
  const opfXmlStr = await opfFile.async('text');
  const opfDoc = parser.parseFromString(opfXmlStr, 'application/xml');

  // 2. Parse Metadata
  const title =
    opfDoc.querySelector('metadata > title, metadata > dc\\:title')?.textContent?.trim() ||
    opfDoc.getElementsByTagName('dc:title')[0]?.textContent?.trim() ||
    opfDoc.getElementsByTagName('title')[0]?.textContent?.trim() ||
    '未命名书籍';
  const author =
    opfDoc.querySelector('metadata > creator, metadata > dc\\:creator')?.textContent?.trim() ||
    opfDoc.getElementsByTagName('dc:creator')[0]?.textContent?.trim() ||
    opfDoc.getElementsByTagName('creator')[0]?.textContent?.trim() ||
    '未知作者';
  const description =
    opfDoc.querySelector('metadata > description, metadata > dc\\:description')?.textContent?.trim() ||
    opfDoc.getElementsByTagName('dc:description')[0]?.textContent?.trim() ||
    opfDoc.getElementsByTagName('description')[0]?.textContent?.trim() ||
    '';

  // 3. Parse Manifest items
  const manifestItems = new Map<string, { id: string; href: string; mediaType: string; properties?: string }>();
  const manifestEls = Array.from(
    opfDoc.querySelectorAll('manifest > item').length > 0
      ? opfDoc.querySelectorAll('manifest > item')
      : opfDoc.getElementsByTagName('item')
  );
  let coverId: string | null = null;
  let navHref: string | null = null;
  let ncxHref: string | null = null;

  manifestEls.forEach(el => {
    const id = el.getAttribute('id') || '';
    const rawHref = el.getAttribute('href') || '';
    const href = safeDecodeURI(rawHref);
    const mediaType = el.getAttribute('media-type') || '';
    const properties = el.getAttribute('properties') || '';

    manifestItems.set(id, { id, href, mediaType, properties });

    if (properties.includes('cover-image') && !coverId) {
      coverId = id;
    }
    if (properties.includes('nav')) {
      navHref = href;
    }
    if (mediaType === 'application/x-dtbncx+xml' || href.endsWith('.ncx')) {
      ncxHref = href;
    }
  });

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
        const coverBlob = await coverZipFile.async('blob');
        coverBlobUrl = URL.createObjectURL(coverBlob);
        blobUrls.push(coverBlobUrl);
      }
    }
  }

  // 4. Preload all image assets into Object URLs map
  const imageMap = new Map<string, string>(); // relative/full path -> blob URL
  for (const [, item] of manifestItems.entries()) {
    if (item.mediaType.startsWith('image/')) {
      const fullPath = resolvePath(opfDir, item.href);
      const imgFile = getZipFile(zip, fullPath);
      if (imgFile) {
        const blob = await imgFile.async('blob');
        const url = URL.createObjectURL(blob);
        blobUrls.push(url);
        imageMap.set(fullPath, url);
        imageMap.set(item.href, url);
        imageMap.set(safeDecodeURI(fullPath), url);
        imageMap.set(safeDecodeURI(item.href), url);
      }
    }
  }

  // 5. Parse TOC (EPUB 3 NAV or EPUB 2 NCX)
  let toc: TocItem[] = [];

  // Try EPUB 3 NAV
  if (navHref) {
    const fullNavPath = resolvePath(opfDir, navHref);
    const navFile = getZipFile(zip, fullNavPath);
    const navXml = await navFile?.async('text');
    if (navXml) {
      const navDoc = parser.parseFromString(navXml, 'text/html');
      const tocNav = pickTocNav(navDoc);

      if (tocNav) {
        const parseNavList = (olEl: Element, level = 1): TocItem[] => {
          const items: TocItem[] = [];
          const liEls = Array.from(olEl.children).filter(c => c.tagName.toLowerCase() === 'li');
          
          liEls.forEach((li, idx) => {
            const a = li.querySelector(':scope > a, :scope > span > a');
            const title = a?.textContent?.trim() || li.textContent?.trim() || `Chapter ${idx + 1}`;
            const rawHref = a?.getAttribute('href') || '';
            const [rawPath, rawHash] = rawHref.split('#');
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
    const ncxXml = await ncxFile?.async('text');
    if (ncxXml) {
      const ncxDoc = parser.parseFromString(ncxXml, 'application/xml');
      const navMap = ncxDoc.querySelector('navMap');
      
      if (navMap) {
        const parseNcxPoint = (pointEl: Element, level = 1): TocItem => {
          const textEl = pointEl.querySelector(':scope > navLabel > text');
          const title = textEl?.textContent?.trim() || 'Untitled';
          const contentEl = pointEl.querySelector(':scope > content');
          const rawSrc = contentEl?.getAttribute('src') || '';
          const [rawPath, rawHash] = rawSrc.split('#');
          const normalizedHref = rawPath ? resolvePath(getDir(fullNcxPath), rawPath) : '';

          const childPoints = Array.from(pointEl.querySelectorAll(':scope > navPoint'));
          const children = childPoints.length > 0 ? childPoints.map(p => parseNcxPoint(p, level + 1)) : undefined;

          return {
            id: pointEl.getAttribute('id') || `ncx-${level}-${Math.random().toString(36).slice(2, 6)}`,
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
      : opfDoc.getElementsByTagName('itemref')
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

    const rawHtml = await chapterFile.async('text');
    const chapterDoc = parser.parseFromString(rawHtml, 'text/html');

    // Extract title from chapter H1/H2/title tag
    const chapterTitleEl = chapterDoc.querySelector('h1, h2, h3, title');
    const chapterTitle = chapterTitleEl?.textContent?.trim() || `第 ${order + 1} 节`;

    // Replace relative image URLs with generated Blob URLs
    const imgElements = chapterDoc.querySelectorAll('img, image');
    imgElements.forEach(img => {
      const rawSrc = img.getAttribute('src') || img.getAttribute('href') || img.getAttribute('xlink:href') || '';
      const src = safeDecodeURI(rawSrc);
      if (src && !src.startsWith('data:') && !src.startsWith('http')) {
        const resolved = resolvePath(chapterDir, src);
        const blobUrl = imageMap.get(resolved) || imageMap.get(src) || imageMap.get(rawSrc);
        if (blobUrl) {
          if (img.tagName.toLowerCase() === 'image') {
            img.setAttribute('href', blobUrl);
            img.setAttribute('xlink:href', blobUrl);
          } else {
            img.setAttribute('src', blobUrl);
          }
        }
      }
    });

    // Clean inline stylesheets or keep scoped body
    const bodyContent = chapterDoc.body ? chapterDoc.body.innerHTML : rawHtml;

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
