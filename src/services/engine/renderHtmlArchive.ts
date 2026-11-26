import { defaultTreeAdapter as tree, parse, serialize, type DefaultTreeAdapterTypes } from 'parse5';
import type { TocItem } from '@/types/reader';
import { decodeTextBufferAsync } from '@/utils/textEncoding';
import { toBinaryString } from '../../../shared/textEncoding';
import { MAX_HTML_ARCHIVE_FILE_BYTES } from '../../../shared/ipcContract';
import { chunkDocumentHtml, type RawDocument } from './documentWorkerProtocol';
import {
  base64Size,
  decodeArchivePart,
  hasMimeHeader,
  mimeParameter,
  readMhtml,
  type ArchivePart,
} from './htmlArchiveMime';

const MAX_HTML_BYTES = 64 * 1024 * 1024;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_INLINE_BYTES = 128 * 1024 * 1024;
const HTML_NAMESPACE = 'http://www.w3.org/1999/xhtml';
const STRIP_SUBTREE = new Set([
  'script',
  'style',
  'link',
  'meta',
  'template',
  'iframe',
  'object',
  'embed',
  'noscript',
  'textarea',
  'input',
  'button',
  'select',
  'audio',
  'video',
  'source',
  'track',
  'base',
  'plaintext',
  'xmp',
  'noembed',
  'noframes',
]);
const TEXT_ATTRIBUTES = new Set([
  'alt',
  'title',
  'lang',
  'dir',
  'width',
  'height',
  'colspan',
  'rowspan',
  'scope',
  'start',
  'open',
]);
const RASTER_TYPE = /^image\/(?:png|jpeg|gif|webp|avif)$/;
const DATA_IMAGE = /^data:(image\/(?:png|jpeg|gif|webp|avif));base64,/i;

type Element = DefaultTreeAdapterTypes.Element;
type Parent = DefaultTreeAdapterTypes.ParentNode;

interface InlineImage {
  url: string;
  bytes: number;
}

function rasterSignature(type: string, prefix: string): boolean {
  switch (type) {
    case 'image/png':
      return prefix.startsWith('\x89PNG\r\n\x1a\n');
    case 'image/jpeg':
      return prefix.startsWith('\xff\xd8\xff');
    case 'image/gif':
      return /^GIF8[79]a/.test(prefix);
    case 'image/webp':
      return prefix.startsWith('RIFF') && prefix.slice(8, 12) === 'WEBP';
    case 'image/avif':
      return (
        prefix.slice(4, 8) === 'ftyp' &&
        [prefix.slice(8, 12), ...(prefix.slice(16).match(/.{4}/gs) ?? [])].some(
          brand => brand === 'avif' || brand === 'avis',
        )
      );
    default:
      return false;
  }
}

function embeddedImage(src: string): InlineImage | undefined {
  const match = DATA_IMAGE.exec(src);
  if (!match) return undefined;
  const data = src.slice(match[0].length);
  const bytes = base64Size(data, MAX_IMAGE_BYTES);
  if (bytes <= 0 || bytes > MAX_IMAGE_BYTES) return undefined;
  const clean = data.replace(/[\t\n\f\r ]/g, '');
  const type = match[1].toLowerCase();
  return rasterSignature(type, atob(clean.slice(0, 88)))
    ? { url: `data:${type};base64,${clean}`, bytes }
    : undefined;
}

function contentId(value: string | undefined): string | undefined {
  return value?.trim().replace(/^<|>$/g, '') || undefined;
}

function resolveUrl(value: string, base?: string): URL | undefined {
  try {
    return new URL(value, base);
  } catch {
    return undefined;
  }
}

function locationKey(value: string, base?: string): string {
  const url = resolveUrl(value, base);
  if (!url) return value.split('#', 1)[0];
  url.hash = '';
  return url.href;
}

function archivedImage(part: ArchivePart): InlineImage | undefined {
  if (!RASTER_TYPE.test(part.type) || part.size === 0 || part.size > MAX_IMAGE_BYTES)
    return undefined;
  const bytes = decodeArchivePart(part);
  if (!rasterSignature(part.type, toBinaryString(bytes.subarray(0, 64)))) return undefined;
  return { url: `data:${part.type};base64,${btoa(toBinaryString(bytes))}`, bytes: bytes.length };
}

