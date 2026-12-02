import { unrefTimer } from '@/utils/timers';
import { DEFAULT_READING_SPEED_CPM } from '@/utils/readingTime';
import {
  clearAllBookReadingTimes,
  clearBookReadingTime,
  getPendingBookReadingSeconds,
} from '@/services/readingStats';
import { prepareBookForStorage } from '@/services/bookSource';
import {
  isCompatibleBook,
  mergeBackupAnnotations,
  mergeBackupBooks,
  parseLibraryBackup,
  portableBookMetadata,
  type LibraryBackupMode,
} from '@/services/libraryBackup';
import { libraryWriteQueue, settingsWriteQueue } from '@/utils/writeQueue';
import { openDB, DBSchema, IDBPDatabase, IDBPTransaction, StoreNames } from 'idb';
import { BACKUP_SCHEMA_VERSION, DB_SCHEMA_VERSION } from '../../shared/schemaVersions';
import { BookData, BookMetadata, Highlight, Bookmark, ReaderSettings } from '../types/reader';
import {
  DEFAULT_M3E_SEED,
  coverUrlSchema,
  parseBookmark,
  parseBookMetadata,
  parseHighlight,
  parseSettings,
  stagedBookProgressSchema,
  type LibraryBackup,
  type StagedBookProgress,
} from '@/schemas/reader';

export type { PendingProgressSnapshot, StagedBookProgress } from '@/schemas/reader';

interface StoredBookMetadata extends BookMetadata {
  // A metadata-only restore must survive a shelf open until the original is linked.
  portableSourceRequired?: true;
}

