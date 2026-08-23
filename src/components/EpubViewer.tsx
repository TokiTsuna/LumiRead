import React, { useEffect, useRef, useCallback, useMemo } from 'react';
import { EpubChapter, ReaderSettings, Highlight, TextSelectionData } from '../types/reader';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { getFontFamilyClass } from '../utils/typography';
import { resolvePath, getDir, matchEpubHref } from '../services/epubParser';
import { injectHighlightsSafely, buildMatchCorpus, countMatchesInCorpus } from '../utils/documentStream';

export const injectEpubHighlightsSafely = (
  html: string,
  chapterHighlights: Highlight[],
  activeSearchQuery?: string,
  expectedMatchCount?: number
) => injectHighlightsSafely(html, chapterHighlights, activeSearchQuery, 'epub', expectedMatchCount);

import { useReader } from '../hooks/useReader';
import { useProgressSetter } from '../hooks/useProgress';
import { DEFAULT_SETTINGS } from '../services/storage';

interface EpubViewerProps {
  chapters?: EpubChapter[];
  currentChapterIndex?: number;
  onChapterChange?: (index: number) => void;
  settings?: ReaderSettings;
  onScrollProgress?: (progress: number) => void;
  onActiveTocChange?: (href: string) => void;
  onTextSelected?: (selection: TextSelectionData) => void;
  highlights?: Highlight[];
  activeSearchQuery?: string;
  expectedMatchCount?: number;
  initialLocation?: string;
  pendingAnchor?: string | null;
  onPendingAnchorChange?: (anchor: string | null) => void;
}

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

