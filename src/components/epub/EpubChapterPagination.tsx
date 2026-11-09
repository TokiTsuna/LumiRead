import React from 'react';
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from 'lucide-react';
import type { EpubChapter } from '../../types/reader';

/**
 * B-14：分页模式下的页级翻页状态（由 useEpubPageNavigation 提供）。
 * 连续滚动模式不传该 prop，组件行为与历史完全一致（只切章节）。
 */
export interface EpubPageNavigationControls {
  currentPage: number;
  pageCount: number;
  onPrevPage(): void;
  onNextPage(): void;
}

export interface EpubChapterPaginationProps {
  chapters: EpubChapter[];
  currentChapterIndex: number;
  onChapterChange(index: number): void;
  maxWidth: number;
  /** 仅 EPUB 双栏分页模式传入：在章节导航上方渲染「上一页 / 第 x / y 页 / 下一页」。 */
  pageNavigation?: EpubPageNavigationControls;
  /** 分页模式的底栏空间有限，压缩上边距（不改章节切换行为）。 */
  compact?: boolean;
}

/**
 * EpubChapterPagination
 *
 * Renders the previous/next chapter buttons with disabled states at the
 * bottom of the EPUB viewer. In paginated mode it also renders the page-level
 * turn controls above the chapter controls (B-14).
 */
export const EpubChapterPagination: React.FC<EpubChapterPaginationProps> = ({
  chapters,
  currentChapterIndex,
  onChapterChange,
  maxWidth,
  pageNavigation,
  compact = false,
}) => {
  const hasPrev = currentChapterIndex > 0;
  const hasNext = currentChapterIndex < chapters.length - 1;
  const hasPrevPage = pageNavigation ? pageNavigation.currentPage > 0 : false;
  const hasNextPage = pageNavigation
    ? pageNavigation.currentPage < pageNavigation.pageCount - 1
    : false;

  return (
    <div
      className={`mx-auto ${compact ? 'mt-2 pt-3' : 'mt-16 pt-8'} border-t border-current/10 select-none w-full`}
      style={{ maxWidth: maxWidth >= 1400 ? '100%' : `${maxWidth}px` }}
    >
      {pageNavigation && (
        <div
          className="flex items-center justify-center gap-3 py-3"
          data-testid="epub-page-controls"
        >
          <button
            type="button"
            aria-label="上一页"
            data-testid="epub-page-prev"
            disabled={!hasPrevPage}
            onClick={() => hasPrevPage && pageNavigation.onPrevPage()}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-current/15 text-[11px] font-medium transition-all ${
              hasPrevPage
                ? 'hover:border-current/60 hover:bg-current/10 cursor-pointer'
                : 'opacity-30 cursor-not-allowed'
            }`}
          >
            <ChevronsLeft className="w-3.5 h-3.5" />
            <span>上一页</span>
          </button>

          <span
            className="font-mono text-[11px] tabular-nums opacity-70"
            data-testid="epub-page-indicator"
            aria-live="polite"
          >
            第 {pageNavigation.currentPage + 1} / {pageNavigation.pageCount} 页
          </span>

          <button
            type="button"
            aria-label="下一页"
            data-testid="epub-page-next"
            disabled={!hasNextPage}
            onClick={() => hasNextPage && pageNavigation.onNextPage()}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-current/15 text-[11px] font-medium transition-all ${
              hasNextPage
                ? 'hover:border-current/60 hover:bg-current/10 cursor-pointer'
                : 'opacity-30 cursor-not-allowed'
            }`}
          >
            <span>下一页</span>
            <ChevronsRight className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      <div className="flex items-center justify-between gap-4">
        <button
          type="button"
          disabled={!hasPrev}
          onClick={() => hasPrev && onChapterChange(currentChapterIndex - 1)}
          className={`flex items-center gap-2 px-4 py-2.5 rounded-xl border border-current/15 text-xs font-medium transition-all ${
            hasPrev
              ? 'hover:border-current/60 hover:bg-current/10 cursor-pointer'
              : 'opacity-30 cursor-not-allowed'
          }`}
        >
          <ChevronLeft className="w-4 h-4" />
          <div className="text-left">
            <div className="text-[10px] opacity-60">上一节</div>
            <div className="font-semibold truncate max-w-[120px] sm:max-w-[200px]">
              {hasPrev ? chapters[currentChapterIndex - 1].title : '已是第一节'}
            </div>
          </div>
        </button>

        <button
          type="button"
          disabled={!hasNext}
          onClick={() => hasNext && onChapterChange(currentChapterIndex + 1)}
          className={`flex items-center gap-2 px-4 py-2.5 rounded-xl border border-current/15 text-xs font-medium transition-all ${
            hasNext
              ? 'hover:border-current/60 hover:bg-current/10 cursor-pointer'
              : 'opacity-30 cursor-not-allowed'
          }`}
        >
          <div className="text-right">
            <div className="text-[10px] opacity-60">下一节</div>
            <div className="font-semibold truncate max-w-[120px] sm:max-w-[200px]">
              {hasNext ? chapters[currentChapterIndex + 1].title : '已至末尾'}
            </div>
          </div>
          <ChevronRight className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
};
