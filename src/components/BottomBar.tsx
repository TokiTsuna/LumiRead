import React, {
  use,
  useContext,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
} from 'react';
import { ArrowUp, CalendarCheck2 } from 'lucide-react';
import { BottomBarScrubber } from '@/components/BottomBarScrubber';
import { GoToPopover, type GoToMode } from '@/components/GoToPopover';
import { ReadingQuotaPopover } from '@/components/ReadingQuotaPopover';
import { cn, m3eIconButton } from '@/components/ui/m3e';
import { ReaderContext, ReaderStoreContext } from '@/contexts/ReaderContext';
import { useReaderActions, useReaderSelector } from '@/hooks/useReader';
import { useOptionalUIActions, useUISelector } from '@/hooks/useUI';
import { shallowEqual } from '@/state/createStore';
import { useProgress } from '@/hooks/useProgress';
import { useScriptConverter } from '@/hooks/useScriptConverter';
import { computeChapterTicks } from '@/utils/chapterTicks';
import { buildTocActiveMap } from '@/components/sidebar/tocUtils';
import { getEpubChapterWeight } from '@/utils/htmlUtils';
import { getTextChapterRange } from '@/utils/documentStream';
import {
  calculateReadingQuota,
  formatCompactReadingQuotaLabel,
  formatReadingQuotaLabel,
  readOrInitDailyQuotaBaseline,
} from '@/utils/readingQuota';
import {
  countWords,
  DEFAULT_READING_SPEED_CPM,
  estimateEpubChapterWords,
  estimateReadingMinutes,
} from '@/utils/readingTime';
import { getReaderScrollMetrics } from '@/utils/readerScroll';
import type { ReaderViewportHandle } from '@/types/viewport';
import type { TocItem } from '@/types/reader';

const EMPTY_TOC: TocItem[] = [];

interface BottomBarProps {
  autoScroll?: React.ReactNode;
}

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
  const { horizontal, reversed, extent, offset } = getReaderScrollMetrics(container);
  const viewportRect = container.getBoundingClientRect();
  const edge = reversed ? 'right' : horizontal ? 'left' : 'top';
  const target = (percent / 100) * extent;
  // A heading near the end can be visible even when it cannot align to the viewport start.
  const item = toc.findLast(entry => {
    const heading = entry.targetId && content.ownerDocument.getElementById(entry.targetId);
    if (!heading || !content.contains(heading) || !heading.getClientRects().length) return false;
    const headingOffset =
      offset + (reversed ? -1 : 1) * (heading.getBoundingClientRect()[edge] - viewportRect[edge]);
    return Math.min(extent, headingOffset) <= target;
  });
  return item?.title ?? toc[0]?.title;
}

function headingPercent(
  viewport: ReaderViewportHandle | null | undefined,
  id?: string,
): number | undefined {
  const container = viewport?.getScrollContainer();
  const content = viewport?.getContentElement();
  const heading = id ? content?.ownerDocument.getElementById(id) : undefined;
  if (!container || !heading || !content?.contains(heading) || !heading.getClientRects().length)
    return undefined;
  const { horizontal, reversed, extent, offset } = getReaderScrollMetrics(container);
  if (extent <= 0) return undefined;
  const edge = reversed ? 'right' : horizontal ? 'left' : 'top';
  const position =
    offset +
    (reversed ? -1 : 1) *
      (heading.getBoundingClientRect()[edge] - container.getBoundingClientRect()[edge]);
  return Math.min(100, Math.max(0, (100 * position) / extent));
}

