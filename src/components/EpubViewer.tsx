import React, { useEffect, useRef, useCallback, useMemo } from 'react';
import { EpubChapter, ReaderSettings, Highlight, TextSelectionData } from '../types/reader';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { getFontFamilyClass } from '../utils/typography';
import { resolvePath, getDir } from '../services/epubParser';

import { useReader } from '../hooks/useReader';
import { useUI } from '../hooks/useUI';
import { useAnnotations } from '../hooks/useAnnotations';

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
  initialLocation?: string;
}

/**
 * Decode common HTML entities for accurate text matching against rendered content
 */
function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&nbsp;/g, '\u00A0');
}

function buildEntityMap(raw: string): { decoded: string; map: { start: number; end: number }[] } {
  let decoded = '';
  const map: { start: number; end: number }[] = [];
  const entityRegex = /&(?:amp|lt|gt|quot|apos|nbsp|#\d+|#x[0-9a-fA-F]+);/gi;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = entityRegex.exec(raw)) !== null) {
    for (let i = lastIndex; i < match.index; i++) {
      map.push({ start: i, end: i + 1 });
      decoded += raw[i];
    }

    const ent = match[0].toLowerCase();
    let decodedChar = '';
    if (ent === '&amp;') decodedChar = '&';
    else if (ent === '&lt;') decodedChar = '<';
    else if (ent === '&gt;') decodedChar = '>';
    else if (ent === '&quot;') decodedChar = '"';
    else if (ent === '&#39;' || ent === '&apos;') decodedChar = "'";
    else if (ent === '&nbsp;') decodedChar = '\u00A0';
    else if (ent.startsWith('&#x')) {
      const code = parseInt(ent.slice(3, -1), 16);
      try {
        decodedChar = !isNaN(code) ? String.fromCodePoint(code) : match[0];
      } catch {
        decodedChar = match[0];
      }
    } else if (ent.startsWith('&#')) {
      const code = parseInt(ent.slice(2, -1), 10);
      try {
        decodedChar = !isNaN(code) ? String.fromCodePoint(code) : match[0];
      } catch {
        decodedChar = match[0];
      }
    } else {
      decodedChar = match[0];
    }

    for (let j = 0; j < decodedChar.length; j++) {
      map.push({ start: match.index, end: match.index + match[0].length });
      decoded += decodedChar[j];
    }

    lastIndex = match.index + match[0].length;
  }

  for (let i = lastIndex; i < raw.length; i++) {
    map.push({ start: i, end: i + 1 });
    decoded += raw[i];
  }

  return { decoded, map };
}

interface MarkRange {
  start: number;
  end: number;
  tagOpen: string;
  tagClose: string;
  priority: number;
}

interface TextSegInfo {
  segIndex: number;
  raw: string;
  decoded: string;
  map: { start: number; end: number }[];
  docStart: number;
  docEnd: number;
}

/**
 * Segment-based safe HTML highlight and search marker injection algorithm
 * Splits HTML into tags and text segments to strictly prevent tag/attribute corruption
 */