const EpubViewerComponent: React.FC<EpubViewerProps> = (props) => {
  const {
    epubParseResult,
    currentChapterIndex: readerChapterIndex,
    setCurrentChapterIndex,
    setActiveTocId,
    persistProgress,
    pendingAnchor: contextPendingAnchor,
    setPendingAnchor: contextSetPendingAnchor,
  } = useReader();
  const setReadingProgress = useProgressSetter();

  const chapters = props.chapters || epubParseResult?.chapters || [];
  const currentChapterIndex = props.currentChapterIndex !== undefined ? props.currentChapterIndex : readerChapterIndex;
  const onChapterChange = props.onChapterChange || setCurrentChapterIndex;
  const settings = props.settings || DEFAULT_SETTINGS;
  const onScrollProgress = props.onScrollProgress || setReadingProgress;
  const onActiveTocChange = props.onActiveTocChange || setActiveTocId;
  const onTextSelected = props.onTextSelected || (() => {});
  const highlights = props.highlights !== undefined ? props.highlights : [];
  const activeSearchQuery = props.activeSearchQuery;
  const expectedMatchCount = props.expectedMatchCount;

  const initialLocation = props.initialLocation;
  const pendingAnchor = props.pendingAnchor !== undefined ? props.pendingAnchor : contextPendingAnchor;
  const setPendingAnchor = props.onPendingAnchorChange || contextSetPendingAnchor;
  const containerRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const isInitialScrollApplied = useRef(false);
  const prevChapterIndexRef = useRef(currentChapterIndex);
  const scrollRafPendingRef = useRef<number | null>(null);
  const pendingHashCancelRef = useRef<(() => void) | null>(null);

  const currentChapter = chapters[currentChapterIndex] || chapters[0];

  // Inject Highlights & Search Highlights into HTML safely
  const processedHtml = useMemo(() => {
    if (!currentChapter) return '';

    const chapterHighlights = highlights.filter(
      h => !h.chapterHref || matchEpubHref(currentChapter.href, h.chapterHref)
    );

    return injectEpubHighlightsSafely(currentChapter.htmlContent, chapterHighlights, activeSearchQuery, expectedMatchCount);
  }, [currentChapter, highlights, activeSearchQuery, expectedMatchCount]);

  // Notify active TOC item when chapter changes
  useEffect(() => {
    if (currentChapter) {
      onActiveTocChange(currentChapter.href);
    }
  }, [currentChapter, onActiveTocChange]);

  // Calculate cumulative character lengths for weighted EPUB reading progress
  const chapterLengths = useMemo(() => {
    return chapters.map(c => Math.max(1, (c.htmlContent || '').length));
  }, [chapters]);

  const totalBookLength = useMemo(() => {
    return chapterLengths.reduce((sum, len) => sum + len, 0);
  }, [chapterLengths]);

  // Handle scroll progress within current chapter and across the whole book with rAF throttling
  const handleScroll = useCallback(() => {
    if (scrollRafPendingRef.current !== null) return;

    scrollRafPendingRef.current = requestAnimationFrame(() => {
      scrollRafPendingRef.current = null;
      if (!containerRef.current || chapters.length === 0) return;

      const container = containerRef.current;
      const { scrollTop, scrollHeight, clientHeight } = container;
      const maxScroll = scrollHeight - clientHeight;
      const chapterScrollRatio = maxScroll > 0 ? scrollTop / maxScroll : 0;

      let totalProgress = 0;
      if (totalBookLength > 0) {
        const accumulatedChars = chapterLengths.slice(0, currentChapterIndex).reduce((sum, len) => sum + len, 0);
        const currentChapterChars = chapterLengths[currentChapterIndex] || 1;
        totalProgress = ((accumulatedChars + chapterScrollRatio * currentChapterChars) / totalBookLength) * 100;
      } else {
        totalProgress = ((currentChapterIndex + chapterScrollRatio) / chapters.length) * 100;
      }

      const clampedProgress = Math.min(100, Math.max(0, totalProgress));
      onScrollProgress(clampedProgress);
      persistProgress(clampedProgress, (chapterScrollRatio * 100).toFixed(2), currentChapterIndex);
    });
  }, [currentChapterIndex, chapters.length, chapterLengths, totalBookLength, onScrollProgress, persistProgress]);

  // Clean up pending scroll rAF and in-chapter hash polling on unmount
  useEffect(() => {
    return () => {
      if (scrollRafPendingRef.current !== null) {
        cancelAnimationFrame(scrollRafPendingRef.current);
        scrollRafPendingRef.current = null;
      }
      if (pendingHashCancelRef.current) {
        pendingHashCancelRef.current();
        pendingHashCancelRef.current = null;
      }
    };
  }, []);

  // Cancel a pending scroll rAF when the chapter changes so a stale callback
  // cannot persist the previous chapter's progress into the newly opened chapter.
  useEffect(() => {
    return () => {
      if (scrollRafPendingRef.current !== null) {
        cancelAnimationFrame(scrollRafPendingRef.current);
        scrollRafPendingRef.current = null;
      }
    };
  }, [currentChapterIndex]);

  // Cancel in-chapter hash polling when the chapter changes so a stale poll
  // cannot scroll a newly rendered chapter to a same-named anchor.
  useEffect(() => {
    return () => {
      if (pendingHashCancelRef.current) {
        pendingHashCancelRef.current();
        pendingHashCancelRef.current = null;
      }
    };
  }, [currentChapterIndex]);

  // Robust scrolling to target anchor hash with requestAnimationFrame and polling retry
  const scrollToHashAfterRender = useCallback((rawHash: string, maxAttempts = 15) => {
    const cleanHash = rawHash.replace(/^#/, '');
    const hash = safeDecode(cleanHash);
    let attempts = 0;
    let rafId: number | null = null;
    let timerId: ReturnType<typeof setTimeout> | null = null;

    const tryScroll = () => {
      if (!contentRef.current || !containerRef.current) return;
      try {
        let targetEl: HTMLElement | null = null;
        if (contentRef.current) {
          try {
            targetEl =
              contentRef.current.querySelector(`#${CSS.escape(hash)}`) ||
              contentRef.current.querySelector(`[id="${CSS.escape(hash)}"]`) ||
              contentRef.current.querySelector(`[name="${CSS.escape(hash)}"]`);
          } catch {
            // Fallback ignore
          }
        }
        if (!targetEl) {
          const globalEl = document.getElementById(hash);
          if (globalEl && contentRef.current.contains(globalEl)) {
            targetEl = globalEl;
          }
        }
        if (targetEl) {
          targetEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
          if (setPendingAnchor) setPendingAnchor(null);
          return;
        }
      } catch (err) {
        console.warn('EPUB anchor jump failed:', err);
      }

      attempts++;
      if (attempts < maxAttempts) {
        timerId = setTimeout(() => {
          rafId = requestAnimationFrame(tryScroll);
        }, 50);
      } else {
        if (setPendingAnchor) setPendingAnchor(null);
      }
    };

    rafId = requestAnimationFrame(tryScroll);
    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      if (timerId) clearTimeout(timerId);
    };
  }, [setPendingAnchor]);

  // Trigger smooth scrolling to pending anchor after render
  useEffect(() => {
    if (pendingAnchor) {
      const cancel = scrollToHashAfterRender(pendingAnchor);
      return () => {
        if (cancel) cancel();
      };
    }
  }, [pendingAnchor, processedHtml, scrollToHashAfterRender]);

  // Restore initial scroll position if specified, or mark as applied if not specified
  useEffect(() => {
    if (isInitialScrollApplied.current) return;

    if (!initialLocation) {
      isInitialScrollApplied.current = true;
      return;
    }

    if (containerRef.current) {
      const percent = parseFloat(initialLocation);
      if (!isNaN(percent)) {
        const timer = setTimeout(() => {
          if (containerRef.current) {
            const { scrollHeight, clientHeight } = containerRef.current;
            containerRef.current.scrollTop = ((scrollHeight - clientHeight) * percent) / 100;
            isInitialScrollApplied.current = true;
          }
        }, 120);
        return () => clearTimeout(timer);
      } else {
        isInitialScrollApplied.current = true;
      }
    }
  }, [initialLocation, currentChapterIndex]);

  // Scroll to top and persist chapter position when chapter changes (after initial restore)
  useEffect(() => {
    if (prevChapterIndexRef.current !== currentChapterIndex) {
      prevChapterIndexRef.current = currentChapterIndex;
      if (containerRef.current && isInitialScrollApplied.current) {
        if (!pendingAnchor) {
          containerRef.current.scrollTop = 0;
        }
        if (chapters.length > 0) {
          let totalProgress = 0;
          if (totalBookLength > 0) {
            const accumulatedChars = chapterLengths.slice(0, currentChapterIndex).reduce((sum, len) => sum + len, 0);
            totalProgress = (accumulatedChars / totalBookLength) * 100;
          } else {
            totalProgress = (currentChapterIndex / chapters.length) * 100;
          }
          const clampedProgress = Math.min(100, Math.max(0, totalProgress));
          onScrollProgress(clampedProgress);
          persistProgress(clampedProgress, '0', currentChapterIndex);
        }
      }
    }
  }, [currentChapterIndex, chapters.length, chapterLengths, totalBookLength, onScrollProgress, persistProgress, pendingAnchor]);

  // Intercept internal links in EPUB content and navigate safely
  useEffect(() => {
    if (!contentRef.current) return;

    const handleLinkClick = (e: MouseEvent) => {
      const anchor = (e.target as HTMLElement).closest('a');
      if (!anchor) return;

      const rawHref = anchor.getAttribute('href');
      if (!rawHref) return;

      // External links: open in system browser or default mail/phone app
      if (
        rawHref.startsWith('http://') ||
        rawHref.startsWith('https://') ||
        rawHref.startsWith('mailto:') ||
        rawHref.startsWith('tel:')
      ) {
        e.preventDefault();
        e.stopPropagation();
        const w = window as any;
        if (w.electronAPI?.openExternal) {
          w.electronAPI.openExternal(rawHref);
        } else {
          if (rawHref.startsWith('mailto:') || rawHref.startsWith('tel:')) {
            window.location.href = rawHref;
          } else {
            window.open(rawHref, '_blank', 'noopener,noreferrer');
          }
        }
        return;
      }

      // Block data: and blob: links
      if (rawHref.startsWith('data:') || rawHref.startsWith('blob:')) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }

      e.preventDefault();
      const hashIdx = rawHref.indexOf('#');
      const rawPath = hashIdx !== -1 ? rawHref.slice(0, hashIdx) : rawHref;
      const rawHash = hashIdx !== -1 ? rawHref.slice(hashIdx + 1) : '';
      const hash = rawHash ? safeDecode(rawHash) : undefined;

      if (rawPath) {
        const path = safeDecode(rawPath);
        // Resolve relative paths (../, ./, etc.) against the current chapter directory
        const resolvedPath = resolvePath(getDir(currentChapter.href), path);
        const targetChapterIdx = chapters.findIndex(
          c => matchEpubHref(c.href, resolvedPath) || matchEpubHref(c.href, path) || matchEpubHref(c.href, rawPath) || c.id === path || c.id === rawPath
        );
        if (targetChapterIdx !== -1) {
          if (targetChapterIdx !== currentChapterIndex) {
            onChapterChange(targetChapterIdx);
            if (hash && setPendingAnchor) {
              setPendingAnchor(hash);
            }
          } else if (hash) {
            if (pendingHashCancelRef.current) {
              pendingHashCancelRef.current();
            }
            pendingHashCancelRef.current = scrollToHashAfterRender(hash) ?? null;
          }
        }
      } else if (hash) {
        if (pendingHashCancelRef.current) {
          pendingHashCancelRef.current();
        }
        pendingHashCancelRef.current = scrollToHashAfterRender(hash) ?? null;
      }
    };

    const el = contentRef.current;
    el.addEventListener('click', handleLinkClick);
    return () => el.removeEventListener('click', handleLinkClick);
  }, [chapters, currentChapter, currentChapterIndex, onChapterChange, setPendingAnchor, scrollToHashAfterRender]);

  // Listen to Text Selection for Highlights with strict container boundary check
  useEffect(() => {
    const handleMouseUp = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      if (target.closest('.selection-toolbar') || target.closest('button')) {
        return;
      }

      const selection = window.getSelection();
      if (!selection || selection.isCollapsed) return;

      // Container boundary check: must be entirely inside contentRef.current
      if (
        !contentRef.current ||
        !selection.anchorNode ||
        !selection.focusNode ||
        !contentRef.current.contains(selection.anchorNode) ||
        !contentRef.current.contains(selection.focusNode)
      ) {
        return;
      }

      // Protected verbatim blocks (code/pre/SVG/style) are excluded from highlight
      // injection, so do not offer a highlight toolbar for selections inside them.
      const anchorEl =
        selection.anchorNode instanceof Element
          ? selection.anchorNode
          : (selection.anchorNode.parentElement ?? null);
      const focusEl =
        selection.focusNode instanceof Element
          ? selection.focusNode
          : (selection.focusNode.parentElement ?? null);
      if (
        anchorEl?.closest('pre, code, svg, style, script') ||
        focusEl?.closest('pre, code, svg, style, script')
      ) {
        return;
      }

      const selectedText = selection.toString().trim();
      if (!selectedText || selectedText.length < 1) return;

      const range = selection.getRangeAt(0);
      const rect = range.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) return;

      // Compute exact occurrence index and character range offsets within current chapter
      let occurrenceIndex = 0;
      let startOffset = 0;
      let endOffset = 0;
      try {
        const preRange = document.createRange();
        preRange.selectNodeContents(contentRef.current);
        preRange.setEnd(range.startContainer, range.startOffset);
        const fragment = preRange.cloneContents();
        const tempDiv = document.createElement('div');
        tempDiv.appendChild(fragment);
        const preHtml = tempDiv.innerHTML;
        const preCorpus = buildMatchCorpus(preHtml, 'epub');

        occurrenceIndex = countMatchesInCorpus(preCorpus, selectedText);
        startOffset = preCorpus.length;
        endOffset = startOffset + selectedText.length;
      } catch (err) {
        console.warn('Failed to calculate EPUB selection occurrence index:', err);
      }

      onTextSelected({
        text: selectedText,
        rect,
        chapterHref: currentChapter?.href,
        occurrenceIndex,
        range: {
          startOffset,
          endOffset,
          occurrenceIndex,
        },
      });

      // Re-assert the DOM selection on the next frame. The state update triggered
      // by onTextSelected can clear the native selection highlight; restoring the
      // Range keeps the blue selection visible after mouseup.
      requestAnimationFrame(() => {
        const current = window.getSelection();
        if (current && range) {
          try {
            current.removeAllRanges();
            current.addRange(range);
          } catch {
            // Range may have been invalidated by DOM updates; ignore.
          }
        }
      });
    };

    document.addEventListener('mouseup', handleMouseUp);
    return () => document.removeEventListener('mouseup', handleMouseUp);
  }, [currentChapter, onTextSelected]);

  const hasPrev = currentChapterIndex > 0;
  const hasNext = currentChapterIndex < chapters.length - 1;

  const isPaginated = settings.readingMode === 'paginated';

  return (
    <div
      id="reader-scroll-container"
      ref={containerRef}
      onScroll={handleScroll}
      className={`flex-1 h-full overflow-y-auto px-4 sm:px-8 py-8 md:py-12 transition-colors duration-200 flex flex-col justify-between ${
        isPaginated ? 'overflow-x-hidden' : ''
      }`}
    >
      <div className="w-full">
        {/* Chapter Header meta */}
        <div
          className="mx-auto mb-8 pb-3 border-b border-current/10 flex items-center justify-between text-xs opacity-60 font-mono select-none"
          style={{ maxWidth: settings.maxWidth >= 1400 ? '100%' : `${settings.maxWidth}px` }}
        >
          <span className="truncate">{currentChapter?.title || 'Chapter'}</span>
          <span>
            {currentChapterIndex + 1} / {chapters.length} 节
          </span>
        </div>

        {/* Chapter Content Body */}
        <article
          ref={contentRef}
          className={`reader-content epub-content select-text mx-auto ${getFontFamilyClass(settings.fontFamily)} ${
            isPaginated ? 'columns-1 md:columns-2 gap-8 md:gap-12' : ''
          }`}
          style={{
            maxWidth: settings.maxWidth >= 1400 ? '100%' : `${settings.maxWidth}px`,
            fontSize: `${settings.fontSize}px`,
            lineHeight: settings.lineHeight,
            letterSpacing: `${settings.letterSpacing || 0}px`,
            textAlign: settings.textAlign,
            ['--paragraph-spacing' as any]: `${settings.paragraphSpacing || 1.2}rem`,
          }}
          dangerouslySetInnerHTML={{ __html: processedHtml }}
        />
      </div>

      {/* Chapter Pagination Navigation */}
      <div
        className="mx-auto mt-16 pt-8 border-t border-current/10 flex items-center justify-between gap-4 select-none w-full"
        style={{ maxWidth: settings.maxWidth >= 1400 ? '100%' : `${settings.maxWidth}px` }}
      >
        <button
          disabled={!hasPrev}
          onClick={() => hasPrev && onChapterChange(currentChapterIndex - 1)}
          className={`flex items-center gap-2 px-4 py-2.5 rounded-xl border border-current/15 text-xs font-medium transition-all ${
            hasPrev
              ? 'hover:border-amber-500/50 hover:bg-amber-500/10 cursor-pointer'
              : 'opacity-30 cursor-not-allowed'
          }`}
        >
          <ChevronLeft className="w-4 h-4" />
          <div className="text-left">
            <div className="text-[10px] opacity-60">上一节</div>
            <div className="font-semibold truncate max-w-[120px] sm:max-w-[200px]">
              {hasPrev ? chapters[currentChapterIndex - 1].title : '已是第一节'}
            </div>
          </div>
        </button>

        <button
          disabled={!hasNext}
          onClick={() => hasNext && onChapterChange(currentChapterIndex + 1)}
          className={`flex items-center gap-2 px-4 py-2.5 rounded-xl border border-current/15 text-xs font-medium transition-all ${
            hasNext
              ? 'hover:border-amber-500/50 hover:bg-amber-500/10 cursor-pointer'
              : 'opacity-30 cursor-not-allowed'
          }`}
        >
          <div className="text-right">
            <div className="text-[10px] opacity-60">下一节</div>
            <div className="font-semibold truncate max-w-[120px] sm:max-w-[200px]">
              {hasNext ? chapters[currentChapterIndex + 1].title : '已至末尾'}
            </div>
          </div>
          <ChevronRight className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
};

export const EpubViewer = React.memo(EpubViewerComponent);
