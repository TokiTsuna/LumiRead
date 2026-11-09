import { useCallback } from 'react';
import { BookMetadata, TocItem } from '../types/reader';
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
import { showToast } from '../utils/toastBus';

export interface UseBookContentLoaderOptions {
  loadSeqRef: { current: number };
  activeBlobUrlsRef: { current: string[] };
  setPendingAnchor(anchor: string | null): void;
  setIsLoading(loading: boolean): void;
  setMdParseResult(result: MarkdownParseResult | null): void;
  setEpubParseResult(result: EpubParseResult | null): void;
  setToc(toc: TocItem[]): void;
  setActiveTocId(id: string | null): void;
  setCurrentChapterIndex(index: number | ((prev: number) => number)): void;
  setCurrentBook(book: BookMetadata | null): void;
  setOpenSequence(seq: number): void;
}

export function useBookContentLoader(options: UseBookContentLoaderOptions): {
  loadMarkdownContent(
    rawText: string,
    metadata: BookMetadata,
    explicitSeq?: number,
    opts?: { keepPendingAnchor?: boolean },
  ): boolean;
  loadEpubBlob(
    blob: Blob,
    metadata: BookMetadata,
    explicitSeq?: number,
    opts?: { keepPendingAnchor?: boolean },
  ): Promise<BookMetadata | null>;
} {
  const {
    loadSeqRef,
    activeBlobUrlsRef,
    setPendingAnchor,
    setIsLoading,
    setMdParseResult,
    setEpubParseResult,
    setToc,
    setActiveTocId,
    setCurrentChapterIndex,
    setCurrentBook,
    setOpenSequence,
  } = options;

  const loadMarkdownContent = useCallback(
    (
      rawText: string,
      metadata: BookMetadata,
      explicitSeq?: number,
      opts?: { keepPendingAnchor?: boolean },
    ): boolean => {
      const seq = explicitSeq ?? ++loadSeqRef.current;
      if (!opts?.keepPendingAnchor) {
        setPendingAnchor(null);
      }
      setIsLoading(true);
      try {
        // Parse first so a failure does not destroy the currently displayed
        // book's active assets (e.g. EPUB blob URLs). TXT books use the
        // plain-text pipeline so Markdown syntax characters stay literal.
        const result = metadata.format === 'txt' ? parsePlainText(rawText) : parseMarkdown(rawText);
        if (seq !== loadSeqRef.current) return false;

        cleanupEpubBlobUrls(activeBlobUrlsRef.current);
        activeBlobUrlsRef.current = [];

        // C-30: the previous book's cached Mermaid SVGs are useless for the next
        // book and can pin tens of MB — drop them together with the search cache.
        clearChapterSearchCache();
        clearMermaidCache();
        setMdParseResult(result);
        setEpubParseResult(null);
        setToc(result.toc);
        setActiveTocId(null);
        setCurrentChapterIndex(0);
        setCurrentBook(metadata);
        setOpenSequence(seq);
        return true;
      } catch (err) {
        console.error('Markdown parse failed:', err);
        if (seq === loadSeqRef.current) {
          showToast('Markdown 解析失败，请检查文件内容');
        }
        return false;
      } finally {
        if (seq === loadSeqRef.current) {
          setIsLoading(false);
        }
      }
    },
    [
      loadSeqRef,
      activeBlobUrlsRef,
      setPendingAnchor,
      setIsLoading,
      setMdParseResult,
      setEpubParseResult,
      setToc,
      setActiveTocId,
      setCurrentChapterIndex,
      setCurrentBook,
      setOpenSequence,
    ],
  );

  const loadEpubBlob = useCallback(
    async (
      blob: Blob,
      metadata: BookMetadata,
      explicitSeq?: number,
      opts?: { keepPendingAnchor?: boolean },
    ): Promise<BookMetadata | null> => {
      const seq = explicitSeq ?? ++loadSeqRef.current;
      if (!opts?.keepPendingAnchor) {
        setPendingAnchor(null);
      }
      setIsLoading(true);
      try {
        // 1. Parse first so failure doesn't destroy existing active reader assets
        const result = await parseEpub(blob);

        // Check if a newer load request arrived during async parsing
        if (seq !== loadSeqRef.current) {
          cleanupEpubBlobUrls(result.blobUrls || []);
          return null;
        }

        // 2. Clean up previous EPUB Blob URLs only if this request is still current
        cleanupEpubBlobUrls(activeBlobUrlsRef.current);
        activeBlobUrlsRef.current = result.blobUrls || [];

        const rawChapter = metadata.currentChapterIndex ?? 0;
        const initialChapter = Math.max(
          0,
          Math.min(rawChapter, Math.max(0, result.chapters.length - 1)),
        );

        // 3. Merge metadata: preserve passed id/readingProgress/currentLocation, absorb parser metadata
        const mergedMetadata: BookMetadata = {
          ...metadata,
          ...result.metadata,
          id: metadata.id,
          title: metadata.title || result.metadata.title,
          readingProgress: metadata.readingProgress || 0,
          currentChapterIndex: initialChapter,
          currentLocation: metadata.currentLocation,
          totalChapters: result.chapters.length,
        };

        if (seq !== loadSeqRef.current) return null;

        // C-30: drop the previous book's Mermaid SVG cache together with the
        // search cache (both are keyed to content that is no longer displayed).
        clearChapterSearchCache();
        clearMermaidCache();
        setEpubParseResult(result);
        setMdParseResult(null);
        setToc(result.toc);
        setActiveTocId(null);
        setCurrentBook(mergedMetadata);
        setOpenSequence(seq);

        setCurrentChapterIndex(initialChapter);

        return mergedMetadata;
      } catch (err) {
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
          setIsLoading(false);
        }
      }
    },
    [
      loadSeqRef,
      activeBlobUrlsRef,
      setPendingAnchor,
      setIsLoading,
      setMdParseResult,
      setEpubParseResult,
      setToc,
      setActiveTocId,
      setCurrentChapterIndex,
      setCurrentBook,
      setOpenSequence,
    ],
  );

  return { loadMarkdownContent, loadEpubBlob };
}
