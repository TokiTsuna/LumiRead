import { useCallback, useEffect, useRef } from 'react';
import { BookMetadata, ReaderSettings, TocItem } from '../types/reader';
import { parseMarkdown, MarkdownParseResult } from '../services/markdownParser';
import { parsePlainText } from '../services/textParser';
import {
  parseEpub,
  EpubBudgetExceededError,
  cleanupEpubBlobUrls,
  type EpubParseResult,
} from '../services/epubParser';
import { clearChapterSearchCache } from '../services/search';
import { clearMermaidCache } from '../services/mermaidService';
import { clearEpubPlainTextCache } from '../utils/htmlUtils';
import { showToast } from '../utils/toastBus';
import type { EpubResourceSession } from '@/services/epubSession';
import { withoutBookContent } from '@/utils/bookMetadata';

/** B-18：解析期间由滚动/点击产生的最新进度（bookMeta 已落库的更新值）。 */
export interface LatestBookProgress {
  readingProgress?: number;
  currentLocation?: string;
  currentChapterIndex?: number;
}

/**
 * B-18：供 ReaderContext 注入的「取某本书最新进度」回调。
 * 返回 null 表示没有比点击时快照更新的进度。
 */
export type ResolveLatestProgress = (bookId: string) => LatestBookProgress | null;

/**
 * B-18：用最新进度覆盖点击时的 metadata 快照（返回副本，不改入参）。
 *
 * - readingProgress / currentLocation 有值才覆盖；
 * - currentChapterIndex 覆盖时必须 clamp 到 [0, chapterCount-1]，
 *   否则解析完成后的 setCurrentBook 会指向越界章节。
 */
export function applyLatestProgress(
  metadata: BookMetadata,
  latest: LatestBookProgress | null,
  chapterCount?: number,
): BookMetadata {
  if (!latest) return metadata;
  const merged: BookMetadata = { ...metadata };
  if (latest.readingProgress !== undefined && Number.isFinite(latest.readingProgress)) {
    merged.readingProgress = Math.max(0, Math.min(100, latest.readingProgress));
  }
  if (latest.currentLocation !== undefined) {
    merged.currentLocation = latest.currentLocation;
  }
  if (latest.currentChapterIndex !== undefined && Number.isFinite(latest.currentChapterIndex)) {
    const rawIndex = Math.max(0, Math.floor(latest.currentChapterIndex));
    const maxIndex = chapterCount !== undefined && chapterCount > 0 ? chapterCount - 1 : 0;
    merged.currentChapterIndex = Math.min(rawIndex, maxIndex);
  }
  return merged;
}

/**
 * B-18：Markdown 的 currentChapterIndex 指向展开后的 TOC 节点序（标题树展开），
 * clamp 前必须按节点总数而不是顶层条目数计算范围。
 */
function countTocNodes(items: TocItem[]): number {
  let count = 0;
  for (const item of items) {
    count += 1;
    if (item.children && item.children.length > 0) {
      count += countTocNodes(item.children);
    }
  }
  return count;
}

export type BookOpenCommit = {
  book: BookMetadata;
  chapterIndex: number;
  sequence: number;
} & ({ format: 'text'; result: MarkdownParseResult } | { format: 'epub'; result: EpubParseResult });

export interface BookContentStateActions {
  beginContentLoad(keepPendingAnchor: boolean): void;
  finishContentLoad(): void;
  commitBookOpen(commit: BookOpenCommit): void;
  replaceTextContent(result: MarkdownParseResult): void;
}

export interface UseBookContentLoaderOptions {
  sessionRefs: {
    loadSeqRef: { current: number };
    activeBlobUrlsRef: { current: string[] };
  };
  stateActions: BookContentStateActions;
  readerState?: {
    settings?: Pick<ReaderSettings, 'txtHeuristicUnwrap' | 'cjkCornerQuotes'>;
    currentBookId?: string | null;
  };
  progress?: { resolveLatestProgress?: ResolveLatestProgress };
}

interface LoadedPlainText {
  bookId: string;
  rawText: string;
  heuristicUnwrap: boolean;
  cjkCornerQuotes: boolean;
}

