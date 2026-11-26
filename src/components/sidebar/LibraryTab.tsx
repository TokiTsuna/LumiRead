import React from 'react';
import { Trash2 } from 'lucide-react';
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
      <div className="py-12 text-center text-xs opacity-40">书架空空如也，拖入文件即可阅读</div>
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
          renderRow={book => (
            <div
              className={`group flex h-[68px] items-start gap-0.5 border p-2 transition-colors ${
                currentBookId === book.id
                  ? 'border-swiss-red bg-current/5'
                  : 'border-current/15 hover:border-current/40 hover:bg-current/3'
              }`}
            >
              <button
                type="button"
                onClick={() => onOpenBook(book.id)}
                className="min-w-0 flex-1 text-left cursor-pointer"
              >
                <span className="flex items-center gap-1.5 mb-1 font-mono text-[10px]">
                  <span className="px-1 border border-current/30 font-bold uppercase">
                    {book.format}
                  </span>
                  <span className="opacity-70">{book.readingProgress}%</span>
                </span>
                <span
                  className="block text-xs font-bold truncate tracking-tight mb-0.5"
                  title={book.title}
                >
                  {book.title}
                </span>
                {book.author && (
                  <span className="block text-[10px] opacity-50 truncate">{book.author}</span>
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
                className="inline-flex size-7 shrink-0 items-center justify-center opacity-0 transition-opacity hover:text-red-500 focus-visible:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100"
                title="删除此书"
                aria-label={`删除《${book.title}》`}
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        />
      ) : (
        <p className="py-8 text-center text-xs opacity-70">没有符合条件的书籍</p>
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