function injectEpubHighlightsSafely(
  html: string,
  chapterHighlights: Highlight[],
  activeSearchQuery?: string
): string {
  if (!html) return '';

  const hasHighlights = chapterHighlights && chapterHighlights.length > 0;
  const hasSearch = activeSearchQuery && activeSearchQuery.trim().length >= 1;

  if (!hasHighlights && !hasSearch) {
    return html;
  }

  // 1. Protect SVG, style, script, code and pre blocks
  const protectedBlocks: string[] = [];
  let protectedHtml = html.replace(
    /(<svg[\s\S]*?<\/svg>|<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>|<pre[\s\S]*?<\/pre>|<code[\s\S]*?<\/code>)/gi,
    match => {
      const token = `<!--__LUMI_EPUB_PROT_${protectedBlocks.length}__-->`;
      protectedBlocks.push(match);
      return token;
    }
  );

  // 2. Split HTML by tags: /(<[^>]+>)/g
  const segments = protectedHtml.split(/(<[^>]+>)/g);
  const textSegInfos: TextSegInfo[] = [];
  let fullDecodedDoc = '';

  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    if (!seg || seg.startsWith('<')) {
      continue;
    }
    const { decoded, map } = buildEntityMap(seg);
    const docStart = fullDecodedDoc.length;
    fullDecodedDoc += decoded;
    const docEnd = fullDecodedDoc.length;
    textSegInfos.push({
      segIndex: i,
      raw: seg,
      decoded,
      map,
      docStart,
      docEnd,
    });
  }

  if (textSegInfos.length === 0) {
    return html;
  }

  const validHighlights = (chapterHighlights || []).filter(h => h.text && h.text.trim().length >= 1);
  const cleanSearchQuery = (activeSearchQuery || '').trim();

  const segMarksMap = new Map<number, MarkRange[]>();
  const addMarkToSegments = (
    matchDocStart: number,
    matchDocEnd: number,
    tagOpen: string,
    tagClose: string,
    priority: number
  ) => {
    for (const segInfo of textSegInfos) {
      if (segInfo.docEnd <= matchDocStart || segInfo.docStart >= matchDocEnd) {
        continue;
      }
      const overlapDocStart = Math.max(matchDocStart, segInfo.docStart);
      const overlapDocEnd = Math.min(matchDocEnd, segInfo.docEnd);
      const localStart = overlapDocStart - segInfo.docStart;
      const localEnd = overlapDocEnd - segInfo.docStart;

      if (localStart < segInfo.map.length && localEnd - 1 < segInfo.map.length) {
        const origStart = segInfo.map[localStart].start;
        const origEnd = segInfo.map[localEnd - 1].end;

        if (!segMarksMap.has(segInfo.segIndex)) {
          segMarksMap.set(segInfo.segIndex, []);
        }
        segMarksMap.get(segInfo.segIndex)!.push({
          start: origStart,
          end: origEnd,
          tagOpen,
          tagClose,
          priority,
        });
      }
    }
  };

  // 3. Match user saved highlights across entire chapter stream
  const highlightOccurrenceTracker = new Map<string, number>();
  if (validHighlights.length > 0) {
    for (const h of validHighlights) {
      const decodedHlText = decodeHtmlEntities(h.text);
      if (!decodedHlText) continue;
      const escaped = decodedHlText.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const regex = new RegExp(escaped, 'gi');
      let m: RegExpExecArray | null;

      while ((m = regex.exec(fullDecodedDoc)) !== null) {
        const matchDocStart = m.index;
        const matchDocEnd = matchDocStart + m[0].length;
        const currentOccur = highlightOccurrenceTracker.get(h.id) || 0;
        highlightOccurrenceTracker.set(h.id, currentOccur + 1);

        const shouldInject = h.occurrenceIndex !== undefined ? currentOccur === h.occurrenceIndex : true;

        if (shouldInject) {
          const safeNote = (h.note || '高亮标记').replace(/"/g, '&quot;');
          addMarkToSegments(
            matchDocStart,
            matchDocEnd,
            `<mark class="hl-${h.color} cursor-pointer transition-all" data-highlight-id="${h.id}" title="${safeNote}">`,
            '</mark>',
            1
          );
        }
        if (m[0].length === 0) break;
      }
    }
  }

  // 4. Match search keyword highlight with data-search-index
  let searchIndex = 0;
  if (cleanSearchQuery.length >= 1) {
    const decodedSearch = decodeHtmlEntities(cleanSearchQuery);
    if (decodedSearch) {
      const escapedQuery = decodedSearch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const searchRegex = new RegExp(escapedQuery, 'gi');
      let m: RegExpExecArray | null;

      while ((m = searchRegex.exec(fullDecodedDoc)) !== null) {
        const matchDocStart = m.index;
        const matchDocEnd = matchDocStart + m[0].length;
        const idx = searchIndex++;

        addMarkToSegments(
          matchDocStart,
          matchDocEnd,
          `<mark class="search-highlight bg-amber-300 dark:bg-amber-500/60 font-bold px-0.5 rounded animate-pulse" data-search-index="${idx}">`,
          '</mark>',
          2
        );

        if (m[0].length === 0) break;
      }
    }
  }

  // 5. Reconstruct segments with marks
  for (const segInfo of textSegInfos) {
    const marks = segMarksMap.get(segInfo.segIndex);
    if (!marks || marks.length === 0) continue;

    // Sort marks: earlier start first; if tie, higher priority or longer range
    marks.sort((a, b) => a.start - b.start || b.priority - a.priority || b.end - a.end);

    const nonOverlapping: MarkRange[] = [];
    let lastEnd = 0;
    for (const mark of marks) {
      if (mark.start >= lastEnd && mark.end <= segInfo.raw.length) {
        nonOverlapping.push(mark);
        lastEnd = mark.end;
      }
    }

    let rebuilt = '';
    let cursor = 0;
    for (const mark of nonOverlapping) {
      rebuilt += segInfo.raw.slice(cursor, mark.start);
      rebuilt += mark.tagOpen + segInfo.raw.slice(mark.start, mark.end) + mark.tagClose;
      cursor = mark.end;
    }
    rebuilt += segInfo.raw.slice(cursor);

    segments[segInfo.segIndex] = rebuilt;
  }

  let resultHtml = segments.join('');

  // 6. Restore protected blocks
  protectedBlocks.forEach((block, idx) => {
    const token = `<!--__LUMI_EPUB_PROT_${idx}__-->`;
    resultHtml = resultHtml.replace(token, () => block);
  });

  return resultHtml;
}

