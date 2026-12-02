import { useDeferredValue, useMemo, useState } from 'react';
import { useProgressSelector } from '@/hooks/useProgress';
import { mergePersistedProgress } from '@/state/progressStore';
import type { BookMetadata } from '@/types/reader';
import {
  filterAndSortBooks,
  normalizeLibraryText,
  type LibraryFilter,
} from '@/utils/libraryFilter';

export function useLibraryView(books: readonly BookMetadata[]) {
  const [filter, setFilter] = useState<LibraryFilter>({});
  const [editingId, setEditingId] = useState<string>();
  const deferredFilter = useDeferredValue(filter);
  const persisted = useProgressSelector(state => state.persistedByBookId);
  const booksWithProgress = useMemo(
    () => books.map(book => mergePersistedProgress(book, persisted[book.id])),
    [books, persisted],
  );
  const visibleBooks = useMemo(
    () => filterAndSortBooks(booksWithProgress, deferredFilter),
    [booksWithProgress, deferredFilter],
  );
  const availableTags = useMemo(() => {
    const tags = new Map<string, string>();
    for (const book of books) {
      for (const name of book.tags ?? []) {
        const key = normalizeLibraryText(name);
        if (key && !tags.has(key)) tags.set(key, name);
      }
    }
    return [...tags.entries()].sort(([, a], [, b]) => a.localeCompare(b));
  }, [books]);
  return {
    filter,
    setFilter,
    visibleBooks,
    booksWithProgress,
    availableTags,
    editingBook: books.find(book => book.id === editingId),
    setEditingId,
  };
}
