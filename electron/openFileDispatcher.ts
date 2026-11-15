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
export interface ElectronFilePayload {
  name: string;
  /** Optional absolute file path from the OS (Electron only). Used for stable shelf identity. */
  path?: string;
  sourceToken?: string;
  fileSize?: number;
  contentFingerprint?: string;
  content?: string;
  /** Binary payload; Electron copies it once when crossing the process boundary. */
  data?: ArrayBuffer;
  /** Optional fallback base64 string (web fallback) */
  dataBase64?: string;
  isBinary: boolean;
}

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
