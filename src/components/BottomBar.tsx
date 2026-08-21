import React from 'react';
import { ArrowUp, BookOpen, Clock } from 'lucide-react';
import { BookMetadata } from '../types/reader';

interface BottomBarProps {
  currentBook: BookMetadata | null;
  progress: number;
  wordCount?: number;
  readingTimeMinutes?: number;
  onScrollToTop: () => void;
}

export const BottomBar: React.FC<BottomBarProps> = ({
  currentBook,
  progress,
  wordCount,
  readingTimeMinutes,
  onScrollToTop,
}) => {
  if (!currentBook) return null;

  const roundedProgress = Math.min(100, Math.max(0, Math.round(progress)));

  return (
    <footer className="h-9 border-t border-current/10 px-4 flex items-center justify-between text-[11px] opacity-75 select-none bg-inherit/90 backdrop-blur-sm z-20 relative shrink-0 font-sans">
      {/* Left: Progress bar & percentage */}
      <div className="flex items-center gap-2.5 min-w-0">
        <div className="w-20 sm:w-32 h-1.5 bg-current/15 rounded-full overflow-hidden shrink-0">
          <div
            className="h-full bg-amber-500 transition-all duration-200"
            style={{ width: `${roundedProgress}%` }}
          />
        </div>
        <span className="font-mono font-semibold text-amber-600 dark:text-amber-400">
          {roundedProgress}%
        </span>
      </div>

      {/* Center: Estimated Reading Time / Word Count */}
      <div className="hidden sm:flex items-center gap-3 opacity-80 text-[10px]">
        {wordCount !== undefined && wordCount > 0 && (
          <span className="flex items-center gap-1">
            <BookOpen className="w-3 h-3 text-current/60" />
            <span>{wordCount.toLocaleString()} 字</span>
          </span>
        )}
        {readingTimeMinutes !== undefined && readingTimeMinutes > 0 && (
          <span className="flex items-center gap-1">
            <Clock className="w-3 h-3 text-current/60" />
            <span>预计 {readingTimeMinutes} 分钟</span>
          </span>
        )}
      </div>

      {/* Right: Scroll to top */}
      <div className="flex items-center gap-2">
        <button
          onClick={onScrollToTop}
          title="返回顶部"
          className="flex items-center gap-1 px-2 py-0.5 rounded hover:bg-current/10 transition-colors text-[10px] cursor-pointer"
        >
          <ArrowUp className="w-3 h-3" />
          <span className="hidden xs:inline">顶部</span>
        </button>
      </div>
    </footer>
  );
};
