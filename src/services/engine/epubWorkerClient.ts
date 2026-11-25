import type { EpubReadOptions } from '@/services/epubSession';
import { EpubBudgetExceededError, type EpubDecompressionLimits } from './epubBudget';
import type { EpubArchive, EpubWorkerRequest, EpubWorkerResponse } from './epubWorkerProtocol';

interface EpubArchiveOptions extends EpubDecompressionLimits {
  lazyChapters?: boolean;
  signal?: AbortSignal;
}

type Request =
  Exclude<EpubWorkerRequest, { type: 'cancel' }> extends infer Message
    ? Message extends { id: number }
      ? Omit<Message, 'id'>
      : never
    : never;

export async function openEpubArchive(
  data: Blob | ArrayBuffer | Uint8Array,
  options?: EpubArchiveOptions,
): Promise<EpubArchive> {
  options?.signal?.throwIfAborted();
  if (!options?.lazyChapters || typeof Worker === 'undefined') {
    const { openLocalEpubArchive } = await import('./epubZip');
    return openLocalEpubArchive(data, options);
  }
  const buffer =
    data instanceof Blob
      ? await data.arrayBuffer()
      : data instanceof Uint8Array
        ? data.byteOffset === 0 &&
          data.byteLength === data.buffer.byteLength &&
          data.buffer instanceof ArrayBuffer
          ? data.buffer
          : new Uint8Array(data).buffer
        : data;
  options.signal?.throwIfAborted();
  let worker: Worker;
  try {
    worker = new Worker(new URL('./epub.worker.ts', import.meta.url), { type: 'module' });
  } catch (error) {
    console.warn('无法启动 EPUB Worker，使用本地解压', error);
    const { openLocalEpubArchive } = await import('./epubZip');
    return openLocalEpubArchive(buffer, options);
  }

  let serial = 0;
  const fatalListeners = new Set<(error: Error) => void>();
  let failure: Error | undefined;
  const pending = new Map<number, (response: EpubWorkerResponse | Error) => void>();
  const dispose = (error = new Error('EPUB 阅读会话已关闭')): void => {
    if (failure) return;
    failure = error;
    worker.terminate();
    for (const finish of pending.values()) finish(error);
    pending.clear();
    fatalListeners.clear();
  };

  worker.onmessage = ({ data }: MessageEvent<EpubWorkerResponse>) => {
    if (data.type === 'error' && data.budget) {
      const error = new EpubBudgetExceededError(data.budget);
      const listeners = [...fatalListeners];
      dispose(error);
      for (const listener of listeners) listener(error);
      return;
    }
    pending.get(data.id)?.(data);
  };
  worker.onerror = event => dispose(new Error(event.message || 'EPUB Worker 加载失败'));
  worker.onmessageerror = () => dispose(new Error('无法读取 EPUB Worker 的结果'));

  function request(
    message: Request,
    signal?: AbortSignal,
    transfer: Transferable[] = [],
  ): Promise<Exclude<EpubWorkerResponse, { type: 'error' }>> {
    if (failure) return Promise.reject(failure);
    if (signal?.aborted) return Promise.reject(signal.reason);
    const id = ++serial;
    return new Promise((resolve, reject) => {
      const cleanup = () => {
        signal?.removeEventListener('abort', abort);
        pending.delete(id);
      };
      const abort = () => {
        cleanup();
        worker.postMessage({ type: 'cancel', id } satisfies EpubWorkerRequest);
        reject(signal?.reason);
      };
      signal?.addEventListener('abort', abort, { once: true });
      pending.set(id, response => {
        cleanup();
        if (response instanceof Error) reject(response);
        else if (response.type === 'error')
          reject(
            Object.assign(new Error(response.message), {
              name: response.name,
            }),
          );
        else resolve(response);
      });
      try {
        worker.postMessage({ ...message, id }, transfer);
      } catch (error) {
        cleanup();
        reject(error);
      }
    });
  }

  const read = (
    type: 'bytes' | 'text' | 'chapter-text',
    name: string,
    label: string,
    readOptions?: EpubReadOptions,
  ) => request({ type, name, label, priority: readOptions?.priority }, readOptions?.signal);

  try {
    const { maxSingleEntryBytes, maxTotalUncompressedBytes, signal } = options;
    const opened = await request(
      {
        type: 'open',
        data: buffer,
        limits: { maxSingleEntryBytes, maxTotalUncompressedBytes },
      },
      signal,
      [buffer],
    );
    if (opened.type !== 'open') throw new Error('EPUB Worker 返回了无效的索引');
    return {
      entries: opened.entries,
      async readBytes(name, label, readOptions) {
        const result = await read('bytes', name, label, readOptions);
        if (result.type !== 'bytes') throw new Error('EPUB Worker 返回了无效的字节');
        return result.bytes;
      },
      async readText(name, label, readOptions) {
        const result = await read('text', name, label, readOptions);
        if (result.type !== 'text') throw new Error('EPUB Worker 返回了无效的文本');
        return result.text;
      },
      async readChapterText(name, label, readOptions) {
        const result = await read('chapter-text', name, label, readOptions);
        if (result.type !== 'chapter-text') throw new Error('EPUB Worker 返回了无效的章节文本');
        return result.text;
      },
      onFatalError(listener) {
        fatalListeners.add(listener);
        return () => fatalListeners.delete(listener);
      },
      dispose,
    };
  } catch (error) {
    dispose();
    throw error;
  }
}
