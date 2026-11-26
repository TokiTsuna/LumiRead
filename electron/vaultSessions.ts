import { randomBytes } from 'node:crypto';
import fs, { type FSWatcher, type Stats } from 'node:fs';
import path from 'node:path';
import { decodeRelativeAssetPath } from '../shared/bookAssetPaths';
import type { SessionFilePayload, VaultEntry, VaultHandle, VaultTree } from '../shared/ipcContract';
import type { createBookSessions } from './bookSessions';
import { isAllowedDirectoryPath, isAllowedSourcePath } from './policy';
import { resolveScopedPath } from './scopedPaths';

const MAX_DEPTH = 8;
const MAX_FILES = 5_000;
const MAX_DIRS = 1_000;
const MAX_ENTRIES = 50_000;
const DEBOUNCE_MS = 400;
const EXCLUDED = new Set(['.git', '.obsidian', 'node_modules']);

interface VaultSession extends VaultHandle {
  lifetime: AbortController;
  watchers: Map<string, { watcher: FSWatcher; identity: string }>;
  expanded: Set<string>;
  expandedWatchOnly: boolean;
  timer?: ReturnType<typeof setTimeout>;
  scanning?: Promise<VaultTree>;
}

interface VaultOptions {
  books: Pick<ReturnType<typeof createBookSessions>, 'open'>;
  onChanged?(id: string): void;
  onError?(error: unknown): void;
  watch?(directory: string, onRename: () => void): FSWatcher;
}

function isVisible(name: string): boolean {
  return !name.startsWith('.') && !EXCLUDED.has(name.toLowerCase());
}

function errorCode(error: unknown): unknown {
  return error instanceof Error && 'code' in error ? error.code : undefined;
}

async function realDirectory(directory: string): Promise<Stats | null> {
  const stat = await fs.promises.lstat(directory);
  return stat.isDirectory() && (await fs.promises.realpath(directory)) === directory ? stat : null;
}

function directoryIdentity(stat: Stats | null): string | undefined {
  return stat ? `${stat.dev}:${stat.ino}` : undefined;
}

async function scanTree(
  vault: VaultSession,
  watchDirectory: (relative: string, identity: string) => void,
) {
  const entries: VaultEntry[] = [];
  const directories = new Set<string>();
  const signal = vault.lifetime.signal;
  let visited = 0;
  let files = 0;
  let dirs = 0;
  let truncated = false;

  async function scan(relative: string, depth: number): Promise<void> {
    const directory = path.join(vault.realPath, relative);
    const children: VaultEntry[] = [];
    try {
      const identity = directoryIdentity(await realDirectory(directory));
      if (!identity) return;
      signal.throwIfAborted();
      watchDirectory(relative, identity);
      const handle = await fs.promises.opendir(directory);
      if (directoryIdentity(await realDirectory(directory).catch(() => null)) !== identity) {
        await handle.close();
        return;
      }
      for await (const entry of handle) {
        signal.throwIfAborted();
        if (++visited > MAX_ENTRIES) {
          truncated = true;
          break;
        }
        if (!isVisible(entry.name) || entry.isSymbolicLink()) continue;
        const entryPath = relative ? `${relative}/${entry.name}` : entry.name;
        if (entry.isDirectory()) {
          if (depth >= MAX_DEPTH || dirs >= MAX_DIRS) truncated = true;
          else {
            dirs++;
            children.push({ path: entryPath, kind: 'directory' });
          }
        } else if (entry.isFile() && isAllowedSourcePath(path.join(directory, entry.name))) {
          if (files >= MAX_FILES) truncated = true;
          else {
            files++;
            children.push({ path: entryPath, kind: 'file' });
          }
        }
      }
      if (directoryIdentity(await realDirectory(directory)) !== identity) return;
      directories.add(relative);
    } catch (error) {
      if (relative && ['ENOENT', 'ENOTDIR', 'EACCES', 'EPERM'].includes(String(errorCode(error))))
        return;
      throw error;
    }

    children.sort((a, b) => a.kind.localeCompare(b.kind) || a.path.localeCompare(b.path));
    for (const child of children) {
      entries.push(child);
      if (child.kind === 'directory' && visited <= MAX_ENTRIES) await scan(child.path, depth + 1);
    }
  }

  await scan('', 0);
  signal.throwIfAborted();
  return { entries, directories, truncated };
}

