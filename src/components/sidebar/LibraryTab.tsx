import type { ReactElement } from 'react';
import { LibraryBig, Pin, Trash2 } from 'lucide-react';
import { cn } from '@/components/ui/m3e';
import { useCurrentBookSourceSessionId, useReaderActions } from '@/hooks/useReader';
import { useLibraryView } from '@/hooks/useLibraryView';
import { BookMetadataModal } from '@/components/BookMetadataModal';
import { LibraryBookActions } from '@/components/LibraryBookActions';
import { LibraryFilters } from '@/components/LibraryFilters';
import { LocalFileActions } from '@/components/LocalFileActions';
import { VirtualSidebarList } from '@/components/sidebar/VirtualSidebarList';
import type { BookMetadata } from '@/types/reader';
import { SidebarTabPane } from './primitives/SidebarTabPane';
import { SidebarMetaStrip } from './primitives/SidebarMetaStrip';
import { SidebarEmptyState } from './primitives/SidebarEmptyState';
import { SidebarListItem } from './primitives/SidebarListItem';
import { SIDEBAR_REVEAL_ACTION, SidebarRowAction } from './primitives/SidebarRowActions';

export interface LibraryTabProps {
  books: BookMetadata[];
  currentBookId: string | undefined;
  onOpenBook: (bookId: string) => void;
  onRequestDeleteBook: (book: BookMetadata) => void;
}

