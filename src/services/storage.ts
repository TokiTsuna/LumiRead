import { openDB, DBSchema, IDBPDatabase } from 'idb';
import { BookData, BookMetadata, Highlight, Bookmark, ReaderSettings } from '../types/reader';
import { parseBookmark, parseBookMetadata, parseHighlight, parseSettings } from '../schemas/reader';

interface LumiReadDB extends DBSchema {
  books: {
    key: string;
    value: BookData;
    indexes: { 'by-lastRead': number };
  };
  bookMeta: {
    key: string;
    value: BookMetadata;
    indexes: { 'by-lastRead': number };
  };
  highlights: {
    key: string;
    value: Highlight;
    indexes: { 'by-bookId': string };
  };
  bookmarks: {
    key: string;
    value: Bookmark;
    indexes: { 'by-bookId': string };
  };
  settings: {
    key: string;
    value: ReaderSettings;
  };
}

const DB_NAME = 'lumiread_database';
const DB_VERSION = 2;

export const DEFAULT_SETTINGS: ReaderSettings = {
  theme: 'paper',
  fontFamily: 'sans',
  fontSize: 18,
  lineHeight: 1.75,
  letterSpacing: 0,
  paragraphSpacing: 1.2,
  maxWidth: 820,
  textAlign: 'left',
  readingMode: 'scroll',
  enableMermaid: true,
  ttsRate: 1,
  ttsPitch: 1,
};

let dbPromise: Promise<IDBPDatabase<LumiReadDB>> | null = null;

function getDB() {
  if (!dbPromise) {
    dbPromise = openDB<LumiReadDB>(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('books')) {
          const bookStore = db.createObjectStore('books', { keyPath: 'id' });
          bookStore.createIndex('by-lastRead', 'lastReadAt');
        }
        if (!db.objectStoreNames.contains('bookMeta')) {
          const metaStore = db.createObjectStore('bookMeta', { keyPath: 'id' });
          metaStore.createIndex('by-lastRead', 'lastReadAt');
        }
        if (!db.objectStoreNames.contains('highlights')) {
          const hlStore = db.createObjectStore('highlights', { keyPath: 'id' });
          hlStore.createIndex('by-bookId', 'bookId');
        }
        if (!db.objectStoreNames.contains('bookmarks')) {
          const bmStore = db.createObjectStore('bookmarks', { keyPath: 'id' });
          bmStore.createIndex('by-bookId', 'bookId');
        }
        if (!db.objectStoreNames.contains('settings')) {
          db.createObjectStore('settings');
        }
      },
    }).catch(err => {
      dbPromise = null;
      throw err;
    });
  }
  return dbPromise;
}

