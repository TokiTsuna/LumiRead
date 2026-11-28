import type JSZip from 'jszip';
import { EpubChapter, TocItem, BookMetadata } from '../types/reader';
import { sanitizeSafe } from '../utils/sanitizeFactory';
import {
  createEpubCssTemplate,
  EPUB_CSS_SCOPE,
  EPUB_DOMPURIFY_CONFIG,
  EPUB_NOTEREF_ATTR,
  EPUB_TEXT_ONLY_DOMPURIFY_CONFIG,
  sanitizeAndScopeEpubCss,
} from '@/utils/sanitizeConfig';
import { openEpubArchive } from './engine/epubWorkerClient';
import { findEpubEntry, type EpubArchive } from './engine/epubWorkerProtocol';
import { EpubBudgetExceededError, type EpubDecompressionLimits } from './engine/epubBudget';
import type { DiskEpubSource } from '../../shared/ipcContract';
export {
  EpubBudgetExceededError,
  EPUB_MAX_SINGLE_ENTRY_BYTES,
  EPUB_MAX_TOTAL_UNCOMPRESSED_BYTES,
} from './engine/epubBudget';
export type {
  EpubBudgetScope,
  EpubBudgetExceededErrorDetails,
  EpubDecompressionLimits,
} from './engine/epubBudget';
import {
  createEpubResourceSession,
  type EpubResourceSession,
  type EpubChapterContent,
  type EpubReadOptions,
} from '@/services/epubSession';

import { getDir, normalizeEpubHref, resolvePath, safeDecodeURI } from '@/utils/epubPaths';
import { parseSeriesNumber } from '@/utils/seriesGrouping';
import { cleanupEpubBlobUrls } from '@/services/epubSession';

export {
  getDir,
  matchEpubHref,
  normalizeEpubHref,
  resolvePath,
  safeDecodeURI,
} from '@/utils/epubPaths';
export { cleanupEpubBlobUrls } from '@/services/epubSession';
export { EPUB_DOMPURIFY_CONFIG, sanitizeAndScopeEpubCss };

export interface EpubParseResult {
  metadata: BookMetadata;
  chapters: EpubChapter[];
  toc: TocItem[];
  coverBlobUrl?: string;
  coverBlob?: Blob;
  blobUrls: string[]; // Keep track to revoke on unload
  session?: EpubResourceSession;
  sourceSessionId?: string;
  activeChapter?: EpubChapter;
}

export interface EpubParseOptions extends EpubDecompressionLimits {
  lazyChapters?: boolean;
  signal?: AbortSignal;
}

export type EpubInput = Blob | ArrayBuffer | Uint8Array | DiskEpubSource;

// Helper: Get file from JSZip with encoded and decoded fallback
export function getZipFile(zip: JSZip, filePath: string) {
  const decoded = safeDecodeURI(filePath);
  return (
    zip.file(filePath) ||
    zip.file(decoded) ||
    (decoded !== filePath ? zip.file(encodeURI(decoded)) : null)
  );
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
  template: string;
  refs: ChapterResourceRef[];
}

const CSS_RESOURCE_PREFIX = 'blob:lumiread-epub-css-resource-';

function compileChapterStyle(css: string, baseDir: string): CssSource {
  const clean = stripUnsafeCss(css).replace(/blob:lumiread-epub-css-resource-/gi, 'blocked:');
  const refs = collectCssUrlRefs(clean, baseDir);
  const slots = new Map(refs.map((ref, index) => [ref.resolvedPath, CSS_RESOURCE_PREFIX + index]));
  const template = createEpubCssTemplate(rewriteCssUrls(clean, baseDir, slots));
  return { template, refs };
}

