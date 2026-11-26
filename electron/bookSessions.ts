import { createHash, randomBytes } from 'node:crypto';
import fs, { type FSWatcher, type Stats } from 'node:fs';
import type { FileHandle } from 'node:fs/promises';
import path from 'node:path';
import { decodeRelativeAssetPath } from '../shared/bookAssetPaths';
import {
  BOOK_ASSET_SCHEME,
  LOCAL_BOOK_CACHE_LIMIT_BYTES,
  type FileContentPayload,
} from '../shared/ipcContract';
import type { EpubBudgetExceededError } from '../shared/epubBudget';
import { openDiskEpubReader, type DiskEpubReader } from './diskEpubReader';
import { openLocalFile, readFilePayload, statOpenedFile } from './filePayload';
import { checkFileSizeLimit, isAllowedSourcePath, isHtmlArchivePath } from './policy';
import { isStrictlyInside, resolveScopedPath } from './scopedPaths';

const IMAGE_MIME = new Map([
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.gif', 'image/gif'],
  ['.webp', 'image/webp'],
  ['.avif', 'image/avif'],
  ['.bmp', 'image/bmp'],
  ['.ico', 'image/x-icon'],
  ['.svg', 'image/svg+xml'],
]);
const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
const DEBOUNCE_MS = 300;
const ASSET_URL = new RegExp(`^${BOOK_ASSET_SCHEME}://(md|epub)/([a-f0-9]{64})/([^?#]+)$`);
const IMAGE_SANDBOX =
  "sandbox; default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'";

interface BookSession {
  id: string;
  lifetime: AbortController;
  realPath?: string;
  assetRootDir?: string;
  vault?: VaultBookScope;
  kind?: 'md' | 'txt' | 'html' | 'epub';
  baseline?: string;
  epub?: DiskEpubReader;
  closeWatch?: () => void;
}

interface VaultBookScope {
  realPath: string;
  signal: AbortSignal;
}

interface BookSessionsOptions {
  onChanged?(id: string): void;
  onBudgetExceeded?(id: string, error: EpubBudgetExceededError): void;
  onError?(error: unknown): void;
  devOrigin?: string;
}

function statSignature(stat: Stats): string {
  return `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}`;
}

async function fingerprintDiskFile(
  handle: FileHandle,
  before: Stats,
  signal: AbortSignal,
  offlineArchive: ArrayBuffer | undefined,
) {
  const hash = createHash('sha256');
  const buffer = Buffer.allocUnsafe(256 * 1024);
  const offlineBytes = offlineArchive && new Uint8Array(offlineArchive);
  let offset = 0;
  while (offset < before.size) {
    signal.throwIfAborted();
    const { bytesRead } = await handle.read(
      buffer,
      0,
      Math.min(buffer.length, before.size - offset),
      offset,
    );
    if (!bytesRead) throw new Error('文件在读取时已截断');
    const chunk = buffer.subarray(0, bytesRead);
    hash.update(chunk);
    offlineBytes?.set(chunk, offset);
    offset += bytesRead;
  }
  if (statSignature(await handle.stat()) !== statSignature(before))
    throw new Error('文件内容在读取时已变化，请重试');
  return hash.digest('hex');
}

async function openDiskBook(
  realPath: string,
  session: BookSession,
  onFatal: (error: EpubBudgetExceededError) => void,
  cacheSmallEpub: boolean,
): Promise<FileContentPayload> {
  const signal = session.lifetime.signal;
  const handle = await openLocalFile(realPath);
  let transferred = false;
  try {
    const stat = await statOpenedFile(handle, realPath);
    checkFileSizeLimit(stat.size, true);
    const offlineArchive =
      cacheSmallEpub && stat.size <= LOCAL_BOOK_CACHE_LIMIT_BYTES
        ? new ArrayBuffer(stat.size)
        : undefined;
    const contentFingerprint = await fingerprintDiskFile(handle, stat, signal, offlineArchive);
    transferred = true;
    const epub = await openDiskEpubReader(handle, stat.size, {}, onFatal, signal);
    session.epub = epub;
    signal.throwIfAborted();
    if (statSignature(await statOpenedFile(handle, realPath)) !== statSignature(stat))
      throw new Error('文件内容在打开时已变化，请重试');
    return {
      name: path.basename(realPath),
      path: realPath,
      contentFingerprint,
      fileSize: stat.size,
      isBinary: true,
      sessionId: session.id,
      diskEpub: { sessionId: session.id, fileSize: stat.size, entries: epub.entries },
      ...(offlineArchive ? { offlineArchive } : {}),
    };
  } finally {
    if (!transferred) await handle.close();
  }
}

