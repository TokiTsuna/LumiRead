import JSZip from 'jszip';
import { EpubChapter, TocItem, BookMetadata } from '../types/reader';
import { sanitizeSafe } from '../utils/sanitizeFactory';
import { EPUB_DOMPURIFY_CONFIG, sanitizeAndScopeEpubCss } from '@/utils/sanitizeConfig';
import { decodeTextBuffer } from '../../shared/textEncoding';
import {
  createEpubResourceSession,
  type EpubResourceSession,
  type EpubChapterContent,
} from '@/services/epubSession';

export { EPUB_DOMPURIFY_CONFIG, sanitizeAndScopeEpubCss };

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
  session?: EpubResourceSession;
  activeChapter?: EpubChapter;
}

export interface EpubParseOptions extends EpubDecompressionLimits {
  lazyChapters?: boolean;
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

// —— C-71：目录解析防护 ——
// NAV/NCX 的递归缺少上限时，病态 EPUB（嵌套数百层或数万 navPoint）会递归爆栈
// 并中止整书解析。超过深度上限的条目停止下钻、按普通条目输出；节点总数超限
// 后不再收录条目。预算错误与“条目损坏”仍按各自语义处理，不在此静默降级。
const MAX_TOC_NESTING_DEPTH = 50;
const MAX_TOC_NODES = 20000;

// B-26：章节内资源解码的并发批次大小（首开并行解压，避免逐条串行 await）。
const IMAGE_DECODE_BATCH_SIZE = 6;

// —— B-17：EPUB 章节样式表（head <style> / <link rel="stylesheet">）——
// 章节管线此前只保留 body.innerHTML，head 的样式全部丢失。现在把 zip 内样式
// 收集起来：净化危险声明 → 将相对 url() 改写为 blob: → 把选择器作用域限定
// 到本章容器 → 交给 B-02 声明白名单过滤，CSS 与 htmlContent 分开保存。
const EPUB_CHAPTER_SCOPE_ATTR = 'data-epub-chapter';
const CSS_URL_PATTERN = /url\(\s*(['"]?)([^'")]+)\1\s*\)/gi;
const CSS_URL_DECLARATION_PATTERN = /[-\w]+\s*:\s*[^;{}]*url\([^)]*\)[^;{}]*(?=;|})/gi;
// expression()、javascript: 与 http(s)/file/protocol-relative 的远程 url() 一律视为
// 危险声明：在线阅读器完全离线，这些引用要么是攻击面（expression/js）要么会
// 触发网络请求。
const CSS_UNSAFE_DECLARATION_PATTERN =
  /[-\w]+\s*:\s*[^;{}]*(?:expression\s*\(|javascript\s*:|url\(\s*['"]?\s*(?:(?:https?:)?\/\/|file:|javascript:))[^;{}]*(?=;|})/gi;

interface ChapterResourceRef {
  /** 相对章节（或 CSS 文件）解析后的 zip 内路径，作为去重/缓存键。 */
  resolvedPath: string;
  /** 原始引用，用于 getZipFile 的百分号编码回退与 imageMap 缓存键。 */
  rawRef: string;
}

interface CssSource {
  css: string;
  /** CSS 内相对 url() 的解析基准目录（内联 <style> 用章节目录，外链用 CSS 文件目录）。 */
  baseDir: string;
}

interface ChapterMediaTarget {
  el: Element;
  isSvgImage: boolean;
  resolvedPath: string;
}

interface ChapterUseTarget {
  el: Element;
  hashPart: string;
  resolvedPath: string;
}

interface ChapterStyleElementTarget {
  el: Element;
  style: string;
  refToResolvedPath: Map<string, string>;
}

interface ChapterUrlAttrTarget {
  el: Element;
  attr: string;
  resolvedPath: string;
}

interface ChapterSrcsetCandidate {
  url: string;
  descriptor: string;
  /** null 表示非 zip 内引用（data:/blob:/远程），保持原样交给净化层处理。 */
  resolvedPath: string | null;
}

interface ChapterSrcsetTarget {
  el: Element;
  candidates: ChapterSrcsetCandidate[];
}

interface ChapterResourcePlan {
  mediaTargets: ChapterMediaTarget[];
  useTargets: ChapterUseTarget[];
  styleTargets: ChapterStyleElementTarget[];
  urlAttrTargets: ChapterUrlAttrTarget[];
  srcsetTargets: ChapterSrcsetTarget[];
  refs: ChapterResourceRef[];
}

/** B-17：剥离 CSS 注释/@charset/@import/expression()/javascript:/远程 url() 声明。 */
function stripUnsafeCss(css: string): string {
  return css
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/@charset[^;]*;/gi, '')
    .replace(/@import[^;{]*(?:;|$)/gi, '')
    .replace(CSS_UNSAFE_DECLARATION_PATTERN, '');
}

/** B-17：收集 CSS 中需要按 zip 解析的相对 url() 引用（跳过 data:/blob:/# 与远程）。 */
function collectCssUrlRefs(css: string, baseDir: string): ChapterResourceRef[] {
  const refs: ChapterResourceRef[] = [];
  for (const match of css.matchAll(CSS_URL_PATTERN)) {
    const ref = (match[2] || '').trim();
    if (!ref || /^(?:data:|blob:|#|(?:https?:)?\/\/|file:|javascript:)/i.test(ref)) continue;
    refs.push({ resolvedPath: resolvePath(baseDir, ref), rawRef: ref });
  }
  return refs;
}

/**
 * B-17：把 CSS 内可解析的相对 url() 改写为 blob: URL。解析失败的声明整条删除，
 * 避免 url("") 相对样式表/文档地址回退到应用源或本地文件。
 */
function rewriteCssUrls(
  css: string,
  baseDir: string,
  urlByResolvedPath: ReadonlyMap<string, string | null>,
): string {
  return css.replace(CSS_URL_DECLARATION_PATTERN, declaration => {
    let hasUnresolvedRef = false;
    const rewritten = declaration.replace(CSS_URL_PATTERN, (match, _quote, rawRef) => {
      const ref = (rawRef || '').trim();
      if (!ref || /^(?:data:|blob:|#)/i.test(ref)) return match;
      const blobUrl = urlByResolvedPath.get(resolvePath(baseDir, ref));
      if (!blobUrl) {
        hasUnresolvedRef = true;
        return match;
      }
      return `url("${blobUrl}")`;
    });
    return hasUnresolvedRef ? '' : rewritten;
  });
}

const CHAPTER_RESOURCE_SRC_TAGS = new Set(['source', 'video', 'audio', 'track', 'input']);
const CHAPTER_MEDIA_POSTER_TAGS = new Set(['video', 'audio']);

/** 非 zip 内引用：保持原样（data:/blob:/#/远程），由净化层决定是否保留。 */
function isNonZipResourceValue(value: string): boolean {
  return /^(?:data:|blob:|#|(?:https?|file|javascript|vbscript):|\/\/)/i.test(value);
}

/**
 * C-02：统一 URL 属性 pass。把 img/image/use 之外的资源引用（source/video/audio/
 * track/input 的 src、video/audio 的 poster、任意元素的 background、img/source 的
 * srcset 候选）也纳入 zip 内解析，避免相对路径回退到应用源或本地文件。
 */
function planChapterResources(chapterDoc: Document, chapterDir: string): ChapterResourcePlan {
  const plan: ChapterResourcePlan = {
    mediaTargets: [],
    useTargets: [],
    styleTargets: [],
    urlAttrTargets: [],
    srcsetTargets: [],
    refs: [],
  };

  const addRef = (rawValue: string): string => {
    const resolvedPath = resolvePath(chapterDir, rawValue);
    plan.refs.push({ resolvedPath, rawRef: safeDecodeURI(rawValue) });
    return resolvedPath;
  };

  // 1. <img>/<image>：保留既有语义（成功写 blob 并清理冲突属性，失败清空属性）。
  for (const el of Array.from(chapterDoc.querySelectorAll('img, image'))) {
    const isSvgImage = el.tagName.toLowerCase() === 'image';
    const rawSrc =
      el.getAttribute('src') || el.getAttribute('href') || el.getAttribute('xlink:href') || '';
    const src = safeDecodeURI(rawSrc);
    const isExternalOrBlob =
      src.startsWith('data:') ||
      src.startsWith('http://') ||
      src.startsWith('https://') ||
      src.startsWith('blob:');
    if (!src || isExternalOrBlob) continue;
    plan.refs.push({ resolvedPath: resolvePath(chapterDir, src), rawRef: src });
    plan.mediaTargets.push({
      el,
      isSvgImage,
      resolvedPath: resolvePath(chapterDir, src),
    });
  }

  // 2. SVG <use>：hash 片段保留在 blob URL 之后；文件路径相对章节解析。
  for (const el of Array.from(chapterDoc.querySelectorAll('use'))) {
    const rawRef = el.getAttribute('href') || el.getAttribute('xlink:href') || '';
    const ref = safeDecodeURI(rawRef);
    const isSafeProtocolOrAnchor =
      ref.startsWith('#') ||
      ref.startsWith('data:') ||
      ref.startsWith('http://') ||
      ref.startsWith('https://') ||
      ref.startsWith('blob:');
    if (!ref || isSafeProtocolOrAnchor) continue;
    const hashIdx = ref.indexOf('#');
    const filePath = hashIdx !== -1 ? ref.substring(0, hashIdx) : ref;
    const hashPart = hashIdx !== -1 ? ref.substring(hashIdx) : '';
    plan.refs.push({
      resolvedPath: resolvePath(chapterDir, filePath),
      rawRef: safeDecodeURI(filePath),
    });
    plan.useTargets.push({ el, hashPart, resolvedPath: resolvePath(chapterDir, filePath) });
  }

  // 3. [style] 内联样式的 url()：成功写 blob，失败写 url("")（既有语义）。
  for (const el of Array.from(chapterDoc.querySelectorAll('[style]'))) {
    const style = el.getAttribute('style') || '';
    if (!style) continue;
    const refToResolvedPath = new Map<string, string>();
    for (const match of style.matchAll(CSS_URL_PATTERN)) {
      const ref = (match[2] || '').trim();
      if (!ref || /^(?:data:|blob:|https?:|#)/i.test(ref)) continue;
      if (!refToResolvedPath.has(ref)) {
        const resolvedPath = resolvePath(chapterDir, ref);
        refToResolvedPath.set(ref, resolvedPath);
        plan.refs.push({ resolvedPath, rawRef: safeDecodeURI(ref) });
      }
    }
    if (refToResolvedPath.size > 0) plan.styleTargets.push({ el, style, refToResolvedPath });
  }

  // 4. C-02：src / poster / background / srcset 相对引用。
  for (const el of Array.from(chapterDoc.querySelectorAll('[src]'))) {
    const tag = el.tagName.toLowerCase();
    if (tag === 'img' || tag === 'image' || !CHAPTER_RESOURCE_SRC_TAGS.has(tag)) continue;
    const rawValue = el.getAttribute('src') || '';
    if (!safeDecodeURI(rawValue) || isNonZipResourceValue(safeDecodeURI(rawValue))) continue;
    plan.urlAttrTargets.push({ el, attr: 'src', resolvedPath: addRef(rawValue) });
  }
  for (const el of Array.from(chapterDoc.querySelectorAll('[poster]'))) {
    if (!CHAPTER_MEDIA_POSTER_TAGS.has(el.tagName.toLowerCase())) continue;
    const rawValue = el.getAttribute('poster') || '';
    if (!safeDecodeURI(rawValue) || isNonZipResourceValue(safeDecodeURI(rawValue))) continue;
    plan.urlAttrTargets.push({ el, attr: 'poster', resolvedPath: addRef(rawValue) });
  }
  for (const el of Array.from(chapterDoc.querySelectorAll('[background]'))) {
    const rawValue = el.getAttribute('background') || '';
    if (!safeDecodeURI(rawValue) || isNonZipResourceValue(safeDecodeURI(rawValue))) continue;
    plan.urlAttrTargets.push({ el, attr: 'background', resolvedPath: addRef(rawValue) });
  }
  for (const el of Array.from(chapterDoc.querySelectorAll('img[srcset], source[srcset]'))) {
    const rawSrcset = el.getAttribute('srcset') || '';
    // data: URL 自身含逗号，简单 split 会破坏候选；交给净化层原样处理。
    if (!rawSrcset.trim() || /(?:^|,)\s*data:/i.test(rawSrcset)) continue;
    const candidates: ChapterSrcsetCandidate[] = [];
    for (const candidateText of rawSrcset.split(',')) {
      const trimmed = candidateText.trim();
      if (!trimmed) continue;
      const spaceIdx = trimmed.search(/\s/);
      const url = spaceIdx === -1 ? trimmed : trimmed.slice(0, spaceIdx);
      const descriptor = spaceIdx === -1 ? '' : trimmed.slice(spaceIdx + 1).trim();
      if (!url) continue;
      if (isNonZipResourceValue(safeDecodeURI(url))) {
        candidates.push({ url, descriptor, resolvedPath: null });
      } else {
        candidates.push({ url, descriptor, resolvedPath: addRef(url) });
      }
    }
    if (candidates.length > 0) plan.srcsetTargets.push({ el, candidates });
  }

  return plan;
}

/** C-02/B-26：批量解码完成后同步重写本章 DOM。 */
function applyChapterResourcePlan(
  plan: ChapterResourcePlan,
  urlByResolvedPath: ReadonlyMap<string, string | null>,
): void {
  for (const target of plan.mediaTargets) {
    const blobUrl = urlByResolvedPath.get(target.resolvedPath) || null;
    if (blobUrl) {
      if (target.isSvgImage) {
        target.el.setAttribute('href', blobUrl);
        target.el.setAttribute('xlink:href', blobUrl);
        if (target.el.hasAttribute('src')) target.el.removeAttribute('src');
      } else {
        target.el.setAttribute('src', blobUrl);
        if (target.el.hasAttribute('href')) target.el.removeAttribute('href');
        if (target.el.hasAttribute('xlink:href')) target.el.removeAttribute('xlink:href');
      }
    } else {
      // Block unresolved relative local paths to prevent local file reads
      target.el.setAttribute('src', '');
      target.el.setAttribute('href', '');
      target.el.setAttribute('xlink:href', '');
    }
  }

  for (const target of plan.useTargets) {
    const blobUrl = urlByResolvedPath.get(target.resolvedPath);
    if (blobUrl) {
      target.el.setAttribute('href', `${blobUrl}${target.hashPart}`);
      target.el.setAttribute('xlink:href', `${blobUrl}${target.hashPart}`);
    } else {
      target.el.setAttribute('href', '');
      target.el.setAttribute('xlink:href', '');
    }
  }

  for (const target of plan.styleTargets) {
    const rewrittenStyle = target.style.replace(CSS_URL_PATTERN, (match, _quote, rawRef) => {
      const ref = (rawRef || '').trim();
      if (!ref) return match;
      if (/^(?:data:|blob:|https?:|#)/i.test(ref)) return match;
      const resolvedPath = target.refToResolvedPath.get(ref);
      const blobUrl = resolvedPath ? urlByResolvedPath.get(resolvedPath) : null;
      return blobUrl ? `url("${blobUrl}")` : 'url("")';
    });
    if (rewrittenStyle !== target.style) {
      target.el.setAttribute('style', rewrittenStyle);
    }
  }

  for (const target of plan.urlAttrTargets) {
    const blobUrl = urlByResolvedPath.get(target.resolvedPath);
    if (blobUrl) {
      target.el.setAttribute(target.attr, blobUrl);
    } else {
      target.el.removeAttribute(target.attr);
    }
  }

  for (const target of plan.srcsetTargets) {
    const rewrittenCandidates: string[] = [];
    for (const candidate of target.candidates) {
      if (candidate.resolvedPath === null) {
        rewrittenCandidates.push(
          candidate.descriptor ? `${candidate.url} ${candidate.descriptor}` : candidate.url,
        );
        continue;
      }
      const blobUrl = urlByResolvedPath.get(candidate.resolvedPath);
      if (blobUrl) {
        rewrittenCandidates.push(
          candidate.descriptor ? `${blobUrl} ${candidate.descriptor}` : blobUrl,
        );
      }
    }
    if (rewrittenCandidates.length > 0) {
      target.el.setAttribute('srcset', rewrittenCandidates.join(', '));
    } else {
      target.el.removeAttribute('srcset');
    }
  }
}

/**
 * C-09：提取编码提示。XML 声明只认可文档开头（允许 BOM），<meta charset> 只认可
 * <body> 之前的 head 区域；正文里出现的 encoding="..." 示例不再能劫持整章解码。
 */
function extractXmlEncodingHint(bytes: Uint8Array): string | null {
  const headLen = Math.min(bytes.length, 1024);
  let head = '';
  for (let i = 0; i < headLen; i++) {
    head += String.fromCharCode(bytes[i]);
  }

  // 允许 UTF-8 BOM（原始字节 EF BB BF，按 Latin-1 扫描为 U+00EF U+00BB U+00BF）。
  const withoutBom =
    head.startsWith('\u00ef\u00bb\u00bf') || head.startsWith('\uFEFF') ? head.slice(3) : head;
  const xmlDecl = withoutBom.match(/^<\?xml\s[^>]*?\bencoding\s*=\s*["']([a-zA-Z0-9_.\-]+)["']/);
  if (xmlDecl) return xmlDecl[1];

  const bodyIdx = head.search(/<body\b/i);
  const headOnly = bodyIdx === -1 ? head : head.slice(0, bodyIdx);
  const metaCharset = headOnly.match(/<meta\b[^>]*?\bcharset\s*=\s*["']?([a-zA-Z0-9_.\-]+)/i);
  return metaCharset ? metaCharset[1] : null;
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

function createDecompressionBudget(limits: Required<EpubDecompressionLimits>): DecompressionBudget {
  // 只有完整成功读取的条目才提交到这里；失败条目（损坏、长度校验失败、
  // 预算中止）消耗的字节全部回滚，因此重复引用失败条目不会重复记账。
  let committedTotalBytes = 0;
  const committedEntries = new Map<string, number>();
  let exceeded: EpubBudgetExceededError | undefined;

  return {
    async readEntry(file, label) {
      if (exceeded) throw exceeded;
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
          if (err instanceof EpubBudgetExceededError) exceeded = err;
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
            if (exceeded) {
              stream.pause();
              fail(exceeded);
              return;
            }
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
            if (
              committedTotalBytes - (committedEntries.get(file.name) ?? 0) + entryBytes >
              limits.maxTotalUncompressedBytes
            ) {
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
            const total = committedTotalBytes - (committedEntries.get(file.name) ?? 0) + entryBytes;
            if (total > limits.maxTotalUncompressedBytes) {
              abortWith({
                scope: 'total',
                entryLabel: label,
                bytes: total,
                limitBytes: limits.maxTotalUncompressedBytes,
                trigger: 'actual-bytes',
              });
              return;
            }
            settled = true;
            // 只有完整成功读取的条目才计入总量；失败条目的字节全部回滚。
            committedTotalBytes = total;
            committedEntries.set(file.name, entryBytes);
            resolve(concatChunks(chunks, entryBytes));
          })
          .resume();
      });
    },
  };
}

/**
 * Read a text entry (chapter XHTML, OPF, NAV, NCX, stylesheet…) from the EPUB zip
 * and decode it safely (C-09): strict UTF-8 is tried first; only when the bytes
 * are not valid UTF-8 does the anchored XML-declaration / <meta charset> hint get
 * used (extractXmlEncodingHint), and finally the shared detection pipeline in
 * shared/textEncoding (M9). Body text that merely contains `encoding="…"` can
 * therefore never hijack decoding.
 */
async function decodeZipText(
  file: JSZip.JSZipObject,
  label: string,
  budget: DecompressionBudget,
): Promise<string> {
  // S4：按实际解压字节记账（超限抛 EpubBudgetExceededError；损坏条目字节不记账）。
  const bytes = await budget.readEntry(file, label);

  // C-09：严格 UTF-8 优先。XML 声明/meta charset 的编码提示只在 UTF-8 解码失败
  // 后才使用，避免正文示例里的 encoding="windows-1252" 之类文本让整章乱码。
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    // Not valid UTF-8 — fall through to the declared hint / detection pipeline.
  }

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
  decompressionLimits?: EpubParseOptions,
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

    const mediaTypeByPath = new Map(
      Array.from(manifestItems.values(), item => [resolvePath(opfDir, item.href), item.mediaType]),
    );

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

    // The same relative filename may identify different assets in different chapters.
    const imageLookupKeys = (resolvedPath: string): string[] => [
      resolvedPath,
      safeDecodeURI(resolvedPath),
    ];

    const resolvedImageKeys = (resolvedPath: string): string[] => [
      resolvedPath,
      safeDecodeURI(resolvedPath),
    ];

    // B-26：同一图片的并发解码共享同一个 Promise —— 去重后仍可能有跨章节同时
    // 命中的引用，只有一个任务真正解压/登记预算/创建 blob URL。
    const pendingImageDecodes = new Map<string, Promise<string | null>>();

    const ensureImageBlobUrl = async (
      resolvedPath: string,
      rawRef: string,
    ): Promise<string | null> => {
      const keys = imageLookupKeys(resolvedPath);
      for (const key of keys) {
        const cached = imageMap.get(key);
        if (cached) return cached;
      }
      const failureKeys = resolvedImageKeys(resolvedPath);
      if (failureKeys.some(key => failedImageRefs.has(key))) return null;

      const pending = pendingImageDecodes.get(resolvedPath);
      if (pending) return pending;

      const task = (async (): Promise<string | null> => {
        const imgZipFile = getZipFile(zip, resolvedPath) || getZipFile(zip, rawRef);
        if (!imgZipFile) return null;
        try {
          // S4：图片条目同样按实际解压字节计入预算；预算错误必须中止整书，
          // 不能像损坏图片一样静默降级为“无图”。
          const bytes = await budget.readEntry(imgZipFile, resolvedPath);
          const mediaType =
            mediaTypeByPath.get(resolvedPath) || mediaTypeByPath.get(imgZipFile.name);
          const blob = new Blob([asBlobPart(bytes)], mediaType ? { type: mediaType } : undefined);
          const url = URL.createObjectURL(blob);
          blobUrls.push(url);
          return url;
        } catch (err) {
          if (err instanceof EpubBudgetExceededError) throw err;
          console.warn(`Failed to decode image resource "${resolvedPath}" from EPUB zip:`, err);
          return null;
        }
      })();

      pendingImageDecodes.set(resolvedPath, task);
      try {
        const url = await task;
        if (url) {
          for (const key of keys) imageMap.set(key, url);
        } else {
          for (const key of failureKeys) failedImageRefs.add(key);
        }
        return url;
      } finally {
        pendingImageDecodes.delete(resolvedPath);
      }
    };

    // B-26：章节内先收集去重引用（Map/Set 语义），再以并发上限分批解码，最后
    // 同步重写 DOM。每个唯一条目只登记一次预算；失败条目由 failedImageRefs
    // 缓存，不重复解码、不重复计数。
    const decodeResourceRefs = async (
      refs: ChapterResourceRef[],
    ): Promise<Map<string, string | null>> => {
      const uniqueRefs = new Map<string, ChapterResourceRef>();
      for (const ref of refs) {
        if (!uniqueRefs.has(ref.resolvedPath)) uniqueRefs.set(ref.resolvedPath, ref);
      }
      const entries = Array.from(uniqueRefs.values());
      const urls = new Map<string, string | null>();
      for (let i = 0; i < entries.length; i += IMAGE_DECODE_BATCH_SIZE) {
        const batch = entries.slice(i, i + IMAGE_DECODE_BATCH_SIZE);
        const settled = await Promise.allSettled(
          batch.map(async ref => {
            urls.set(ref.resolvedPath, await ensureImageBlobUrl(ref.resolvedPath, ref.rawRef));
          }),
        );
        // 预算错误必须整书中止；先等本批全部 settle，避免中止后仍有
        // createObjectURL 在 cleanup 之后落地造成泄漏。
        const failure = settled.find(
          (result): result is PromiseRejectedResult => result.status === 'rejected',
        );
        if (failure) throw failure.reason;
      }
      return urls;
    };

    // B-17：收集本章 head 内 <style> 与 zip 内 <link rel="stylesheet"> 的 CSS 文本。
    // 远程/无法解析的样式表静默忽略（仅告警）；解压预算超限仍中止整书。
    const collectChapterStyleSources = async (
      chapterDoc: Document,
      chapterDir: string,
      chapterPath: string,
    ): Promise<CssSource[]> => {
      const sources: CssSource[] = [];
      // Preserve document order: a later <style> can override an earlier <link>.
      for (const el of Array.from(chapterDoc.querySelectorAll('head style, head link'))) {
        if (el.tagName.toLowerCase() === 'style') {
          const css = el.textContent || '';
          if (css.trim()) sources.push({ css, baseDir: chapterDir });
          continue;
        }
        const rel = (el.getAttribute('rel') || '').toLowerCase();
        if (!/(?:^|\s)stylesheet(?:\s|$)/.test(rel)) continue;
        const rawHref = (el.getAttribute('href') || '').trim();
        const href = safeDecodeURI(rawHref).trim();
        // 远程/内嵌样式表忽略：EPUB 完全离线渲染。
        if (!href || /^(?:[a-z][\w+.-]*:|\/\/|\\)/i.test(href)) continue;
        const cssPath = resolvePath(chapterDir, rawHref.split(/[?#]/)[0]);
        if (!/\.css$/i.test(cssPath)) continue;
        const cssFile = getZipFile(zip, cssPath);
        if (!cssFile) {
          console.warn(`Skipping unresolved EPUB stylesheet "${cssPath}" in "${chapterPath}"`);
          continue;
        }
        try {
          const cssText = await decodeZipText(cssFile, cssPath, budget);
          if (cssText.trim()) sources.push({ css: cssText, baseDir: getDir(cssPath) });
        } catch (err) {
          // 解压预算超限是安全中止，不静默降级；样式表损坏/长度校验失败只丢样式。
          if (err instanceof EpubBudgetExceededError) throw err;
          console.warn(`Failed to decode EPUB stylesheet "${cssPath}":`, err);
        }
      }
      return sources;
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
      let navXml: string | undefined;
      if (navFile) {
        // C-71：目录文件损坏/解码失败只降级（NAV → NCX → spine TOC），不得中止
        // 整书；解压预算超限仍按 S4 语义整书中止，不静默降级。
        try {
          navXml = await decodeZipText(navFile, fullNavPath, budget);
        } catch (err) {
          if (err instanceof EpubBudgetExceededError) throw err;
          console.warn(`Failed to decode EPUB navigation document "${fullNavPath}":`, err);
        }
      }
      if (navXml) {
        const navDoc = parser.parseFromString(navXml, 'text/html');
        const tocNav = pickTocNav(navDoc);

        if (tocNav) {
          let tocNodeCount = 0;
          const parseNavList = (olEl: Element, level = 1): TocItem[] => {
            const items: TocItem[] = [];
            if (level > MAX_TOC_NESTING_DEPTH) return items;
            const liEls = Array.from(olEl.children).filter(c => c.tagName.toLowerCase() === 'li');

            for (const [idx, li] of liEls.entries()) {
              // C-71：节点总数超限后不再收录/下钻（按普通条目停止）。
              if (tocNodeCount >= MAX_TOC_NODES) break;
              tocNodeCount += 1;

              const a = li.querySelector(':scope > a, :scope > span > a');
              const title =
                a?.textContent?.trim() || li.textContent?.trim() || `Chapter ${idx + 1}`;
              const rawHref = a?.getAttribute('href') || '';
              const hashIdx = rawHref.indexOf('#');
              const rawPath = hashIdx !== -1 ? rawHref.slice(0, hashIdx) : rawHref;
              const rawHash = hashIdx !== -1 ? rawHref.slice(hashIdx + 1) : '';
              const normalizedHref = rawPath ? resolvePath(getDir(fullNavPath), rawPath) : '';

              // C-71：达到深度上限后停止下钻，当前条目仍按普通条目输出。
              const nestedOl =
                level < MAX_TOC_NESTING_DEPTH ? li.querySelector(':scope > ol, :scope > ul') : null;
              const children = nestedOl ? parseNavList(nestedOl, level + 1) : undefined;

              items.push({
                id: makeTocId('toc-nav', normalizedHref, rawHash, title),
                title,
                level,
                href: normalizedHref,
                hash: rawHash || undefined,
                children,
              });
            }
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
      let ncxXml: string | undefined;
      if (ncxFile) {
        // C-71：NCX 解码失败同样降级到 spine TOC，不中止整书。
        try {
          ncxXml = await decodeZipText(ncxFile, fullNcxPath, budget);
        } catch (err) {
          if (err instanceof EpubBudgetExceededError) throw err;
          console.warn(`Failed to decode EPUB NCX document "${fullNcxPath}":`, err);
        }
      }
      if (ncxXml) {
        const ncxDoc = parser.parseFromString(ncxXml, 'application/xml');
        const navMap = ncxDoc.querySelector('navMap');

        if (navMap) {
          let ncxNodeCount = 0;
          const parseNcxPoint = (pointEl: Element, level = 1): TocItem | null => {
            if (level > MAX_TOC_NESTING_DEPTH || ncxNodeCount >= MAX_TOC_NODES) return null;
            ncxNodeCount += 1;

            const textEl = pointEl.querySelector(':scope > navLabel > text');
            const title = textEl?.textContent?.trim() || 'Untitled';
            const contentEl = pointEl.querySelector(':scope > content');
            const rawSrc = contentEl?.getAttribute('src') || '';
            const hashIdx = rawSrc.indexOf('#');
            const rawPath = hashIdx !== -1 ? rawSrc.slice(0, hashIdx) : rawSrc;
            const rawHash = hashIdx !== -1 ? rawSrc.slice(hashIdx + 1) : '';
            const normalizedHref = rawPath ? resolvePath(getDir(fullNcxPath), rawPath) : '';

            // C-71：达到深度上限后不再下钻，当前节点仍按普通条目输出。
            const childPoints =
              level < MAX_TOC_NESTING_DEPTH
                ? Array.from(pointEl.querySelectorAll(':scope > navPoint'))
                : [];
            const children = childPoints
              .map(p => parseNcxPoint(p, level + 1))
              .filter((item): item is TocItem => item !== null);

            return {
              id: makeTocId('toc-ncx', normalizedHref, rawHash, title),
              title,
              level,
              href: normalizedHref,
              hash: rawHash || undefined,
              children: children.length > 0 ? children : undefined,
            };
          };

          const rootPoints = Array.from(navMap.querySelectorAll(':scope > navPoint'));
          toc = rootPoints
            .map(p => parseNcxPoint(p, 1))
            .filter((item): item is TocItem => item !== null);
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

    const readChapterContent = async (
      chapter: EpubChapter,
      withResources: boolean,
    ): Promise<EpubChapterContent> => {
      const fullChapterPath = chapter.href;
      const chapterDir = getDir(fullChapterPath);
      const chapterFile = getZipFile(zip, fullChapterPath);
      if (!chapterFile) throw new Error(`EPUB 章节已缺失: ${fullChapterPath}`);
      const rawHtml = await decodeZipText(chapterFile, fullChapterPath, budget);
      const chapterDoc = parser.parseFromString(rawHtml, 'text/html');

      // Extract title from chapter body headings first; <title> (usually the book
      // name or file name) is only a last-resort fallback. Document order would
      // otherwise always pick <head><title> over body headings.
      const chapterTitleEl =
        chapterDoc.querySelector('h1') ??
        chapterDoc.querySelector('h2') ??
        chapterDoc.querySelector('h3') ??
        chapterDoc.querySelector('title');
      const chapterTitle = chapterTitleEl?.textContent?.trim() || chapter.title;

      // 统一收集本章 zip 内资源引用（按 resolvedPath 去重）→ 分批并发
      // 解码 → 同步重写 DOM。img/image/use 保持既有语义；srcset/poster/background
      // 等相对引用同样纳入解析，避免回退到应用源或本地文件。
      const resourcePlan = planChapterResources(chapterDoc, chapterDir);
      // 收集 head <style> 与 zip 内 <link rel="stylesheet"> 样式；其相对
      // url 与 DOM 资源引用共用同一批解码结果。
      const styleSources = withResources
        ? await collectChapterStyleSources(chapterDoc, chapterDir, fullChapterPath)
        : [];
      const cleanedStyleSources = styleSources
        .map(source => ({ css: stripUnsafeCss(source.css), baseDir: source.baseDir }))
        .filter(source => source.css.trim().length > 0);
      const cssUrlRefs = cleanedStyleSources.flatMap(source =>
        collectCssUrlRefs(source.css, source.baseDir),
      );
      const resolvedResourceUrls = withResources
        ? await decodeResourceRefs([...resourcePlan.refs, ...cssUrlRefs])
        : new Map<string, string | null>();
      applyChapterResourcePlan(resourcePlan, resolvedResourceUrls);

      // 把样式选择器作用域限定到本章容器，避免跨章/跨应用样式泄漏。
      const chapterScopeToken = `epub-chapter-${chapter.order}`;
      const chapterScopeSelector = `.epub-content .${chapterScopeToken}`;
      const scopedCssText = cleanedStyleSources
        .map(source =>
          sanitizeAndScopeEpubCss(
            rewriteCssUrls(source.css, source.baseDir, resolvedResourceUrls),
            chapterScopeSelector,
          ),
        )
        .filter(css => css.trim().length > 0)
        .join('\n');

      // DOMPurify can retain body/SVG <style> tags by default. Only the head
      // sources above may supply CSS, through the stylesheet sanitizer.
      for (const el of Array.from(chapterDoc.querySelectorAll('style, link'))) el.remove();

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

      // Styles live outside the match corpus and survive highlight re-sanitizing.
      // Preserve XHTML root classes for rules such as body.frontmatter > p.
      const rootClasses = [chapterDoc.documentElement, chapterDoc.body]
        .flatMap(el => (el?.getAttribute('class') || '').split(/\s+/))
        .filter(className => /^[a-z_][\w-]*$/i.test(className));
      const chapterClasses = [chapterScopeToken, ...rootClasses].join(' ');
      const htmlContent = scopedCssText
        ? `<div ${EPUB_CHAPTER_SCOPE_ATTR}="${chapterScopeToken}" class="${chapterClasses}">${sanitizedHtml}</div>`
        : sanitizedHtml;

      return {
        chapter: {
          ...chapter,
          title: chapterTitle,
          htmlContent,
          scopedCss: scopedCssText || undefined,
        },
        resources: [
          ...new Set(
            [...resolvedResourceUrls.values()].filter((url): url is string => url !== null),
          ),
        ],
      };
    };

    const tocTitles = new Map<string, string>();
    const collectTocTitles = (items: TocItem[]): void => {
      for (const item of items) {
        if (item.href) tocTitles.set(normalizeEpubHref(item.href), item.title);
        if (item.children) collectTocTitles(item.children);
      }
    };
    collectTocTitles(toc);
    for (const itemref of spineEls) {
      const idref = itemref.getAttribute('idref');
      if (!idref || !manifestItems.has(idref)) continue;
      const manifestItem = manifestItems.get(idref)!;
      const href = resolvePath(opfDir, manifestItem.href);
      const chapterFile = getZipFile(zip, href);
      if (!chapterFile) continue;
      const chapterId = seenChapterIds.has(idref) ? `${idref}-spine-${order}` : idref;
      const chapter: EpubChapter = {
        id: chapterId,
        title: tocTitles.get(href) || `第 ${order + 1} 节`,
        href,
        htmlContent: '',
        order,
      };
      if (decompressionLimits?.lazyChapters) {
        chapter.estimatedBytes = Math.max(1, getDeclaredUncompressedSize(chapterFile));
        chapters.push(chapter);
      } else {
        try {
          chapters.push((await readChapterContent(chapter, true)).chapter);
        } catch (error) {
          if (error instanceof EpubBudgetExceededError) throw error;
          console.warn(`Skipping corrupt EPUB chapter "${href}":`, error);
          continue;
        }
      }
      seenChapterIds.add(chapterId);
      order++;
    }

    const session = decompressionLimits?.lazyChapters
      ? createEpubResourceSession(
          async (index, resources) => {
            if (!Number.isSafeInteger(index) || !chapters[index])
              throw new Error('EPUB 章节索引无效');
            return readChapterContent(chapters[index], resources);
          },
          retainedUrls => {
            const released = new Set(
              blobUrls.filter(url => url !== coverBlobUrl && !retainedUrls.has(url)),
            );
            cleanupEpubBlobUrls([...released]);
            for (let i = blobUrls.length - 1; i >= 0; i--)
              if (released.has(blobUrls[i])) blobUrls.splice(i, 1);
            for (const [key, url] of imageMap) if (released.has(url)) imageMap.delete(key);
          },
          () => {
            cleanupEpubBlobUrls(blobUrls);
            blobUrls.length = 0;
            imageMap.clear();
            zip.files = {};
          },
        )
      : undefined;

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
      ...(session ? { session } : {}),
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
