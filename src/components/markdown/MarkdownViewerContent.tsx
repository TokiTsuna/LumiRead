import { useEffect, useMemo } from 'react';
import type { RefObject } from 'react';
import type { ReaderSettings } from '../../types/reader';
import { getFontFamilyClass } from '../../utils/typography';
import { safeDecodeURIComponent } from '../../utils/linkUtils';

interface MarkdownViewerContentProps {
  contentRef: RefObject<HTMLDivElement | null>;
  processedHtml: string;
  settings: ReaderSettings;
  pendingAnchor: string | null;
  safeSetTimeout: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  setPendingAnchor: (anchor: string | null) => void;
}

export function MarkdownViewerContent({
  contentRef,
  processedHtml,
  settings,
  pendingAnchor,
  safeSetTimeout,
  setPendingAnchor,
}: MarkdownViewerContentProps) {
  // React replaces innerHTML whenever the dangerouslySetInnerHTML object is a
  // new reference, even if __html is unchanged. Memoizing the object prevents
  // re-renders (e.g. progress persistence) from wiping hydrated Mermaid
  // diagrams and causing layout thrash / scroll jumps.
  const htmlObject = useMemo(() => ({ __html: processedHtml }), [processedHtml]);

  // Handle Pending Anchor (WikiLinks cross-document jump or direct anchor jump)
  useEffect(() => {
    if (!pendingAnchor || !contentRef.current) return;
    const rawAnchor = pendingAnchor.replace(/^#/, '');
    const targetHeadingText = rawAnchor.startsWith('heading-')
      ? safeDecodeURIComponent(rawAnchor.replace(/^heading-/, ''))
      : rawAnchor;

    const timer = safeSetTimeout(() => {
      let matchedEl: HTMLElement | null = document.getElementById(rawAnchor);
      if (!matchedEl && contentRef.current) {
        const headings = contentRef.current.querySelectorAll<HTMLElement>('.reader-heading');
        for (const h of Array.from(headings)) {
          const text = (h.innerText || h.textContent || '').replace(/^#\s*/, '').trim();
          if (
            text.toLowerCase() === targetHeadingText.toLowerCase() ||
            h.id === `heading-${targetHeadingText}`
          ) {
            matchedEl = h;
            break;
          }
        }
      }
      if (matchedEl) {
        matchedEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
        matchedEl.classList.add('ring-2', 'ring-swiss-red', 'rounded', 'p-1', 'transition-all');
        safeSetTimeout(() => {
          matchedEl?.classList.remove('ring-2', 'ring-swiss-red', 'rounded', 'p-1');
        }, 1600);
      }
      setPendingAnchor(null);
    }, 150);
    return () => clearTimeout(timer);
  }, [pendingAnchor, processedHtml, safeSetTimeout, setPendingAnchor, contentRef]);

  const contentStyle: React.CSSProperties & { '--paragraph-spacing': string } = {
    fontSize: `${settings.fontSize}px`,
    lineHeight: settings.lineHeight,
    letterSpacing: `${settings.letterSpacing || 0}px`,
    textAlign: settings.textAlign,
    '--paragraph-spacing': `${settings.paragraphSpacing || 1.2}rem`,
  };

  return (
    <article
      ref={contentRef}
      className={`reader-content select-text ${getFontFamilyClass(settings.fontFamily)}`}
      style={contentStyle}
      dangerouslySetInnerHTML={htmlObject}
    />
  );
}
