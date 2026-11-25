import { EpubBudgetExceededError } from './epubBudget';
import { openLocalEpubArchive } from './epubZip';
import type { EpubArchive, EpubWorkerRequest, EpubWorkerResponse } from './epubWorkerProtocol';

let archive: EpubArchive | undefined;
const tasks = new Map<number, AbortController>();

function publishFatalError(error: Error): void {
  if (!(error instanceof EpubBudgetExceededError)) return;
  archive = undefined;
  self.postMessage({
    id: 0,
    type: 'error',
    name: error.name,
    message: error.message,
    budget: {
      scope: error.scope,
      entryLabel: error.entryLabel,
      bytes: error.bytes,
      limitBytes: error.limitBytes,
      trigger: error.trigger,
    },
  } satisfies EpubWorkerResponse);
}

self.addEventListener('message', async ({ data }: MessageEvent<EpubWorkerRequest>) => {
  const { id, type } = data;
  if (type === 'cancel') {
    tasks.get(id)?.abort();
    return;
  }
  const controller = new AbortController();
  tasks.set(id, controller);
  let response: EpubWorkerResponse;
  const transfer: Transferable[] = [];
  try {
    if (type === 'open') {
      archive = await openLocalEpubArchive(data.data, data.limits);
      archive.onFatalError(publishFatalError);
      response = { id, type, entries: archive.entries };
    } else {
      if (!archive) throw new Error('EPUB 阅读会话已关闭');
      const { name, label, priority } = data;
      const options = { priority, signal: controller.signal };
      if (type === 'bytes') {
        const bytes = await archive.readBytes(name, label, options);
        // A stored entry can be a view into the ZIP's backing buffer.
        const output = bytes.byteLength === bytes.buffer.byteLength ? bytes : bytes.slice();
        transfer.push(output.buffer as ArrayBuffer);
        response = { id, type, bytes: output };
      } else if (type === 'text') {
        response = { id, type, text: await archive.readText(name, label, options) };
      } else {
        response = { id, type, text: await archive.readChapterText(name, label, options) };
      }
    }
  } catch (error) {
    response = {
      id,
      type: 'error',
      name: error instanceof Error ? error.name : 'Error',
      message: error instanceof Error ? error.message : String(error),
    };
    // The archive publishes budget violations even if the initiating request was cancelled.
    if (error instanceof EpubBudgetExceededError) return;
  } finally {
    tasks.delete(id);
  }
  if (!controller.signal.aborted) {
    self.postMessage(response, { transfer });
  }
});
