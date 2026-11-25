import type { StagedBookProgress } from '@/services/storage';
import { createStore, type Store } from '@/state/createStore';
import type { BookMetadata } from '@/types/reader';

export interface ProgressState {
  currentPercent: number;
  persistedByBookId: Readonly<Record<string, StagedBookProgress | undefined>>;
}

export function createProgressStore(): Store<ProgressState> {
  return createStore<ProgressState>({ currentPercent: 0, persistedByBookId: {} });
}

export function mergePersistedProgress(
  book: BookMetadata,
  snapshot: StagedBookProgress | undefined,
): BookMetadata {
  if (!snapshot || snapshot.bookId !== book.id || snapshot.updatedAt < book.lastReadAt) return book;
  const currentLocation = snapshot.currentLocation ?? book.currentLocation;
  const currentChapterIndex = snapshot.chapterIndex ?? book.currentChapterIndex;
  if (
    book.readingProgress === snapshot.progress &&
    book.currentLocation === currentLocation &&
    book.currentChapterIndex === currentChapterIndex
  )
    return book;
  return {
    ...book,
    readingProgress: snapshot.progress,
    currentLocation,
    currentChapterIndex,
    lastReadAt: snapshot.updatedAt,
  };
}
