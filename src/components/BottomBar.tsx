import React from 'react';
import { ArrowUp } from 'lucide-react';
import { useReader } from '../hooks/useReader';
import { useProgress } from '../hooks/useProgress';
import { useUI } from '@/hooks/useUI';

export const BottomBar: React.FC = () => {
  const { currentBook, mdParseResult } = useReader();
  const { readingProgress } = useProgress();
  const { settings } = useUI();

  if (!currentBook) return null;

  const roundedProgress = Math.min(100, Math.max(0, Math.round(readingProgress)));
  const wordCount = mdParseResult?.wordCount || currentBook.wordCount;
  const readingTimeMinutes = mdParseResult?.readingTimeMinutes;

  const handleScrollToTop = () => {
    const container = document.getElementById('reader-scroll-container');
    if (container) {
      container.scrollTo({
        top: 0,
        left: 0,
        // Also handle eink from runtime settings; it is not in the current theme picker.
        behavior: String(settings.theme) === 'eink' ? 'auto' : 'smooth',
      });
    }
  };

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
        <span className="font-bold">{roundedProgress}%</span>
      </div>

      {/* Center: Word count & reading time estimate */}
      <div className="hidden sm:flex items-center gap-4 opacity-60">
        {wordCount !== undefined && wordCount > 0 && <span>{wordCount.toLocaleString()} 字</span>}
        {readingTimeMinutes !== undefined && readingTimeMinutes > 0 && (
          <span>约 {readingTimeMinutes} 分钟</span>
        )}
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
