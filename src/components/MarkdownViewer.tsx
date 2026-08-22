import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { ReaderSettings, Highlight, TextSelectionData } from '../types/reader';
import { getFontFamilyClass } from '../utils/typography';
import { getCachedMermaidSvg, renderMermaidSvgSafe } from '../services/mermaidService';
import { MermaidModal } from './MermaidModal';

import { useReader } from '../hooks/useReader';
import { useUI } from '../hooks/useUI';
import { useAnnotations } from '../hooks/useAnnotations';

interface MarkdownViewerProps {
  htmlContent?: string;
  settings?: ReaderSettings;
  onActiveHeadingChange?: (headingId: string) => void;
  onScrollProgress?: (progress: number) => void;
  onTextSelected?: (selection: TextSelectionData) => void;
  highlights?: Highlight[];
  activeSearchQuery?: string;
  initialScrollPosition?: string;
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
 * Global document stream highlight & search marker injection algorithm
 * Supports single-node and cross-tag (<strong>, <em>, etc.) highlights safely
 */
function injectHighlightsSafely(
  html: string,
  highlights: Highlight[],
  activeSearchQuery?: string
): string {
  if (!html) return '';

  const hasHighlights = highlights && highlights.length > 0;
  const hasSearch = activeSearchQuery && activeSearchQuery.trim().length >= 1;

  if (!hasHighlights && !hasSearch) {
    return html;
  }

  // 1. Protect special verbatim blocks that should not be touched at all
  const protectedBlocks: string[] = [];
  let protectedHtml = html.replace(
    /(<!--LUMI_(?:MERMAID|CODE|KATEX)_START-->[\s\S]*?<!--LUMI_(?:MERMAID|CODE|KATEX)_END-->|<div class="lumi-mermaid-container[\s\S]*?<\/div>\s*<\/div>|<div class="code-block-wrapper[\s\S]*?<\/pre>\s*<\/div>|<pre[\s\S]*?<\/pre>|<svg[\s\S]*?<\/svg>|<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>)/gi,
    match => {
      const token = `<!--__LUMI_PROT_${protectedBlocks.length}__-->`;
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

  const validHighlights = (highlights || []).filter(h => h.text && h.text.trim().length >= 1);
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

  // 3. Match User Saved Highlights across entire document stream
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

  // 4. Match Search Query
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
          `<mark class="search-highlight bg-yellow-300 dark:bg-yellow-500/60 font-bold px-0.5 rounded-xs animate-pulse" data-search-index="${idx}">`,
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
    const token = `<!--__LUMI_PROT_${idx}__-->`;
    resultHtml = resultHtml.replace(token, () => block);
  });

  return resultHtml;
}

/**
 * Escape HTML special characters to prevent XSS in inserted innerHTML templates
 */
function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export const MarkdownViewer: React.FC<MarkdownViewerProps> = (props) => {
  const { mdParseResult, setActiveTocId, setReadingProgress, persistProgress } = useReader();
  const ui = useUI();
  const annotations = useAnnotations();

  const htmlContent = props.htmlContent !== undefined ? props.htmlContent : (mdParseResult?.html || '');
  const settings = props.settings || ui.settings;
  const onActiveHeadingChange = props.onActiveHeadingChange || setActiveTocId;
  const onScrollProgress = props.onScrollProgress || setReadingProgress;
  const onTextSelected = props.onTextSelected || ui.setTextSelection;
  const highlights = props.highlights !== undefined ? props.highlights : annotations.highlights;
  const activeSearchQuery = props.activeSearchQuery !== undefined ? props.activeSearchQuery : annotations.searchQuery;
  const initialScrollPosition = props.initialScrollPosition;
  const containerRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const isInitialScrollApplied = useRef(false);

  // State for Fullscreen Zoom Modal
  const [modalDiagram, setModalDiagram] = useState<{
    isOpen: boolean;
    svgHtml: string;
    code: string;
  } | null>(null);

  // Process highlights safely
  const processedHtml = useMemo(() => {
    return injectHighlightsSafely(htmlContent, highlights, activeSearchQuery);
  }, [htmlContent, highlights, activeSearchQuery]);

  /**
   * Native DOM Hydration Pipeline for Mermaid Diagrams
   */
  const hydrateMermaidContainers = useCallback(async () => {
    if (!contentRef.current) return;

    const containers = contentRef.current.querySelectorAll<HTMLElement>('.lumi-mermaid-container');
    if (containers.length === 0) return;

    // Check if Mermaid rendering is disabled in settings
    if (!settings.enableMermaid) {
      for (const container of Array.from(containers)) {
        const rawEncoded = container.getAttribute('data-mermaid-code');
        if (!rawEncoded) continue;
        const bodyEl = container.querySelector<HTMLElement>('.lumi-mermaid-body');
        if (!bodyEl) continue;

        let rawCode = '';
        try {
          rawCode = decodeURIComponent(rawEncoded);
        } catch {
          rawCode = rawEncoded;
        }

        bodyEl.innerHTML = `
          <div class="w-full p-3 bg-black/20 border border-current/10 font-mono text-xs rounded-md text-left opacity-80">
            <div class="text-[10px] opacity-60 mb-1">// Mermaid 图表已禁用（可在设置中开启）</div>
            <pre class="overflow-x-auto text-[11px] p-2 bg-black/30 rounded border border-current/5 text-neutral-300 font-mono">${escapeHtml(rawCode)}</pre>
          </div>
        `;
        container.setAttribute('data-mermaid-rendered', 'disabled');
      }
      return;
    }

    for (const container of Array.from(containers)) {
      const rawEncoded = container.getAttribute('data-mermaid-code');
      if (!rawEncoded) continue;

      const bodyEl = container.querySelector<HTMLElement>('.lumi-mermaid-body');
      if (!bodyEl) continue;

      let rawCode = '';
      try {
        rawCode = decodeURIComponent(rawEncoded);
      } catch {
        rawCode = rawEncoded;
      }

      // Check current render state
      const currentThemeState = container.getAttribute('data-mermaid-rendered');
      const hasSvg = !!bodyEl.querySelector('svg');

      // 1. Instant Cache Check (0ms restore)
      const cachedSvg = getCachedMermaidSvg(rawCode, settings.theme);
      if (cachedSvg) {
        if (currentThemeState !== settings.theme || !hasSvg) {
          bodyEl.innerHTML = `<div class="mermaid-svg-container w-full overflow-x-auto flex justify-center py-2">${cachedSvg}</div>`;
          container.setAttribute('data-mermaid-rendered', settings.theme);
        }
        continue;
      }

      // 2. Asynchronous Render through Sequential Mutex Queue
      if (currentThemeState !== 'loading' && (currentThemeState !== settings.theme || !hasSvg)) {
        container.setAttribute('data-mermaid-rendered', 'loading');
        bodyEl.innerHTML = `
          <div class="lumi-mermaid-loading flex items-center gap-2 opacity-60 font-mono text-xs py-4">
            <span class="inline-block w-2 h-2 bg-swiss-red rounded-full animate-ping"></span>
            <span>RENDERING DIAGRAM...</span>
          </div>
        `;

        renderMermaidSvgSafe(rawCode, settings.theme).then(result => {
          if (!container.isConnected) return;

          if (result.success && result.svg) {
            bodyEl.innerHTML = `<div class="mermaid-svg-container w-full overflow-x-auto flex justify-center py-2">${result.svg}</div>`;
            container.setAttribute('data-mermaid-rendered', settings.theme);
          } else {
            // 3. Graceful Error Fallback with XSS escaping
            const errorMsg = result.error || '图表语法解析异常';
            bodyEl.innerHTML = `
              <div class="w-full p-4 border border-red-500/30 bg-red-500/5 rounded-md flex flex-col items-center justify-center text-center font-sans space-y-2">
                <div class="flex items-center gap-1.5 text-red-500 font-bold text-xs">
                  <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" /></svg>
                  <span>图表渲染异常</span>
                </div>
                <p class="text-[11px] text-red-500/80 font-mono break-all max-w-xl">${escapeHtml(errorMsg)}</p>
                <details class="w-full text-left text-xs opacity-75 mt-2">
                  <summary class="cursor-pointer font-mono text-[10px] text-neutral-400 hover:text-neutral-200 uppercase select-none">// 查看图表源码</summary>
                  <pre class="mt-2 p-3 bg-black/40 border border-current/10 font-mono text-[10px] overflow-x-auto leading-relaxed text-neutral-300">${escapeHtml(result.code)}</pre>
                </details>
              </div>
            `;
            container.setAttribute('data-mermaid-rendered', 'error');
          }
        });
      }
    }
  }, [settings.theme, settings.enableMermaid]);

  // Initial and reactive hydration + MutationObserver guardian
  useEffect(() => {
    hydrateMermaidContainers();

    if (!contentRef.current) return;

    const observer = new MutationObserver(() => {
      hydrateMermaidContainers();
    });

    observer.observe(contentRef.current, {
      childList: true,
      subtree: true,
    });

    return () => observer.disconnect();
  }, [processedHtml, settings.theme, hydrateMermaidContainers]);

  // Handle Toolbar Click Events (Copy Code & Zoom Modal)
  useEffect(() => {
    if (!contentRef.current) return;

    const handleClick = async (e: MouseEvent) => {
      const target = e.target as HTMLElement;

      // 1. Copy Code button in standard code blocks
      const copyCodeBtn = target.closest('.copy-code-btn') as HTMLButtonElement | null;
      if (copyCodeBtn) {
        const code = decodeURIComponent(copyCodeBtn.getAttribute('data-code') || '');
        if (code) {
          try {
            await navigator.clipboard.writeText(code);
            const originalHtml = copyCodeBtn.innerHTML;
            copyCodeBtn.innerHTML = `<svg class="w-3 h-3 text-emerald-400" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 13l4 4L19 7" /></svg><span class="text-emerald-400 font-bold">COPIED</span>`;
            setTimeout(() => {
              copyCodeBtn.innerHTML = originalHtml;
            }, 1800);
          } catch {
            // Ignore
          }
        }
        return;
      }

      // 2. Copy Code button in Mermaid header
      const mermaidCopyBtn = target.closest('.lumi-mermaid-copy-btn') as HTMLButtonElement | null;
      if (mermaidCopyBtn) {
        const code = decodeURIComponent(mermaidCopyBtn.getAttribute('data-code') || '');
        if (code) {
          try {
            await navigator.clipboard.writeText(code);
            const originalHtml = mermaidCopyBtn.innerHTML;
            mermaidCopyBtn.innerHTML = `<svg class="w-3 h-3 text-emerald-400" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 13l4 4L19 7" /></svg><span class="text-emerald-400 font-bold">COPIED</span>`;
            setTimeout(() => {
              mermaidCopyBtn.innerHTML = originalHtml;
            }, 1800);
          } catch {
            // Ignore
          }
        }
        return;
      }

      // 3. Zoom / Fullscreen button in Mermaid header
      const mermaidZoomBtn = target.closest('.lumi-mermaid-zoom-btn') as HTMLButtonElement | null;
      if (mermaidZoomBtn) {
        const container = mermaidZoomBtn.closest('.lumi-mermaid-container');
        if (container) {
          const bodyEl = container.querySelector('.lumi-mermaid-body');
          const rawEncoded = container.getAttribute('data-mermaid-code') || '';
          let code = '';
          try {
            code = decodeURIComponent(rawEncoded);
          } catch {
            code = rawEncoded;
          }

          const svgEl = bodyEl?.querySelector('svg');
          if (svgEl) {
            setModalDiagram({
              isOpen: true,
              svgHtml: svgEl.outerHTML,
              code,
            });
          } else {
            renderMermaidSvgSafe(code, settings.theme).then(res => {
              if (res.success && res.svg) {
                setModalDiagram({
                  isOpen: true,
                  svgHtml: res.svg,
                  code,
                });
              }
            });
          }
        }
        return;
      }
    };

    const contentEl = contentRef.current;
    contentEl.addEventListener('click', handleClick);
    return () => contentEl.removeEventListener('click', handleClick);
  }, [settings.theme]);

  // Intercept links: external to browser, in-page hash to smooth scroll, block arbitrary local navigation
  useEffect(() => {
    if (!contentRef.current) return;

    const handleLinkClick = (e: MouseEvent) => {
      const anchor = (e.target as HTMLElement).closest('a');
      if (!anchor) return;

      const href = anchor.getAttribute('href');
      if (!href) return;

      if (href.startsWith('http://') || href.startsWith('https://')) {
        e.preventDefault();
        e.stopPropagation();
        const w = window as any;
        if (w.electronAPI?.openExternal) {
          w.electronAPI.openExternal(href);
        } else {
          window.open(href, '_blank', 'noopener');
        }
        return;
      }

      if (href.startsWith('#')) {
        e.preventDefault();
        e.stopPropagation();
        const targetId = href.slice(1);
        const targetEl = document.getElementById(targetId);
        if (targetEl) {
          targetEl.scrollIntoView({ behavior: 'smooth' });
        }
        return;
      }

      // Block relative and file:// links to prevent in-app navigation away
      e.preventDefault();
      e.stopPropagation();
    };

    const el = contentRef.current;
    el.addEventListener('click', handleLinkClick);
    return () => el.removeEventListener('click', handleLinkClick);
  }, []);

  // ScrollSpy & Progress Tracker
  const handleScroll = useCallback(() => {
    if (!containerRef.current || !contentRef.current) return;

    const container = containerRef.current;
    const { scrollTop, scrollHeight, clientHeight } = container;

    // 1. Calculate reading progress percentage
    const maxScroll = scrollHeight - clientHeight;
    const progress = maxScroll > 0 ? (scrollTop / maxScroll) * 100 : 0;
    onScrollProgress(progress);
    persistProgress(progress, progress.toFixed(2));

    // 2. ScrollSpy for Active Heading
    const headings = contentRef.current.querySelectorAll<HTMLElement>('.reader-heading');
    if (headings.length === 0) return;

    let currentHeadingId = headings[0].id;
    const containerTop = container.getBoundingClientRect().top;

    for (let i = 0; i < headings.length; i++) {
      const heading = headings[i];
      const rect = heading.getBoundingClientRect();
      if (rect.top - containerTop <= 120) {
        currentHeadingId = heading.id;
      } else {
        break;
      }
    }

    if (currentHeadingId) {
      onActiveHeadingChange(currentHeadingId);
    }
  }, [onActiveHeadingChange, onScrollProgress, persistProgress]);

  // Restore initial scroll position
  useEffect(() => {
    if (initialScrollPosition && !isInitialScrollApplied.current && containerRef.current) {
      const percent = parseFloat(initialScrollPosition);
      if (!isNaN(percent)) {
        setTimeout(() => {
          if (containerRef.current) {
            const { scrollHeight, clientHeight } = containerRef.current;
            containerRef.current.scrollTop = ((scrollHeight - clientHeight) * percent) / 100;
            isInitialScrollApplied.current = true;
          }
        }, 100);
      }
    }
  }, [initialScrollPosition, processedHtml]);

  // Listen to Text Selection for Highlights with strict container boundary checking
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

      let targetId: string | undefined;
      let node: Node | null = range.startContainer;
      while (node && node !== contentRef.current) {
        if (node instanceof HTMLElement && node.id) {
          targetId = node.id;
          break;
        }
        node = node.parentNode;
      }

      // Compute exact occurrence index and character range offsets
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
        console.warn('Failed to calculate selection occurrence index:', err);
      }

      onTextSelected({
        text: selectedText,
        rect,
        targetId,
        occurrenceIndex,
        range: {
          startOffset,
          endOffset,
          occurrenceIndex,
          containerId: targetId,
        },
      });
    };

    document.addEventListener('mouseup', handleMouseUp);
    return () => document.removeEventListener('mouseup', handleMouseUp);
  }, [onTextSelected]);

  return (
    <div
      id="reader-scroll-container"
      ref={containerRef}
      onScroll={handleScroll}
      className="flex-1 h-full overflow-y-auto px-4 sm:px-8 py-8 md:py-12 transition-colors duration-150"
    >
      <article
        ref={contentRef}
        className={`reader-content select-text mx-auto ${getFontFamilyClass(settings.fontFamily)}`}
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

      {/* Fullscreen Interactive Mermaid Modal */}
      {modalDiagram && (
        <MermaidModal
          isOpen={modalDiagram.isOpen}
          onClose={() => setModalDiagram(null)}
          svgHtml={modalDiagram.svgHtml}
          code={modalDiagram.code}
        />
      )}
    </div>
  );
};
