import { useLayoutEffect, useMemo } from 'react';
import type { RefObject } from 'react';
import type { ReaderSettings } from '../../types/reader';
import { getFontFamilyClass } from '../../utils/typography';
import { safeDecodeURIComponent } from '../../utils/linkUtils';
import { findMarkdownHeading } from '@/utils/wikiLinks';
import { revealFoldScope } from '@/utils/readerNavigation';
import { scrollReaderElement } from '@/utils/readerScroll';

interface MarkdownViewerContentProps {
  contentRef: RefObject<HTMLDivElement | null>;
  baseHtml: string;
  settings: ReaderSettings;
  pendingAnchor: string | null;
  safeSetTimeout: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  setPendingAnchor: (anchor: string | null) => void;
}

export function MarkdownViewerContent({
  contentRef,
  baseHtml,
  settings,
  pendingAnchor,
  safeSetTimeout,
  setPendingAnchor,
}: MarkdownViewerContentProps) {
  // Only a new sanitized body may replace the DOM; annotations decorate it in place.
  const htmlObject = useMemo(() => ({ __html: baseHtml }), [baseHtml]);

  // Handle Pending Anchor (WikiLinks cross-document jump or direct anchor jump)
  useLayoutEffect(() => {
    if (!pendingAnchor || !contentRef.current) return;
    const anchor = safeDecodeURIComponent(pendingAnchor.replace(/^#/, ''));

    let cancelled = false;
    const frame = requestAnimationFrame(() => {
      if (cancelled) return;
      const content = contentRef.current;
      const css = content?.ownerDocument.defaultView?.CSS;
      const idMatch =
        content && anchor
          ? css?.escape
            ? content.querySelector<HTMLElement>(`#${css.escape(anchor)}`)
            : Array.from(content.querySelectorAll<HTMLElement>('[id]')).find(
                element => element.id === anchor,
              )
          : null;
      const matchedEl = idMatch ?? (content ? findMarkdownHeading(content, anchor) : null);
      if (matchedEl) {
        revealFoldScope(matchedEl);
        scrollReaderElement(matchedEl, { behavior: 'smooth', block: 'start' });
        matchedEl.classList.add('ring-2', 'ring-swiss-red', 'rounded', 'p-1', 'transition-all');
        safeSetTimeout(() => {
          matchedEl?.classList.remove('ring-2', 'ring-swiss-red', 'rounded', 'p-1');
        }, 1600);
      }
      setPendingAnchor(null);
    });
    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
    };
  }, [pendingAnchor, baseHtml, safeSetTimeout, setPendingAnchor, contentRef]);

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
      className={`reader-content select-text ${settings.readingMode === 'paginated' ? 'epub-content--paginated w-full columns-1 md:columns-2 gap-8 md:gap-12' : ''} ${getFontFamilyClass(settings.fontFamily)}`}
      style={contentStyle}
      dangerouslySetInnerHTML={htmlObject}
    />
  );
}
