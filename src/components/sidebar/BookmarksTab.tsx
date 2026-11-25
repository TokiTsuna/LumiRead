import React from 'react';
import { VirtualSidebarList } from './VirtualSidebarList';
import { Trash2 } from 'lucide-react';
import type { Bookmark } from '../../types/reader';
import { formatBookmarkProgress, formatSidebarDate } from './tocUtils';

export interface BookmarksTabProps {
  bookmarks: Bookmark[];
  onSelectBookmark: (bookmark: Bookmark) => void;
  onRequestDeleteBookmark: (bookmark: Bookmark) => void;
}

/** B-34：书签 Tab；删除先经应用内确认（C-20）。 */
export const BookmarksTab: React.FC<BookmarksTabProps> = ({
  bookmarks,
  onSelectBookmark,
  onRequestDeleteBookmark,
}) => {
  if (bookmarks.length === 0) {
    return (
      <div className="py-12 text-center text-xs opacity-40">点击顶部书签图标即可保存阅读书签</div>
    );
  }

  return (
    <VirtualSidebarList
      items={bookmarks}
      label="书签"
      rowHeight={60}
      variableHeight
      renderRow={bookmark => (
        <div className="p-2.5 border border-current/15 hover:border-current/40 hover:bg-current/5 transition-all group flex items-start justify-between gap-2 text-xs">
          <button
            type="button"
            onClick={() => onSelectBookmark(bookmark)}
            className="min-w-0 flex-1 text-left cursor-pointer"
          >
            <span className="block font-mono text-[10px] opacity-50 mb-0.5">
              {formatSidebarDate(bookmark.createdAt)} · 进度{' '}
              {formatBookmarkProgress(bookmark.location)}
            </span>
            <span className="block font-bold truncate tracking-tight" title={bookmark.title}>
              {bookmark.title}
            </span>
          </button>
          <button
            type="button"
            onClick={() => onRequestDeleteBookmark(bookmark)}
            className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100 hover:text-red-500 transition-opacity p-0.5"
            title="删除书签"
            aria-label="删除书签"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    />
  );
};