interface LumiReadDB extends DBSchema {
  books: {
    key: string;
    value: BookData;
    indexes: { 'by-lastRead': number };
  };
  bookMeta: {
    key: string;
    value: StoredBookMetadata;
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
const DB_VERSION = DB_SCHEMA_VERSION;
const PENDING_SETTINGS_KEY = 'lumiread:pending-settings';
const PENDING_SETTINGS_VERSION_KEY = 'lumiread:pending-settings-version';
const PENDING_PROGRESS_PREFIX = 'lumiread:pending-progress:';

interface ProgressWriteOptions {
  updatedAt: number;
  recovery?: boolean;
  signal?: AbortSignal;
  elapsedMs?: number;
}

function parseStagedProgress(raw: string, bookId: string): StagedBookProgress | undefined {
  const data: unknown = JSON.parse(raw);
  const parsed = stagedBookProgressSchema.safeParse(data);
  if (!parsed.success || parsed.data.bookId !== bookId) return undefined;
  const { currentLocation, chapterIndex } = parsed.data;
  return { ...parsed.data, currentLocation, chapterIndex };
}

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
  mermaidLook: 'classic',
  showCodeLineNumbers: false,
  m3eDynamicEnabled: false,
  m3eFollowCover: false,
  m3eSeed: DEFAULT_M3E_SEED,
  scriptConversion: 'off',
  writingMode: 'horizontal-tb',
  textReplaceRules: [],
  txtHeuristicUnwrap: true,
  cjkCornerQuotes: false,
  spoilerFreeToc: false,
  focusRulerEnabled: false,
  focusRulerHeight: 48,
  focusRulerDimOpacity: 0.35,
  bionicEmphasisEnabled: false,
  ambientSoundType: 'off',
  ambientSoundVolume: 0.25,
  enableGamepad: true,
  readingSpeedCpm: DEFAULT_READING_SPEED_CPM,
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

export class DatabaseVersionMismatchError extends Error {
  constructor(
    readonly supportedVersion: number,
    readonly diskVersion?: number,
  ) {
    super('本地数据库由更高版本的 LumiRead 创建');
    this.name = 'DatabaseVersionMismatchError';
  }
}

const DB_RECOVERY_KEY = 'lumiread:database-recovery';
const mismatchListeners = new Set<() => void>();
let databaseMismatch: DatabaseVersionMismatchError | null = null;

export function getDatabaseVersionMismatch(): DatabaseVersionMismatchError | null {
  return databaseMismatch;
}

export function subscribeDatabaseVersionMismatch(listener: () => void): () => void {
  mismatchListeners.add(listener);
  return () => mismatchListeners.delete(listener);
}

function publishDatabaseMismatch(error: DatabaseVersionMismatchError | null): void {
  databaseMismatch = error;
  for (const listener of mismatchListeners) listener();
}

export async function probeLocalDbVersion(): Promise<number> {
  let clearProbeTimeout: (() => void) | undefined;
  try {
    const probe = globalThis.indexedDB?.databases?.();
    if (!probe) return DB_VERSION;
    const databases = await Promise.race([
      probe,
      new Promise<undefined>(resolve => {
        const timer = setTimeout(() => resolve(undefined), 1_000);
        clearProbeTimeout = () => clearTimeout(timer);
      }),
    ]);
    return databases?.find(db => db.name === DB_NAME)?.version ?? DB_VERSION;
  } catch {
    return DB_VERSION;
  } finally {
    clearProbeTimeout?.();
  }
}

export async function detectDatabaseVersionMismatch(): Promise<void> {
  const version = await probeLocalDbVersion();
  if (version > DB_VERSION) {
    publishDatabaseMismatch(new DatabaseVersionMismatchError(DB_VERSION, version));
    return;
  }
  try {
    if (globalThis.localStorage?.getItem(DB_RECOVERY_KEY) === String(DB_VERSION)) {
      publishDatabaseMismatch(new DatabaseVersionMismatchError(DB_VERSION));
    }
  } catch {
    // Private browsing can disable localStorage while IndexedDB remains available.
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

export function computeBookWriteTimeoutMs(book: BookData): number {
  const bytes = (book.rawContent ? book.rawContent.length * 2 : 0) + (book.epubBlob?.size ?? 0);
  const extra = Math.ceil(bytes / (10 * 1024 * 1024)) * WRITE_TIMEOUT_PER_10MB_MS;
  return Math.min(STORAGE_WRITE_TIMEOUT_MS + extra, MAX_BOOK_WRITE_TIMEOUT_MS);
}

/** C-28：先中止事务再拒绝；成功路径同时等待请求与 tx.done。 */
async function runTransactionWithTimeout<T>(
  tx: { abort(): void; done: Promise<unknown> },
  timeoutMs: number,
  operation: () => Promise<T>,
  { elapsedMs = 0, signal }: { elapsedMs?: number; signal?: AbortSignal } = {},
): Promise<T> {
  const done = tx.done;
  const abort = (): boolean => {
    try {
      tx.abort();
      return true;
    } catch {
      // 正在提交或已结束的事务不能中止，必须由 tx.done 报告实际结果。
      return false;
    }
  };
  if (signal?.aborted) {
    void done.catch(() => {});
    abort();
    signal.throwIfAborted();
  }
  signal?.addEventListener('abort', abort, { once: true });

  let timedOut = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => {
        if (!abort()) return;
        timedOut = true;
        reject(new WriteAbortedError(timeoutMs));
      },
      Math.max(0, timeoutMs - elapsedMs),
    );
    unrefTimer(timer);
  });
  const task = Promise.all([Promise.resolve().then(operation), done]);
  try {
    const [value] = await Promise.race([task, timeout]);
    return value;
  } catch (error) {
    if (timedOut) throw new WriteAbortedError(timeoutMs);
    if (!signal?.aborted) abort();
    throw error;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
  }
}

/** 从完整 BookData 提取轻量 BookMetadata（剔除大字段与临时 blob: 封面）。 */
function toBookMetadata(book: BookData): BookMetadata {
  const { rawContent: _rawContent, epubBlob: _epubBlob, coverUrl, ...meta } = book;
  return coverUrl && coverUrlSchema.safeParse(coverUrl).success ? { ...meta, coverUrl } : meta;
}

function mergeBookReadingHistory(book: BookMetadata, previous?: BookMetadata): BookMetadata {
  const seconds = Math.max(
    book.totalReadingSeconds ?? 0,
    previous?.totalReadingSeconds ?? 0,
    getPendingBookReadingSeconds(book.id),
  );
  const finishedAt = previous?.finishedAt ?? book.finishedAt;
  if (seconds > 0) book.totalReadingSeconds = seconds;
  if (finishedAt !== undefined) book.finishedAt = finishedAt;
  return book;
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
      async err => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (err && typeof err === 'object' && 'name' in err && err.name === 'VersionError') {
          const version = await probeLocalDbVersion();
          const error = new DatabaseVersionMismatchError(
            DB_VERSION,
            version > DB_VERSION ? version : undefined,
          );
          publishDatabaseMismatch(error);
          reject(error);
        } else reject(err);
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

let recoveringDatabase = false;

/** The recovery page validates a backup and asks for explicit confirmation before calling this. */
export async function restoreDowngradedDatabase(
  raw: string,
  onBlocked: () => void,
  portable = false,
): Promise<void> {
  if (!databaseMismatch || recoveringDatabase) throw new Error('当前无法重置数据库');
  const backup = parseLibraryBackup(raw, portable);
  recoveringDatabase = true;
  try {
    await Promise.all([settingsWriteQueue.flushBarrier(), libraryWriteQueue.flushBarrier()]);
    await dbPromise?.then(database => database.close()).catch(() => {});
    dbPromise = null;
    try {
      globalThis.localStorage?.setItem(DB_RECOVERY_KEY, String(DB_VERSION));
    } catch {
      // The validated backup remains available independently of localStorage.
    }
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.deleteDatabase(DB_NAME);
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error ?? new Error('重置数据库失败'));
      request.onblocked = onBlocked;
    });
    await StorageService.importLibraryBackup(backup, 'replace', undefined, portable);
    try {
      const staged = globalThis.localStorage;
      if (staged) {
        for (let i = staged.length - 1; i >= 0; i--) {
          const key = staged.key(i);
          if (key?.startsWith(PENDING_PROGRESS_PREFIX)) staged.removeItem(key);
        }
        staged.removeItem(PENDING_SETTINGS_KEY);
        staged.removeItem(PENDING_SETTINGS_VERSION_KEY);
        staged.removeItem(DB_RECOVERY_KEY);
      }
    } catch {
      // Restored records have already committed to IndexedDB.
    }
    publishDatabaseMismatch(null);
  } finally {
    recoveringDatabase = false;
  }
}

