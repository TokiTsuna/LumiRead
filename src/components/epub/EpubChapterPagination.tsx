import React from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { EpubChapter } from '../../types/reader';

export interface EpubChapterPaginationProps {
  chapters: EpubChapter[];
  currentChapterIndex: number;
  onChapterChange(index: number): void;
  maxWidth: number;
}

/**
 * EpubChapterPagination
 *
 * Renders the previous/next chapter buttons with disabled states at the
 * bottom of the EPUB viewer.
 */
export const EpubChapterPagination: React.FC<EpubChapterPaginationProps> = ({
  chapters,
  currentChapterIndex,
  onChapterChange,
  maxWidth,
}) => {
  const hasPrev = currentChapterIndex > 0;
  const hasNext = currentChapterIndex < chapters.length - 1;

  return (
    <div
      className="mx-auto mt-16 pt-8 border-t border-current/10 flex items-center justify-between gap-4 select-none w-full"
      style={{ maxWidth: maxWidth >= 1400 ? '100%' : `${maxWidth}px` }}
    >
      <button
        type="button"
        disabled={!hasPrev}
        onClick={() => hasPrev && onChapterChange(currentChapterIndex - 1)}
        className={`flex items-center gap-2 px-4 py-2.5 rounded-xl border border-current/15 text-xs font-medium transition-all ${
          hasPrev
            ? 'hover:border-amber-500/50 hover:bg-amber-500/10 cursor-pointer'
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
            ? 'hover:border-amber-500/50 hover:bg-amber-500/10 cursor-pointer'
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
  );
};
