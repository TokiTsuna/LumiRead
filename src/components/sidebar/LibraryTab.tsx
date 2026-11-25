import React from 'react';
import { Trash2 } from 'lucide-react';
import { useProgressSelector } from '@/hooks/useProgress';
import { mergePersistedProgress } from '@/state/progressStore';
import { useCurrentBookSourceSessionId } from '@/hooks/useReader';
import { LocalFileActions } from '@/components/LocalFileActions';
import type { BookMetadata } from '../../types/reader';

export interface LibraryTabProps {
  books: BookMetadata[];
  currentBookId: string | undefined;
  onOpenBook: (bookId: string) => void;
  onRequestDeleteBook: (book: BookMetadata) => void;
}

/** B-34：书架 Tab（纯展示；删除先交给 Sidebar 的确认对话框）。 */
export const LibraryTab: React.FC<LibraryTabProps> = ({
  books,
  currentBookId,
  onOpenBook,
  onRequestDeleteBook,
}) => {
  const persisted = useProgressSelector(state => state.persistedByBookId);
  const sourceSessionId = useCurrentBookSourceSessionId();
  if (books.length === 0) {
    return (
      <div className="py-12 text-center text-xs opacity-40">书架空空如也，拖入文件即可阅读</div>
    );
  }

  return (
    <div className="space-y-2">
      {books.map(book => (
        <div
          key={book.id}
          className={`p-2.5 border transition-all group flex items-start justify-between gap-2 ${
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
              <span className="opacity-50">
                {mergePersistedProgress(book, persisted[book.id]).readingProgress || 0}%
              </span>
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
          <button
            type="button"
            onClick={() => onRequestDeleteBook(book)}
            className="p-1 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100 hover:text-red-500 transition-opacity"
            title="删除此书"
            aria-label={`删除《${book.title}》`}
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      ))}
    </div>
  );
};
