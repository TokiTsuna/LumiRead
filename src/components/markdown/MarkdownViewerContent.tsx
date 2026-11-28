import { use, useContext, useLayoutEffect, useMemo, useState } from 'react';
import type { RefObject } from 'react';
import { ReaderContext, ReaderStoreContext } from '@/contexts/ReaderContext';
import {
  createNavigationCoordinator,
  type NavigationCoordinator,
} from '@/controllers/navigationCoordinator';
import { useNavigationExecutor } from '@/hooks/reader/useNavigationExecutor';
import { useSkimMode } from '@/hooks/reader/useSkimMode';
import { useCodeLineNumbers } from '@/hooks/useCodeLineNumbers';
import type { ReaderSettings } from '../../types/reader';
import { getFontFamilyClass } from '../../utils/typography';

interface MarkdownViewerContentProps {
  contentRef: RefObject<HTMLDivElement | null>;
  baseHtml: string;
  settings: ReaderSettings;
  pendingAnchor: string | null;
  safeSetTimeout: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  setPendingAnchor: (anchor: string | null) => void;
  bookId?: string;
  navigation?: NavigationCoordinator;
}

export function MarkdownViewerContent({
  contentRef,
  baseHtml,
  settings,
  pendingAnchor,
  safeSetTimeout,
  setPendingAnchor,
  bookId,
  navigation: suppliedNavigation,
}: MarkdownViewerContentProps) {
  // Only a new sanitized body may replace the DOM; annotations decorate it in place.
  const htmlObject = useMemo(() => ({ __html: baseHtml }), [baseHtml]);
  useCodeLineNumbers(contentRef, settings.showCodeLineNumbers === true, baseHtml);
  const readerScope = useContext(ReaderStoreContext);
  const legacyReader = readerScope ? undefined : use(ReaderContext);
  const [fallbackNavigation] = useState(createNavigationCoordinator);
  const navigation =
    suppliedNavigation ?? readerScope?.navigation ?? legacyReader?.navigation ?? fallbackNavigation;

  // 独立挂载 MarkdownViewerContent 时提供非主执行器；在完整 MarkdownViewer 中由主执行器统一消费。
  useNavigationExecutor({
    coordinator: navigation,
    format: 'markdown',
    bookId,
    chapterIndex: 0,
    contentReady: true,
    contentVersion: baseHtml,
    readingMode: settings.readingMode,
    contentRef,
    safeSetTimeout,
    onPendingAnchorCleared: () => setPendingAnchor(null),
    primary: false,
  });

  // Bridge pendingAnchor into the unified NavigationCoordinator.
  useLayoutEffect(() => {
    if (!pendingAnchor || !contentRef.current) return;
    const current = navigation.getSnapshot().intent;
    if (current?.type === 'anchor' && current.anchor === pendingAnchor) return;
    navigation.dispatch({
      type: 'anchor',
      bookId,
      anchor: pendingAnchor,
      highlightFlash: true,
    });
  }, [pendingAnchor, baseHtml, bookId, navigation, contentRef]);

  useSkimMode(
    contentRef,
    `${settings.writingMode ?? ''}:${settings.readingMode}:${settings.fontFamily}`,
  );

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
      className={`reader-content ${settings.writingMode === 'vertical-rl' ? 'reader-content--vertical' : ''} select-text ${settings.readingMode === 'paginated' ? 'epub-content--paginated w-full columns-1 md:columns-2 gap-8 md:gap-12' : ''} ${getFontFamilyClass(settings.fontFamily)}`}
      style={contentStyle}
      dangerouslySetInnerHTML={htmlObject}
    />
  );
}
