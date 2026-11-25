import React from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { EpubChapter } from '../../types/reader';
import {
  PageNavigationBar,
  ReaderPageNavigationBar,
  type PageNavigationControls,
} from '@/components/PageNavigationBar';
import type { PageNavigationController } from '@/hooks/usePageNavigation';

export type EpubPageNavigationControls = PageNavigationControls;

export interface EpubChapterPaginationProps {
  chapters: EpubChapter[];
  currentChapterIndex: number;
  onChapterChange(index: number): void;
  maxWidth: number;
  /** 仅 EPUB 双栏分页模式传入：在章节导航上方渲染「上一页 / 第 x / y 页 / 下一页」。 */
  pageNavigation?: EpubPageNavigationControls | PageNavigationController;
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
  return (
    <div
      className={`mx-auto ${compact ? 'mt-2 pt-3' : 'mt-16 pt-8'} border-t border-current/10 select-none w-full`}
      style={{ maxWidth: maxWidth >= 1400 ? '100%' : `${maxWidth}px` }}
    >
      {pageNavigation &&
        ('metrics' in pageNavigation ? (
          <ReaderPageNavigationBar controller={pageNavigation} testIdPrefix="epub-page" />
        ) : (
          <PageNavigationBar {...pageNavigation} testIdPrefix="epub-page" />
        ))}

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