const LEGACY_MIGRATION_BATCH_SIZE = 5;
const migrationComplete = new WeakSet<IDBPDatabase<LumiReadDB>>();
const pendingMigrations = new WeakMap<IDBPDatabase<LumiReadDB>, Promise<void>>();

async function migrateLegacyBooks(db: IDBPDatabase<LumiReadDB>): Promise<void> {
  const metaIds = new Set(await db.getAllKeys('bookMeta'));
  const legacyIds = (await db.getAllKeysFromIndex('books', 'by-lastRead')).filter(
    id => !metaIds.has(id),
  );
  for (let offset = 0; offset < legacyIds.length; offset += LEGACY_MIGRATION_BATCH_SIZE) {
    const batch = legacyIds.slice(offset, offset + LEGACY_MIGRATION_BATCH_SIZE);
    const tx = db.transaction(['bookMeta', 'books'], 'readwrite');
    await runTransactionWithTimeout(tx, STORAGE_WRITE_TIMEOUT_MS, async () => {
      const metas = tx.objectStore('bookMeta');
      for (const id of batch) {
        // 两个 store 在同一事务内重查：不能复活已删除的书，也不能覆盖新写入的元数据。
        if ((await metas.getKey(id)) !== undefined) continue;
        const book = await tx.objectStore('books').get(id);
        if (!book) continue;
        const meta = parseBookMetadata(toBookMetadata(book));
        if (meta) await metas.put(meta);
        else
          console.warn(
            `LumiRead storage: skipped invalid legacy books record during migration (id=${id})`,
          );
      }
    });
  }
  migrationComplete.add(db);
}

function finishLegacyMigration(db: IDBPDatabase<LumiReadDB>): Promise<void> | undefined {
  if (migrationComplete.has(db)) return;
  const pending = pendingMigrations.get(db);
  if (pending) return pending;
  const migration = migrateLegacyBooks(db).finally(() => pendingMigrations.delete(db));
  pendingMigrations.set(db, migration);
  return migration;
}

/** 统一计入开库耗时并在建事务前后检查取消信号，维持事务超时早于写队列超时的不变量。 */
async function withWriteTx<Names extends StoreNames<LumiReadDB>[], T>(
  storeNames: Names,
  timeoutMs: number,
  operation: (tx: IDBPTransaction<LumiReadDB, Names, 'readwrite'>) => Promise<T>,
  { signal, initialElapsedMs = 0 }: { signal?: AbortSignal; initialElapsedMs?: number } = {},
): Promise<T> {
  signal?.throwIfAborted();
  const startedAt = performance.now();
  const db = await getDB();
  signal?.throwIfAborted();
  const tx = db.transaction(storeNames, 'readwrite');
  return runTransactionWithTimeout(tx, timeoutMs, () => operation(tx), {
    elapsedMs: initialElapsedMs + (performance.now() - startedAt),
    signal,
  });
}

