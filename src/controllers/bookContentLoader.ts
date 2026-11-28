import { equalTextRules } from '@/schemas/reader';
import type {
  BookMetadata,
  EpubBookMetadata,
  ReaderSettings,
  TextBookMetadata,
  TocItem,
} from '@/types/reader';
import type { MarkdownParseResult } from '@/services/markdownParser';
import type { EpubInput, EpubParseResult } from '@/services/epubParser';
import { clearChapterSearchCache } from '@/services/search';
import { clearMermaidCache } from '@/services/mermaidService';
import { clearEpubPlainTextCache } from '@/utils/htmlUtils';
import { showToast } from '@/utils/toastBus';
import { cleanupEpubBlobUrls, type EpubResourceSession } from '@/services/epubSession';
import { isTextBook, withoutBookContent } from '@/utils/bookMetadata';
import { extractFrontmatterSeries } from '@/utils/seriesGrouping';
import { releaseBookSession } from '@/services/bookSource';
import { StorageService } from '@/services/storage';
import type { PlainTextParseOptions } from '@/services/engine/documentWorkerProtocol';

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
export function applyLatestProgress<T extends BookMetadata>(
  metadata: T,
  latest: LatestBookProgress | null,
  chapterCount?: number,
): T {
  if (!latest) return metadata;
  const merged = { ...metadata };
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
  chapterIndex: number;
  sequence: number;
} & (
  | { format: 'text'; book: TextBookMetadata; result: MarkdownParseResult }
  | { format: 'epub'; book: EpubBookMetadata; result: EpubParseResult }
);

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
    settings?: Pick<ReaderSettings, 'txtHeuristicUnwrap' | 'cjkCornerQuotes' | 'textReplaceRules'>;
    currentBookId?: string | null;
  };
  progress?: { resolveLatestProgress?: ResolveLatestProgress };
}

export interface BookLoadOptions {
  keepPendingAnchor?: boolean;
  signal?: AbortSignal;
  sourceSessionId?: string;
  vaultRelativePath?: string;
}

function yieldToReader(signal: AbortSignal): Promise<void> {
  return new Promise(resolve => {
    if (signal.aborted) {
      resolve();
      return;
    }
    let frame: number | undefined;
    let task: MessageChannel | undefined;
    const finish = () => {
      if (frame !== undefined) window.cancelAnimationFrame(frame);
      task?.port1.close();
      task?.port2.close();
      document.removeEventListener('visibilitychange', onVisibilityChange);
      signal.removeEventListener('abort', finish);
      resolve();
    };
    const onVisibilityChange = () => {
      if (document.hidden) finish();
    };
    signal.addEventListener('abort', finish, { once: true });
    if (!document.hidden && typeof window.requestAnimationFrame === 'function') {
      document.addEventListener('visibilitychange', onVisibilityChange);
      // The second callback runs after the browser had an opportunity to paint loading state.
      frame = window.requestAnimationFrame(() => {
        frame = window.requestAnimationFrame(finish);
      });
    } else {
      // Hidden documents have no animation frames. Yield a task without a background timer clamp.
      task = new MessageChannel();
      task.port1.onmessage = finish;
      task.port2.postMessage(null);
    }
  });
}

