import { unrefTimer } from '@/utils/timers';
import { prepareBookForStorage } from '@/services/bookSource';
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
    indexes: { 'by-lastRead': number; 'by-sourcePath': string };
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
const DB_VERSION = 3;
const PENDING_SETTINGS_KEY = 'lumiread:pending-settings';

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
  txtHeuristicUnwrap: true,
  cjkCornerQuotes: false,
  spoilerFreeToc: false,
  ttsRate: 1,
  ttsPitch: 1,
};

let dbPromise: Promise<IDBPDatabase<LumiReadDB>> | null = null;

/**
 * C-28：IDB 写事务超时中止错误。
 *
 * 写事务在超时后会调用 tx.abort() 并抛本错误——事务确定未提交，
 * 调用方可以据此放心回滚内存/墓碑状态（区别于队列层 WriteTimeoutError 的
 * “结果未知”）。
 */
export class WriteAbortedError extends Error {
  readonly timeoutMs: number;

  constructor(timeoutMs: number) {
    super(`IndexedDB write aborted after ${timeoutMs}ms timeout`);
    this.name = 'WriteAbortedError';
    this.timeoutMs = timeoutMs;
  }
}

/**
 * B-09：IndexedDB 首次开库超时错误。
 *
 * openDB() 在「被其他窗口/标签页阻塞」时可能永远 pending。此错误表示本地存储
 * 当前不可用（区别于「没有存过」或「记录损坏」），调用方必须显式降级并提示用户，
 * 不能把默认值当作已读取的数据。
 */
export class StorageUnavailableError extends Error {
  readonly timeoutMs: number;

  constructor(message: string, timeoutMs: number) {
    super(message);
    this.name = 'StorageUnavailableError';
    this.timeoutMs = timeoutMs;
  }
}

/** B-09：首次开库的一次性超时（10s），超时后 reject StorageUnavailableError。 */
export const OPEN_DB_TIMEOUT_MS = 10_000;

/**
 * 单个 IndexedDB 写事务的基础超时。略小于写队列的 30s 默认超时，使
 * tx.abort() 先于队列层 WriteTimeoutError 发生，结果因此是确定的。
 */
export const STORAGE_WRITE_TIMEOUT_MS = 25000;

/** 大书整存按体积放大：每 10MB 追加 5s（结构化克隆/序列化成本随内容增长）。 */
const WRITE_TIMEOUT_PER_10MB_MS = 5000;
/** 单次事务超时上限，避免异常体积把计时器放大到不可控。 */
const MAX_BOOK_WRITE_TIMEOUT_MS = 120000;

function bookWriteTimeoutMs(book: BookData): number {
  const bytes = (book.rawContent ? book.rawContent.length * 2 : 0) + (book.epubBlob?.size ?? 0);
  const extra = Math.ceil(bytes / (10 * 1024 * 1024)) * WRITE_TIMEOUT_PER_10MB_MS;
  return Math.min(STORAGE_WRITE_TIMEOUT_MS + extra, MAX_BOOK_WRITE_TIMEOUT_MS);
}

/**
 * C-28：在超时后 abort 事务，并等待 tx.done —— 超时后拒绝 WriteAbortedError，
 * 事务本身也会被取消，不再拖住后续排队事务（“每次 30s 雪崩”的根因）。
 */
async function runTransactionWithTimeout<T>(
  tx: { abort(): void; done: Promise<unknown> },
  timeoutMs: number,
  operation: () => Promise<T>,
): Promise<T> {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    const [value] = await Promise.all([Promise.resolve().then(operation), tx.done]);
    return value;
  }

  let timedOut = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      timedOut = true;
      try {
        tx.abort();
      } catch {
        // 事务可能已经完成/中止；此时以超时错误语义为准。
      }
      reject(new WriteAbortedError(timeoutMs));
    }, timeoutMs);
    unrefTimer(timer);
  });
  const clear = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };
  const task = (async () => {
    // 同时观察请求与事务的拒绝；abort 会让两者分别失败，不能漏接 tx.done。
    const [value] = await Promise.all([Promise.resolve().then(operation), tx.done]);
    return value;
  })();

  try {
    return await Promise.race([task, timeout]);
  } catch (err) {
    // abort 会让在途请求以 AbortError 拒绝；超时语义优先，统一映射为
    // WriteAbortedError，调用方无需区分底层异常形状。
    if (timedOut) throw new WriteAbortedError(timeoutMs);
    try {
      tx.abort();
    } catch {
      // 事务可能已完成/中止。请求失败时仍需尽力取消，避免部分写入提交。
    }
    throw err;
  } finally {
    clear();
  }
}

