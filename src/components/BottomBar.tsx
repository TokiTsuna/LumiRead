import React from 'react';
import { ArrowUp } from 'lucide-react';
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
    <footer className="h-7 border-t border-current/15 px-4 flex items-center justify-between text-[11px] select-none bg-inherit z-20 relative shrink-0 font-mono">
      {/* Left: Progress bar & percentage */}
      <div className="flex items-center gap-2.5">
        <div className="w-16 sm:w-24 h-1 border border-current/30 overflow-hidden shrink-0">
          <div
            className="h-full bg-current transition-all duration-150"
            style={{ width: `${roundedProgress}%` }}
          />
        </div>
        <span className="font-bold">
          {roundedProgress}%
        </span>
      </div>

      {/* Center: Word count & reading time estimate */}
      <div className="hidden sm:flex items-center gap-4 opacity-60">
        {wordCount !== undefined && wordCount > 0 && (
          <span>{wordCount.toLocaleString()} 字</span>
        )}
        {readingTimeMinutes !== undefined && readingTimeMinutes > 0 && (
          <span>约 {readingTimeMinutes} 分钟</span>
        )}
      </div>

      {/* Right: Scroll to top */}
      <div className="flex items-center gap-2">
        <button
          onClick={onScrollToTop}
          title="回到顶部"
          className="flex items-center gap-1 px-1.5 py-0.5 border border-current/20 hover:border-current hover:bg-current/10 transition-colors cursor-pointer text-[10px]"
        >
          <ArrowUp className="w-2.5 h-2.5" />
          <span>顶部</span>
        </button>
      </div>
    </footer>
  );
};
