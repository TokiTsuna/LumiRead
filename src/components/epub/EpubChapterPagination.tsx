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
      className={`mx-auto ${compact ? 'mt-2 pt-3' : 'mt-16 pt-8'} border-t border-m3e-outline-variant/55 select-none w-full`}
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
          className={`flex items-center gap-2.5 px-4 py-2.5 rounded-m3e-lg border border-m3e-outline-variant/65 bg-m3e-container-low text-m3e-on-surface text-xs font-medium transition-[background-color,border-color,transform] duration-m3e-spatial-fast ease-m3e-spatial-fast ${
            hasPrev
              ? 'hover:bg-m3e-container-high hover:border-m3e-outline active:scale-[0.98] cursor-pointer'
              : 'opacity-45 cursor-not-allowed'
          }`}
        >
          <ChevronLeft aria-hidden="true" className="w-4 h-4 shrink-0" />
          <div className="text-left">
            <div className="text-[10px] text-m3e-on-surface-variant">上一节</div>
            <div className="font-semibold truncate max-w-[120px] sm:max-w-[200px]">
              {hasPrev ? chapters[currentChapterIndex - 1].title : '已是第一节'}
            </div>
          </div>
        </button>

        <button
          type="button"
          disabled={!hasNext}
          onClick={() => hasNext && onChapterChange(currentChapterIndex + 1)}
          className={`flex items-center gap-2.5 px-4 py-2.5 rounded-m3e-lg border border-m3e-outline-variant/65 bg-m3e-container-low text-m3e-on-surface text-xs font-medium transition-[background-color,border-color,transform] duration-m3e-spatial-fast ease-m3e-spatial-fast ${
            hasNext
              ? 'hover:bg-m3e-container-high hover:border-m3e-outline active:scale-[0.98] cursor-pointer'
              : 'opacity-45 cursor-not-allowed'
          }`}
        >
          <div className="text-right">
            <div className="text-[10px] text-m3e-on-surface-variant">下一节</div>
            <div className="font-semibold truncate max-w-[120px] sm:max-w-[200px]">
              {hasNext ? chapters[currentChapterIndex + 1].title : '已至末尾'}
            </div>
          </div>
          <ChevronRight aria-hidden="true" className="w-4 h-4 shrink-0" />
        </button>
      </div>
    </div>
  );
};
