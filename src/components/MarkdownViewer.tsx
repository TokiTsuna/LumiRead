import React, { useEffect, useRef, useCallback, useMemo } from 'react';
import mermaid from 'mermaid';
import { ReaderSettings, Highlight, TextSelectionData } from '../types/reader';
import { getFontFamilyClass } from '../utils/typography';

interface MarkdownViewerProps {
  htmlContent: string;
  settings: ReaderSettings;
  onActiveHeadingChange: (headingId: string) => void;
  onScrollProgress: (progress: number) => void;
  onTextSelected: (selection: TextSelectionData) => void;
  highlights: Highlight[];
  activeSearchQuery?: string;
  activeSearchIndex?: number;
  initialScrollPosition?: string;
}

export const MarkdownViewer: React.FC<MarkdownViewerProps> = ({
  htmlContent,
  settings,
  onActiveHeadingChange,
  onScrollProgress,
  onTextSelected,
  highlights,
  activeSearchQuery,
  initialScrollPosition,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const isInitialScrollApplied = useRef(false);

  // Inject Highlights & Search Highlights into HTML
  const processedHtml = useMemo(() => {
    let result = htmlContent;

    // 1. Inject saved highlights
    if (highlights && highlights.length > 0) {
      highlights.forEach(h => {
        if (!h.text || h.text.length < 2) return;
        // Escape regex characters
        const escaped = h.text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        // Match occurrences inside text nodes (simplistic safe replace)
        const regex = new RegExp(`(?<!<[^>]*)${escaped}(?![^<]*>)`, 'gi');
        result = result.replace(
          regex,
          `<mark class="hl-${h.color} cursor-pointer transition-all" data-highlight-id="${h.id}" title="${h.note || '高亮标记'}">$&</mark>`
        );
      });
    }

    // 2. Inject search highlight if active
    if (activeSearchQuery && activeSearchQuery.trim().length > 1) {
      const escapedQuery = activeSearchQuery.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const searchRegex = new RegExp(`(?<!<[^>]*)${escapedQuery}(?![^<]*>)`, 'gi');
      result = result.replace(
        searchRegex,
        `<mark class="search-highlight bg-amber-300 dark:bg-amber-500/60 font-bold px-0.5 rounded animate-pulse">$&</mark>`
      );
    }

    return result;
  }, [htmlContent, highlights, activeSearchQuery]);

  // Initialize Mermaid
  useEffect(() => {
    try {
      mermaid.initialize({
        startOnLoad: false,
        theme: settings.theme === 'dark' || settings.theme === 'forest' || settings.theme === 'amber' ? 'dark' : 'default',
        securityLevel: 'loose',
        fontFamily: 'inherit',
      });
    } catch {
      // ignore
    }
  }, [settings.theme]);

  // Render Mermaid diagrams after HTML injection
  useEffect(() => {
    if (!contentRef.current || !settings.enableMermaid) return;

    let isMounted = true;

    const renderMermaid = async () => {
      const diagramEls = contentRef.current?.querySelectorAll<HTMLElement>('.mermaid');
      if (!diagramEls || diagramEls.length === 0) return;

      for (let i = 0; i < diagramEls.length; i++) {
        const el = diagramEls[i];
        if (el.getAttribute('data-processed') === 'true') continue;

        try {
          const parent = el.closest('.mermaid-diagram');
          const rawCode = parent?.getAttribute('data-mermaid')
            ? decodeURIComponent(parent.getAttribute('data-mermaid') || '')
            : el.textContent || '';

          const trimmed = rawCode.trim();
          if (!trimmed) continue;

          const id = `mermaid_svg_${Date.now()}_${i}_${Math.random().toString(36).slice(2, 7)}`;
          const { svg } = await mermaid.render(id, trimmed);
          if (isMounted) {
            el.innerHTML = svg;
            el.setAttribute('data-processed', 'true');
          }
        } catch (err) {
          console.warn('Mermaid render warning:', err);
          if (isMounted) {
            el.setAttribute('data-processed', 'error');
            // Clean up any mermaid error UI injected by mermaid library into the element
            el.classList.add('mermaid-error-fallback');
          }
        }
      }
    };

    const timer = setTimeout(renderMermaid, 50);
    return () => {
      isMounted = false;
      clearTimeout(timer);
    };
  }, [processedHtml, settings.enableMermaid]);

  // Bind copy-code buttons
  useEffect(() => {
    if (!contentRef.current) return;

    const handleCopyClick = async (e: MouseEvent) => {
      const target = (e.target as HTMLElement).closest('.copy-code-btn') as HTMLButtonElement | null;
      if (!target) return;

      const code = decodeURIComponent(target.getAttribute('data-code') || '');
      if (!code) return;

      try {
        await navigator.clipboard.writeText(code);
        const originalHtml = target.innerHTML;
        target.innerHTML = `<svg class="w-3.5 h-3.5 text-emerald-400" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 13l4 4L19 7" /></svg><span class="text-emerald-400 font-bold">已复制!</span>`;
        setTimeout(() => {
          target.innerHTML = originalHtml;
        }, 2000);
      } catch {
        // Fallback
      }
    };

    const contentEl = contentRef.current;
    contentEl.addEventListener('click', handleCopyClick);
    return () => contentEl.removeEventListener('click', handleCopyClick);
  }, [processedHtml]);

  // ScrollSpy & Progress Tracker
  const handleScroll = useCallback(() => {
    if (!containerRef.current || !contentRef.current) return;

    const container = containerRef.current;
    const { scrollTop, scrollHeight, clientHeight } = container;

    // 1. Calculate reading progress percentage
    const maxScroll = scrollHeight - clientHeight;
    const progress = maxScroll > 0 ? (scrollTop / maxScroll) * 100 : 0;
    onScrollProgress(progress);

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
  }, [onActiveHeadingChange, onScrollProgress]);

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

  // Listen to Text Selection for Highlights
  useEffect(() => {
    const handleMouseUp = () => {
      const selection = window.getSelection();
      if (!selection || selection.isCollapsed) return;

      const selectedText = selection.toString().trim();
      if (!selectedText || selectedText.length < 2) return;

      const range = selection.getRangeAt(0);
      const rect = range.getBoundingClientRect();

      let targetId: string | undefined;
      let node: Node | null = range.startContainer;
      while (node && node !== contentRef.current) {
        if (node instanceof HTMLElement && node.id) {
          targetId = node.id;
          break;
        }
        node = node.parentNode;
      }

      onTextSelected({
        text: selectedText,
        rect,
        targetId,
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
      className="flex-1 h-full overflow-y-auto px-4 sm:px-8 py-8 md:py-12 transition-colors duration-200"
    >
      <article
        ref={contentRef}
        className={`reader-content mx-auto ${getFontFamilyClass(settings.fontFamily)}`}
        style={{
          maxWidth: settings.maxWidth >= 1400 ? '100%' : `${settings.maxWidth}px`,
          fontSize: `${settings.fontSize}px`,
          lineHeight: settings.lineHeight,
          letterSpacing: `${settings.letterSpacing || 0}px`,
          textAlign: settings.textAlign,
        }}
        dangerouslySetInnerHTML={{ __html: processedHtml }}
      />
    </div>
  );
};
