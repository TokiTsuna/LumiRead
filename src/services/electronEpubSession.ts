import { bookAssetUrl } from '../../shared/bookAssetPaths';
import type { DiskEpubSource } from '../../shared/ipcContract';
import { createEpubReadQueue, type EpubReadOptions } from './epubSession';
import { EpubBudgetExceededError } from './engine/epubBudget';
import { decodeEpubText } from './engine/epubTextEncoding';
import { extractEpubChapterText, type EpubArchive } from './engine/epubWorkerProtocol';

/** The disk transport feeds the same chapter, CSS and resource session as the Worker. */
export function openElectronEpubArchive(source: DiskEpubSource): EpubArchive {
  const api = window.electronAPI;
  if (!api?.releaseBookSession || !api.onEpubBudgetExceeded)
    throw new Error('桌面 EPUB 会话不可用');
  const release = api.releaseBookSession;
  const queue = createEpubReadQueue();
  const listeners = new Set<(error: Error) => void>();
  let closed = false;
  let recent: { name: string; html: string } | undefined;
  const unsubscribe = api.onEpubBudgetExceeded((id, details) => {
    if (id !== source.sessionId) return;
    const error = new EpubBudgetExceededError(details);
    const notify = [...listeners];
    dispose(error);
    for (const listener of notify) listener(error);
  });

  function dispose(error?: Error): void {
    if (closed) return;
    closed = true;
    queue.dispose(error);
    listeners.clear();
    recent = undefined;
    unsubscribe();
    void release(source.sessionId).catch(err => console.warn('关闭磁盘 EPUB 会话失败', err));
  }

  async function readResponse(name: string, signal: AbortSignal): Promise<Response> {
    const response = await fetch(bookAssetUrl('epub', source.sessionId, name.split('/')), {
      signal,
    });
    if (!response.ok) throw new Error(`EPUB 条目不可用: ${name}`);
    return response;
  }

  async function readText(name: string, label: string, signal: AbortSignal): Promise<string> {
    if (recent?.name === name) return recent.html;
    const response = await readResponse(name, signal);
    return decodeEpubText(new Uint8Array(await response.arrayBuffer()), label);
  }

  return {
    entries: source.entries,
    readBytes(name, _label, options) {
      return queue.run(
        async signal => new Uint8Array(await (await readResponse(name, signal)).arrayBuffer()),
        options,
      );
    },
    readBlob(name, type, options) {
      return queue.run(async signal => {
        const blob = await (await readResponse(name, signal)).blob();
        return blob.slice(0, blob.size, type);
      }, options);
    },
    readText(name, label, options) {
      return queue.run(signal => readText(name, label, signal), options);
    },
    readChapterText(name, label, options?: EpubReadOptions) {
      return queue.run(async signal => {
        const html = await readText(name, label, signal);
        signal.throwIfAborted();
        if (html.length <= 512 * 1024) recent = { name, html };
        return extractEpubChapterText(html, signal);
      }, options);
    },
    onFatalError(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    dispose,
  };
}
