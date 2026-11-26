import { useDeferredValue, useMemo, useState } from 'react';
import { useProgressSelector } from '@/hooks/useProgress';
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
  const visibleBooks = useMemo(
    () => filterAndSortBooks(books, deferredFilter, persisted),
    [books, deferredFilter, persisted],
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
    availableTags,
    editingBook: books.find(book => book.id === editingId),
    setEditingId,
  };
}