export const BottomBar: React.FC<BottomBarProps> = ({ autoScroll }) => {
  const {
    currentBook,
    mdParseResult,
    chapters,
    activeEpubChapter,
    toc,
    activeTocId,
    currentChapterIndex,
  } = useReaderSelector(
    state => ({
      currentBook: state.currentBook,
      mdParseResult: state.mdParseResult,
      chapters: state.epubParseResult?.chapters,
      activeEpubChapter: state.epubParseResult?.activeChapter,
      toc: state.toc ?? EMPTY_TOC,
      activeTocId: state.activeTocId,
      currentChapterIndex: state.currentChapterIndex ?? 0,
    }),
    shallowEqual,
  );
  const { readingProgress } = useProgress();
  const uiActions = useOptionalUIActions();
  const readingSpeed = useUISelector(
    state => state.settings.readingSpeedCpm,
    undefined,
    DEFAULT_READING_SPEED_CPM,
  );
  const scriptConversion = useUISelector(
    state => state.settings.scriptConversion ?? 'off',
    undefined,
    'off' as const,
  );
  const convert = useScriptConverter(scriptConversion);
  const [chapterTime, setChapterTime] = useState(false);
  const isAnyModalOpen = useUISelector(state => state.isAnyModalOpen, undefined, false);
  const readerScope = useContext(ReaderStoreContext);
  const legacyReader = readerScope ? undefined : use(ReaderContext);
  const navigation = readerScope?.navigation ?? legacyReader?.navigation;
  const { setCurrentChapterIndex, setPendingAnchor, handleUpdateBookMetadata } = useReaderActions();
  const goToTrigger = useRef<HTMLButtonElement>(null);
  const quotaTrigger = useRef<HTMLButtonElement>(null);
  const [goTo, setGoTo] = useState<{
    bookId: string;
    chapterIndex: number;
    anchor: HTMLButtonElement;
    pageCount?: number;
  } | null>(null);
  const [quotaAnchor, setQuotaAnchor] = useState<{
    bookId: string;
    anchor: HTMLButtonElement;
  } | null>(null);
  if (goTo && (goTo.bookId !== currentBook?.id || goTo.chapterIndex !== currentChapterIndex))
    setGoTo(null);
  if (quotaAnchor && quotaAnchor.bookId !== currentBook?.id) setQuotaAnchor(null);

  // 解析内容的长度统计只在换书/重新解析时执行，不进入滚动更新的热路径。
  const { chapterTicks, chapterStarts } = useMemo(() => {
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
      };
    }
    return {
      chapterTicks: computeChapterTicks(toc, 0),
      chapterStarts: [],
    };
  }, [currentBook?.format, currentBook?.id, chapters, toc]);

  const epubChapterWords = useMemo(
    () =>
      chapters ? estimateEpubChapterWords(chapters, activeEpubChapter, currentBook?.id) : undefined,
    [chapters, activeEpubChapter, currentBook?.id],
  );
  const estimatedBookWords = useMemo(
    () => epubChapterWords?.reduce((sum, words) => sum + words, 0),
    [epubChapterWords],
  );
  const textChapter = useMemo(() => {
    if (!chapterTime || !mdParseResult?.searchText) return undefined;
    const { searchText, searchHeadings } = mdParseResult;
    const { start, end, index } = getTextChapterRange(searchText, searchHeadings, activeTocId);
    return {
      words: countWords(searchText.slice(start, end)),
      start: (start / searchText.length) * 100,
      end: (end / searchText.length) * 100,
      heading: index === 0 ? undefined : searchHeadings?.[index]?.id,
      nextHeading: searchHeadings?.[index + 1]?.id,
    };
  }, [chapterTime, mdParseResult, activeTocId]);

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
  const wordCount = mdParseResult?.wordCount ?? currentBook.wordCount;
  let wordsForEstimate =
    currentBook.format === 'epub' && !wordCount ? (estimatedBookWords ?? wordCount) : wordCount;
  let start = 0;
  let end = 100;
  if (chapterTime && epubChapterWords?.length) {
    wordsForEstimate = epubChapterWords[currentChapterIndex];
    start = chapterStarts[currentChapterIndex] ?? 0;
    end = chapterStarts[currentChapterIndex + 1] ?? 100;
  } else if (textChapter) {
    const viewport = uiActions?.getViewport?.();
    wordsForEstimate = textChapter.words;
    start = headingPercent(viewport, textChapter.heading) ?? textChapter.start;
    end = headingPercent(viewport, textChapter.nextHeading) ?? textChapter.end;
  }
  const remainingFraction =
    end > start ? Math.min(1, Math.max(0, (end - readingProgress) / (end - start))) : 0;
  const remainingMinutes =
    wordsForEstimate === undefined
      ? undefined
      : estimateReadingMinutes(wordsForEstimate * remainingFraction, readingSpeed);
  const totalBookWords =
    currentBook.format === 'epub' && !wordCount ? (estimatedBookWords ?? wordCount) : wordCount;
  const dailyBaseline = currentBook.targetFinishDate
    ? readOrInitDailyQuotaBaseline(currentBook.id, readingProgress)
    : undefined;
  const readingQuota = currentBook.targetFinishDate
    ? calculateReadingQuota({
        currentProgress: readingProgress,
        targetFinishDate: currentBook.targetFinishDate,
        totalWords: totalBookWords,
        readingSpeedCpm: readingSpeed,
        startOfDayProgress: dailyBaseline,
      })
    : null;
  const quotaLabel = readingQuota ? formatReadingQuotaLabel(readingQuota) : null;
  const compactQuotaLabel = readingQuota ? formatCompactReadingQuotaLabel(readingQuota) : null;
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

  const getChapterTitle = (percent: number): string | undefined => {
    const title =
      currentBook.format === 'epub'
        ? chapters?.[chapterAtPercent(chapterStarts, percent)]?.title
        : getTextChapterTitle(uiActions?.getViewport?.() ?? null, toc, percent);
    return title ? convert(title) : undefined;
  };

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
    <>
      <footer className="flex flex-col bg-m3e-surface/95 text-[11px] text-m3e-on-surface-variant select-none z-20 relative shrink-0 font-mono">
        <BottomBarScrubber
          key={currentBook.id}
          variant="edge"
          value={roundedProgress}
          ticks={chapterTicks}
          getChapterTitle={getChapterTitle}
          onCommit={jumpToPercent}
        />

        <div className="h-8 px-3 sm:px-4 flex items-center justify-between gap-3">
          {/* Left: Progress percentage & chapter quick jump */}
          <div className="flex items-center gap-1.5 min-w-0 shrink-0">
            {chapterCount > 1 ? (
              <>
                <span className="font-semibold tabular-nums text-m3e-on-surface">
                  {roundedProgress}%
                </span>
                <span aria-hidden="true" className="text-m3e-outline">
                  ·
                </span>
                <button
                  ref={goToTrigger}
                  type="button"
                  aria-haspopup="dialog"
                  aria-expanded={goTo !== null}
                  aria-keyshortcuts="Control+G Meta+G"
                  title="快速跳转（Ctrl/⌘+G）"
                  onClick={openGoTo}
                  className="rounded-full px-2 py-0.5 text-m3e-on-surface-variant transition-colors hover:bg-m3e-state-hover hover:text-m3e-on-surface cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-m3e-primary"
                >
                  章节 {chapterNumber} / {chapterCount}
                </button>
              </>
            ) : (
              <button
                ref={goToTrigger}
                type="button"
                aria-haspopup="dialog"
                aria-expanded={goTo !== null}
                aria-keyshortcuts="Control+G Meta+G"
                title="快速跳转（Ctrl/⌘+G）"
                onClick={openGoTo}
                className="rounded-full px-1.5 py-0.5 font-semibold tabular-nums text-m3e-on-surface transition-colors hover:bg-m3e-state-hover cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-m3e-primary"
              >
                {roundedProgress}%
              </button>
            )}
          </div>

          {/* Center: Remaining reading time, word count & reading quota */}
          <div className="flex items-center gap-2 min-w-0 whitespace-nowrap">
            {remainingMinutes !== undefined ? (
              <button
                type="button"
                title={chapterTime ? '查看全书剩余时长' : '查看本章剩余时长'}
                onClick={() => setChapterTime(previous => !previous)}
                className="hidden rounded-full px-2 py-0.5 text-m3e-on-surface-variant transition-colors hover:bg-m3e-state-hover hover:text-m3e-on-surface cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-m3e-primary sm:inline-flex"
              >
                {chapterTime ? '本章' : '全书'}剩余约 {remainingMinutes} 分钟
              </button>
            ) : null}
            {wordCount !== undefined && wordCount > 0 ? (
              <span className="hidden text-m3e-on-surface-variant sm:inline">
                {remainingMinutes !== undefined ? '· ' : ''}
                {wordCount.toLocaleString()} 字
              </span>
            ) : null}
            <button
              ref={quotaTrigger}
              type="button"
              aria-haspopup="dialog"
              aria-expanded={quotaAnchor !== null}
              aria-label={quotaLabel ? `阅读配额：${quotaLabel}` : '设定目标完成日期'}
              data-quota-badge={
                readingQuota ? (readingQuota.isTodayMet ? 'met' : 'pending') : 'unset'
              }
              title={quotaLabel ?? '设定目标完成日期，按剩余字数估算每日阅读配额'}
              onClick={() => {
                if (isAnyModalOpen || !quotaTrigger.current) return;
                setQuotaAnchor(current =>
                  current ? null : { bookId: currentBook.id, anchor: quotaTrigger.current! },
                );
              }}
              className={
                readingQuota
                  ? cn(
                      'inline-flex items-center gap-1 rounded-full px-2 py-0.5 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-m3e-primary',
                      readingQuota.isTodayMet
                        ? 'bg-m3e-secondary-container text-m3e-on-secondary-container font-semibold'
                        : 'bg-m3e-primary-container text-m3e-on-primary-container',
                    )
                  : 'inline-flex size-6 items-center justify-center rounded-full text-m3e-on-surface-variant transition-colors hover:bg-m3e-state-hover hover:text-m3e-on-surface cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-m3e-primary'
              }
            >
              <CalendarCheck2
                aria-hidden="true"
                className={readingQuota ? 'size-3 shrink-0' : 'size-3.5 shrink-0'}
              />
              {compactQuotaLabel ? (
                <span className="max-w-[96px] truncate">{compactQuotaLabel}</span>
              ) : null}
            </button>
          </div>

          {/* Right: Auto scroll & scroll to top */}
          <div className="flex items-center gap-1 shrink-0">
            {autoScroll}
            <button
              type="button"
              onClick={handleScrollToTop}
              title="回到顶部"
              aria-label="回到顶部"
              className={m3eIconButton({
                variant: 'standard',
                size: 'sm',
                className: cn('size-7 p-1', roundedProgress === 0 ? 'opacity-35' : undefined),
              })}
            >
              <ArrowUp aria-hidden="true" className="size-3.5" />
            </button>
          </div>
        </div>
      </footer>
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
      {quotaAnchor ? (
        <ReadingQuotaPopover
          anchor={quotaAnchor.anchor}
          targetFinishDate={currentBook.targetFinishDate}
          quota={readingQuota}
          onSave={async nextDate => {
            await handleUpdateBookMetadata?.(currentBook.id, { targetFinishDate: nextDate });
          }}
          onClose={() => setQuotaAnchor(null)}
        />
      ) : null}
    </>
  );
};