export const StorageService = {
  async saveBook(book: BookData): Promise<void> {
    const db = await getDB();
    // Do not persist transient blob: URLs across application restarts
    const { coverUrl, rawContent, epubBlob, ...meta } = book;
    const cleanBook: BookData =
      coverUrl && !coverUrl.startsWith('blob:')
        ? { ...meta, coverUrl, rawContent, epubBlob }
        : { ...meta, rawContent, epubBlob };
    const cleanMeta = coverUrl && !coverUrl.startsWith('blob:') ? { ...meta, coverUrl } : meta;

    // Persist full book data and lightweight metadata atomically so a quota or
    // I/O failure cannot leave the shelf with a full record but no metadata.
    const tx = db.transaction(['books', 'bookMeta'], 'readwrite');
    await tx.objectStore('books').put(cleanBook);
    await tx.objectStore('bookMeta').put(cleanMeta);
    await tx.done;
  },

  async getBook(id: string): Promise<BookData | undefined> {
    const db = await getDB();
    return db.get('books', id);
  },

  async getBookMeta(id: string): Promise<BookMetadata | undefined> {
    const db = await getDB();
    return db.get('bookMeta', id);
  },

  async getAllBooks(): Promise<BookMetadata[]> {
    const db = await getDB();
    const metas = await db.getAllFromIndex('bookMeta', 'by-lastRead');
    const validMetas = metas
      .reverse()
      .map(parseBookMetadata)
      .filter((b): b is BookMetadata => b !== null);

    if (validMetas.length > 0) return validMetas;

    // Lazy migration for databases created before the bookMeta store existed.
    const books = await db.getAllFromIndex('books', 'by-lastRead');
    const legacy = books
      .reverse()
      .map(({ rawContent: _rawContent, epubBlob: _epubBlob, coverUrl, ...meta }) =>
        coverUrl && !coverUrl.startsWith('blob:') ? { ...meta, coverUrl } : meta,
      )
      .map(parseBookMetadata)
      .filter((b): b is BookMetadata => b !== null);
    for (const meta of legacy) {
      await db.put('bookMeta', meta);
    }
    return legacy;
  },

  async deleteBook(id: string): Promise<void> {
    const db = await getDB();
    const tx = db.transaction(['books', 'bookMeta', 'highlights', 'bookmarks'], 'readwrite');

    // 1. Delete book record + lightweight metadata
    await tx.objectStore('books').delete(id);
    await tx.objectStore('bookMeta').delete(id);

    // 2. Atomically delete all associated highlights via cursor
    const hlIndex = tx.objectStore('highlights').index('by-bookId');
    let hlCursor = await hlIndex.openKeyCursor(IDBKeyRange.only(id));
    while (hlCursor) {
      await tx.objectStore('highlights').delete(hlCursor.primaryKey);
      hlCursor = await hlCursor.continue();
    }

    // 3. Atomically delete all associated bookmarks via cursor
    const bmIndex = tx.objectStore('bookmarks').index('by-bookId');
    let bmCursor = await bmIndex.openKeyCursor(IDBKeyRange.only(id));
    while (bmCursor) {
      await tx.objectStore('bookmarks').delete(bmCursor.primaryKey);
      bmCursor = await bmCursor.continue();
    }

    await tx.done;
  },

  async getStorageUsage(): Promise<{
    usedBytes: number;
    quotaBytes: number;
    percentage: number;
  } | null> {
    if (typeof navigator !== 'undefined' && navigator.storage && navigator.storage.estimate) {
      try {
        const { usage = 0, quota = 0 } = await navigator.storage.estimate();
        return {
          usedBytes: usage,
          quotaBytes: quota,
          percentage: quota > 0 ? Math.round((usage / quota) * 100) : 0,
        };
      } catch {
        return null;
      }
    }
    return null;
  },

  async updateProgress(
    bookId: string,
    progress: number,
    currentLocation?: string,
    chapterIndex?: number,
  ): Promise<void> {
    const db = await getDB();
    const tx = db.transaction(['books', 'bookMeta'], 'readwrite');
    const store = tx.objectStore('books');
    const book = await store.get(bookId);
    if (book) {
      const numericProgress = Number(progress);
      book.readingProgress = Number.isFinite(numericProgress)
        ? Math.max(0, Math.min(100, Math.round(numericProgress)))
        : 0;
      book.lastReadAt = Date.now();
      if (currentLocation !== undefined) book.currentLocation = currentLocation;
      if (chapterIndex !== undefined) book.currentChapterIndex = chapterIndex;
      await store.put(book);

      const { rawContent: _rawContent, epubBlob: _epubBlob, coverUrl, ...meta } = book;
      await tx
        .objectStore('bookMeta')
        .put(coverUrl && !coverUrl.startsWith('blob:') ? { ...meta, coverUrl } : meta);
    }
    await tx.done;
  },

  // Highlights
  async saveHighlight(highlight: Highlight): Promise<void> {
    const db = await getDB();
    await db.put('highlights', highlight);
  },

  async getHighlights(bookId: string): Promise<Highlight[]> {
    const db = await getDB();
    const rows = await db.getAllFromIndex('highlights', 'by-bookId', bookId);
    return rows.map(parseHighlight).filter((h): h is Highlight => h !== null);
  },

  async deleteHighlight(id: string): Promise<void> {
    const db = await getDB();
    await db.delete('highlights', id);
  },

  // Bookmarks
  async saveBookmark(bookmark: Bookmark): Promise<void> {
    const db = await getDB();
    await db.put('bookmarks', bookmark);
  },

  async getBookmarks(bookId: string): Promise<Bookmark[]> {
    const db = await getDB();
    const rows = await db.getAllFromIndex('bookmarks', 'by-bookId', bookId);
    return rows.map(parseBookmark).filter((b): b is Bookmark => b !== null);
  },

  async deleteBookmark(id: string): Promise<void> {
    const db = await getDB();
    await db.delete('bookmarks', id);
  },

  // Settings
  async getSettings(): Promise<ReaderSettings> {
    try {
      const db = await getDB();
      const saved = await db.get('settings', 'current');
      return saved ? { ...DEFAULT_SETTINGS, ...parseSettings(saved) } : DEFAULT_SETTINGS;
    } catch {
      return DEFAULT_SETTINGS;
    }
  },

  async saveSettings(settings: ReaderSettings): Promise<void> {
    const db = await getDB();
    await db.put('settings', settings, 'current');
  },
};