function unpackArchive(source: string, signal?: AbortSignal) {
  const mime = readMhtml(source, signal);
  const byId = new Map<string, InlineImage>();
  const byLocation = new Map<string, InlineImage>();
  if (!mime) {
    // UTF-8 needs at most three bytes per UTF-16 code unit. Avoid an extra buffer for small pages.
    if (
      source.length > MAX_HTML_BYTES ||
      (source.length > MAX_HTML_BYTES / 3 &&
        new TextEncoder().encode(source).length > MAX_HTML_BYTES)
    )
      throw new Error('HTML 网页超出 64 MiB 上限');
    return { html: source, byId, byLocation, base: undefined };
  }
  const htmlParts = mime.parts.filter(part => part.type === 'text/html');
  const start = contentId(mimeParameter(mime.headers.get('content-type') ?? '', 'start'));
  const root =
    (start && htmlParts.find(part => contentId(part.headers.get('content-id')) === start)) ||
    htmlParts[0];
  if (!root) throw new Error('MHTML 归档缺少 HTML 正文');
  const snapshot =
    mime.headers.get('snapshot-content-location') ?? mime.headers.get('content-location');
  const rootLocation = root.headers.get('content-location');
  const rootBase = root.headers.get('content-base') ?? snapshot;
  const base = rootLocation ? (resolveUrl(rootLocation, rootBase)?.href ?? rootBase) : rootBase;
  for (const part of mime.parts) {
    signal?.throwIfAborted();
    const id = contentId(part.headers.get('content-id'));
    const location = part.headers.get('content-location');
    if (!id && !location) continue;
    const image = archivedImage(part);
    if (!image) continue;
    if (id && !byId.has(id)) byId.set(id, image);
    if (location) {
      for (const key of new Set([
        location,
        locationKey(location, part.headers.get('content-base') ?? base),
      ])) {
        if (!byLocation.has(key)) byLocation.set(key, image);
      }
    }
  }
  const charset = mimeParameter(root.headers.get('content-type') ?? '', 'charset') ?? 'utf-8';
  let decoder: TextDecoder;
  try {
    decoder = new TextDecoder(charset);
  } catch {
    decoder = new TextDecoder();
  }
  return { html: decoder.decode(decodeArchivePart(root)), byId, byLocation, base };
}

function findElement(parent: Parent, tag: string): Element | undefined {
  return parent.childNodes.find(
    (node): node is Element => tree.isElementNode(node) && node.tagName === tag,
  );
}

function attr(element: Element, name: string): string | undefined {
  return element.attrs.find(attribute => attribute.name === name && !attribute.namespace)?.value;
}

function headingText(element: Element): string {
  const chunks: string[] = [];
  const stack = [...element.childNodes].reverse();
  while (stack.length) {
    const node = stack.pop()!;
    if (tree.isTextNode(node)) chunks.push(node.value);
    else if (tree.isElementNode(node)) {
      for (let index = node.childNodes.length - 1; index >= 0; index--)
        stack.push(node.childNodes[index]);
    }
  }
  return chunks.join('').replace(/\s+/g, ' ').trim();
}

/** Drop resource-bearing subtrees before serialization, then walk in document order. */
function* documentElements(root: Element): Generator<Element> {
  const stack = [root];
  while (stack.length) {
    const element = stack.pop()!;
    element.childNodes = element.childNodes.filter(
      node =>
        tree.isTextNode(node) ||
        (tree.isElementNode(node) &&
          node.namespaceURI === HTML_NAMESPACE &&
          !STRIP_SUBTREE.has(node.tagName)),
    );
    for (let index = element.childNodes.length - 1; index >= 0; index--) {
      const node = element.childNodes[index];
      if (tree.isElementNode(node)) stack.push(node);
    }
    if (element !== root) yield element;
  }
}

function archiveLink(value: string, ids: Map<string, string>, base?: string): string | undefined {
  if (value.startsWith('#')) {
    try {
      const id = ids.get(decodeURIComponent(value.slice(1)));
      return id ? `#${id}` : undefined;
    } catch {
      return undefined;
    }
  }
  const url = resolveUrl(value, base);
  if (!url || !/^(?:https?|mailto|tel):$/.test(url.protocol)) return undefined;
  const page = base && resolveUrl(base);
  if (page && url.hash && locationKey(url.href) === locationKey(page.href))
    return archiveLink(url.hash, ids);
  return url.href;
}

