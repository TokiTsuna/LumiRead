import type { ReactElement } from 'react';
import { Bookmark as BookmarkIcon, BookmarkPlus, Trash2 } from 'lucide-react';
import { cn, m3eButton } from '@/components/ui/m3e';
import type { Bookmark } from '@/types/reader';
import { VirtualSidebarList } from './VirtualSidebarList';
import { formatBookmarkProgress, formatSidebarDate } from './tocUtils';
import { SidebarTabPane } from './primitives/SidebarTabPane';
import { SidebarMetaStrip } from './primitives/SidebarMetaStrip';
import { SidebarEmptyState } from './primitives/SidebarEmptyState';
import { SidebarListItem } from './primitives/SidebarListItem';
import { SIDEBAR_REVEAL_ACTION, SidebarRowAction } from './primitives/SidebarRowActions';

export interface BookmarksTabProps {
  bookmarks: Bookmark[];
  canAddBookmark?: boolean;
  onAddBookmark?: () => void | Promise<void>;
  onSelectBookmark: (bookmark: Bookmark) => void;
  onRequestDeleteBookmark: (bookmark: Bookmark) => void;
}

export function BookmarksTab({
  bookmarks,
  canAddBookmark,
  onAddBookmark,
  onSelectBookmark,
  onRequestDeleteBookmark,
}: BookmarksTabProps): ReactElement {
  return (
    <SidebarTabPane
      toolbar={
        canAddBookmark && onAddBookmark ? (
          <button
            type="button"
            onClick={onAddBookmark}
            aria-keyshortcuts="Control+D Meta+D"
            className={m3eButton({
              variant: 'tonal',
              size: 'sm',
              className: 'w-full justify-start motion-reduce:active:scale-100',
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
        ) : null
      }
      metaStrip={<SidebarMetaStrip>{bookmarks.length} 个书签</SidebarMetaStrip>}
    >
      {bookmarks.length ? (
        <VirtualSidebarList
          items={bookmarks}
          label="书签"
          rowHeight={60}
          variableHeight
          rowGapClassName="pb-1.5"
          renderRow={bookmark => (
            <SidebarListItem variant="card" className="group relative flex flex-wrap">
              <button
                type="button"
                onClick={() => onSelectBookmark(bookmark)}
                className="w-full min-w-0 cursor-pointer rounded-m3e-md p-2.5 text-left text-xs focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-m3e-primary"
              >
                <span className="mb-1 flex flex-wrap items-center gap-x-1.5 pr-5 font-mono text-[10px] tabular-nums text-m3e-on-surface-variant">
                  {formatSidebarDate(bookmark.createdAt)}
                  <span className="rounded-full bg-m3e-container-highest px-1.5">
                    进度 {formatBookmarkProgress(bookmark.location)}
                  </span>
                </span>
                <span
                  className="block truncate font-semibold tracking-tight"
                  title={bookmark.title}
                >
                  {bookmark.title}
                </span>
              </button>
              <SidebarRowAction
                danger
                onClick={() => onRequestDeleteBookmark(bookmark)}
                className={cn(
                  'absolute right-1.5 top-0.5 [@media(hover:none)]:static [@media(hover:none)]:ml-auto [@media(hover:none)]:mr-1.5 [@media(hover:none)]:mb-1.5',
                  SIDEBAR_REVEAL_ACTION,
                )}
                title="删除书签"
                aria-label="删除书签"
              >
                <Trash2 aria-hidden="true" className="size-3.5" />
              </SidebarRowAction>
            </SidebarListItem>
          )}
        />
      ) : (
        <SidebarEmptyState
          icon={BookmarkIcon}
          title="暂无书签"
          description={
            canAddBookmark && onAddBookmark
              ? '点击上方「添加当前书签」、按 Ctrl/⌘+D 或点击顶栏书签按钮，即可保存当前位置。'
              : '打开书籍后即可保存阅读书签。'
          }
        />
      )}
    </SidebarTabPane>
  );
}
