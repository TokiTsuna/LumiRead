import React, { useMemo } from 'react';
import { ArrowUp } from 'lucide-react';
import { useReaderSelector } from '@/hooks/useReader';
import { shallowEqual } from '@/state/createStore';
import { useProgress } from '@/hooks/useProgress';
import { computeChapterTicks } from '@/utils/chapterTicks';
import { buildTocActiveMap } from '@/components/sidebar/tocUtils';
import { getEpubChapterPlainText, getEpubChapterWeight } from '@/utils/htmlUtils';
import type { EpubChapter, TocItem } from '@/types/reader';

const EMPTY_TOC: TocItem[] = [];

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

  // 解析内容的长度统计只在换书/重新解析时执行，不进入滚动更新的热路径。
  const { chapterTicks, epubReadingTimeMinutes } = useMemo(() => {
    if (currentBook?.format === 'epub' && chapters) {
      const bookId = currentBook.id;
      const chapterWeights = chapters.map(chapter => getEpubChapterWeight(chapter, bookId));
      const totalLength = chapterWeights.reduce((sum, weight) => sum + weight, 0);
      return {
        chapterTicks: computeChapterTicks(chapters, totalLength, {
          bookId,
          getChapterWeight: (_chapter, index) => chapterWeights[index] ?? 1,
        }),
        epubReadingTimeMinutes: estimateEpubReadingMinutes(bookId, chapters),
      };
    }
    return { chapterTicks: computeChapterTicks(toc, 0), epubReadingTimeMinutes: undefined };
  }, [currentBook?.format, currentBook?.id, chapters, toc]);

  const tocChapterIndex = useMemo(() => {
    const activeMap = buildTocActiveMap(toc, activeTocId ?? null);
    return toc.findIndex(item => {
      const state = activeMap.get(item.id);
      return state?.direct || state?.descendant;
    });
  }, [toc, activeTocId]);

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
    const container = document.getElementById('reader-scroll-container');
    if (container) {
      container.scrollTo({
        top: 0,
        left: 0,
        behavior: 'smooth',
      });
    }
  };

  return (
    <footer className="h-7 border-t border-current/15 px-4 flex items-center justify-between text-[11px] select-none bg-inherit z-20 relative shrink-0 font-mono">
      {/* Left: Progress bar & percentage */}
      <div className="flex items-center gap-2.5">
        <div
          role="progressbar"
          aria-label="阅读进度"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={roundedProgress}
          className="w-28 sm:w-44 h-2 relative border border-current/30 shrink-0 shadow-[0_2px_0_-1px_currentColor]"
        >
          <svg className="block w-full h-full overflow-hidden" aria-hidden="true">
            <rect width={`${roundedProgress}%`} height="100%" className="fill-current opacity-60" />
            {chapterTicks.map(tick => (
              <rect
                key={tick.positionPercent}
                x={`${tick.positionPercent}%`}
                width="1"
                height="100%"
                className="fill-current opacity-40"
              >
                <title>{tick.title}</title>
              </rect>
            ))}
          </svg>
        </div>
        <span className="font-bold">{roundedProgress}%</span>
      </div>

      {/* Center: Chapter, word count & remaining reading time */}
      <div className="hidden sm:flex items-center gap-3 lg:gap-4 opacity-60 whitespace-nowrap">
        {chapterCount > 0 ? (
          <span>
            章节 {chapterNumber} / {chapterCount}
          </span>
        ) : null}
        {wordCount !== undefined && wordCount > 0 && <span>{wordCount.toLocaleString()} 字</span>}
        {remainingMinutes !== undefined ? <span>剩余约 {remainingMinutes} 分钟</span> : null}
      </div>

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