/** A directory watcher survives editors replacing the file inode on save. */
function watchSource(
  realPath: string,
  baseline: string | undefined,
  onChanged: () => void,
  onError: (error: unknown) => void,
): () => void {
  let watcher: FSWatcher | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  let version = 0;
  const basename = path.basename(realPath);
  const matches = (filename: string) =>
    process.platform === 'win32'
      ? filename.toLowerCase() === basename.toLowerCase()
      : filename === basename;

  function schedule(): void {
    if (stopped) return;
    const check = ++version;
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (!watcher) connect();
      void fs.promises
        .stat(realPath)
        .then(statSignature, error => {
          if (error?.code !== 'ENOENT') onError(error);
          return undefined;
        })
        .then(signature => {
          if (stopped || check !== version || baseline === signature) return;
          baseline = signature;
          onChanged();
        });
    }, DEBOUNCE_MS);
  }

  function reconnect(error: unknown): void {
    watcher?.close();
    watcher = undefined;
    if (!stopped) {
      onError(error);
      schedule();
    }
  }

  function connect(): void {
    try {
      watcher = fs.watch(path.dirname(realPath), { persistent: false }, (_event, filename) => {
        if (!filename || matches(filename)) schedule();
      });
      watcher.once('error', reconnect);
    } catch (error) {
      reconnect(error);
    }
  }

  connect();
  schedule();
  return () => {
    stopped = true;
    clearTimeout(timer);
    watcher?.close();
  };
}

async function serveMarkdownImage(
  session: BookSession,
  segments: string[],
  corsHeaders: Record<string, string>,
): Promise<Response> {
  const baseDir = session.assetRootDir;
  if (!baseDir) return new Response(null, { status: 404 });
  const realPath = await resolveScopedPath(baseDir, segments);
  const mime = IMAGE_MIME.get(path.extname(segments.at(-1) ?? '').toLowerCase());
  if (!mime || IMAGE_MIME.get(path.extname(realPath).toLowerCase()) !== mime)
    return new Response(null, { status: 404 });
  const handle = await openLocalFile(realPath);
  let streaming = false;
  try {
    const stat = await statOpenedFile(handle, realPath);
    if (stat.size > MAX_IMAGE_BYTES) return new Response(null, { status: 404 });
    session.lifetime.signal.throwIfAborted();
    const headers = {
      ...corsHeaders,
      'Content-Type': mime,
      'Content-Length': String(stat.size),
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-store',
      ...(mime === 'image/svg+xml' ? { 'Content-Security-Policy': IMAGE_SANDBOX } : {}),
    };
    if (stat.size === 0) return new Response(null, { headers });
    const stream = handle.createReadStream({ end: stat.size - 1, signal: session.lifetime.signal });
    const iterator: AsyncIterator<Uint8Array<ArrayBuffer>> = stream[Symbol.asyncIterator]();
    const body = new ReadableStream({
      async pull(controller) {
        const chunk = await iterator.next();
        if (chunk.done) controller.close();
        else controller.enqueue(chunk.value);
      },
      cancel() {
        stream.destroy();
      },
    });
    const response = new Response(body, { headers });
    streaming = true;
    return response;
  } finally {
    if (!streaming) await handle.close();
  }
}

