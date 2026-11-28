import React from 'react';
import { VirtualSidebarList } from './VirtualSidebarList';
import { BookmarkPlus, Trash2 } from 'lucide-react';
import { m3eButton } from '@/components/ui/m3e';
import type { Bookmark } from '../../types/reader';
import { formatBookmarkProgress, formatSidebarDate } from './tocUtils';

export interface BookmarksTabProps {
  bookmarks: Bookmark[];
  canAddBookmark?: boolean;
  onAddBookmark?: () => void | Promise<void>;
  onSelectBookmark: (bookmark: Bookmark) => void;
  onRequestDeleteBookmark: (bookmark: Bookmark) => void;
}

/** B-34：书签 Tab；删除先经应用内确认（C-20）。 */
export const BookmarksTab: React.FC<BookmarksTabProps> = ({
  bookmarks,
  canAddBookmark,
  onAddBookmark,
  onSelectBookmark,
  onRequestDeleteBookmark,
}) => {
  return (
    <>
      {canAddBookmark && onAddBookmark ? (
        <button
          type="button"
          onClick={onAddBookmark}
          aria-keyshortcuts="Control+D Meta+D"
          className={m3eButton({
            variant: 'tonal',
            size: 'sm',
            className: 'mb-3 w-full shrink-0 justify-start',
          })}
        >
          <BookmarkPlus aria-hidden="true" className="size-4 shrink-0" />
          添加当前书签
          <kbd
            aria-hidden="true"
            className="ml-auto whitespace-nowrap rounded-full bg-m3e-state-hover px-1.5 font-mono text-[10px]"
          >
            Ctrl/⌘+D
          </kbd>
        </button>
      ) : null}
      {bookmarks.length === 0 ? (
        <div className="px-2 py-10 text-center text-xs leading-relaxed text-m3e-on-surface-variant">
          {canAddBookmark && onAddBookmark
            ? '点击上方「添加当前书签」、按 Ctrl/⌘+D 或点击顶栏书签按钮，即可保存当前位置。'
            : '打开书籍后即可保存阅读书签。'}
        </div>
      ) : (
        <VirtualSidebarList
          items={bookmarks}
          label="书签"
          rowHeight={60}
          variableHeight
          renderRow={bookmark => (
            <div className="p-3 rounded-m3e-md border border-m3e-outline-variant/55 bg-m3e-container-default hover:bg-m3e-container-high hover:border-m3e-outline-variant transition-colors duration-m3e-effects ease-m3e-effects group flex items-start justify-between gap-2 text-xs text-m3e-on-surface">
              <button
                type="button"
                onClick={() => onSelectBookmark(bookmark)}
                className="min-w-0 flex-1 text-left cursor-pointer"
              >
                <span className="block font-mono text-[10px] text-m3e-on-surface-variant mb-0.5">
                  {formatSidebarDate(bookmark.createdAt)} · 进度{' '}
                  {formatBookmarkProgress(bookmark.location)}
                </span>
                <span
                  className="block font-semibold truncate tracking-tight text-m3e-on-surface"
                  title={bookmark.title}
                >
                  {bookmark.title}
                </span>
              </button>
              <button
                type="button"
                onClick={() => onRequestDeleteBookmark(bookmark)}
                className="inline-flex size-6 shrink-0 items-center justify-center rounded-full opacity-0 group-hover:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100 text-m3e-on-surface-variant hover:bg-m3e-error-container hover:text-m3e-on-error-container transition-[opacity,background-color,color] cursor-pointer"
                title="删除书签"
                aria-label="删除书签"
              >
                <Trash2 aria-hidden="true" className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        />
      )}
    </>
  );
};
