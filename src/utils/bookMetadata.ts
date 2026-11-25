import type {
  BookFormat,
  BookMetadata,
  BookData,
  EpubBookMetadata,
  TextBookMetadata,
} from '@/types/reader';

/** Runtime metadata must not keep an imported archive or source text alive. */
export function withoutBookContent<T extends BookData>(
  book: T,
): Omit<T, 'rawContent' | 'epubBlob'> {
  if (!('rawContent' in book) && !('epubBlob' in book)) return book;
  const { rawContent: _rawContent, epubBlob: _epubBlob, ...metadata } = book;
  return metadata;
}

export function isEpubBook(book: BookMetadata): book is EpubBookMetadata {
  return book.format === 'epub';
}

export function isTextBook(book: BookMetadata): book is TextBookMetadata {
  return book.format === 'markdown' || book.format === 'txt';
}

export interface BuildBookMetadataInput {
  id: string;
  title: string;
  format: BookFormat;
  fileSize: number;
  existing?: BookMetadata;
  sourcePath?: string;
}

/**
 * Builds the shelf metadata used when opening a file. If an existing shelf
 * entry is provided, reading progress and library fields are preserved while
 * the title/size/format reflect the newly opened file.
 */
export function buildBookMetadata(input: BuildBookMetadataInput): BookMetadata {
  const { id, title, format, fileSize, existing, sourcePath } = input;

  if (existing) {
    return {
      id,
      title,
      format,
      fileSize,
      addedAt: existing.addedAt,
      lastReadAt: Date.now(),
      readingProgress: existing.readingProgress || 0,
      currentLocation: existing.currentLocation,
      currentChapterIndex: existing.currentChapterIndex,
      totalChapters: existing.totalChapters,
      wordCount: existing.wordCount,
      author: existing.author,
      description: existing.description,
      // Observed path wins over the stored one: a moved/renamed file must
      // refresh the by-sourcePath index, otherwise the stale path stays on
      // this record and can be claimed by a different file later.
      sourcePath: sourcePath ?? existing.sourcePath,
    };
  }

  return {
    id,
    title,
    format,
    fileSize,
    addedAt: Date.now(),
    lastReadAt: Date.now(),
    readingProgress: 0,
    sourcePath,
  };
}
