import JSZip from 'jszip';
import { EpubChapter, TocItem, BookMetadata } from '../types/reader';
import { sanitizeSafe } from '../utils/sanitizeFactory';
import { EPUB_DOMPURIFY_CONFIG } from '../utils/sanitizeConfig';
import { decodeTextBuffer } from '../../shared/textEncoding';

export { EPUB_DOMPURIFY_CONFIG };

// S4：解压炸弹防护。主进程只校验压缩包文件本身大小（500MB，main.ts），不校验
// 解压后体积；ZIP 对高度重复内容的压缩比可达 1000:1，恶意 EPUB 可在解压阶段
// 耗尽内存（OOM 崩溃渲染进程）。
// 关键：中央目录声明的 uncompressedSize 不可信 —— 伪造或置小值后，JSZip 3.10.1
// 仍会先把条目完整解压，直到 DataLengthProbe 的 end 才校验长度并抛
// “Bug : uncompressed data size mismatch”。因此预算必须按“实际解压字节”记账：
// 逐 chunk 累计 internalStream('uint8array') 的 data 事件，超过单条目或总量
// 剩余额度时 pause()（JSZip 没有 abort API）并抛出具名 EpubBudgetExceededError。
// 声明值仅用于解压前的快速失败提示，绝不参与记账。
export const EPUB_MAX_SINGLE_ENTRY_BYTES = 64 * 1024 * 1024; // 64 MB
export const EPUB_MAX_TOTAL_UNCOMPRESSED_BYTES = 1024 * 1024 * 1024; // 1 GB

const BYTES_PER_MB = 1024 * 1024;

export type EpubBudgetScope = 'single-entry' | 'total';

export interface EpubBudgetExceededErrorDetails {
  scope: EpubBudgetScope;
  /** 触发超限的条目路径。 */
  entryLabel: string;
  /** 触发时已统计的实际字节数；声明值快速失败时为中央目录声明值。 */
  bytes: number;
  limitBytes: number;
  /** actual-bytes：按实际解压 chunk 累计触发；declared-hint：声明值快速失败。 */
  trigger: 'actual-bytes' | 'declared-hint';
}

function formatBytesForBudget(bytes: number): string {
  if (bytes < BYTES_PER_MB) {
    const kb = bytes / 1024;
    return `${kb >= 10 ? kb.toFixed(0) : kb.toFixed(1)}KB`;
  }
  const mb = bytes / BYTES_PER_MB;
  return `${mb >= 10 ? mb.toFixed(0) : mb.toFixed(1)}MB`;
}

function formatEpubBudgetMessage(details: EpubBudgetExceededErrorDetails): string {
  const sizeText = formatBytesForBudget(details.bytes);
  const limitText = formatBytesForBudget(details.limitBytes);
  if (details.scope === 'single-entry') {
    const source = details.trigger === 'declared-hint' ? '声明' : '实际';
    return `EPUB 条目 "${details.entryLabel}" ${source}解压后约 ${sizeText}，超过单文件 ${limitText} 上限，已中止解析`;
  }
  return `EPUB 解压后总体积超过 ${limitText} 上限（读取 "${details.entryLabel}" 时实际已累计约 ${sizeText}），已中止解析`;
}

/**
 * S4：解压预算超限（安全中止），必须与“条目损坏”区分开。
 * 调用方不得把它当普通坏条目静默跳过：它会中止整本书，并需要提示用户。
 */
export class EpubBudgetExceededError extends Error {
  readonly scope: EpubBudgetScope;
  readonly entryLabel: string;
  readonly bytes: number;
  readonly limitBytes: number;
  readonly trigger: 'actual-bytes' | 'declared-hint';

  constructor(details: EpubBudgetExceededErrorDetails) {
    super(formatEpubBudgetMessage(details));
    this.name = 'EpubBudgetExceededError';
    this.scope = details.scope;
    this.entryLabel = details.entryLabel;
    this.bytes = details.bytes;
    this.limitBytes = details.limitBytes;
    this.trigger = details.trigger;
  }
}

