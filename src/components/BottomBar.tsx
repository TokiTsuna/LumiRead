import React, {
  use,
  useContext,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
} from 'react';
import { ArrowUp } from 'lucide-react';
import { BottomBarScrubber } from '@/components/BottomBarScrubber';
import { GoToPopover, type GoToMode } from '@/components/GoToPopover';
import { ReaderContext, ReaderStoreContext } from '@/contexts/ReaderContext';
import { useReaderActions, useReaderSelector } from '@/hooks/useReader';
import { useOptionalUIActions, useUISelector } from '@/hooks/useUI';
import { shallowEqual } from '@/state/createStore';
import { useProgress } from '@/hooks/useProgress';
import { computeChapterTicks } from '@/utils/chapterTicks';
import { buildTocActiveMap } from '@/components/sidebar/tocUtils';
import { getEpubChapterPlainText, getEpubChapterWeight } from '@/utils/htmlUtils';
import { getReaderScrollMetrics } from '@/utils/readerScroll';
import type { ReaderViewportHandle } from '@/types/viewport';
import type { EpubChapter, TocItem } from '@/types/reader';

const EMPTY_TOC: TocItem[] = [];

function chapterAtPercent(starts: readonly number[], percent: number): number {
  return Math.max(
    0,
    starts.findLastIndex(start => start <= percent),
  );
}

function getTextChapterTitle(
  viewport: ReaderViewportHandle | null,
  toc: TocItem[],
  percent: number,
): string | undefined {
  const container = viewport?.getScrollContainer();
  const content = viewport?.getContentElement();
  if (!container || !content) return toc[0]?.title;
  const { horizontal, extent, offset } = getReaderScrollMetrics(container);
  const viewportRect = container.getBoundingClientRect();
  const edge = horizontal ? 'left' : 'top';
  const target = (percent / 100) * extent;
  // A heading near the end can be visible even when it cannot align to the viewport start.
  const item = toc.findLast(entry => {
    const heading = entry.targetId && content.ownerDocument.getElementById(entry.targetId);
    if (!heading || !content.contains(heading) || !heading.getClientRects().length) return false;
    const headingOffset = offset + heading.getBoundingClientRect()[edge] - viewportRect[edge];
    return Math.min(extent, headingOffset) <= target;
  });
  return item?.title ?? toc[0]?.title;
}

function estimateEpubReadingMinutes(bookId: string | undefined, chapters: EpubChapter[]): number {
  const wordCount = chapters.reduce((sum, chapter) => {
    const text = getEpubChapterPlainText(chapter, bookId);
    // 与 Markdown/TXT 的估时口径一致：汉字 + 英文词，每分钟约 300 字/词。
    const cjkCount = (text.match(/[\u4e00-\u9fa5]/g) ?? []).length;
    const englishCount = (text.replace(/[\u4e00-\u9fa5]/g, ' ').match(/[a-zA-Z0-9_-]+/g) ?? [])
      .length;
    return sum + cjkCount + englishCount;
  }, 0);
  return Math.ceil(wordCount / 300);
}