export function createBookSessions(options: BookSessionsOptions = {}) {
  const sessions = new Map<string, BookSession>();
  let active: string | null = null;
  let prepare = Promise.resolve();
  const reportError = options.onError ?? console.error;

  async function release(id: string): Promise<void> {
    const session = sessions.get(id);
    if (!session) return;
    sessions.delete(id);
    if (active === id) active = null;
    session.closeWatch?.();
    session.lifetime.abort();
    await session.epub?.close();
  }

  function clear(): Promise<void> {
    return Promise.all([...sessions.keys()].map(release)).then(() => undefined);
  }

  async function open(
    filePath: string,
    {
      authorizePath,
      cacheSmallEpub = false,
      vault,
    }: {
      authorizePath?: (realPath: string) => boolean;
      cacheSmallEpub?: boolean;
      vault?: VaultBookScope;
    } = {},
  ): Promise<FileContentPayload & { sessionId: string }> {
    vault?.signal.throwIfAborted();
    const retired = [...sessions.keys()].filter(id => id !== active).map(release);
    const id = randomBytes(32).toString('hex');
    const session: BookSession = { id, lifetime: new AbortController(), vault };
    sessions.set(id, session);
    const signal = session.lifetime.signal;
    const revoke = () => void release(id).catch(reportError);
    vault?.signal.addEventListener('abort', revoke, { once: true, signal });
    const result = prepare.then(async () => {
      await Promise.all(retired);
      signal.throwIfAborted();
      if (!isAllowedSourcePath(filePath)) throw new Error('不允许读取此文件路径');
      const realPath = await fs.promises.realpath(filePath);
      if (
        !isAllowedSourcePath(realPath) ||
        (authorizePath && !authorizePath(realPath)) ||
        (vault && !isStrictlyInside(vault.realPath, realPath))
      )
        throw new Error('本地文件路径或凭证不匹配，请重新定位文件');
      session.realPath = realPath;
      session.assetRootDir = vault?.realPath ?? path.dirname(realPath);
      const extension = path.extname(realPath).toLowerCase();
      session.kind =
        extension === '.epub'
          ? 'epub'
          : extension === '.txt'
            ? 'txt'
            : isHtmlArchivePath(realPath)
              ? 'html'
              : 'md';
      signal.throwIfAborted();
      const payload =
        session.kind === 'epub'
          ? await openDiskBook(
              realPath,
              session,
              error => {
                options.onBudgetExceeded?.(id, error);
                void release(id).catch(reportError);
              },
              cacheSmallEpub,
            )
          : await readText(realPath, session);
      signal.throwIfAborted();
      return {
        ...payload,
        sessionId: id,
        ...(vault
          ? { vaultRelativePath: path.relative(vault.realPath, realPath).split(path.sep).join('/') }
          : {}),
      };
    });
    prepare = result.then(
      () => undefined,
      () => undefined,
    );
    try {
      return await result;
    } catch (error) {
      await release(id);
      // The handle may have arrived just after another open revoked this reservation.
      await session.epub?.close();
      throw error;
    }
  }

  function activate(id: string | null): void {
    if (id !== null && !sessions.get(id)?.realPath) return;
    const previous = active;
    active = id;
    if (previous && previous !== id) void release(previous).catch(reportError);
  }

  function watch(id: string): void {
    const source = id === active ? sessions.get(id) : undefined;
    if (!source?.realPath || source.kind === 'epub' || source.closeWatch) return;
    source.closeWatch = watchSource(
      source.realPath,
      source.baseline,
      () => options.onChanged?.(id),
      reportError,
    );
  }

  async function openRelativeMarkdown(id: string, relPath: string) {
    const source = id === active ? sessions.get(id) : undefined;
    if (!source?.assetRootDir || source.kind !== 'md') return null;
    const segments = decodeRelativeAssetPath(relPath);
    const isMarkdown = (file: string) => /\.(?:md|markdown)$/i.test(file);
    if (!segments || !isMarkdown(segments.at(-1) ?? '')) return null;
    const realPath = await resolveScopedPath(source.assetRootDir, segments).catch(() => null);
    if (!realPath || !isMarkdown(realPath) || source.lifetime.signal.aborted) return null;
    return open(realPath, {
      authorizePath: target => target === realPath && !source.lifetime.signal.aborted,
      vault: source.vault,
    });
  }

  async function handleAsset(url: string, origin?: string, method = 'GET'): Promise<Response> {
    const match = ASSET_URL.exec(url);
    if (!match || method !== 'GET') return new Response(null, { status: 404 });
    const [, kind, id, relPath] = match;
    const source = sessions.get(id);
    const segments = decodeRelativeAssetPath(relPath);
    if (!source || !segments || source.kind !== kind) return new Response(null, { status: 404 });
    const corsHeaders: Record<string, string> =
      origin && (origin === 'null' || origin === options.devOrigin)
        ? { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' }
        : {};
    try {
      if (kind === 'md') return await serveMarkdownImage(source, segments, corsHeaders);
      const stream = await source.epub?.read(segments.join('/'));
      if (!stream) return new Response(null, { status: 404 });
      return new Response(stream, {
        headers: {
          'Content-Type': 'application/octet-stream',
          'Content-Security-Policy': IMAGE_SANDBOX,
          'X-Content-Type-Options': 'nosniff',
          'Cache-Control': 'no-store',
          ...corsHeaders,
        },
      });
    } catch {
      return new Response(null, { status: 404 });
    }
  }

  return {
    open,
    activate,
    watch,
    release,
    clear,
    getSessionPath(id: string): string | undefined {
      return id === active ? sessions.get(id)?.realPath : undefined;
    },
    openRelativeMarkdown,
    handleAsset,
    reload(id: string) {
      const source = id === active ? sessions.get(id) : undefined;
      return source?.realPath && source.kind !== 'epub'
        ? open(source.realPath, {
            authorizePath: target => target === source.realPath && !source.lifetime.signal.aborted,
            vault: source.vault,
          })
        : Promise.resolve(null);
    },
  };
}

async function readText(realPath: string, session: BookSession): Promise<FileContentPayload> {
  session.baseline = statSignature(await fs.promises.stat(realPath));
  return readFilePayload(realPath, {
    authorizePath: openedPath => realPath === openedPath && !session.lifetime.signal.aborted,
  });
}