function renderChapterStyle(
  source: CssSource,
  scope: string,
  urls: ReadonlyMap<string, string | null>,
): string {
  return source.template
    .split(EPUB_CSS_SCOPE)
    .join(scope)
    .replace(
      /background-image\s*:\s*url\("blob:lumiread-epub-css-resource-(\d+)"\)/g,
      (_, index: string) => {
        const url = urls.get(source.refs[Number(index)]?.resolvedPath);
        return url ? `background-image: url("${url}")` : '';
      },
    );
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
 * TS 5.7 的 DOM 类型要求 BlobPart 中的 ArrayBuffer 视图基于 ArrayBuffer，
 * 而 JSZip 返回的 chunk 类型是 Uint8Array<ArrayBufferLike>（运行时均为普通
 * ArrayBuffer）。这里显式收窄，避免为图片再复制一份大缓冲区。
 */
function asBlobPart(bytes: Uint8Array): BlobPart {
  return bytes as unknown as BlobPart;
}

function extractEpubSeriesMetadata(opfDoc: Document): {
  series?: string;
  seriesIndex?: number;
} {
  const metadataMetas = opfDoc.querySelectorAll('metadata > meta');
  const metas = Array.from(
    metadataMetas.length > 0 ? metadataMetas : opfDoc.getElementsByTagName('meta'),
  );

  const collections: Array<{ id: string; name: string }> = [];
  const collectionTypes = new Map<string, string>();
  const groupPositions = new Map<string, number>();
  let calibreSeries: string | undefined;
  let calibreIndex: number | undefined;

  for (const meta of metas) {
    const property = meta.getAttribute('property')?.trim().toLowerCase();
    const refines = meta.getAttribute('refines')?.replace(/^#/, '').trim();
    const text = meta.textContent?.trim() ?? '';

    if (property === 'belongs-to-collection' && text) {
      collections.push({
        id: meta.getAttribute('id')?.trim() ?? '',
        name: text.slice(0, 120),
      });
      continue;
    }

    if (property === 'collection-type' && refines && text) {
      collectionTypes.set(refines, text.toLowerCase());
      continue;
    }

    if (property === 'group-position' && refines && text) {
      const parsed = parseSeriesNumber(text);
      if (parsed !== undefined) groupPositions.set(refines, parsed);
      continue;
    }

    const name = meta.getAttribute('name')?.trim().toLowerCase();
    const content = meta.getAttribute('content')?.trim() ?? '';
    if (name === 'calibre:series' && content) {
      calibreSeries = content.slice(0, 120);
    } else if (name === 'calibre:series_index' && content) {
      calibreIndex = parseSeriesNumber(content);
    }
  }

  const chosen =
    collections.find(item => item.id && collectionTypes.get(item.id) === 'series') ??
    collections.find(item => !item.id || !collectionTypes.has(item.id)) ??
    collections[0];

  let series = chosen?.name;
  let seriesIndex = chosen?.id ? groupPositions.get(chosen.id) : undefined;
  if (!series && calibreSeries) {
    series = calibreSeries;
    seriesIndex = calibreIndex;
  } else if (series && seriesIndex === undefined && calibreSeries === series) {
    seriesIndex = calibreIndex;
  }

  return {
    ...(series ? { series } : {}),
    ...(seriesIndex !== undefined ? { seriesIndex } : {}),
  };
}

export async function parseEpub(
  fileOrBlob: EpubInput,
  decompressionLimits?: EpubParseOptions,
): Promise<EpubParseResult> {
  const blobUrls: string[] = [];
  const fileSize =
    'fileSize' in fileOrBlob
      ? fileOrBlob.fileSize
      : 'size' in fileOrBlob
        ? fileOrBlob.size
        : fileOrBlob.byteLength;
  const signal = decompressionLimits?.signal;
  let archive: EpubArchive | undefined;
  try {
    const zip =
      'sessionId' in fileOrBlob
        ? (await import('./electronEpubSession')).openElectronEpubArchive(fileOrBlob)
        : await openEpubArchive(fileOrBlob, decompressionLimits);
    archive = zip;
    const entries = new Map(zip.entries.map(entry => [entry.name, entry]));
    const getEntry = (path: string) => findEpubEntry(entries, path);
    const readOptions = { signal };

    // 1. Read META-INF/container.xml to find OPF path
    const containerFile = getEntry('META-INF/container.xml');
    const containerXmlStr = containerFile
      ? await zip.readText(containerFile.name, 'META-INF/container.xml', readOptions)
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
    const opfFile = getEntry(opfPath);
    const opfXmlStr = opfFile ? await zip.readText(opfFile.name, opfPath, readOptions) : undefined;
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
    const { series, seriesIndex } = extractEpubSeriesMetadata(opfDoc);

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
      options?: EpubReadOptions,
      onBlob?: (blob: Blob) => void,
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
        const imgZipFile = getEntry(resolvedPath) || getEntry(rawRef);
        if (!imgZipFile) return null;
        try {
          // S4：图片条目同样按实际解压字节计入预算；预算错误必须中止整书，
          // 不能像损坏图片一样静默降级为“无图”。
          const mediaType =
            mediaTypeByPath.get(resolvedPath) || mediaTypeByPath.get(imgZipFile.name) || '';
          const blob = zip.readBlob
            ? await zip.readBlob(imgZipFile.name, mediaType, options)
            : new Blob([asBlobPart(await zip.readBytes(imgZipFile.name, resolvedPath, options))], {
                type: mediaType,
              });
          const url = URL.createObjectURL(blob);
          blobUrls.push(url);
          onBlob?.(blob);
          return url;
        } catch (err) {
          if (err instanceof EpubBudgetExceededError || options?.signal?.aborted) throw err;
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
      options?: EpubReadOptions,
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
            urls.set(
              ref.resolvedPath,
              await ensureImageBlobUrl(ref.resolvedPath, ref.rawRef, options),
            );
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
    const stylesheetCache = new Map<string, CssSource>();
    const collectChapterStyleSources = async (
      chapterDoc: Document,
      chapterDir: string,
      chapterPath: string,
      options?: EpubReadOptions,
    ): Promise<CssSource[]> => {
      const sources: CssSource[] = [];
      // Preserve document order: a later <style> can override an earlier <link>.
      for (const el of Array.from(chapterDoc.querySelectorAll('head style, head link'))) {
        if (el.tagName.toLowerCase() === 'style') {
          const css = el.textContent || '';
          if (css.trim()) sources.push(compileChapterStyle(css, chapterDir));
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
        const cached = stylesheetCache.get(cssPath);
        if (cached) {
          sources.push(cached);
          continue;
        }
        const cssFile = getEntry(cssPath);
        if (!cssFile) {
          console.warn(`Skipping unresolved EPUB stylesheet "${cssPath}" in "${chapterPath}"`);
          continue;
        }
        try {
          const cssText = await zip.readText(cssFile.name, cssPath, options);
          const compiled = compileChapterStyle(cssText, getDir(cssPath));
          stylesheetCache.set(cssPath, compiled);
          sources.push(compiled);
        } catch (err) {
          // 解压预算超限是安全中止，不静默降级；样式表损坏/长度校验失败只丢样式。
          if (err instanceof EpubBudgetExceededError || options?.signal?.aborted) throw err;
          console.warn(`Failed to decode EPUB stylesheet "${cssPath}":`, err);
        }
      }
      return sources;
    };

    // Extract cover image
    let coverBlobUrl: string | undefined;
    let coverBlob: Blob | undefined;
    if (coverId && manifestItems.has(coverId)) {
      const item = manifestItems.get(coverId)!;
      if (item.mediaType.startsWith('image/')) {
        const fullCoverPath = resolvePath(opfDir, item.href);
        coverBlobUrl =
          (await ensureImageBlobUrl(fullCoverPath, item.href, readOptions, blob => {
            coverBlob = blob;
          })) ?? undefined;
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
      const navFile = getEntry(fullNavPath);
      let navXml: string | undefined;
      if (navFile) {
        // C-71：目录文件损坏/解码失败只降级（NAV → NCX → spine TOC），不得中止
        // 整书；解压预算超限仍按 S4 语义整书中止，不静默降级。
        try {
          navXml = await zip.readText(navFile.name, fullNavPath, readOptions);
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
      const ncxFile = getEntry(fullNcxPath);
      let ncxXml: string | undefined;
      if (ncxFile) {
        // C-71：NCX 解码失败同样降级到 spine TOC，不中止整书。
        try {
          ncxXml = await zip.readText(ncxFile.name, fullNcxPath, readOptions);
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
      options?: EpubReadOptions,
    ): Promise<EpubChapterContent> => {
      const fullChapterPath = chapter.href;
      const chapterDir = getDir(fullChapterPath);
      const chapterFile = getEntry(fullChapterPath);
      if (!chapterFile) throw new Error(`EPUB 章节已缺失: ${fullChapterPath}`);
      const rawHtml = await zip.readText(chapterFile.name, fullChapterPath, options);
      const chapterDoc = parser.parseFromString(rawHtml, 'text/html');
      for (const link of chapterDoc.querySelectorAll(
        'a[epub\\:type~="noteref"], a[role~="doc-noteref"]',
      )) {
        link.setAttribute(EPUB_NOTEREF_ATTR, 'true');
      }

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
      const resourcePlan = withResources ? planChapterResources(chapterDoc, chapterDir) : null;
      // 收集 head <style> 与 zip 内 <link rel="stylesheet"> 样式；其相对
      // url 与 DOM 资源引用共用同一批解码结果。
      const styleSources = withResources
        ? await collectChapterStyleSources(chapterDoc, chapterDir, fullChapterPath, options)
        : [];
      const cssUrlRefs = styleSources.flatMap(source => source.refs);
      const resolvedResourceUrls = resourcePlan
        ? await decodeResourceRefs([...resourcePlan.refs, ...cssUrlRefs], options)
        : new Map<string, string | null>();
      if (resourcePlan) applyChapterResourcePlan(resourcePlan, resolvedResourceUrls);

      const chapterScopeToken = `epub-chapter-${chapter.order}`;
      const chapterScopeSelector = `.epub-content .${chapterScopeToken}`;
      const scopedCssText = styleSources
        .map(source => renderChapterStyle(source, chapterScopeSelector, resolvedResourceUrls))
        .filter(Boolean)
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
      const sanitizedHtml = sanitizeSafe(
        bodyContent,
        withResources ? EPUB_DOMPURIFY_CONFIG : EPUB_TEXT_ONLY_DOMPURIFY_CONFIG,
      );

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
      const chapterFile = getEntry(href);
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
        chapter.estimatedBytes = Math.max(1, chapterFile.estimatedBytes);
        chapters.push(chapter);
      } else {
        try {
          chapters.push((await readChapterContent(chapter, true, readOptions)).chapter);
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
          async (index, resources, options) => {
            if (!Number.isSafeInteger(index) || !chapters[index])
              throw new Error('EPUB 章节索引无效');
            return readChapterContent(chapters[index], resources, options);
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
            stylesheetCache.clear();
            zip.dispose();
          },
          (index, options) => {
            const chapter = chapters[index];
            const entry = chapter && getEntry(chapter.href);
            if (!entry) throw new Error('EPUB 章节索引无效');
            return zip.readChapterText(entry.name, chapter.href, options);
          },
          zip.onFatalError,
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

    if (!session) zip.dispose();

    const metadata: BookMetadata = {
      id: `epub-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      title,
      author,
      description,
      ...(series ? { series } : {}),
      ...(seriesIndex !== undefined ? { seriesIndex } : {}),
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
      coverBlob,
      blobUrls,
      ...(session ? { session } : {}),
    };
  } catch (err) {
    archive?.dispose();
    cleanupEpubBlobUrls(blobUrls);
    throw err;
  }
}