type BackupTransaction = IDBPTransaction<
  LumiReadDB,
  ['books', 'bookMeta', 'highlights', 'bookmarks', 'settings'],
  'readwrite'
>;

async function replaceBackupBooks(tx: BackupTransaction, backup: LibraryBackup): Promise<void> {
  const metaStore = tx.objectStore('bookMeta');
  const payloadStore = tx.objectStore('books');
  const [localBooks, payloadIds] = await Promise.all([
    metaStore.getAll(),
    payloadStore.getAllKeys(),
  ]);
  const localById = new Map(localBooks.map(book => [book.id, parseBookMetadata(book)]));
  const payloadKeys = new Set(payloadIds);
  const retainedPayloadIds = new Set<string>();
  const books = backup.books.map((raw): StoredBookMetadata => {
    const incoming = portableBookMetadata(raw);
    const local = localById.get(incoming.id);
    if (!local || !isCompatibleBook(local, incoming)) {
      return { ...incoming, portableSourceRequired: true };
    }
    retainedPayloadIds.add(incoming.id);
    return {
      ...incoming,
      sourcePath: local.sourcePath,
      sourceToken: local.sourceToken,
      portableSourceRequired: payloadKeys.has(incoming.id) || local.sourceToken ? undefined : true,
    };
  });
  await metaStore.clear();
  await Promise.all([
    ...payloadIds.filter(id => !retainedPayloadIds.has(id)).map(id => payloadStore.delete(id)),
    ...books.map(book => metaStore.put(book)),
  ]);
}

async function restoreBackup(
  tx: BackupTransaction,
  backup: LibraryBackup,
  mode: LibraryBackupMode,
): Promise<void> {
  const highlights = tx.objectStore('highlights');
  const bookmarks = tx.objectStore('bookmarks');
  const settings = tx.objectStore('settings');
  const metaStore = tx.objectStore('bookMeta');
  if (mode === 'replace') {
    await Promise.all([
      replaceBackupBooks(tx, backup),
      highlights.clear(),
      bookmarks.clear(),
      settings.clear(),
    ]);
    await Promise.all([
      ...backup.highlights.map(row => highlights.put(row)),
      ...backup.bookmarks.map(row => bookmarks.put(row)),
      backup.settings && settings.put({ ...DEFAULT_SETTINGS, ...backup.settings }, 'current'),
    ]);
    return;
  }

  const [localBooks, payloadIds, localHighlights, localBookmarks, localSettings] =
    await Promise.all([
      metaStore.getAll(),
      tx.objectStore('books').getAllKeys(),
      backup.highlights.length ? highlights.getAll() : [],
      backup.bookmarks.length ? bookmarks.getAll() : [],
      backup.settings && settings.get('current'),
    ]);
  const { books, bookIds } = mergeBackupBooks(
    localBooks.map(parseBookMetadata).filter(book => book !== null),
    backup.books,
    new Set([...payloadIds, ...localBooks.map(book => book.id)]),
  );
  const payloadKeys = new Set(payloadIds);
  await Promise.all([
    ...books.map(book =>
      metaStore.put({
        ...book,
        portableSourceRequired: payloadKeys.has(book.id) || book.sourceToken ? undefined : true,
      }),
    ),
    ...mergeBackupAnnotations(localHighlights, backup.highlights, bookIds).map(row =>
      highlights.put(row),
    ),
    ...mergeBackupAnnotations(localBookmarks, backup.bookmarks, bookIds).map(row =>
      bookmarks.put(row),
    ),
    backup.settings &&
      settings.put(
        { ...DEFAULT_SETTINGS, ...parseSettings(localSettings), ...backup.settings },
        'current',
      ),
  ]);
}

