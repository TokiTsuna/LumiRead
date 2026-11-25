import type { EpubReadOptions } from '@/services/epubSession';
import { safeDecodeURI } from '@/utils/epubPaths';
import { decodeHTML } from 'entities/decode';
import type { EpubDecompressionLimits, EpubBudgetExceededErrorDetails } from './epubBudget';

export interface EpubEntry {
  name: string;
  estimatedBytes: number;
}

export interface EpubArchive {
  entries: EpubEntry[];
  readBytes(name: string, label: string, options?: EpubReadOptions): Promise<Uint8Array>;
  readBlob?(name: string, type: string, options?: EpubReadOptions): Promise<Blob>;
  readText(name: string, label: string, options?: EpubReadOptions): Promise<string>;
  readChapterText(name: string, label: string, options?: EpubReadOptions): Promise<string | null>;
  onFatalError(listener: (error: Error) => void): () => void;
  dispose(error?: Error): void;
}

export type EpubWorkerRequest =
  | { type: 'open'; id: number; data: ArrayBuffer; limits: EpubDecompressionLimits }
  | { type: 'cancel'; id: number }
  | {
      type: 'bytes' | 'text' | 'chapter-text';
      id: number;
      name: string;
      label: string;
      priority?: EpubReadOptions['priority'];
    };

export type EpubWorkerResponse =
  | { id: number; type: 'open'; entries: EpubEntry[] }
  | { id: number; type: 'bytes'; bytes: Uint8Array }
  | { id: number; type: 'text'; text: string }
  | { id: number; type: 'chapter-text'; text: string | null }
  | {
      id: number;
      type: 'error';
      name: string;
      message: string;
      budget?: EpubBudgetExceededErrorDetails;
    };

export function findEpubEntry(
  entries: ReadonlyMap<string, EpubEntry>,
  path: string,
): EpubEntry | undefined {
  const decoded = safeDecodeURI(path);
  return (
    entries.get(path) ??
    entries.get(decoded) ??
    (decoded !== path ? entries.get(encodeURI(decoded)) : undefined)
  );
}

const SIMPLE_TAGS = new Set(
  'p br hr div section article aside header footer blockquote span b i em strong u s small big sub sup a img h1 h2 h3 h4 h5 h6 ul ol li'.split(
    ' ',
  ),
);
const VOID = new Set(['br', 'hr', 'img']);
const INLINE = new Set('span b i em strong u s small big sub sup a img br'.split(' '));
const BLOCK = new Set(
  'p br hr div section article aside header footer blockquote h1 h2 h3 h4 h5 h6 ul ol li'.split(
    ' ',
  ),
);

/** Fast path for balanced chapter XHTML. Uncertain input needs exact DOM parsing. */
export async function extractEpubChapterText(
  html: string,
  signal: AbortSignal,
): Promise<string | null> {
  const body = /<body(?:\s(?:"[^"]*"|'[^']*'|[^'">])*)?>([\s\S]*?)<\/body\s*>/i.exec(html);
  let fragment = html;
  if (body) {
    if (!/^\s*(?:<\/html\s*>)?\s*$/i.test(html.slice(body.index + body[0].length))) return null;
    const prefix = html.slice(0, body.index).replace(/<!--[\s\S]*?-->/g, '');
    // The head may contain normal metadata and styles, but never arbitrary document text.
    const envelope = prefix.replace(/<head\b[^>]*>([\s\S]*?)<\/head\s*>/i, (_, head: string) =>
      head.replace(/<(title|style)\b[^>]*>[^<]*<\/\1\s*>|<(meta|link)\b[^>]*>/gi, ''),
    );
    if (
      !/^\s*(?:<\?xml[^>]*\?>\s*)?(?:<!DOCTYPE html\s*>\s*)?(?:<html\b[^>]*>\s*)?$/i.test(envelope)
    )
      return null;
    fragment = body[1];
  }
  fragment = fragment.replace(/\r\n?/g, '\n');
  if (/\0|data-lumi-/i.test(fragment)) return null;
  const tags =
    /<!--(?:(?!--)[\s\S])*-->|<(\/?)([a-z][\w:-]*)(?=[\s/>])(?:"[^"]*"|'[^']*'|[^'"<>])*>/gi;
  const stack: string[] = [];
  const parts: string[] = [];
  let pendingBlock = false;
  let offset = 0;
  const append = (text: string): boolean => {
    if (text.includes('<')) return false;
    if (text) {
      if (pendingBlock && parts.length > 0) parts.push('\n');
      parts.push(decodeHTML(text));
      pendingBlock = false;
    }
    return true;
  };
  let tagCount = 0;
  let sliceStart = performance.now();
  for (let match = tags.exec(fragment); match; match = tags.exec(fragment)) {
    if ((++tagCount & 255) === 0 && performance.now() - sliceStart >= 8) {
      await new Promise<void>(resolve => setTimeout(resolve, 0));
      signal.throwIfAborted();
      sliceStart = performance.now();
    }
    if (!append(fragment.slice(offset, match.index))) return null;
    offset = tags.lastIndex;
    if (!match[2]) continue;
    const tag = match[2].toLowerCase();
    if (!SIMPLE_TAGS.has(tag)) return null;
    pendingBlock ||= BLOCK.has(tag);
    if (match[1]) {
      if (stack.pop() !== tag) return null;
    } else {
      const inParagraph = stack.includes('p') || stack.some(parent => /^h[1-6]$/.test(parent));
      if (inParagraph && !INLINE.has(tag)) return null;
      if ((tag === 'a' || tag === 'li') && stack.includes(tag)) return null;
      if (!VOID.has(tag)) {
        if (/\/\s*>$/.test(match[0])) return null;
        stack.push(tag);
      }
    }
  }
  if (stack.length || !append(fragment.slice(offset))) return null;
  return parts.join('');
}
