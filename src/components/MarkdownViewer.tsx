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
  initialScrollPosition?: string;
}

// Safely inject highlights and search marks without corrupting diagrams, code blocks, math, or HTML attributes
function injectHighlightsSafely(
  html: string,
  highlights: Highlight[],
  activeSearchQuery?: string
): string {
  if (!html) return '';

  const hasHighlights = highlights && highlights.length > 0;
  const hasSearch = activeSearchQuery && activeSearchQuery.trim().length > 1;

  if (!hasHighlights && !hasSearch) {
    return html;
  }

  // 1. Protect all critical blocks: mermaid-card, code-block-wrapper, katex-display-wrapper, pre/code/svg
  const protectedBlocks: string[] = [];
  let protectedHtml = html.replace(
    /(<!--LUMI_(?:MERMAID|CODE|KATEX)_START-->[\s\S]*?<!--LUMI_(?:MERMAID|CODE|KATEX)_END-->|<div class="mermaid-card[\s\S]*?<\/div>\s*<\/div>|<div class="code-block-wrapper[\s\S]*?<\/pre>\s*<\/div>|<pre[\s\S]*?<\/pre>|<svg[\s\S]*?<\/svg>)/gi,
    match => {
      const token = `<!--__LUMI_PROT_${protectedBlocks.length}__-->`;
      protectedBlocks.push(match);
      return token;
    }
  );

  // 2. Inject user's saved highlights
  if (hasHighlights) {
    highlights.forEach(h => {
      if (!h.text || h.text.trim().length < 2) return;
      const escaped = h.text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const regex = new RegExp(`(?<!<[^>]*)${escaped}(?![^<]*>)`, 'gi');
      protectedHtml = protectedHtml.replace(
        regex,
        `<mark class="hl-${h.color} cursor-pointer transition-all" data-highlight-id="${h.id}" title="${h.note || '高亮标记'}">$&</mark>`
      );
    });
  }

  // 3. Inject search keyword highlight
  if (hasSearch) {
    const escapedQuery = activeSearchQuery!.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const searchRegex = new RegExp(`(?<!<[^>]*)${escapedQuery}(?![^<]*>)`, 'gi');
    protectedHtml = protectedHtml.replace(
      searchRegex,
      `<mark class="search-highlight bg-yellow-300 dark:bg-yellow-500/60 font-bold px-0.5 rounded-xs animate-pulse">$&</mark>`
    );
  }

  // 4. Restore protected blocks
  protectedBlocks.forEach((block, idx) => {
    const token = `<!--__LUMI_PROT_${idx}__-->`;
    protectedHtml = protectedHtml.replace(token, block);
  });

  return protectedHtml;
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

  // Process highlights safely
  const processedHtml = useMemo(() => {
    return injectHighlightsSafely(htmlContent, highlights, activeSearchQuery);
  }, [htmlContent, highlights, activeSearchQuery]);

  // Render Mermaid diagrams using direct SVG compilation
  useEffect(() => {
    if (!contentRef.current) return;

    let isMounted = true;

    const renderMermaidDiagrams = async () => {
      if (!contentRef.current || !isMounted) return;

      const isDark = settings.theme === 'dark' || settings.theme === 'forest' || settings.theme === 'amber';

      try {
        mermaid.initialize({
          startOnLoad: false,
          theme: isDark ? 'dark' : 'neutral',
          themeVariables: {
            fontFamily: 'Inter, system-ui, sans-serif',
            fontSize: '12px',
            darkMode: isDark,
            primaryColor: isDark ? '#27272a' : '#f4f4f5',
            primaryTextColor: isDark ? '#fafafa' : '#09090b',
            primaryBorderColor: isDark ? '#52525b' : '#d4d4d8',
            lineColor: isDark ? '#a1a1aa' : '#52525b',
            textColor: isDark ? '#fafafa' : '#09090b',
          },
          securityLevel: 'loose',
          suppressErrorRendering: true,
          logLevel: 'error',
          flowchart: { useMaxWidth: true, htmlLabels: true, curve: 'basis' },
          sequence: { useMaxWidth: true },
        });
      } catch (e) {
        console.warn('Mermaid initialize warning:', e);
      }

      const cards = contentRef.current.querySelectorAll<HTMLElement>('.mermaid-card');
      if (cards.length === 0) return;

      for (let i = 0; i < cards.length; i++) {
        const card = cards[i];
        const rawEncoded = card.getAttribute('data-mermaid-code');
        if (!rawEncoded) continue;

        try {
          const rawCode = decodeURIComponent(rawEncoded).trim();
          if (!rawCode) continue;

          const target = card.querySelector<HTMLElement>('.mermaid-svg-target') || card;
          const chartId = `lumi_chart_${Date.now()}_${i}_${Math.random().toString(36).slice(2, 7)}`;

          const { svg } = await mermaid.render(chartId, rawCode);

          if (isMounted) {
            target.innerHTML = svg;
            const svgEl = target.querySelector('svg');
            if (svgEl) {
              svgEl.style.maxWidth = '100%';
              svgEl.style.height = 'auto';
              svgEl.style.display = 'block';
              svgEl.style.margin = '0 auto';
            }
          }
        } catch (err) {
          console.warn('Mermaid render error for card', i, err);
          if (isMounted) {
            const target = card.querySelector<HTMLElement>('.mermaid-svg-target') || card;
            target.innerHTML = `
              <div class="p-3 border border-current/20 bg-current/3 text-xs font-mono text-center opacity-70 w-full">
                <span class="text-swiss-red font-bold block mb-1">图表语法解析异常</span>
                <span class="text-[10px] opacity-60">请检查 Mermaid 语法</span>
              </div>
            `;
          }
        }
      }

      // Cleanup any error divs Mermaid might have appended to body
      document.querySelectorAll('div[id^="dlumi_chart_"], div[id^="lumi_chart_"]').forEach(el => {
        if (el.parentElement === document.body) {
          el.remove();
        }
      });
    };

    const timer = setTimeout(renderMermaidDiagrams, 50);
    return () => {
      isMounted = false;
      clearTimeout(timer);
    };
  }, [processedHtml, settings.theme]);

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
        target.innerHTML = `<svg class="w-3 h-3 text-emerald-400" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 13l4 4L19 7" /></svg><span class="text-emerald-400 font-bold">COPIED</span>`;
        setTimeout(() => {
          target.innerHTML = originalHtml;
        }, 1800);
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
      className="flex-1 h-full overflow-y-auto px-4 sm:px-8 py-8 md:py-12 transition-colors duration-150"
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