export function LibraryTab({
  books,
  currentBookId,
  onOpenBook,
  onRequestDeleteBook,
}: LibraryTabProps): ReactElement {
  const sourceSessionId = useCurrentBookSourceSessionId();
  const { handleUpdateBookMetadata } = useReaderActions();
  const library = useLibraryView(books);
  const { query, status, format, tags, sort } = library.filter;
  const filtered = Boolean(query?.trim() || status || format || tags?.length);

  return (
    <SidebarTabPane
      toolbar={
        books.length ? (
          <LibraryFilters
            compact
            value={library.filter}
            onChange={library.setFilter}
            availableTags={library.availableTags}
          />
        ) : null
      }
      metaStrip={
        books.length ? (
          <SidebarMetaStrip
            action={
              filtered ? (
                <button
                  type="button"
                  className="shrink-0 cursor-pointer text-m3e-primary underline underline-offset-2"
                  onClick={() => library.setFilter({ sort })}
                >
                  清空筛选
                </button>
              ) : null
            }
          >
            {filtered
              ? `匹配 ${library.visibleBooks.length} / 共 ${books.length} 本`
              : `共 ${books.length} 本`}
          </SidebarMetaStrip>
        ) : null
      }
    >
      {library.visibleBooks.length ? (
        <VirtualSidebarList
          items={library.visibleBooks}
          label="书架书籍"
          rowHeight={76}
          variableHeight
          rowGapClassName="pb-1.5"
          renderRow={book => {
            const isCurrent = currentBookId === book.id;
            const secondaryText = isCurrent
              ? 'text-m3e-on-primary-container'
              : 'text-m3e-on-surface-variant';
            return (
              <SidebarListItem
                variant="card"
                active={isCurrent}
                className="group relative flex flex-wrap items-stretch"
              >
                <button
                  type="button"
                  onClick={() => onOpenBook(book.id)}
                  className={cn(
                    'flex min-h-[68px] w-full min-w-0 cursor-pointer flex-col justify-center gap-0.5 rounded-m3e-md px-2.5 py-1.5 text-left focus-visible:outline-2 focus-visible:-outline-offset-2',
                    isCurrent
                      ? 'focus-visible:outline-m3e-on-primary-container'
                      : 'focus-visible:outline-m3e-primary',
                  )}
                >
                  <span className="flex w-full items-center gap-1.5">
                    <span
                      className={cn(
                        'rounded-full px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase leading-none',
                        isCurrent
                          ? 'bg-m3e-on-primary-container/10 text-m3e-on-primary-container'
                          : 'bg-m3e-container-highest text-m3e-on-surface-variant',
                      )}
                    >
                      {book.format}
                    </span>
                    {book.pinned ? (
                      <Pin
                        aria-hidden="true"
                        className={cn(
                          'size-3 shrink-0',
                          isCurrent ? 'text-m3e-on-primary-container' : 'text-m3e-primary',
                        )}
                      />
                    ) : null}
                    <span
                      className={cn(
                        'ml-auto font-mono text-[10px] tabular-nums transition-opacity duration-m3e-effects group-hover:opacity-0 group-focus-within:opacity-0 [@media(hover:none)]:!opacity-100',
                        secondaryText,
                      )}
                    >
                      {book.readingProgress}%
                    </span>
                  </span>
                  <span className="w-full truncate text-xs font-bold" title={book.title}>
                    {book.title}
                  </span>
                  {book.author ? (
                    <span className={cn('w-full truncate text-[10px]', secondaryText)}>
                      {book.author}
                    </span>
                  ) : null}
                  <progress
                    aria-hidden="true"
                    max={100}
                    value={Math.min(100, Math.max(0, book.readingProgress))}
                    className={cn(
                      'mt-0.5 block h-0.5 w-full appearance-none overflow-hidden rounded-full [&::-webkit-progress-bar]:bg-transparent [&::-webkit-progress-value]:rounded-full [&::-moz-progress-bar]:rounded-full',
                      isCurrent
                        ? 'bg-m3e-on-primary-container/20 [&::-webkit-progress-value]:bg-m3e-on-primary-container [&::-moz-progress-bar]:bg-m3e-on-primary-container'
                        : 'bg-m3e-container-highest [&::-webkit-progress-value]:bg-m3e-primary [&::-moz-progress-bar]:bg-m3e-primary',
                    )}
                  />
                </button>

                <div
                  className={cn(
                    'absolute right-7 top-0.5 z-10 inline-flex items-center gap-0.5 rounded-full px-0.5 transition-opacity duration-m3e-effects [@media(hover:none)]:static [@media(hover:none)]:flex-1 [@media(hover:none)]:justify-end [@media(hover:none)]:bg-transparent',
                    !isCurrent && 'bg-m3e-container-high',
                    SIDEBAR_REVEAL_ACTION,
                  )}
                >
                  <LibraryBookActions
                    book={book}
                    onEdit={library.setEditingId}
                    onUpdate={handleUpdateBookMetadata}
                    sidebar
                    activeRow={isCurrent}
                  />
                  <LocalFileActions
                    book={book}
                    sessionId={isCurrent ? sourceSessionId : undefined}
                    inLibrary
                    activeRow={isCurrent}
                  />
                </div>
                <SidebarRowAction
                  activeRow={isCurrent}
                  danger
                  onClick={() => onRequestDeleteBook(book)}
                  className={cn(
                    'absolute right-1 top-0.5 z-10 [@media(hover:none)]:static [@media(hover:none)]:mb-1.5 [@media(hover:none)]:mr-1',
                    SIDEBAR_REVEAL_ACTION,
                  )}
                  title="删除此书"
                  aria-label={`删除《${book.title}》`}
                >
                  <Trash2 aria-hidden="true" className="size-3.5" />
                </SidebarRowAction>
              </SidebarListItem>
            );
          }}
        />
      ) : (
        <SidebarEmptyState
          icon={LibraryBig}
          title={books.length ? '没有符合条件的书籍' : '书架空空如也'}
          description={books.length ? undefined : '拖入文件即可阅读'}
        />
      )}
      {library.editingBook ? (
        <BookMetadataModal
          key={library.editingBook.id}
          book={library.editingBook}
          onClose={() => library.setEditingId(undefined)}
          onSave={handleUpdateBookMetadata}
        />
      ) : null}
    </SidebarTabPane>
  );
}
