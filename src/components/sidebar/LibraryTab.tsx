import React from 'react';
import { Trash2 } from 'lucide-react';
import { cn } from '@/components/ui/m3e';
import { useCurrentBookSourceSessionId, useReaderActions } from '@/hooks/useReader';
import { useLibraryView } from '@/hooks/useLibraryView';
import { BookMetadataModal } from '@/components/BookMetadataModal';
import { LibraryBookActions } from '@/components/LibraryBookActions';
import { LibraryFilters } from '@/components/LibraryFilters';
import { LocalFileActions } from '@/components/LocalFileActions';
import { VirtualSidebarList } from '@/components/sidebar/VirtualSidebarList';
import type { BookMetadata } from '../../types/reader';

export interface LibraryTabProps {
  books: BookMetadata[];
  currentBookId: string | undefined;
  onOpenBook: (bookId: string) => void;
  onRequestDeleteBook: (book: BookMetadata) => void;
}

export const LibraryTab: React.FC<LibraryTabProps> = ({
  books,
  currentBookId,
  onOpenBook,
  onRequestDeleteBook,
}) => {
  const sourceSessionId = useCurrentBookSourceSessionId();
  const { handleUpdateBookMetadata } = useReaderActions();
  const library = useLibraryView(books);
  if (books.length === 0) {
    return (
      <div className="py-12 text-center text-xs text-m3e-on-surface-variant">
        书架空空如也，拖入文件即可阅读
      </div>
    );
  }

  return (
    <>
      <div className="shrink-0 pb-2">
        <LibraryFilters
          compact
          value={library.filter}
          onChange={library.setFilter}
          availableTags={library.availableTags}
        />
      </div>
      {library.visibleBooks.length ? (
        <VirtualSidebarList
          items={library.visibleBooks}
          label="书架书籍"
          rowHeight={76}
          renderRow={book => {
            const isCurrent = currentBookId === book.id;
            return (
              <div
                className={cn(
                  'group flex h-[68px] items-start gap-0.5 rounded-m3e-md border p-2.5 transition-colors duration-m3e-effects ease-m3e-effects',
                  isCurrent
                    ? 'border-m3e-primary bg-m3e-primary-container text-m3e-on-primary-container'
                    : 'border-m3e-outline-variant/55 bg-m3e-container-default text-m3e-on-surface hover:bg-m3e-container-high hover:border-m3e-outline-variant',
                )}
              >
                <button
                  type="button"
                  onClick={() => onOpenBook(book.id)}
                  className="min-w-0 flex-1 text-left cursor-pointer"
                >
                  <span className="flex items-center gap-1.5 mb-1 font-mono text-[10px]">
                    <span
                      className={cn(
                        'rounded-full px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase leading-none',
                        isCurrent
                          ? 'bg-m3e-primary text-m3e-on-primary'
                          : 'bg-m3e-container-highest text-m3e-on-surface-variant',
                      )}
                    >
                      {book.format}
                    </span>
                    <span
                      className={
                        isCurrent ? 'text-m3e-on-primary-container' : 'text-m3e-on-surface-variant'
                      }
                    >
                      {book.readingProgress}%
                    </span>
                  </span>
                  <span
                    className="block text-xs font-bold truncate tracking-tight mb-0.5"
                    title={book.title}
                  >
                    {book.title}
                  </span>
                  {book.author && (
                    <span
                      className={cn(
                        'block text-[10px] truncate',
                        isCurrent ? 'text-m3e-on-primary-container' : 'text-m3e-on-surface-variant',
                      )}
                    >
                      {book.author}
                    </span>
                  )}
                </button>

                <LocalFileActions
                  book={book}
                  sessionId={book.id === currentBookId ? sourceSessionId : undefined}
                  inLibrary
                />
                <LibraryBookActions
                  book={book}
                  onEdit={library.setEditingId}
                  onUpdate={handleUpdateBookMetadata}
                />
                <button
                  type="button"
                  onClick={() => onRequestDeleteBook(book)}
                  className="inline-flex size-7 shrink-0 items-center justify-center rounded-full opacity-0 transition-[opacity,background-color,color] hover:bg-m3e-error-container hover:text-m3e-on-error-container focus-visible:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100 cursor-pointer"
                  title="删除此书"
                  aria-label={`删除《${book.title}》`}
                >
                  <Trash2 aria-hidden="true" className="w-3.5 h-3.5" />
                </button>
              </div>
            );
          }}
        />
      ) : (
        <p className="py-8 text-center text-xs text-m3e-on-surface-variant">没有符合条件的书籍</p>
      )}
      {library.editingBook ? (
        <BookMetadataModal
          key={library.editingBook.id}
          book={library.editingBook}
          onClose={() => library.setEditingId(undefined)}
          onSave={handleUpdateBookMetadata}
        />
      ) : null}
    </>
  );
};