export function useBookContentLoader(options: UseBookContentLoaderOptions): {
  loadMarkdownContent(
    rawText: string,
    metadata: BookMetadata,
    explicitSeq?: number,
    opts?: { keepPendingAnchor?: boolean },
  ): boolean;
  loadEpubBlob(
    blob: Blob | ArrayBuffer | Uint8Array,
    metadata: BookMetadata,
    explicitSeq?: number,
    opts?: { keepPendingAnchor?: boolean },
  ): Promise<BookMetadata | null>;
} {
  const {
    sessionRefs: { loadSeqRef, activeBlobUrlsRef },
    stateActions: { beginContentLoad, finishContentLoad, commitBookOpen, replaceTextContent },
  } = options;
  const resolveLatestProgress = options.progress?.resolveLatestProgress;
  const currentBookId = options.readerState?.currentBookId;
  const heuristicUnwrap = options.readerState?.settings?.txtHeuristicUnwrap ?? true;
  const cjkCornerQuotes = options.readerState?.settings?.cjkCornerQuotes ?? false;
  const loadedPlainTextRef = useRef<LoadedPlainText | null>(null);
  const activeSessionRef = useRef<EpubResourceSession | null>(null);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      activeSessionRef.current?.dispose();
    };
  }, []);
  useEffect(() => {
    if (currentBookId === null) {
      activeSessionRef.current?.dispose();
      activeSessionRef.current = null;
    }
  }, [currentBookId]);

  useEffect(() => {
    if (currentBookId === null) {
      loadedPlainTextRef.current = null;
      return;
    }
    const source = loadedPlainTextRef.current;
    if (!source || (currentBookId !== undefined && currentBookId !== source.bookId)) return;
    if (source.heuristicUnwrap === heuristicUnwrap && source.cjkCornerQuotes === cjkCornerQuotes) {
      return;
    }
    // 只更新解析结果，避免切换排版开关时重开书籍、重置进度或锚点。
    const result = parsePlainText(source.rawText, { heuristicUnwrap, cjkCornerQuotes });
    loadedPlainTextRef.current = { ...source, heuristicUnwrap, cjkCornerQuotes };
    replaceTextContent(result);
  }, [currentBookId, heuristicUnwrap, cjkCornerQuotes, replaceTextContent]);

  const loadMarkdownContent = useCallback(
    (
      rawText: string,
      metadata: BookMetadata,
      explicitSeq?: number,
      opts?: { keepPendingAnchor?: boolean },
    ): boolean => {
      metadata = withoutBookContent(metadata);
      const seq = explicitSeq ?? ++loadSeqRef.current;
      beginContentLoad(opts?.keepPendingAnchor ?? false);
      try {
        // Parse first so a failure does not destroy the currently displayed
        // book's active assets (e.g. EPUB blob URLs). TXT books use the
        // plain-text pipeline so Markdown syntax characters stay literal.
        const result =
          metadata.format === 'txt'
            ? parsePlainText(rawText, { heuristicUnwrap, cjkCornerQuotes })
            : parseMarkdown(rawText);
        if (seq !== loadSeqRef.current) return false;

        activeSessionRef.current?.dispose();
        activeSessionRef.current = null;
        cleanupEpubBlobUrls(activeBlobUrlsRef.current);
        activeBlobUrlsRef.current = [];

        // C-30: the previous book's cached Mermaid SVGs are useless for the next
        // book and can pin tens of MB — drop them together with the search cache.
        clearChapterSearchCache();
        clearMermaidCache();
        clearEpubPlainTextCache();

        // B-18：解析期间用户可能已经滚动/点击产生了更新的进度（已写入 bookMeta）；
        // 提交 currentBook 前用它覆盖点击时快照，避免重挂载 Viewer 时回到旧位置。
        // Markdown 的章节范围 = 展开后的 TOC 节点数（currentChapterIndex 指向标题序）。
        const latestProgress = resolveLatestProgress?.(metadata.id) ?? null;
        let committedMetadata = metadata;
        let committedChapterIndex = 0;
        if (latestProgress) {
          committedMetadata = applyLatestProgress(
            metadata,
            latestProgress,
            countTocNodes(result.toc),
          );
          committedChapterIndex =
            latestProgress.currentChapterIndex !== undefined
              ? (committedMetadata.currentChapterIndex ?? 0)
              : 0;
          // 让 currentBook 与 setCurrentChapterIndex 始终一致（Viewer 重挂载读的是 currentBook）。
          committedMetadata = { ...committedMetadata, currentChapterIndex: committedChapterIndex };
        }

        loadedPlainTextRef.current =
          metadata.format === 'txt'
            ? { bookId: metadata.id, rawText, heuristicUnwrap, cjkCornerQuotes }
            : null;
        commitBookOpen({
          format: 'text',
          result,
          book: committedMetadata,
          chapterIndex: committedChapterIndex,
          sequence: seq,
        });
        return true;
      } catch (err) {
        console.error('Markdown parse failed:', err);
        if (seq === loadSeqRef.current) {
          showToast('Markdown 解析失败，请检查文件内容');
        }
        return false;
      } finally {
        if (seq === loadSeqRef.current) {
          finishContentLoad();
        }
      }
    },
    [
      loadSeqRef,
      activeBlobUrlsRef,
      resolveLatestProgress,
      heuristicUnwrap,
      cjkCornerQuotes,
      beginContentLoad,
      finishContentLoad,
      commitBookOpen,
    ],
  );

  const loadEpubBlob = useCallback(
    async (
      blob: Blob | ArrayBuffer | Uint8Array,
      metadata: BookMetadata,
      explicitSeq?: number,
      opts?: { keepPendingAnchor?: boolean },
    ): Promise<BookMetadata | null> => {
      metadata = withoutBookContent(metadata);
      const seq = explicitSeq ?? ++loadSeqRef.current;
      beginContentLoad(opts?.keepPendingAnchor ?? false);
      let pendingResult: EpubParseResult | undefined;
      try {
        // 1. Parse first so failure doesn't destroy existing active reader assets
        const result = await parseEpub(blob, { lazyChapters: true });
        pendingResult = result;

        // Check if a newer load request arrived during async parsing
        if (seq !== loadSeqRef.current || !mountedRef.current) {
          result.session?.dispose();
          cleanupEpubBlobUrls(result.blobUrls || []);
          return null;
        }

        // B-18：解析是异步的，期间用户可能刷新了 bookMeta 中的进度；提交前用最新值
        // 覆盖点击时快照，currentChapterIndex 随后按实际章节数 clamp。
        const latestProgress = resolveLatestProgress?.(metadata.id) ?? null;
        const effectiveMetadata = latestProgress
          ? applyLatestProgress(metadata, latestProgress, result.chapters.length)
          : metadata;

        const rawChapter = effectiveMetadata.currentChapterIndex ?? 0;
        const initialChapter = Math.max(
          0,
          Math.min(rawChapter, Math.max(0, result.chapters.length - 1)),
        );

        if (result.session) {
          result.activeChapter = await result.session.readChapter(initialChapter);
          result.session.retainChapter(initialChapter);
        }
        if (seq !== loadSeqRef.current || !mountedRef.current) {
          result.session?.dispose();
          return null;
        }
        activeSessionRef.current?.dispose();
        cleanupEpubBlobUrls(activeBlobUrlsRef.current);
        activeSessionRef.current = result.session ?? null;
        activeBlobUrlsRef.current = result.blobUrls;

        // 3. Merge metadata: preserve passed id/readingProgress/currentLocation, absorb parser metadata
        const mergedMetadata: BookMetadata = {
          ...effectiveMetadata,
          ...result.metadata,
          id: effectiveMetadata.id,
          title: effectiveMetadata.title || result.metadata.title,
          readingProgress: effectiveMetadata.readingProgress || 0,
          currentChapterIndex: initialChapter,
          currentLocation: effectiveMetadata.currentLocation,
          totalChapters: result.chapters.length,
        };

        if (seq !== loadSeqRef.current) return null;

        // C-30: drop the previous book's Mermaid SVG cache together with the
        // search cache (both are keyed to content that is no longer displayed).
        clearChapterSearchCache();
        clearMermaidCache();
        clearEpubPlainTextCache();
        loadedPlainTextRef.current = null;
        commitBookOpen({
          format: 'epub',
          result,
          book: mergedMetadata,
          chapterIndex: initialChapter,
          sequence: seq,
        });

        return mergedMetadata;
      } catch (err) {
        pendingResult?.session?.dispose();
        if (seq === loadSeqRef.current) {
          if (err instanceof EpubBudgetExceededError) {
            // S4：解压预算超限是安全中止（疑似解压炸弹），不能伪装成普通解析失败。
            showToast(err.message);
          } else {
            showToast(`EPUB 解析失败: ${err instanceof Error ? err.message : String(err)}`);
          }
        }
        return null;
      } finally {
        if (seq === loadSeqRef.current) {
          finishContentLoad();
        }
      }
    },
    [
      loadSeqRef,
      activeBlobUrlsRef,
      resolveLatestProgress,
      beginContentLoad,
      finishContentLoad,
      commitBookOpen,
    ],
  );

  return { loadMarkdownContent, loadEpubBlob };
}
