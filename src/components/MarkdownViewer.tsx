import React, { useEffect, useRef, useCallback } from 'react';
import mermaid from 'mermaid';
import { ReaderSettings, Highlight } from '../types/reader';

interface MarkdownViewerProps {
  htmlContent: string;
  settings: ReaderSettings;
  onActiveHeadingChange: (headingId: string) => void;
  onScrollProgress: (progress: number) => void;
  onTextSelected: (selection: { text: string; rect: DOMRect; targetId?: string }) => void;
  highlights: Highlight[];
  initialScrollPosition?: string;
}

export const MarkdownViewer: React.FC<MarkdownViewerProps> = ({
  htmlContent,
  settings,
  onActiveHeadingChange,
  onScrollProgress,
  onTextSelected,
  initialScrollPosition,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const isInitialScrollApplied = useRef(false);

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

    const renderMermaid = async () => {
      const diagramEls = contentRef.current?.querySelectorAll<HTMLElement>('.mermaid');
      if (!diagramEls || diagramEls.length === 0) return;

      diagramEls.forEach(async (el, index) => {
        // Only render if not already processed
        if (el.getAttribute('data-processed')) return;
        try {
          const rawCode = decodeURIComponent(el.parentElement?.getAttribute('data-mermaid') || el.textContent || '');
          const id = `mermaid-svg-${Date.now()}-${index}`;
          const { svg } = await mermaid.render(id, rawCode);
          el.innerHTML = svg;
          el.setAttribute('data-processed', 'true');
        } catch {
          // Keep raw text on syntax error
          el.setAttribute('data-processed', 'error');
        }
      });
    };

    const timer = setTimeout(renderMermaid, 50);
    return () => clearTimeout(timer);
  }, [htmlContent, settings.enableMermaid]);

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
  }, [htmlContent]);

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
      // If heading is near or above top threshold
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
  }, [initialScrollPosition, htmlContent]);

  // Listen to Text Selection for Highlights
  useEffect(() => {
    const handleMouseUp = () => {
      const selection = window.getSelection();
      if (!selection || selection.isCollapsed) return;

      const selectedText = selection.toString().trim();
      if (!selectedText || selectedText.length < 2) return;

      const range = selection.getRangeAt(0);
      const rect = range.getBoundingClientRect();

      // Find nearest heading / container ID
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

  // Map font family to class
  const getFontFamilyClass = () => {
    switch (settings.fontFamily) {
      case 'serif':
        return 'font-serif';
      case 'mono':
        return 'font-mono';
      case 'kaiti':
        return 'font-kaiti';
      default:
        return 'font-sans';
    }
  };

  return (
    <div
      ref={containerRef}
      onScroll={handleScroll}
      className="flex-1 h-full overflow-y-auto px-4 sm:px-8 py-8 md:py-12 transition-colors duration-200"
    >
      <article
        ref={contentRef}
        className={`reader-content mx-auto ${getFontFamilyClass()}`}
        style={{
          maxWidth: settings.maxWidth >= 1400 ? '100%' : `${settings.maxWidth}px`,
          fontSize: `${settings.fontSize}px`,
          lineHeight: settings.lineHeight,
          textAlign: settings.textAlign,
        }}
        dangerouslySetInnerHTML={{ __html: htmlContent }}
      />
    </div>
  );
};