export const BottomBar: React.FC = () => {
  const {
    currentBook,
    mdWordCount,
    mdReadingTimeMinutes,
    chapters,
    toc,
    activeTocId,
    currentChapterIndex,
  } = useReaderSelector(
    state => ({
      currentBook: state.currentBook,
      mdWordCount: state.mdParseResult?.wordCount,
      mdReadingTimeMinutes: state.mdParseResult?.readingTimeMinutes,
      chapters: state.epubParseResult?.chapters,
      toc: state.toc ?? EMPTY_TOC,
      activeTocId: state.activeTocId,
      currentChapterIndex: state.currentChapterIndex ?? 0,
    }),
    shallowEqual,
  );
  const { readingProgress } = useProgress();
  const uiActions = useOptionalUIActions();
  const isAnyModalOpen = useUISelector(state => state.isAnyModalOpen, undefined, false);
  const readerScope = useContext(ReaderStoreContext);
  const legacyReader = readerScope ? undefined : use(ReaderContext);
  const navigation = readerScope?.navigation ?? legacyReader?.navigation;
  const { setCurrentChapterIndex, setPendingAnchor } = useReaderActions();
  const goToTrigger = useRef<HTMLButtonElement>(null);
  const [goTo, setGoTo] = useState<{
    bookId: string;
    chapterIndex: number;
    anchor: HTMLButtonElement;
    pageCount?: number;
  } | null>(null);
  if (goTo && (goTo.bookId !== currentBook?.id || goTo.chapterIndex !== currentChapterIndex))
    setGoTo(null);

  // 解析内容的长度统计只在换书/重新解析时执行，不进入滚动更新的热路径。
  const { chapterTicks, chapterStarts, epubReadingTimeMinutes } = useMemo(() => {
    if (currentBook?.format === 'epub' && chapters) {
      const bookId = currentBook.id;
      const chapterWeights = chapters.map(chapter => getEpubChapterWeight(chapter, bookId));
      const totalLength = chapterWeights.reduce((sum, weight) => sum + weight, 0);
      let prefix = 0;
      const chapterStarts = chapterWeights.map(weight => {
        const start = (prefix / totalLength) * 100;
        prefix += weight;
        return start;
      });
      return {
        chapterTicks: computeChapterTicks(chapters, totalLength, {
          bookId,
          getChapterWeight: (_chapter, index) => chapterWeights[index] ?? 1,
        }),
        chapterStarts,
        epubReadingTimeMinutes: estimateEpubReadingMinutes(bookId, chapters),
      };
    }
    return {
      chapterTicks: computeChapterTicks(toc, 0),
      chapterStarts: [],
      epubReadingTimeMinutes: undefined,
    };
  }, [currentBook?.format, currentBook?.id, chapters, toc]);

  const tocChapterIndex = useMemo(() => {
    const activeMap = buildTocActiveMap(toc, activeTocId ?? null);
    return toc.findIndex(item => {
      const state = activeMap.get(item.id);
      return state?.direct || state?.descendant;
    });
  }, [toc, activeTocId]);

  const openGoTo = () => {
    if (!currentBook || isAnyModalOpen) return;
    const viewport = uiActions?.getViewport?.();
    if (!viewport || !goToTrigger.current) return;
    setGoTo({
      bookId: currentBook.id,
      chapterIndex: currentChapterIndex,
      anchor: goToTrigger.current,
      pageCount: viewport.readingMode === 'paginated' ? viewport.getPageCount() : undefined,
    });
  };

  const handleGoToShortcut = useEffectEvent((event: KeyboardEvent) => {
    if (
      !currentBook ||
      isAnyModalOpen ||
      event.defaultPrevented ||
      event.altKey ||
      event.shiftKey ||
      !(event.ctrlKey || event.metaKey) ||
      event.key.toLowerCase() !== 'g'
    )
      return;
    event.preventDefault();
    if (!event.repeat) openGoTo();
  });

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => handleGoToShortcut(event);
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  if (!currentBook) return null;

  const roundedProgress = Math.min(100, Math.max(0, Math.round(readingProgress)));
  const wordCount = mdWordCount ?? currentBook.wordCount;
  const readingTimeMinutes =
    mdReadingTimeMinutes ?? (wordCount ? Math.ceil(wordCount / 300) : epubReadingTimeMinutes);
  const remainingMinutes =
    readingTimeMinutes === undefined
      ? undefined
      : Math.ceil(((100 - roundedProgress) / 100) * readingTimeMinutes);
  const chapterCount = currentBook.format === 'epub' ? (chapters?.length ?? 0) : toc.length;
  const chapterNumber = Math.min(
    chapterCount,
    Math.max(1, currentBook.format === 'epub' ? currentChapterIndex + 1 : tocChapterIndex + 1),
  );

  const handleScrollToTop = () => {
    uiActions?.getViewport?.()?.scrollToTop(true);
  };

  const jumpToRatio = (ratio: number, chapterIndex?: number) => {
    setPendingAnchor(null);
    navigation?.dispatch({ type: 'position', bookId: currentBook.id, chapterIndex, ratio });
    if (chapterIndex !== undefined && chapterIndex !== currentChapterIndex)
      setCurrentChapterIndex(chapterIndex);
  };

  const jumpToPercent = (percent: number) => {
    if (currentBook.format !== 'epub') {
      jumpToRatio(percent / 100);
    } else if (chapterStarts.length) {
      const index = chapterAtPercent(chapterStarts, percent);
      const start = chapterStarts[index];
      const end = chapterStarts[index + 1] ?? 100;
      jumpToRatio((percent - start) / (end - start), index);
    }
  };

  const getChapterTitle = (percent: number): string | undefined =>
    currentBook.format === 'epub'
      ? chapters?.[chapterAtPercent(chapterStarts, percent)]?.title
      : getTextChapterTitle(uiActions?.getViewport?.() ?? null, toc, percent);

  const jumpTo = (mode: GoToMode, value: number) => {
    if (mode === 'percent') jumpToPercent(value);
    else if (mode === 'page') {
      setPendingAnchor(null);
      navigation?.dispatch({
        type: 'position',
        bookId: currentBook.id,
        page: value - 1,
        chapterIndex: currentBook.format === 'epub' ? currentChapterIndex : undefined,
      });
    } else if (currentBook.format === 'epub') jumpToRatio(0, value - 1);
    else {
      const targetId = toc[value - 1]?.targetId;
      if (targetId)
        navigation?.dispatch({
          type: 'toc',
          bookId: currentBook.id,
          targetId,
          recordHistory: true,
        });
    }
  };

  return (
    <footer className="h-7 border-t border-current/15 px-4 flex items-center justify-between text-[11px] select-none bg-inherit z-20 relative shrink-0 font-mono">
      {/* Left: Progress bar & percentage */}
      <div className="flex items-center gap-2.5">
        <BottomBarScrubber
          key={currentBook.id}
          value={roundedProgress}
          ticks={chapterTicks}
          getChapterTitle={getChapterTitle}
          onCommit={jumpToPercent}
        />
        <span className="font-bold">{roundedProgress}%</span>
      </div>

      {/* Center: Chapter, word count & remaining reading time */}
      <div className="flex items-center gap-3 lg:gap-4 whitespace-nowrap">
        <button
          ref={goToTrigger}
          type="button"
          aria-haspopup="dialog"
          aria-expanded={goTo !== null}
          aria-keyshortcuts="Control+G Meta+G"
          title="快速跳转（Ctrl/⌘+G）"
          onClick={openGoTo}
          className="px-1 py-0.5 opacity-80 hover:bg-current/10 hover:opacity-100"
        >
          {chapterCount > 0 ? `章节 ${chapterNumber} / ${chapterCount}` : '快速跳转'}
        </button>
        {wordCount !== undefined && wordCount > 0 ? (
          <span className="hidden opacity-80 sm:inline">{wordCount.toLocaleString()} 字</span>
        ) : null}
        {remainingMinutes !== undefined ? (
          <span className="hidden opacity-80 sm:inline">剩余约 {remainingMinutes} 分钟</span>
        ) : null}
      </div>
      {goTo ? (
        <GoToPopover
          anchor={goTo.anchor}
          progress={roundedProgress}
          pageCount={goTo.pageCount}
          chapterCount={chapterCount}
          onJump={jumpTo}
          onClose={() => setGoTo(null)}
        />
      ) : null}

      {/* Right: Scroll to top */}
      <div className="flex items-center gap-2">
        <button
          onClick={handleScrollToTop}
          title="回到顶部"
          aria-label="回到顶部"
          className="flex items-center gap-1 px-1.5 py-0.5 border border-current/20 hover:border-current hover:bg-current/10 transition-colors cursor-pointer text-[10px]"
        >
          <ArrowUp className="w-2.5 h-2.5" />
          <span>顶部</span>
        </button>
      </div>
    </footer>
  );
};
