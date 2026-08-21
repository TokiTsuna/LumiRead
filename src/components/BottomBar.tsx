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
    <footer className="h-8 border-t border-current/15 px-4 flex items-center justify-between text-[10px] select-none bg-inherit z-20 relative shrink-0 font-mono tracking-wider">
      {/* Left telemetry: Progress percentage */}
      <div className="flex items-center gap-3">
        <div className="w-16 sm:w-28 h-1 border border-current/30 overflow-hidden shrink-0">
          <div
            className="h-full bg-current transition-all duration-150"
            style={{ width: `${roundedProgress}%` }}
          />
        </div>
        <span className="font-bold">
          PROGRESS: {roundedProgress}%
        </span>
      </div>

      {/* Center telemetry: Word count and Time */}
      <div className="hidden sm:flex items-center gap-4 opacity-75 uppercase">
        {wordCount !== undefined && wordCount > 0 && (
          <span>WORDS: {wordCount.toLocaleString()}</span>
        )}
        {readingTimeMinutes !== undefined && readingTimeMinutes > 0 && (
          <span>EST. TIME: ~{readingTimeMinutes} MIN</span>
        )}
      </div>

      {/* Right control */}
      <div className="flex items-center gap-2">
        <button
          onClick={onScrollToTop}
          title="回到顶部"
          className="flex items-center gap-1 px-1.5 py-0.5 border border-current/20 hover:border-current hover:bg-current/10 transition-colors uppercase cursor-pointer"
        >
          <ArrowUp className="w-2.5 h-2.5" />
          <span>TOP</span>
        </button>
      </div>
    </footer>
  );
};