export const EpubViewer: React.FC<EpubViewerProps> = (props) => {
  const {
    epubParseResult,
    currentChapterIndex: readerChapterIndex,
    setCurrentChapterIndex,
    setActiveTocId,
    setReadingProgress,
    persistProgress,
  } = useReader();
  const ui = useUI();
  const annotations = useAnnotations();

  const chapters = props.chapters || epubParseResult?.chapters || [];
  const currentChapterIndex = props.currentChapterIndex !== undefined ? props.currentChapterIndex : readerChapterIndex;
  const onChapterChange = props.onChapterChange || setCurrentChapterIndex;
  const settings = props.settings || ui.settings;
  const onScrollProgress = props.onScrollProgress || setReadingProgress;
  const onActiveTocChange = props.onActiveTocChange || setActiveTocId;
  const onTextSelected = props.onTextSelected || ui.setTextSelection;
  const highlights = props.highlights !== undefined ? props.highlights : annotations.highlights;
  const activeSearchQuery = props.activeSearchQuery !== undefined ? props.activeSearchQuery : annotations.searchQuery;
  const initialLocation = props.initialLocation;
  const containerRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const isInitialScrollApplied = useRef(false);
  const prevChapterIndexRef = useRef(currentChapterIndex);

  const currentChapter = chapters[currentChapterIndex] || chapters[0];

  // Inject Highlights & Search Highlights into HTML safely
  const processedHtml = useMemo(() => {
    if (!currentChapter) return '';

    const chapterHighlights = highlights.filter(
      h => !h.chapterHref || h.chapterHref === currentChapter.href || currentChapter.href.endsWith(h.chapterHref)
    );

    return injectEpubHighlightsSafely(currentChapter.htmlContent, chapterHighlights, activeSearchQuery);
  }, [currentChapter, highlights, activeSearchQuery]);

  // Notify active TOC item when chapter changes
  useEffect(() => {
    if (currentChapter) {
      onActiveTocChange(currentChapter.href);
    }
  }, [currentChapter, onActiveTocChange]);

  // Handle scroll progress within current chapter and across the whole book
  const handleScroll = useCallback(() => {
    if (!containerRef.current || chapters.length === 0) return;

    const container = containerRef.current;
    const { scrollTop, scrollHeight, clientHeight } = container;
    const maxScroll = scrollHeight - clientHeight;
    const chapterScrollRatio = maxScroll > 0 ? scrollTop / maxScroll : 0;

    const totalProgress = ((currentChapterIndex + chapterScrollRatio) / chapters.length) * 100;
    const clampedProgress = Math.min(100, Math.max(0, totalProgress));
    onScrollProgress(clampedProgress);
    persistProgress(clampedProgress, (chapterScrollRatio * 100).toFixed(2), currentChapterIndex);
  }, [currentChapterIndex, chapters.length, onScrollProgress, persistProgress]);

  // Restore initial scroll position if specified
  useEffect(() => {
    if (initialLocation && !isInitialScrollApplied.current && containerRef.current) {
      const percent = parseFloat(initialLocation);
      if (!isNaN(percent)) {
        setTimeout(() => {
          if (containerRef.current) {
            const { scrollHeight, clientHeight } = containerRef.current;
            containerRef.current.scrollTop = ((scrollHeight - clientHeight) * percent) / 100;
            isInitialScrollApplied.current = true;
          }
        }, 120);
      }
    }
  }, [initialLocation, currentChapterIndex]);

  // Scroll to top and persist chapter position when chapter changes (after initial restore)
  useEffect(() => {
    if (prevChapterIndexRef.current !== currentChapterIndex) {
      prevChapterIndexRef.current = currentChapterIndex;
      if (containerRef.current && isInitialScrollApplied.current) {
        containerRef.current.scrollTop = 0;
        if (chapters.length > 0) {
          const totalProgress = (currentChapterIndex / chapters.length) * 100;
          persistProgress(totalProgress, '0', currentChapterIndex);
        }
      }
    }
  }, [currentChapterIndex, chapters.length, persistProgress]);

  // Intercept internal links in EPUB content and navigate safely
  useEffect(() => {
    if (!contentRef.current) return;

    const handleLinkClick = (e: MouseEvent) => {
      const anchor = (e.target as HTMLElement).closest('a');
      if (!anchor) return;

      const rawHref = anchor.getAttribute('href');
      if (!rawHref) return;

      // External links: open in system browser
      if (rawHref.startsWith('http://') || rawHref.startsWith('https://')) {
        e.preventDefault();
        e.stopPropagation();
        const w = window as any;
        if (w.electronAPI?.openExternal) {
          w.electronAPI.openExternal(rawHref);
        } else {
          window.open(rawHref, '_blank', 'noopener');
        }
        return;
      }

      e.preventDefault();
      const [path, hash] = rawHref.split('#');

      if (path) {
        // Resolve relative paths (../, ./, etc.) against the current chapter directory
        const resolvedPath = resolvePath(getDir(currentChapter.href), path);
        const targetChapterIdx = chapters.findIndex(
          c => c.href === resolvedPath || c.href.endsWith(path) || c.href.includes(path) || path.endsWith(c.id)
        );
        if (targetChapterIdx !== -1) {
          onChapterChange(targetChapterIdx);
        }
      }

      if (hash) {
        setTimeout(() => {
          try {
            // 1. Try getElementById first (safest and immune to selector syntax restrictions)
            let targetEl: HTMLElement | null = document.getElementById(hash);

            // 2. If not found, use CSS.escape to prevent DOMException with numbers or special chars
            if (!targetEl && contentRef.current) {
              try {
                targetEl =
                  contentRef.current.querySelector(`#${CSS.escape(hash)}`) ||
                  contentRef.current.querySelector(`[id="${CSS.escape(hash)}"]`) ||
                  contentRef.current.querySelector(`[name="${CSS.escape(hash)}"]`);
              } catch {
                // Fallback ignore
              }
            }

            if (targetEl && containerRef.current) {
              targetEl.scrollIntoView({ behavior: 'smooth' });
            }
          } catch (err) {
            console.warn('EPUB anchor jump failed:', err);
          }
        }, 150);
      }
    };

    const el = contentRef.current;
    el.addEventListener('click', handleLinkClick);
    return () => el.removeEventListener('click', handleLinkClick);
  }, [chapters, currentChapter, onChapterChange]);

  // Listen to Text Selection for Highlights with strict container boundary check
  useEffect(() => {
    const handleMouseUp = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      if (target.closest('.selection-toolbar') || target.closest('button')) {
        return;
      }

      const selection = window.getSelection();
      if (!selection || selection.isCollapsed) return;

      // Container boundary check: must be inside contentRef.current
      if (!contentRef.current || !selection.anchorNode || !contentRef.current.contains(selection.anchorNode)) {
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
        const preText = preRange.toString();
        startOffset = preText.length;
        endOffset = startOffset + selectedText.length;

        let count = 0;
        let pos = 0;
        while ((pos = preText.indexOf(selectedText, pos)) !== -1) {
          count++;
          pos += selectedText.length;
        }
        occurrenceIndex = count;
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
            <div className="text-[10px] opacity-60">上一节 (K / ↑)</div>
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
            <div className="text-[10px] opacity-60">下一节 (J / ↓)</div>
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