export interface EpubDecompressionLimits {
  /** 单个 zip 条目解压后大小上限（默认 64MB）。 */
  maxSingleEntryBytes?: number;
  /** 完整读取成功的条目解压后累计总量上限（默认 1GB；失败条目会回滚不计入）。 */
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

/**
 * S4：读取 JSZip 条目声明的解压后大小（中央目录元数据，不触发解压）。
 * 仅用于解压前的快速失败提示：恶意 ZIP 可以伪造或置小该值，因此它绝不参与记账。
 */
function getDeclaredUncompressedSize(file: JSZip.JSZipObject): number {
  const data = (file as unknown as { _data?: { uncompressedSize?: number } })._data;
  return typeof data?.uncompressedSize === 'number' && data.uncompressedSize > 0
    ? data.uncompressedSize
    : 0;
}

/**
 * JSZip 3.10.1 运行时提供 internalStream()，但其自带类型声明（DefinitelyTyped 3.1）
 * 未暴露该方法。这里用最小结构性类型收窄代替 `any`，保持 strict TypeScript。
 */
type StreamingZipObject = JSZip.JSZipObject & {
  internalStream(type: 'uint8array'): JSZip.JSZipStreamHelper<Uint8Array>;
};

function asStreamingZipObject(file: JSZip.JSZipObject): StreamingZipObject {
  return file as StreamingZipObject;
}

/** S4：逐 chunk 实际解压字节记账的解压预算。 */
interface DecompressionBudget {
  /**
   * 流式读取条目的解压后字节，并按实际 chunk 大小校验单条目与总量预算。
   * - 预算超限：pause() 后抛 EpubBudgetExceededError（整书安全中止）。
   * - 条目损坏/长度校验失败：抛原始错误，且该条目的字节不计入总量预算。
   */
  readEntry(file: JSZip.JSZipObject, label: string): Promise<Uint8Array>;
}

function concatChunks(chunks: Uint8Array[], totalLength: number): Uint8Array {
  if (chunks.length === 0) return new Uint8Array(0);
  if (chunks.length === 1) return chunks[0];
  const result = new Uint8Array(totalLength);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.length;
  }
  return result;
}

/**
 * TS 5.7 的 DOM 类型要求 BlobPart 中的 ArrayBuffer 视图基于 ArrayBuffer，
 * 而 JSZip 返回的 chunk 类型是 Uint8Array<ArrayBufferLike>（运行时均为普通
 * ArrayBuffer）。这里显式收窄，避免为图片再复制一份大缓冲区。
 */
function asBlobPart(bytes: Uint8Array): BlobPart {
  return bytes as unknown as BlobPart;
}

