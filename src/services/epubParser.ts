import JSZip from 'jszip';
import DOMPurify from 'dompurify';
import { EpubChapter, TocItem, BookMetadata } from '../types/reader';

export interface EpubParseResult {
  metadata: BookMetadata;
  chapters: EpubChapter[];
  toc: TocItem[];
  coverBlobUrl?: string;
  blobUrls: string[]; // Keep track to revoke on unload
}

// Utility: Normalize path relative to base directory
export function resolvePath(baseDir: string, relativePath: string): string {
  if (relativePath.startsWith('/')) return relativePath.slice(1);
  const stack = baseDir ? baseDir.split('/').filter(Boolean) : [];
  const parts = relativePath.split('/');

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

// Get directory name of a file path
export function getDir(path: string): string {
  const parts = path.split('/');
  parts.pop();
  return parts.join('/');
}

// Normalize EPUB href for robust comparison (strips hash and leading slashes)
export function normalizeEpubHref(href: string): string {
  if (!href) return '';
  const clean = href.split('#')[0].replace(/\\/g, '/');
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

export async function parseEpub(fileOrBlob: File | Blob): Promise<EpubParseResult> {
  const blobUrls: string[] = [];
  try {
    const zip = await JSZip.loadAsync(fileOrBlob);

    // 1. Read META-INF/container.xml to find OPF path
    const containerXmlStr = await zip.file('META-INF/container.xml')?.async('text');
  if (!containerXmlStr) {
    throw new Error('无效的 EPUB 文件：未找到 META-INF/container.xml');
  }

  const parser = new DOMParser();
  const containerDoc = parser.parseFromString(containerXmlStr, 'application/xml');
  const rootfileEl = containerDoc.querySelector('rootfile');
  const opfPath = rootfileEl?.getAttribute('full-path');

  if (!opfPath || !zip.file(opfPath)) {
    throw new Error('无效的 EPUB 文件：未找到 OPF 描述文件');
  }

  const opfDir = getDir(opfPath);
  const opfXmlStr = await zip.file(opfPath)!.async('text');
  const opfDoc = parser.parseFromString(opfXmlStr, 'application/xml');

  // 2. Parse Metadata
  const title = opfDoc.querySelector('metadata > title, metadata > dc\\:title')?.textContent?.trim() || '未命名书籍';
  const author = opfDoc.querySelector('metadata > creator, metadata > dc\\:creator')?.textContent?.trim() || '未知作者';
  const description = opfDoc.querySelector('metadata > description, metadata > dc\\:description')?.textContent?.trim() || '';

  // 3. Parse Manifest items
  const manifestItems = new Map<string, { id: string; href: string; mediaType: string; properties?: string }>();
  const manifestEls = opfDoc.querySelectorAll('manifest > item');
  let coverId: string | null = null;
  let navHref: string | null = null;
  let ncxHref: string | null = null;

  manifestEls.forEach(el => {
    const id = el.getAttribute('id') || '';
    const href = el.getAttribute('href') || '';
    const mediaType = el.getAttribute('media-type') || '';
    const properties = el.getAttribute('properties') || '';

    manifestItems.set(id, { id, href, mediaType, properties });

    if (properties.includes('cover-image') || id.toLowerCase().includes('cover')) {
      coverId = id;
    }
    if (properties.includes('nav')) {
      navHref = href;
    }
    if (mediaType === 'application/x-dtbncx+xml' || href.endsWith('.ncx')) {
      ncxHref = href;
    }
  });

  // Check meta tag for cover
  if (!coverId) {
    const metaCover = opfDoc.querySelector('metadata > meta[name="cover"]');
    if (metaCover) {
      coverId = metaCover.getAttribute('content');
    }
  }

  // Extract cover image
  let coverBlobUrl: string | undefined;
  if (coverId && manifestItems.has(coverId)) {
    const item = manifestItems.get(coverId)!;
    const fullCoverPath = resolvePath(opfDir, item.href);
    const coverZipFile = zip.file(fullCoverPath);
    if (coverZipFile) {
      const coverBlob = await coverZipFile.async('blob');
      coverBlobUrl = URL.createObjectURL(coverBlob);
      blobUrls.push(coverBlobUrl);
    }
  }

  // 4. Preload all image assets into Object URLs map
  const imageMap = new Map<string, string>(); // relative/full path -> blob URL
  for (const [, item] of manifestItems.entries()) {
    if (item.mediaType.startsWith('image/')) {
      const fullPath = resolvePath(opfDir, item.href);
      const imgFile = zip.file(fullPath);
      if (imgFile) {
        const blob = await imgFile.async('blob');
        const url = URL.createObjectURL(blob);
        blobUrls.push(url);
        imageMap.set(fullPath, url);
        imageMap.set(item.href, url);
      }
    }
  }

  // 5. Parse TOC (EPUB 3 NAV or EPUB 2 NCX)
  let toc: TocItem[] = [];

  // Try EPUB 3 NAV
  if (navHref) {
    const fullNavPath = resolvePath(opfDir, navHref);
    const navXml = await zip.file(fullNavPath)?.async('text');
    if (navXml) {
      const navDoc = parser.parseFromString(navXml, 'text/html');
      let tocNav: Element | null = null;
      try {
        tocNav = navDoc.querySelector('nav[*|type="toc"], nav#toc, nav');
      } catch {
        tocNav = navDoc.querySelector('nav#toc, nav');
      }
      if (!tocNav) {
        tocNav = navDoc.querySelector('nav');
      }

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
    const ncxXml = await zip.file(fullNcxPath)?.async('text');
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
  const spineEls = opfDoc.querySelectorAll('spine > itemref');
  const chapters: EpubChapter[] = [];
  let order = 0;

  for (const itemref of spineEls) {
    const idref = itemref.getAttribute('idref');
    if (!idref || !manifestItems.has(idref)) continue;

    const manifestItem = manifestItems.get(idref)!;
    const fullChapterPath = resolvePath(opfDir, manifestItem.href);
    const chapterDir = getDir(fullChapterPath);
    const chapterFile = zip.file(fullChapterPath);

    if (!chapterFile) continue;

    const rawHtml = await chapterFile.async('text');
    const chapterDoc = parser.parseFromString(rawHtml, 'text/html');

    // Extract title from chapter H1/H2/title tag
    const chapterTitleEl = chapterDoc.querySelector('h1, h2, h3, title');
    const chapterTitle = chapterTitleEl?.textContent?.trim() || `第 ${order + 1} 节`;

    // Replace relative image URLs with generated Blob URLs
    const imgElements = chapterDoc.querySelectorAll('img, image');
    imgElements.forEach(img => {
      const src = img.getAttribute('src') || img.getAttribute('href') || img.getAttribute('xlink:href') || '';
      if (src && !src.startsWith('data:') && !src.startsWith('http')) {
        const resolved = resolvePath(chapterDir, src);
        const blobUrl = imageMap.get(resolved) || imageMap.get(src);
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

    // Sanitize chapter body HTML
    const sanitizedHtml = DOMPurify.sanitize(bodyContent, {
      ADD_TAGS: ['svg', 'image', 'path', 'g'],
      ADD_ATTR: ['src', 'href', 'xlink:href', 'class', 'id', 'style', 'viewBox', 'width', 'height', 'xmlns'],
    });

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

  const metadata: BookMetadata = {
    id: `epub-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    title,
    author,
    description,
    format: 'epub',
    fileSize: fileOrBlob.size,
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