function archiveImage(src: string, archive: ReturnType<typeof unpackArchive>, base?: string) {
  if (/^cid:/i.test(src)) {
    try {
      return archive.byId.get(contentId(decodeURIComponent(src.slice(4))) ?? '');
    } catch {
      return undefined;
    }
  }
  if (/^data:/i.test(src)) return embeddedImage(src);
  return archive.byLocation.get(locationKey(src, base)) ?? archive.byLocation.get(src);
}

function renderBody(
  archive: ReturnType<typeof unpackArchive>,
  signal?: AbortSignal,
): { html: string; toc: TocItem[] } {
  const document = parse(archive.html, { scriptingEnabled: false });
  const html = findElement(document, 'html');
  const body = html && findElement(html, 'body');
  if (!body) return { html: '', toc: [] };
  const head = findElement(html, 'head');
  const baseTag = head && findElement(head, 'base');
  const baseHref = baseTag && attr(baseTag, 'href');
  const base = (baseHref && resolveUrl(baseHref, archive.base)?.href) || archive.base;
  const ids = new Map<string, string>();
  const links: { element: Element; href: string }[] = [];
  const headings: { element: Element; level: number; id: string }[] = [];
  const toc: TocItem[] = [];
  const parents: TocItem[] = [];
  let nextId = 0;
  let inlineBytes = 0;

  for (const element of documentElements(body)) {
    signal?.throwIfAborted();
    const existingId =
      attr(element, 'id') || (element.tagName === 'a' ? attr(element, 'name') : undefined);
    const level = /^h[1-6]$/.test(element.tagName) ? Number(element.tagName[1]) : 0;
    const src = element.tagName === 'img' ? attr(element, 'src')?.trim() : undefined;
    const href = element.tagName === 'a' ? attr(element, 'href')?.trim() : undefined;
    element.attrs = element.attrs.filter(
      attribute => !attribute.namespace && TEXT_ATTRIBUTES.has(attribute.name),
    );
    if (existingId || level) {
      const id = `archive-anchor-${nextId++}`;
      element.attrs.push({ name: 'id', value: id });
      if (existingId && !ids.has(existingId)) ids.set(existingId, id);
      if (level) headings.push({ element, level, id });
    }
    if (href) links.push({ element, href });
    if (src && inlineBytes < MAX_INLINE_BYTES) {
      const image = archiveImage(src, archive, base);
      if (image && inlineBytes + image.bytes <= MAX_INLINE_BYTES) {
        inlineBytes += image.bytes;
        element.attrs.push({ name: 'src', value: image.url });
      }
    }
  }

  for (const { element, href } of links) {
    const resolved = archiveLink(href, ids, base);
    if (resolved) element.attrs.push({ name: 'href', value: resolved });
  }
  for (const { element, level, id } of headings) {
    const title = headingText(element);
    if (!title) continue;
    element.attrs.push(
      { name: 'class', value: 'reader-heading scroll-mt-20' },
      { name: 'data-heading-id', value: id },
      { name: 'data-heading-level', value: String(level) },
    );
    const item: TocItem = { id, targetId: id, title, level, children: [] };
    while (parents.length && parents[parents.length - 1].level >= level) parents.pop();
    (parents.at(-1)?.children ?? toc).push(item);
    parents.push(item);
  }
  return { html: serialize(body), toc };
}

export async function renderHtmlArchive(
  source: string | ArrayBuffer,
  signal?: AbortSignal,
): Promise<RawDocument> {
  const inputLength = typeof source === 'string' ? source.length : source.byteLength;
  if (inputLength > MAX_HTML_ARCHIVE_FILE_BYTES) throw new Error('网页归档超出 400 MiB 上限');
  const raw =
    typeof source === 'string'
      ? source
      : hasMimeHeader(
            toBinaryString(new Uint8Array(source, 0, Math.min(64 * 1024, source.byteLength))),
          )
        ? toBinaryString(new Uint8Array(source))
        : (await decodeTextBufferAsync(source)).text;
  signal?.throwIfAborted();
  const { html, toc } = renderBody(unpackArchive(raw, signal), signal);
  return { ...chunkDocumentHtml(html, 'html'), toc, frontmatter: null, hasMath: false };
}