function createDecompressionBudget(
  limits: Required<EpubDecompressionLimits>,
): DecompressionBudget {
  // 只有完整成功读取的条目才提交到这里；失败条目（损坏、长度校验失败、
  // 预算中止）消耗的字节全部回滚，因此重复引用失败条目不会重复记账。
  let committedTotalBytes = 0;

  return {
    async readEntry(file, label) {
      // 快速失败提示：声明值超限时连解压都不必开始。
      const declaredBytes = getDeclaredUncompressedSize(file);
      if (declaredBytes > limits.maxSingleEntryBytes) {
        throw new EpubBudgetExceededError({
          scope: 'single-entry',
          entryLabel: label,
          bytes: declaredBytes,
          limitBytes: limits.maxSingleEntryBytes,
          trigger: 'declared-hint',
        });
      }

      return new Promise<Uint8Array>((resolve, reject) => {
        const chunks: Uint8Array[] = [];
        let entryBytes = 0;
        let settled = false;
        const stream = asStreamingZipObject(file).internalStream('uint8array');

        const fail = (err: unknown): void => {
          if (settled) return;
          settled = true;
          chunks.length = 0; // 失败条目不保留任何已读 chunk（也不计入总量）
          reject(err);
        };

        const abortWith = (details: EpubBudgetExceededErrorDetails): void => {
          // JSZip 没有 abort API：pause() 只阻止后续 DataWorker tick 继续喂入压缩块；
          // 当前这次 pako.push 仍会同步产出剩余 chunk（单个 16KiB 压缩块最坏约
          // 16MB），因此 settled 之后必须在 data 回调里直接忽略晚到的 chunk。
          stream.pause();
          fail(new EpubBudgetExceededError(details));
        };

        stream
          .on('data', chunk => {
            if (settled) return;
            entryBytes += chunk.length;
            if (entryBytes > limits.maxSingleEntryBytes) {
              abortWith({
                scope: 'single-entry',
                entryLabel: label,
                bytes: entryBytes,
                limitBytes: limits.maxSingleEntryBytes,
                trigger: 'actual-bytes',
              });
              return;
            }
            if (committedTotalBytes + entryBytes > limits.maxTotalUncompressedBytes) {
              abortWith({
                scope: 'total',
                entryLabel: label,
                bytes: committedTotalBytes + entryBytes,
                limitBytes: limits.maxTotalUncompressedBytes,
                trigger: 'actual-bytes',
              });
              return;
            }
            chunks.push(chunk);
          })
          .on('error', err => {
            fail(err);
          })
          .on('end', () => {
            if (settled) return;
            settled = true;
            // 只有完整成功读取的条目才计入总量；失败条目的字节全部回滚。
            committedTotalBytes += entryBytes;
            resolve(concatChunks(chunks, entryBytes));
          })
          .resume();
      });
    },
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
  budget: DecompressionBudget,
): Promise<string> {
  // S4：按实际解压字节记账（超限抛 EpubBudgetExceededError；损坏条目字节不记账）。
  const bytes = await budget.readEntry(file, label);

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
    // 预算按实际解压字节记账；超限抛 EpubBudgetExceededError 并中止整书。
    const budget = createDecompressionBudget({
      maxSingleEntryBytes: decompressionLimits?.maxSingleEntryBytes ?? EPUB_MAX_SINGLE_ENTRY_BYTES,
      maxTotalUncompressedBytes:
        decompressionLimits?.maxTotalUncompressedBytes ?? EPUB_MAX_TOTAL_UNCOMPRESSED_BYTES,
    });

    // 1. Read META-INF/container.xml to find OPF path
    const containerFile = getZipFile(zip, 'META-INF/container.xml');
    const containerXmlStr = containerFile
      ? await decodeZipText(containerFile, 'META-INF/container.xml', budget)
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
    const opfXmlStr = opfFile ? await decodeZipText(opfFile, opfPath, budget) : undefined;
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
    // S4：解码失败（非预算错误）的图片引用缓存 —— 同一失败图片被重复引用时
    // 不再重试解压，既不重复消耗预算，也不重复计入总量（失败条目本就不记账）。
    // 只按解析后的路径缓存：chapter 相对的 rawRef（如 "images/x.png"）在不同
    // 章节可能指向不同文件，用它做失败键会误伤其他章节的有效图片。
    const failedImageRefs = new Set<string>();

    const imageLookupKeys = (resolvedPath: string, rawRef: string): string[] => [
      resolvedPath,
      rawRef,
      safeDecodeURI(resolvedPath),
      safeDecodeURI(rawRef),
    ];

    const resolvedImageKeys = (resolvedPath: string): string[] => [
      resolvedPath,
      safeDecodeURI(resolvedPath),
    ];

    const ensureImageBlobUrl = async (
      resolvedPath: string,
      rawRef: string,
    ): Promise<string | null> => {
      const keys = imageLookupKeys(resolvedPath, rawRef);
      for (const key of keys) {
        const cached = imageMap.get(key);
        if (cached) return cached;
      }
      const failureKeys = resolvedImageKeys(resolvedPath);
      if (failureKeys.some(key => failedImageRefs.has(key))) return null;

      const imgZipFile = getZipFile(zip, resolvedPath) || getZipFile(zip, rawRef);
      if (!imgZipFile) return null;
      try {
        // S4：图片条目同样按实际解压字节计入预算；预算错误必须中止整书，
        // 不能像损坏图片一样静默降级为“无图”。
        const bytes = await budget.readEntry(imgZipFile, resolvedPath);
        const url = URL.createObjectURL(new Blob([asBlobPart(bytes)]));
        blobUrls.push(url);
        for (const key of keys) imageMap.set(key, url);
        return url;
      } catch (err) {
        if (err instanceof EpubBudgetExceededError) throw err;
        for (const key of failureKeys) failedImageRefs.add(key);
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
      const navXml = navFile ? await decodeZipText(navFile, fullNavPath, budget) : undefined;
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
      const ncxXml = ncxFile ? await decodeZipText(ncxFile, fullNcxPath, budget) : undefined;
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
        rawHtml = await decodeZipText(chapterFile, fullChapterPath, budget);
      } catch (err) {
        // S4：预算超限是整书级安全中止，不能被“损坏章节跳过”吞掉。
        if (err instanceof EpubBudgetExceededError) throw err;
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