export function createVaultSessions(options: VaultOptions) {
  let current: VaultSession | undefined;
  let generation = 0;
  const watch =
    options.watch ??
    ((directory, onRename) =>
      fs.watch(directory, { persistent: false }, event => {
        if (event === 'rename') onRename();
      }));

  function stopWatching(vault: VaultSession, relative: string): void {
    vault.watchers.get(relative)?.watcher.close();
    vault.watchers.delete(relative);
  }

  function clear(): void {
    generation++;
    const vault = current;
    current = undefined;
    if (!vault) return;
    vault.lifetime.abort();
    clearTimeout(vault.timer);
    for (const relative of vault.watchers.keys()) stopWatching(vault, relative);
  }

  function close(id: string): void {
    if (current?.id === id) clear();
  }

  async function open(
    directory: string,
    authorize?: (realPath: string) => boolean,
  ): Promise<VaultHandle> {
    const request = ++generation;
    if (!isAllowedDirectoryPath(directory)) throw new Error('不允许打开此目录');
    const realPath = await fs.promises.realpath(directory);
    if (
      !isAllowedDirectoryPath(realPath) ||
      (authorize && !authorize(realPath)) ||
      !(await realDirectory(realPath)) ||
      request !== generation
    ) {
      throw new Error('Vault 目录或凭证已失效');
    }
    clear();
    const handle = {
      id: randomBytes(32).toString('hex'),
      realPath,
      name: path.basename(realPath) || realPath,
    };
    current = {
      ...handle,
      lifetime: new AbortController(),
      watchers: new Map(),
      expanded: new Set(),
      expandedWatchOnly: false,
    };
    return handle;
  }

  function scheduleChange(vault: VaultSession): void {
    if (vault.lifetime.signal.aborted) return;
    clearTimeout(vault.timer);
    vault.timer = setTimeout(() => options.onChanged?.(vault.id), DEBOUNCE_MS);
    vault.timer.unref();
  }

  function shouldWatch(vault: VaultSession, relative: string): boolean {
    return !vault.expandedWatchOnly || relative === '' || vault.expanded.has(relative);
  }

  function watchDirectory(vault: VaultSession, relative: string, identity: string): void {
    if (!shouldWatch(vault, relative) || vault.watchers.get(relative)?.identity === identity)
      return;
    stopWatching(vault, relative);
    function onError(error: unknown, disconnected = false): void {
      if (errorCode(error) === 'ENOSPC') {
        if (vault.expandedWatchOnly) return;
        vault.expandedWatchOnly = true;
        for (const watched of vault.watchers.keys()) {
          if (!shouldWatch(vault, watched)) stopWatching(vault, watched);
        }
      } else {
        options.onError?.(error);
        if (!disconnected) return;
      }
      scheduleChange(vault);
    }
    try {
      const watcher = watch(path.join(vault.realPath, relative), () => scheduleChange(vault));
      vault.watchers.set(relative, { watcher, identity });
      watcher.once('error', error => {
        if (vault.watchers.get(relative)?.watcher !== watcher) return;
        stopWatching(vault, relative);
        onError(error, true);
      });
    } catch (error) {
      onError(error);
    }
  }

  async function listTree(id: string, expanded: string[]): Promise<VaultTree | null> {
    const vault = current;
    if (!vault || vault.id !== id) return null;
    vault.expanded = new Set(expanded);
    if (vault.scanning) return vault.scanning;
    const scanning = scanTree(vault, (relative, identity) =>
      watchDirectory(vault, relative, identity),
    ).then(tree => {
      for (const relative of vault.watchers.keys()) {
        if (!tree.directories.has(relative) || !shouldWatch(vault, relative)) {
          stopWatching(vault, relative);
        }
      }
      return {
        entries: tree.entries,
        truncated: tree.truncated,
        expandedWatchOnly: vault.expandedWatchOnly,
      };
    });
    vault.scanning = scanning;
    try {
      return await scanning;
    } finally {
      vault.scanning = undefined;
    }
  }

  async function openFile(id: string, relative: string): Promise<SessionFilePayload | null> {
    const vault = current;
    if (!vault || vault.id !== id || relative.length > 32_767) return null;
    const encoded = relative.split('/').map(encodeURIComponent).join('/');
    const segments = decodeRelativeAssetPath(encoded);
    if (!segments || segments.length > MAX_DEPTH + 1 || !segments.every(isVisible)) return null;
    const realPath = await resolveScopedPath(vault.realPath, segments).catch(() => null);
    if (
      !realPath ||
      realPath !== path.join(vault.realPath, ...segments) ||
      !isAllowedSourcePath(realPath) ||
      vault.lifetime.signal.aborted
    )
      return null;
    const payload = await options.books.open(realPath, {
      authorizePath: target => target === realPath,
      cacheSmallEpub: true,
      vault: { realPath: vault.realPath, signal: vault.lifetime.signal },
    });
    return { ...payload, persistence: 'session' };
  }

  return { open, listTree, openFile, close, clear };
}