export const StorageService = {
  async saveBook(book: BookData, signal?: AbortSignal): Promise<void> {
    book = prepareBookForStorage(book);
    const cleanMeta = toBookMetadata(book);
    const cleanBook: BookData = {
      ...cleanMeta,
      rawContent: book.rawContent,
      epubBlob: book.epubBlob,
    };

    // Persist full book data and lightweight metadata atomically so a quota or
    // I/O failure cannot leave the shelf with a full record but no metadata.
    await withWriteTx(
      ['books', 'bookMeta'],
      computeBookWriteTimeoutMs(book),
      async tx => {
        await tx.objectStore('books').put(cleanBook);
        const store = tx.objectStore('bookMeta');
        await store.put(mergeBookReadingHistory(cleanMeta, await store.get(book.id)));
      },
      { signal },
    );
  },

  /**
   * 书架资料、封面与打开时间只写轻量 bookMeta，避免重写正文。
   *
   * handleSelectBook 每次点书架只需刷新 lastReadAt/合并后的进度；复用
   * saveBook 会把 50MB 文本结构化克隆并整条重写，还会长时间占住全局写队列。
   * books 内的进度/lastReadAt 故意保持滞后，读取侧以 bookMeta 为准。
   */
  async saveBookMeta(book: BookData, signal?: AbortSignal): Promise<void> {
    await withWriteTx(
      ['bookMeta'],
      STORAGE_WRITE_TIMEOUT_MS,
      async tx => {
        const store = tx.objectStore('bookMeta');
        const previous = await store.get(book.id);
        const metadata: StoredBookMetadata = mergeBookReadingHistory(
          toBookMetadata(book),
          previous,
        );
        if (previous?.portableSourceRequired && !metadata.sourceToken) {
          metadata.portableSourceRequired = true;
        }
        await store.put(metadata);
      },
      { signal },
    );
  },

  async getBook(id: string): Promise<BookData | undefined> {
    const db = await getDB();
    return db.get('books', id);
  },

  async hasBook(id: string): Promise<boolean> {
    const db = await getDB();
    return (await db.getKey('books', id)) !== undefined;
  },

  async getBookMeta(id: string): Promise<BookMetadata | undefined> {
    const db = await getDB();
    return parseBookMetadata(await db.get('bookMeta', id)) ?? undefined;
  },

  async needsPortableBookSource(id: string): Promise<boolean> {
    const db = await getDB();
    return (await db.get('bookMeta', id))?.portableSourceRequired === true;
  },

  async findPortableBookByFingerprint(
    format: BookMetadata['format'],
    fingerprints: readonly string[],
  ): Promise<BookMetadata | undefined> {
    const db = await getDB();
    const candidates = await db.getAll('bookMeta');
    for (const book of candidates) {
      if (
        book.portableSourceRequired &&
        book.format === format &&
        book.contentFingerprint &&
        fingerprints.includes(book.contentFingerprint)
      ) {
        const parsed = parseBookMetadata(book);
        if (parsed) return parsed;
      }
    }
  },

  /** 按绝对路径直查书架条目（v3 by-sourcePath 索引），供 Electron 打开路径复用 id。 */
  async getBookMetaByPath(sourcePath: string): Promise<BookMetadata | undefined> {
    const db = await getDB();
    return (
      parseBookMetadata(await db.getFromIndex('bookMeta', 'by-sourcePath', sourcePath)) ?? undefined
    );
  },

  async getAllBooks(): Promise<BookMetadata[]> {
    const db = await getDB();
    const migration = finishLegacyMigration(db);
    if (migration) await migration;
    const metas = await db.getAllFromIndex('bookMeta', 'by-lastRead');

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

  async exportLibraryBackup(): Promise<LibraryBackup> {
    await Promise.all([settingsWriteQueue.flushBarrier(), libraryWriteQueue.flushBarrier()]);
    const db = await getDB();
    await finishLegacyMigration(db);
    const tx = db.transaction(['bookMeta', 'highlights', 'bookmarks', 'settings']);
    const [metas, highlights, bookmarks, settings] = await Promise.all([
      tx.objectStore('bookMeta').getAll(),
      tx.objectStore('highlights').getAll(),
      tx.objectStore('bookmarks').getAll(),
      tx.objectStore('settings').get('current'),
      tx.done,
    ]);
    const books = metas
      .map(parseBookMetadata)
      .filter(book => book !== null)
      .map(portableBookMetadata);
    const bookIds = new Set(books.map(book => book.id));
    return {
      schemaVersion: BACKUP_SCHEMA_VERSION,
      exportedAt: new Date().toISOString(),
      books,
      highlights: highlights
        .map(parseHighlight)
        .filter((row): row is Highlight => row !== null && bookIds.has(row.bookId)),
      bookmarks: bookmarks
        .map(parseBookmark)
        .filter((row): row is Bookmark => row !== null && bookIds.has(row.bookId)),
      ...(settings === undefined ? {} : { settings: parseSettings(settings) }),
    };
  },

  async importLibraryBackup(
    raw: unknown,
    mode: LibraryBackupMode,
    signal?: AbortSignal,
    portable = false,
  ): Promise<void> {
    signal?.throwIfAborted();
    const backup = parseLibraryBackup(raw, portable);
    if (mode !== 'merge' && mode !== 'replace') throw new Error('备份恢复模式无效');
    await settingsWriteQueue.flushBarrier();
    signal?.throwIfAborted();
    await libraryWriteQueue.run(async librarySignal => {
      const libraryRestoreSignal = signal
        ? AbortSignal.any([signal, librarySignal])
        : librarySignal;
      libraryRestoreSignal.throwIfAborted();
      const startedAt = performance.now();
      await finishLegacyMigration(await getDB());
      libraryRestoreSignal.throwIfAborted();
      // Reserve the settings queue as well while the cross-store transaction runs.
      await settingsWriteQueue.run(settingsSignal =>
        withWriteTx(
          ['books', 'bookMeta', 'highlights', 'bookmarks', 'settings'],
          STORAGE_WRITE_TIMEOUT_MS,
          tx => restoreBackup(tx, backup, mode),
          {
            signal: AbortSignal.any([libraryRestoreSignal, settingsSignal]),
            initialElapsedMs: performance.now() - startedAt,
          },
        ),
      );
      if (mode === 'replace') clearAllBookReadingTimes();
    });
  },

  async deleteBook(id: string, signal?: AbortSignal): Promise<void> {
    await withWriteTx(
      ['books', 'bookMeta', 'highlights', 'bookmarks'],
      STORAGE_WRITE_TIMEOUT_MS,
      async tx => {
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
      },
      { signal },
    );
    clearBookReadingTime(id);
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

  /** 生命周期事件不能等 IndexedDB，按 bookId 同步暂存未确认的快照。 */
  stagePendingProgress(snapshot: StagedBookProgress): void {
    if (typeof window === 'undefined') return;
    try {
      const key = PENDING_PROGRESS_PREFIX + snapshot.bookId;
      const storage = window.localStorage;
      const raw = storage.getItem(key);
      let previous;
      if (raw !== null) {
        try {
          previous = parseStagedProgress(raw, snapshot.bookId);
        } catch (error) {
          console.warn('LumiRead storage: replacing invalid pending progress', error);
        }
      }
      if (!previous || previous.updatedAt <= snapshot.updatedAt) {
        storage.setItem(key, JSON.stringify(snapshot));
      }
    } catch (error) {
      console.warn('LumiRead storage: failed to stage pending progress', error);
    }
  },

  getPendingProgress(bookId?: string): StagedBookProgress[] {
    const snapshots: StagedBookProgress[] = [];
    if (typeof window === 'undefined') return snapshots;
    try {
      const storage = window.localStorage;
      const read = (id: string) => {
        try {
          const raw = storage.getItem(PENDING_PROGRESS_PREFIX + id);
          if (raw === null) return;
          const snapshot = parseStagedProgress(raw, id);
          if (snapshot) snapshots.push(snapshot);
        } catch (error) {
          console.warn('LumiRead storage: failed to read pending progress', error);
        }
      };
      if (bookId !== undefined) read(bookId);
      else {
        for (let i = 0; i < storage.length; i++) {
          const key = storage.key(i);
          if (key?.startsWith(PENDING_PROGRESS_PREFIX))
            read(key.slice(PENDING_PROGRESS_PREFIX.length));
        }
      }
    } catch (error) {
      console.warn('LumiRead storage: failed to access pending progress', error);
    }
    return snapshots;
  },

  clearAllPendingProgress(): void {
    if (typeof window === 'undefined') return;
    try {
      const storage = window.localStorage;
      for (let index = storage.length - 1; index >= 0; index--) {
        const key = storage.key(index);
        if (key?.startsWith(PENDING_PROGRESS_PREFIX)) storage.removeItem(key);
      }
    } catch (error) {
      console.warn('LumiRead storage: failed to clear pending progress', error);
    }
  },

  clearPendingProgress(bookId: string, acknowledged?: StagedBookProgress): void {
    if (typeof window === 'undefined') return;
    try {
      const storage = window.localStorage;
      const key = PENDING_PROGRESS_PREFIX + bookId;
      if (!acknowledged) {
        storage.removeItem(key);
        return;
      }
      const raw = storage.getItem(key);
      if (raw === null) return;
      let stored: StagedBookProgress | undefined;
      try {
        stored = parseStagedProgress(raw, bookId);
      } catch {
        stored = undefined;
      }
      if (
        !stored ||
        stored.updatedAt < acknowledged.updatedAt ||
        (stored.updatedAt === acknowledged.updatedAt &&
          stored.progress === acknowledged.progress &&
          stored.currentLocation === acknowledged.currentLocation &&
          stored.chapterIndex === acknowledged.chapterIndex)
      ) {
        storage.removeItem(key);
      }
    } catch (error) {
      console.warn('LumiRead storage: failed to clear pending progress', error);
    }
  },

  /** 调用方按 libraryWriteQueue 排序；事务成功后才确认暂存。 */
  async consumePendingProgress(snapshot: StagedBookProgress, signal?: AbortSignal): Promise<void> {
    signal?.throwIfAborted();
    const startedAt = performance.now();
    const db = await getDB();
    signal?.throwIfAborted();
    // 启动恢复可能早于 getAllBooks 运行：先补齐未迁移的旧书元数据，避免把合法进度误判为孤儿并删除。
    const migration = finishLegacyMigration(db);
    if (migration) await migration;
    signal?.throwIfAborted();
    await StorageService.updateProgress(
      snapshot.bookId,
      snapshot.progress,
      snapshot.currentLocation,
      snapshot.chapterIndex,
      {
        updatedAt: snapshot.updatedAt,
        recovery: true,
        signal,
        elapsedMs: performance.now() - startedAt,
      },
    );
    signal?.throwIfAborted();
    StorageService.clearPendingProgress(snapshot.bookId, snapshot);
  },

  async updateProgress(
    bookId: string,
    progress: number,
    currentLocation?: string,
    chapterIndex?: number,
    options?: ProgressWriteOptions,
  ): Promise<void> {
    // M1：进度节流写只更新轻量 bookMeta 记录。含 rawContent/epubBlob 的 books 大
    // 记录可达 50MB，读改写代价过高，且本方法由 persistProgress 以 1.5s 节流在滚动
    // 期间持续触发。books 内的进度字段延迟到整书保存（enqueueBookSave）时同步；
    // 读取侧（handleSelectBook）打开书籍时以 bookMeta 的进度为准覆盖旧值。
    await withWriteTx(
      ['bookMeta'],
      STORAGE_WRITE_TIMEOUT_MS,
      async tx => {
        const meta = await tx.objectStore('bookMeta').get(bookId);
        if (meta) {
          // 相同时间戳表示进度已提交，只需确认暂存；不要用旧位置重写它。
          if (options?.recovery && meta.lastReadAt >= options.updatedAt) return;
          const numericProgress = Number(progress);
          meta.readingProgress = Number.isFinite(numericProgress)
            ? Math.max(0, Math.min(100, Math.round(numericProgress * 100) / 100))
            : 0;
          meta.lastReadAt = Math.max(meta.lastReadAt, options?.updatedAt ?? Date.now());
          if (meta.readingProgress === 100) meta.finishedAt ??= meta.lastReadAt;
          if (currentLocation !== undefined) meta.currentLocation = currentLocation;
          if (chapterIndex !== undefined) meta.currentChapterIndex = chapterIndex;
          await tx.objectStore('bookMeta').put(mergeBookReadingHistory(meta));
        } else {
          // 与 saveHighlight/saveBookmark 孤儿告警同构：进度被丢弃必须可观测。
          console.warn(`updateProgress skipped: no bookMeta for "${bookId}"`);
        }
      },
      { signal: options?.signal, initialElapsedMs: options?.elapsedMs },
    );
  },

  // Highlights
  // 验证与写入必须在同一个 readwrite 事务内完成：若拆成两次事务，
  // “先验证书籍存在 → 后写入高亮”之间可能插入删书级联事务，重新引入孤儿数据。
  // 返回值语义：true=已落库；false=书籍已删被孤儿防御拦截（未落库），
  // 调用侧据此提示“未保存”，而非误报成功。
  async saveHighlight(
    highlight: Highlight,
    replacedIds: readonly string[] = [],
    signal?: AbortSignal,
  ): Promise<boolean> {
    return withWriteTx(
      ['highlights', 'bookMeta'],
      STORAGE_WRITE_TIMEOUT_MS,
      async tx => {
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
      },
      { signal },
    );
  },

  async getHighlights(bookId: string): Promise<Highlight[]> {
    const db = await getDB();
    const rows = await db.getAllFromIndex('highlights', 'by-bookId', bookId);
    return rows.map(parseHighlight).filter((h): h is Highlight => h !== null);
  },

  async getAllHighlights(): Promise<Highlight[]> {
    const db = await getDB();
    return (await db.getAll('highlights'))
      .map(parseHighlight)
      .filter(highlight => highlight !== null);
  },

  async deleteHighlight(id: string, signal?: AbortSignal): Promise<void> {
    await withWriteTx(
      ['highlights'],
      STORAGE_WRITE_TIMEOUT_MS,
      tx => tx.objectStore('highlights').delete(id),
      { signal },
    );
  },

  // Bookmarks
  // 与 saveHighlight 同理：跨 ['bookmarks','bookMeta'] 的单事务内验证书籍存在；
  // 返回 false 表示书籍已删未落库，调用侧据此提示而非误报成功。
  async saveBookmark(bookmark: Bookmark, signal?: AbortSignal): Promise<boolean> {
    return withWriteTx(
      ['bookmarks', 'bookMeta'],
      STORAGE_WRITE_TIMEOUT_MS,
      async tx => {
        const meta = await tx.objectStore('bookMeta').get(bookmark.bookId);
        if (!meta) {
          console.warn(
            `saveBookmark skipped: book "${bookmark.bookId}" no longer exists (orphan defense)`,
          );
          return false;
        }
        await tx.objectStore('bookmarks').put(bookmark);
        return true;
      },
      { signal },
    );
  },

  async getBookmarks(bookId: string): Promise<Bookmark[]> {
    const db = await getDB();
    const rows = await db.getAllFromIndex('bookmarks', 'by-bookId', bookId);
    return rows.map(parseBookmark).filter((b): b is Bookmark => b !== null);
  },

  async getAllBookmarks(): Promise<Bookmark[]> {
    const db = await getDB();
    return (await db.getAll('bookmarks')).map(parseBookmark).filter(bookmark => bookmark !== null);
  },

  async deleteBookmark(id: string, signal?: AbortSignal): Promise<void> {
    await withWriteTx(
      ['bookmarks'],
      STORAGE_WRITE_TIMEOUT_MS,
      tx => tx.objectStore('bookmarks').delete(id),
      { signal },
    );
  },

  // Settings 由调用方经 settingsWriteQueue 提交。
  /** 卸载时不能等待 IndexedDB，先同步暂存；加载前只暂存用户改动的字段。 */
  stagePendingSettings(settings: Partial<ReaderSettings>): string | undefined {
    try {
      const version = crypto.getRandomValues(new Uint32Array(4)).join('-');
      window.localStorage.setItem(PENDING_SETTINGS_VERSION_KEY, version);
      window.localStorage.setItem(PENDING_SETTINGS_KEY, JSON.stringify(settings));
      return version;
    } catch (error) {
      console.warn('LumiRead storage: failed to stage pending settings', error);
      return undefined;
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
  clearPendingSettings(settings: ReaderSettings, version?: string): void {
    try {
      if (version && window.localStorage.getItem(PENDING_SETTINGS_VERSION_KEY) !== version) return;
      if (window.localStorage.getItem(PENDING_SETTINGS_KEY) === JSON.stringify(settings)) {
        window.localStorage.removeItem(PENDING_SETTINGS_KEY);
        window.localStorage.removeItem(PENDING_SETTINGS_VERSION_KEY);
      }
    } catch (error) {
      console.warn('LumiRead storage: failed to clear pending settings', error);
    }
  },

  discardPendingSettings(): void {
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.removeItem(PENDING_SETTINGS_KEY);
      window.localStorage.removeItem(PENDING_SETTINGS_VERSION_KEY);
    } catch (error) {
      console.warn('LumiRead storage: failed to discard pending settings', error);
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

  async saveSettings(settings: ReaderSettings, signal?: AbortSignal): Promise<void> {
    await withWriteTx(
      ['settings'],
      STORAGE_WRITE_TIMEOUT_MS,
      tx => tx.objectStore('settings').put(settings, 'current'),
      { signal },
    );
  },
};