/** 从完整 BookData 提取轻量 BookMetadata（剔除大字段与临时 blob: 封面）。 */
function toBookMetadata(book: BookData): BookMetadata {
  const { rawContent: _rawContent, epubBlob: _epubBlob, coverUrl, ...meta } = book;
  return coverUrl && !coverUrl.startsWith('blob:') ? { ...meta, coverUrl } : meta;
}

/** B-09：设置读取结果的显式三态（ok=读到了；empty=确实没存过；error=读取失败）。 */
export interface SettingsReadResult {
  status: 'ok' | 'empty' | 'error';
  settings: ReaderSettings;
  error?: unknown;
}

/** B-09：打开数据库并施加一次性开库超时；超时/失败后清空缓存以便下次重试。 */
function openDatabaseWithTimeout(): Promise<IDBPDatabase<LumiReadDB>> {
  const openPromise = openDB<LumiReadDB>(DB_NAME, DB_VERSION, {
    upgrade(db, _oldVersion, _newVersion, transaction) {
      if (!db.objectStoreNames.contains('books')) {
        const bookStore = db.createObjectStore('books', { keyPath: 'id' });
        bookStore.createIndex('by-lastRead', 'lastReadAt');
      }
      if (!db.objectStoreNames.contains('bookMeta')) {
        const metaStore = db.createObjectStore('bookMeta', { keyPath: 'id' });
        metaStore.createIndex('by-lastRead', 'lastReadAt');
        metaStore.createIndex('by-sourcePath', 'sourcePath');
      } else {
        // v2 → v3：为已存在的 bookMeta store 补建 by-sourcePath 索引，
        // Electron 打开文件时按绝对路径直查书架条目，避免全表扫描。
        const metaStore = transaction.objectStore('bookMeta');
        if (!metaStore.indexNames.contains('by-sourcePath')) {
          metaStore.createIndex('by-sourcePath', 'sourcePath');
        }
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
    blocked() {
      // 本连接要打开的版本被磁盘上更高的版本阻塞（如另一窗口已升级数据库）。
      console.warn(
        'LumiRead storage: opening the database is blocked by another connection. Close other LumiRead windows and retry.',
      );
    },
    blocking() {
      // 另一个连接请求升级或删除本数据库：立即关闭当前连接解除阻塞，
      // 并置空 dbPromise，让下一次 StorageService 调用重新建立连接。
      void dbPromise?.then(db => db.close()).catch(() => {});
      dbPromise = null;
    },
    terminated() {
      // 浏览器异常终止了连接（非 db.close()）：置空缓存以便下次调用重连。
      dbPromise = null;
    },
  });

  return new Promise<IDBPDatabase<LumiReadDB>>((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      // 允许后续调用重新尝试开库（一次性超时，不是永久熔断）。
      dbPromise = null;
      reject(
        new StorageUnavailableError(
          `Opening IndexedDB timed out after ${OPEN_DB_TIMEOUT_MS}ms`,
          OPEN_DB_TIMEOUT_MS,
        ),
      );
      // 超时后才成功的底层 open 不能泄漏连接：成功即关闭（升级事务已跑完）。
      void openPromise.then(db => db.close()).catch(() => {});
    }, OPEN_DB_TIMEOUT_MS);
    unrefTimer(timer);

    openPromise.then(
      db => {
        if (settled) {
          db.close();
          return;
        }
        settled = true;
        clearTimeout(timer);
        resolve(db);
      },
      err => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

function getDB(): Promise<IDBPDatabase<LumiReadDB>> {
  if (!dbPromise) {
    dbPromise = openDatabaseWithTimeout().catch(err => {
      dbPromise = null;
      throw err;
    });
  }
  return dbPromise;
}

export const StorageService = {
  async saveBook(book: BookData): Promise<void> {
    book = prepareBookForStorage(book);
    const db = await getDB();
    // Do not persist transient blob: URLs across application restarts
    const { coverUrl, rawContent, epubBlob, ...meta } = book;
    const cleanBook: BookData =
      coverUrl && !coverUrl.startsWith('blob:')
        ? { ...meta, coverUrl, rawContent, epubBlob }
        : { ...meta, rawContent, epubBlob };
    const cleanMeta = toBookMetadata(book);

    // Persist full book data and lightweight metadata atomically so a quota or
    // I/O failure cannot leave the shelf with a full record but no metadata.
    const tx = db.transaction(['books', 'bookMeta'], 'readwrite');
    await runTransactionWithTimeout(tx, bookWriteTimeoutMs(book), async () => {
      await tx.objectStore('books').put(cleanBook);
      await tx.objectStore('bookMeta').put(cleanMeta);
    });
  },

  /**
   * B-23：只写轻量 bookMeta，不动含 rawContent/epubBlob 的 books 大记录。
   *
   * handleSelectBook 每次点书架只需刷新 lastReadAt/合并后的进度；复用
   * saveBook 会把 50MB 文本结构化克隆并整条重写，还会长时间占住全局写队列。
   * books 内的进度/lastReadAt 故意保持滞后，读取侧以 bookMeta 为准。
   */
  async saveBookMeta(book: BookData): Promise<void> {
    const db = await getDB();
    const tx = db.transaction(['bookMeta'], 'readwrite');
    await runTransactionWithTimeout(tx, STORAGE_WRITE_TIMEOUT_MS, () =>
      tx.objectStore('bookMeta').put(toBookMetadata(book)),
    );
  },

  async getBook(id: string): Promise<BookData | undefined> {
    const db = await getDB();
    return db.get('books', id);
  },

  async getBookMeta(id: string): Promise<BookMetadata | undefined> {
    const db = await getDB();
    return db.get('bookMeta', id);
  },

  /** 按绝对路径直查书架条目（v3 by-sourcePath 索引），供 Electron 打开路径复用 id。 */
  async getBookMetaByPath(sourcePath: string): Promise<BookMetadata | undefined> {
    const db = await getDB();
    return db.getFromIndex('bookMeta', 'by-sourcePath', sourcePath);
  },

  async getAllBooks(): Promise<BookMetadata[]> {
    const db = await getDB();
    const metas = await db.getAllFromIndex('bookMeta', 'by-lastRead');

    // L3：按 books 与 bookMeta 的 key 差集补齐懒迁移（bookMeta store 建立前
    // 的旧库数据，或历史迁移中途崩溃后剩余的记录）。旧逻辑仅在 bookMeta
    // 完全为空时才触发迁移，一旦部分迁移中断，剩余记录将永远无法补齐。
    // 性能：差集只需键不需值。books 大记录（rawContent 可达 50MB、epubBlob 无上限）
    // 在已迁移的热路径上完全不被反序列化；仅当存在未迁移记录时才按键读取它们。
    const metaIds = new Set(metas.map(m => m.id));
    const bookKeys = await db.getAllKeysFromIndex('books', 'by-lastRead');
    const unmigratedIds = bookKeys.filter(id => !metaIds.has(id));
    if (unmigratedIds.length > 0) {
      // 防御与 saveHighlight/saveBookmark 同构：验证与写入必须在同一个 readwrite
      // 事务内完成。若拆成两次事务（键扫描时拿到旧键 → 删书级联先落库 → 迁移后写入），
      // 会把已删书的 meta 复活成幽灵书架条目（meta 存在但 books 已删，点击后
      // getBook 返回 undefined 静默失败）。迁移写入前同样过一遍读取路径同款的
      // parseBookMetadata 校验，无效旧记录只告警跳过、不落库。
      const tx = db.transaction(['bookMeta', 'books'], 'readwrite');
      await runTransactionWithTimeout(tx, STORAGE_WRITE_TIMEOUT_MS, async () => {
        for (const id of unmigratedIds) {
          const book = await tx.objectStore('books').get(id);
          if (!book) continue;
          const parsed = parseBookMetadata(toBookMetadata(book));
          if (!parsed) {
            console.warn(
              `LumiRead storage: skipped invalid legacy books record during migration (id=${id})`,
            );
            continue;
          }
          await tx.objectStore('bookMeta').put(parsed);
          metas.push(parsed);
        }
      });
    }

    // L3：无效记录不再静默丢弃——输出含 id 的一次性告警便于排查数据损坏。
    return metas
      .sort((a, b) => b.lastReadAt - a.lastReadAt)
      .map(meta => {
        const parsed = parseBookMetadata(meta);
        if (!parsed) {
          console.warn(
            `LumiRead storage: dropped invalid bookMeta record (id=${String(meta?.id)})`,
          );
        }
        return parsed;
      })
      .filter((b): b is BookMetadata => b !== null);
  },

  async deleteBook(id: string): Promise<void> {
    const db = await getDB();
    const tx = db.transaction(['books', 'bookMeta', 'highlights', 'bookmarks'], 'readwrite');

    await runTransactionWithTimeout(tx, STORAGE_WRITE_TIMEOUT_MS, async () => {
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
    });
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
    // M1：进度节流写只更新轻量 bookMeta 记录。含 rawContent/epubBlob 的 books 大
    // 记录可达 50MB，读改写代价过高，且本方法由 persistProgress 以 1.5s 节流在滚动
    // 期间持续触发。books 内的进度字段延迟到整书保存（enqueueBookSave）时同步；
    // 读取侧（handleSelectBook）打开书籍时以 bookMeta 的进度为准覆盖旧值。
    const tx = db.transaction(['bookMeta'], 'readwrite');
    await runTransactionWithTimeout(tx, STORAGE_WRITE_TIMEOUT_MS, async () => {
      const meta = await tx.objectStore('bookMeta').get(bookId);
      if (meta) {
        const numericProgress = Number(progress);
        meta.readingProgress = Number.isFinite(numericProgress)
          ? Math.max(0, Math.min(100, Math.round(numericProgress * 100) / 100))
          : 0;
        meta.lastReadAt = Date.now();
        if (currentLocation !== undefined) meta.currentLocation = currentLocation;
        if (chapterIndex !== undefined) meta.currentChapterIndex = chapterIndex;
        await tx.objectStore('bookMeta').put(meta);
      } else {
        // 与 saveHighlight/saveBookmark 孤儿告警同构：进度被丢弃必须可观测。
        console.warn(`updateProgress skipped: no bookMeta for "${bookId}"`);
      }
    });
  },

  // Highlights
  // 验证与写入必须在同一个 readwrite 事务内完成：若拆成两次事务，
  // “先验证书籍存在 → 后写入高亮”之间可能插入删书级联事务，重新引入孤儿数据。
  // 返回值语义：true=已落库；false=书籍已删被孤儿防御拦截（未落库），
  // 调用侧据此提示“未保存”，而非误报成功。
  async saveHighlight(highlight: Highlight, replacedIds: readonly string[] = []): Promise<boolean> {
    const db = await getDB();
    const tx = db.transaction(['highlights', 'bookMeta'], 'readwrite');
    return runTransactionWithTimeout(tx, STORAGE_WRITE_TIMEOUT_MS, async () => {
      const meta = await tx.objectStore('bookMeta').get(highlight.bookId);
      if (!meta) {
        console.warn(
          `saveHighlight skipped: book "${highlight.bookId}" no longer exists (orphan defense)`,
        );
        return false;
      }
      const store = tx.objectStore('highlights');
      await store.put(highlight);
      // Save and merge in one transaction. Never delete another book's entries.
      for (const id of replacedIds) {
        if (id === highlight.id) continue;
        const previous = await store.get(id);
        if (previous?.bookId === highlight.bookId) await store.delete(id);
      }
      return true;
    });
  },

  async getHighlights(bookId: string): Promise<Highlight[]> {
    const db = await getDB();
    const rows = await db.getAllFromIndex('highlights', 'by-bookId', bookId);
    return rows.map(parseHighlight).filter((h): h is Highlight => h !== null);
  },

  async deleteHighlight(id: string): Promise<void> {
    const db = await getDB();
    const tx = db.transaction(['highlights'], 'readwrite');
    await runTransactionWithTimeout(tx, STORAGE_WRITE_TIMEOUT_MS, () =>
      tx.objectStore('highlights').delete(id),
    );
  },

  // Bookmarks
  // 与 saveHighlight 同理：跨 ['bookmarks','bookMeta'] 的单事务内验证书籍存在；
  // 返回 false 表示书籍已删未落库，调用侧据此提示而非误报成功。
  async saveBookmark(bookmark: Bookmark): Promise<boolean> {
    const db = await getDB();
    const tx = db.transaction(['bookmarks', 'bookMeta'], 'readwrite');
    return runTransactionWithTimeout(tx, STORAGE_WRITE_TIMEOUT_MS, async () => {
      const meta = await tx.objectStore('bookMeta').get(bookmark.bookId);
      if (!meta) {
        console.warn(
          `saveBookmark skipped: book "${bookmark.bookId}" no longer exists (orphan defense)`,
        );
        return false;
      }
      await tx.objectStore('bookmarks').put(bookmark);
      return true;
    });
  },

  async getBookmarks(bookId: string): Promise<Bookmark[]> {
    const db = await getDB();
    const rows = await db.getAllFromIndex('bookmarks', 'by-bookId', bookId);
    return rows.map(parseBookmark).filter((b): b is Bookmark => b !== null);
  },

  async deleteBookmark(id: string): Promise<void> {
    const db = await getDB();
    const tx = db.transaction(['bookmarks'], 'readwrite');
    await runTransactionWithTimeout(tx, STORAGE_WRITE_TIMEOUT_MS, () =>
      tx.objectStore('bookmarks').delete(id),
    );
  },

  // Settings
  // 与其他写入一致，由调用方通过 serializedWriteQueue 提交，保证设置快照的顺序。
  /** 卸载时不能等待 IndexedDB，先同步暂存；加载前只暂存用户改动的字段。 */
  stagePendingSettings(settings: Partial<ReaderSettings>): void {
    try {
      window.localStorage.setItem(PENDING_SETTINGS_KEY, JSON.stringify(settings));
    } catch (error) {
      console.warn('LumiRead storage: failed to stage pending settings', error);
    }
  },

  getPendingSettings(): Partial<ReaderSettings> | null {
    try {
      const saved = window.localStorage.getItem(PENDING_SETTINGS_KEY);
      return saved === null ? null : parseSettings(JSON.parse(saved));
    } catch (error) {
      console.warn('LumiRead storage: failed to read pending settings', error);
      return null;
    }
  },

  /** 只清理本次已提交的快照，旧写入完成时不能删掉更新的卸载暂存。 */
  clearPendingSettings(settings: ReaderSettings): void {
    try {
      if (window.localStorage.getItem(PENDING_SETTINGS_KEY) === JSON.stringify(settings)) {
        window.localStorage.removeItem(PENDING_SETTINGS_KEY);
      }
    } catch (error) {
      console.warn('LumiRead storage: failed to clear pending settings', error);
    }
  },

  /**
   * B-09：设置读取的显式失败语义。
   *
   * 旧实现 `getSettings()` 吞掉所有错误并返回 DEFAULT_SETTINGS，调用方无法区分
   * “从没存过设置”与“读库失败”——会把默认值当成已读取值并可能回写覆盖用户设置。
   * 本方法三态返回：ok=读到了；empty=确实没有记录；error=读取失败（已 console.warn，
   * settings 只是兜底默认值，绝不能当“已读取”使用）。
   */
  async getSettingsResult(): Promise<SettingsReadResult> {
    try {
      const db = await getDB();
      const saved = await db.get('settings', 'current');
      if (!saved) {
        return { status: 'empty', settings: DEFAULT_SETTINGS };
      }
      return { status: 'ok', settings: { ...DEFAULT_SETTINGS, ...parseSettings(saved) } };
    } catch (error) {
      // 失败必须可观测，且不得伪装成“读到默认设置”。
      console.warn(
        'LumiRead storage: failed to read settings (defaults are NOT persisted state)',
        error,
      );
      return { status: 'error', settings: DEFAULT_SETTINGS, error };
    }
  },

  /**
   * B-09：兼容包装——保留旧调用方的返回形状（失败时回退默认值）。
   * 需要区分失败语义的调用方（如 UIContext）必须改用 getSettingsResult()。
   */
  async getSettings(): Promise<ReaderSettings> {
    return (await StorageService.getSettingsResult()).settings;
  },

  async saveSettings(settings: ReaderSettings): Promise<void> {
    const db = await getDB();
    const tx = db.transaction(['settings'], 'readwrite');
    await runTransactionWithTimeout(tx, STORAGE_WRITE_TIMEOUT_MS, () =>
      tx.objectStore('settings').put(settings, 'current'),
    );
  },
};
