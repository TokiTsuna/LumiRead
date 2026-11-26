/**
 * Open-file event dispatcher extracted from preload.ts so the queue/subscription
 * semantics can be unit-tested without an ipcRenderer dependency.
 *
 * Semantics (migrated verbatim from the previous preload implementation):
 * - Multiple subscribers are held in a Set; every dispatch fans out to all of them.
 * - Events arriving before any subscriber mounts are queued (unbounded pendingQueue):
 *   file-open events are rare and dropping them loses user intent.
 * - The first subscriber drains the queue in FIFO order; later subscribers do not
 *   replay already-drained events.
 * - Unsubscribe removes exactly one handler and is idempotent.
 */
import type { ElectronFilePayload } from '../shared/ipcContract';

export type OpenFileHandler = (payload: ElectronFilePayload) => void;

export interface OpenFileDispatcher {
  /** Subscribe to file-open events; drains queued events in FIFO order. Returns an idempotent unsubscribe fn. */
  subscribe(handler: OpenFileHandler): () => void;
  /** Fan out a payload to all subscribers, or queue it while none are mounted. */
  dispatch(payload: ElectronFilePayload): void;
}

export function createOpenFileDispatcher(): OpenFileDispatcher {
  const openFileHandlers = new Set<OpenFileHandler>();
  const pendingQueue: ElectronFilePayload[] = [];

  // Per-handler isolation: one faulty subscriber must neither swallow queued
  // events (drain loop) nor block the remaining subscribers (fan-out).
  const deliver = (handler: OpenFileHandler, payload: ElectronFilePayload): void => {
    try {
      handler(payload);
    } catch (err) {
      console.error('openFileDispatcher: subscriber handler threw:', err);
    }
  };

  return {
    subscribe(handler) {
      openFileHandlers.add(handler);
      while (pendingQueue.length > 0) {
        const item = pendingQueue.shift();
        if (item) {
          deliver(handler, item);
        }
      }
      return () => {
        openFileHandlers.delete(handler);
      };
    },
    dispatch(payload) {
      if (openFileHandlers.size > 0) {
        openFileHandlers.forEach(handler => deliver(handler, payload));
      } else {
        pendingQueue.push(payload);
      }
    },
  };
}

interface DropCapture {
  isTrusted: boolean;
  dataTransfer: { files: ArrayLike<File> } | null;
}

interface TrustedDropGuard {
  capture(event: DropCapture): void;
  takePath(file: File): string | null;
}

export interface TrustedDropGuardOptions {
  ttlMs?: number;
  maxEntries?: number;
  now?: () => number;
}

const DEFAULT_TRUSTED_DROP_TTL_MS = 30_000;
const DEFAULT_MAX_TRUSTED_DROPS = 32;

/**
 * 在 preload 隔离世界的 drop 捕获阶段立即解析磁盘路径，避免 contextBridge 克隆
 * File 对象导致 WeakSet 引用失效；合成 File 由 getPathForFile 返回空串拒绝。
 */
export function createTrustedDropGuard(
  getPathForFile: (file: File) => string,
  options: TrustedDropGuardOptions = {},
): TrustedDropGuard {
  const ttlMs = options.ttlMs ?? DEFAULT_TRUSTED_DROP_TTL_MS;
  const maxEntries = options.maxEntries ?? DEFAULT_MAX_TRUSTED_DROPS;
  const now = options.now ?? Date.now;
  const trustedPaths = new Map<string, number>();

  function resolvePath(file: unknown): string | null {
    if (!file || typeof file !== 'object') return null;
    try {
      const resolved = getPathForFile(file as File);
      return typeof resolved === 'string' && resolved.length > 0 ? resolved : null;
    } catch {
      return null;
    }
  }

  function pruneExpired(timestamp: number): void {
    for (const [entryPath, expiresAt] of trustedPaths) {
      if (expiresAt <= timestamp) trustedPaths.delete(entryPath);
    }
  }

  return {
    capture(event) {
      if (!event.isTrusted || !event.dataTransfer) return;
      const timestamp = now();
      pruneExpired(timestamp);
      for (const file of Array.from(event.dataTransfer.files)) {
        if (!/\.(?:md|markdown|txt|epub|html?|mhtml)$/i.test(file.name)) continue;
        const filePath = resolvePath(file);
        if (!filePath) continue;
        trustedPaths.delete(filePath);
        trustedPaths.set(filePath, timestamp + ttlMs);
        while (trustedPaths.size > maxEntries) {
          const oldest = trustedPaths.keys().next().value;
          if (oldest === undefined) break;
          trustedPaths.delete(oldest);
        }
      }
    },
    takePath(file) {
      const timestamp = now();
      pruneExpired(timestamp);
      const filePath = resolvePath(file);
      if (!filePath) return null;
      return trustedPaths.delete(filePath) ? filePath : null;
    },
  };
}

export interface OpenFileTarget {
  isAvailable(): boolean;
  send(payload: ElectronFilePayload): void;
}

interface PendingOpenFileQueue {
  enqueueOrDispatchOpenFile(filePath: string): Promise<void>;
  setRendererReady(target: OpenFileTarget): Promise<void>;
  clearRendererReady(): void;
}

interface PendingOpenFileDependencies {
  readFilePayload(filePath: string): Promise<ElectronFilePayload>;
  releasePayload?(payload: ElectronFilePayload): Promise<void>;
  onError(error: unknown): void;
}

/** 主进程只积压路径；握手前不读取，窗口换代时保留尚未送达的路径。 */
export function createPendingOpenFileQueue(
  deps: PendingOpenFileDependencies,
): PendingOpenFileQueue {
  const pending: string[] = [];
  let target: OpenFileTarget | null = null;
  let inFlight: Promise<void> | undefined;

  function readyTarget(): OpenFileTarget | null {
    return target?.isAvailable() ? target : null;
  }

  async function drain(): Promise<void> {
    while (pending.length > 0) {
      const receiver = readyTarget();
      if (!receiver) return;
      try {
        const payload = await deps.readFilePayload(pending[0]);
        if (receiver !== readyTarget()) {
          await deps.releasePayload?.(payload);
          continue;
        }
        receiver.send(payload);
      } catch (error) {
        if (receiver !== readyTarget()) continue;
        pending.shift();
        deps.onError(error);
        continue;
      }
      pending.shift();
    }
  }

  function flush(): Promise<void> {
    if (inFlight) return inFlight;
    if (pending.length === 0 || !readyTarget()) return Promise.resolve();
    inFlight = Promise.resolve()
      .then(drain)
      .finally(() => {
        inFlight = undefined;
        // drain 返回和 finally 之间仍可能入队或收到新的握手。
        return flush();
      });
    return inFlight;
  }

  return {
    enqueueOrDispatchOpenFile(filePath) {
      pending.push(filePath);
      return flush();
    },
    setRendererReady(receiver) {
      target = receiver;
      return flush();
    },
    clearRendererReady() {
      target = null;
    },
  };
}