export function createBookContentLoader(options: UseBookContentLoaderOptions): {
  loadMarkdownContent(
    rawText: string,
    metadata: BookMetadata,
    explicitSeq?: number,
    opts?: BookLoadOptions,
  ): Promise<boolean>;
  start(): void;
  dispose(): void;
  syncReaderState(state: UseBookContentLoaderOptions['readerState']): void;
  loadEpubBlob(
    blob: EpubInput,
    metadata: BookMetadata,
    explicitSeq?: number,
    opts?: BookLoadOptions,
  ): Promise<BookMetadata | null>;
} {
  const {
    sessionRefs: { loadSeqRef, activeBlobUrlsRef },
    stateActions: { beginContentLoad, finishContentLoad, commitBookOpen, replaceTextContent },
  } = options;
  const resolveLatestProgress = options.progress?.resolveLatestProgress;
  let textSettings: PlainTextParseOptions = { heuristicUnwrap: true, cjkCornerQuotes: false };
  let loadedText: {
    book: TextBookMetadata;
    settings: PlainTextParseOptions;
    rawText: string;
    vaultRelativePath?: string;
    sourceSessionId?: string;
  } | null = null;
  let activeSourceId: string | undefined;
  let pendingTextReflow: AbortController | null = null;
  let activeSession: EpubResourceSession | null = null;
  let pendingTextLoad: AbortController | null = null;
  let mounted = true;

  function start(): void {
    mounted = true;
  }

  function dispose(): void {
    mounted = false;
    pendingTextLoad?.abort();
    pendingTextReflow?.abort();
    activeSession?.dispose();
    activeSession = null;
    loadedText = null;
    releaseBookSession(activeSourceId);
    activeSourceId = undefined;
  }

  function syncReaderState(state: UseBookContentLoaderOptions['readerState']): void {
    const currentBookId = state?.currentBookId;
    const heuristicUnwrap = state?.settings?.txtHeuristicUnwrap ?? true;
    const textReplaceRules = state?.settings?.textReplaceRules;
    const cjkCornerQuotes = state?.settings?.cjkCornerQuotes ?? false;
    if (
      !equalTextRules(textReplaceRules, textSettings.textReplaceRules) ||
      heuristicUnwrap !== textSettings.heuristicUnwrap ||
      cjkCornerQuotes !== textSettings.cjkCornerQuotes
    ) {
      textSettings = { heuristicUnwrap, cjkCornerQuotes, textReplaceRules };
      pendingTextReflow?.abort();
      pendingTextReflow = null;
    }
    if (currentBookId === null) {
      activeSession?.dispose();
      activeSession = null;
      loadedText = null;
      releaseBookSession(activeSourceId);
      activeSourceId = undefined;
    }
    const source = loadedText;
    if (!source || (currentBookId !== undefined && currentBookId !== source.book.id)) {
      pendingTextReflow?.abort();
      pendingTextReflow = null;
      return;
    }
    if (source.settings === textSettings || pendingTextReflow) return;
    if (
      source.book.format === 'markdown' &&
      equalTextRules(source.settings.textReplaceRules, textSettings.textReplaceRules)
    )
      return;
    const controller = new AbortController();
    pendingTextReflow = controller;
    const settings = textSettings;
    const sequence = loadSeqRef.current;
    void reflowText(source, settings, controller.signal)
      .then(result => {
        if (!mounted || controller.signal.aborted || sequence !== loadSeqRef.current) return;
        loadedText = { ...source, settings };
        replaceTextContent(
          source.sourceSessionId
            ? {
                ...result,
                sourceSessionId: source.sourceSessionId,
                vaultRelativePath: source.vaultRelativePath,
              }
            : result,
        );
      })
      .catch(error => {
        if (controller.signal.aborted || sequence !== loadSeqRef.current) return;
        console.warn('无法重新排版文本', error);
        showToast('无法重新读取文本，请从书架或本地文件重新打开');
      })
      .finally(() => {
        if (pendingTextReflow === controller) pendingTextReflow = null;
      });
  }

  async function reflowText(
    source: NonNullable<typeof loadedText>,
    settings: PlainTextParseOptions,
    signal: AbortSignal,
  ): Promise<MarkdownParseResult> {
    const stored = source.sourceSessionId
      ? undefined
      : await StorageService.getBook(source.book.id);
    signal.throwIfAborted();
    if (source.book.format === 'markdown') {
      const { parseMarkdown } = await import('@/services/markdownParser');
      return parseMarkdown(
        stored?.rawContent ?? source.rawText,
        signal,
        source.sourceSessionId,
        source.vaultRelativePath,
        settings.textReplaceRules,
      );
    }
    const { parsePlainTextAsync } = await import('@/services/textParser');
    return parsePlainTextAsync(stored?.rawContent ?? source.rawText, settings, signal);
  }

  function activateSource(id?: string, watch = false): void {
    if (activeSourceId === id) return;
    activeSourceId = id;
    const api = window.electronAPI;
    void api
      ?.activateBookSession?.(id ?? null)
      .then(() => {
        if (watch && id && activeSourceId === id) return api.watchSource?.(id);
      })
      .catch(error => console.warn('无法启动本地书籍会话', error));
  }

  const loadMarkdownContent = async (
    rawText: string,
    metadata: BookMetadata,
    explicitSeq?: number,
    opts?: BookLoadOptions,
  ): Promise<boolean> => {
    if (!isTextBook(metadata) || opts?.signal?.aborted || !mounted) return false;
    const seq = explicitSeq ?? ++loadSeqRef.current;
    if (seq !== loadSeqRef.current) return false;
    pendingTextLoad?.abort();
    pendingTextReflow?.abort();
    pendingTextReflow = null;
    const controller = new AbortController();
    pendingTextLoad = controller;
    const signal = opts?.signal
      ? AbortSignal.any([controller.signal, opts.signal])
      : controller.signal;
    const isCurrent = () => !signal.aborted && seq === loadSeqRef.current && mounted;
    const textBook = withoutBookContent(metadata);
    beginContentLoad(opts?.keepPendingAnchor ?? false);
    try {
      await yieldToReader(signal);
      if (!isCurrent()) return false;
      // Parse first so a failure does not destroy the currently displayed
      // book's active assets (e.g. EPUB blob URLs). TXT books use the
      // plain-text pipeline so Markdown syntax characters stay literal.
      let parseSettings = textSettings;
      let result: MarkdownParseResult;
      if (textBook.format === 'txt') {
        const { parsePlainTextAsync } = await import('@/services/textParser');
        do {
          parseSettings = textSettings;
          result = await parsePlainTextAsync(rawText, parseSettings, signal);
        } while (isCurrent() && parseSettings !== textSettings);
      } else if (textBook.format === 'html') {
        const { parseDocument } = await import('@/services/engine/documentWorkerClient');
        result = await parseDocument({ format: 'html', source: rawText }, signal);
      } else {
        const { parseMarkdown } = await import('@/services/markdownParser');
        do {
          parseSettings = textSettings;
          result = await parseMarkdown(
            rawText,
            signal,
            opts?.sourceSessionId,
            opts?.vaultRelativePath,
            parseSettings.textReplaceRules,
          );
        } while (isCurrent() && parseSettings !== textSettings);
      }
      if (!isCurrent()) return false;

      activeSession?.dispose();
      activeSession = null;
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
      const latestProgress = resolveLatestProgress?.(textBook.id) ?? null;
      let committedMetadata = textBook;
      let committedChapterIndex = 0;
      if (latestProgress) {
        committedMetadata = applyLatestProgress(
          textBook,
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
      const frontmatterSeries = extractFrontmatterSeries(result.frontmatter);
      const extractedSeries = !Object.hasOwn(committedMetadata, 'series')
        ? frontmatterSeries.series
        : undefined;
      const extractedSeriesIndex = !Object.hasOwn(committedMetadata, 'seriesIndex')
        ? frontmatterSeries.seriesIndex
        : undefined;
      if (extractedSeries !== undefined || extractedSeriesIndex !== undefined) {
        committedMetadata = {
          ...committedMetadata,
          ...(extractedSeries !== undefined ? { series: extractedSeries } : {}),
          ...(extractedSeriesIndex !== undefined ? { seriesIndex: extractedSeriesIndex } : {}),
        };
      }

      const sourceSessionId = opts?.sourceSessionId;
      loadedText =
        textBook.format === 'html'
          ? null
          : {
              book: textBook,
              settings: parseSettings,
              rawText,
              sourceSessionId,
              vaultRelativePath: opts?.vaultRelativePath,
            };
      commitBookOpen({
        format: 'text',
        result: sourceSessionId
          ? { ...result, sourceSessionId, vaultRelativePath: opts?.vaultRelativePath }
          : result,
        book: committedMetadata,
        chapterIndex: committedChapterIndex,
        sequence: seq,
      });
      activateSource(sourceSessionId, true);
      return true;
    } catch (err) {
      if (isCurrent()) {
        console.error('文档解析失败', err);
        showToast(
          textBook.format === 'html' && err instanceof Error
            ? err.message
            : 'Markdown 解析失败，请检查文件内容',
        );
      }
      return false;
    } finally {
      if (pendingTextLoad === controller) {
        pendingTextLoad = null;
        if (seq === loadSeqRef.current && mounted) finishContentLoad();
      }
    }
  };

  const loadEpubBlob = async (
    blob: EpubInput,
    metadata: BookMetadata,
    explicitSeq?: number,
    opts?: BookLoadOptions,
  ): Promise<BookMetadata | null> => {
    if (metadata.format !== 'epub') return null;
    metadata = withoutBookContent(metadata);
    const seq = explicitSeq ?? ++loadSeqRef.current;
    if (seq !== loadSeqRef.current || opts?.signal?.aborted || !mounted) return null;
    pendingTextLoad?.abort();
    pendingTextReflow?.abort();
    pendingTextReflow = null;
    const controller = new AbortController();
    pendingTextLoad = controller;
    const signal = opts?.signal
      ? AbortSignal.any([controller.signal, opts.signal])
      : controller.signal;
    const isCurrent = () => !signal.aborted && seq === loadSeqRef.current && mounted;
    beginContentLoad(opts?.keepPendingAnchor ?? false);
    let pendingResult: EpubParseResult | undefined;
    try {
      // 1. Parse first so failure doesn't destroy existing active reader assets
      const { parseEpub } = await import('@/services/epubParser');
      if (!isCurrent()) return null;
      const result = await parseEpub(blob, { lazyChapters: true, signal });
      pendingResult = result;

      // Check if a newer load request arrived during async parsing
      if (!isCurrent()) {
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
        result.activeChapter = await result.session.readChapter(initialChapter, { signal });
        result.session.retainChapter(initialChapter);
      }
      if (!isCurrent()) {
        result.session?.dispose();
        cleanupEpubBlobUrls(result.blobUrls);
        return null;
      }
      activeSession?.dispose();
      cleanupEpubBlobUrls(activeBlobUrlsRef.current);
      activeSession = result.session ?? null;
      activeBlobUrlsRef.current = result.blobUrls;

      const mergedMetadata: EpubBookMetadata = {
        ...effectiveMetadata,
        format: 'epub',
        title: effectiveMetadata.title || result.metadata.title,
        author: Object.hasOwn(effectiveMetadata, 'author')
          ? effectiveMetadata.author
          : result.metadata.author,
        ...(Object.hasOwn(effectiveMetadata, 'series')
          ? {}
          : result.metadata.series !== undefined
            ? { series: result.metadata.series }
            : {}),
        ...(Object.hasOwn(effectiveMetadata, 'seriesIndex')
          ? {}
          : result.metadata.seriesIndex !== undefined
            ? { seriesIndex: result.metadata.seriesIndex }
            : {}),
        description: effectiveMetadata.description ?? result.metadata.description,
        currentChapterIndex: initialChapter,
        totalChapters: result.chapters.length,
      };

      // C-30: drop the previous book's Mermaid SVG cache together with the
      // search cache (both are keyed to content that is no longer displayed).
      clearChapterSearchCache();
      clearMermaidCache();
      clearEpubPlainTextCache();
      loadedText = null;
      const sourceSessionId = 'sessionId' in blob ? blob.sessionId : undefined;
      commitBookOpen({
        format: 'epub',
        result: sourceSessionId ? { ...result, sourceSessionId } : result,
        book: mergedMetadata,
        chapterIndex: initialChapter,
        sequence: seq,
      });
      activateSource(sourceSessionId);

      return mergedMetadata;
    } catch (err) {
      pendingResult?.session?.dispose();
      cleanupEpubBlobUrls(pendingResult?.blobUrls);
      if (isCurrent()) {
        if (err instanceof Error && err.name === 'EpubBudgetExceededError') {
          // S4：解压预算超限是安全中止（疑似解压炸弹），不能伪装成普通解析失败。
          showToast(err.message);
        } else {
          showToast(`EPUB 解析失败: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
      return null;
    } finally {
      if (pendingTextLoad === controller) pendingTextLoad = null;
      if (seq === loadSeqRef.current && mounted) {
        finishContentLoad();
      }
    }
  };

  return { start, dispose, syncReaderState, loadMarkdownContent, loadEpubBlob };
}
