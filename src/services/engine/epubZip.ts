import JSZip from 'jszip';
import { decodeEpubText } from './epubTextEncoding';
import { createEpubReadQueue, type EpubReadOptions } from '@/services/epubSession';
import { extractEpubChapterText, type EpubArchive, type EpubEntry } from './epubWorkerProtocol';

import {
  EpubBudgetExceededError,
  EPUB_MAX_SINGLE_ENTRY_BYTES,
  EPUB_MAX_TOTAL_UNCOMPRESSED_BYTES,
  type EpubBudgetExceededErrorDetails,
  type EpubDecompressionLimits,
} from './epubBudget';

/**
 * S4：读取 JSZip 条目声明的解压后大小（中央目录元数据，不触发解压）。
 * 仅用于解压前的快速失败提示：恶意 ZIP 可以伪造或置小该值，因此它绝不参与记账。
 */
export function getDeclaredUncompressedSize(file: JSZip.JSZipObject): number {
  const data = (file as unknown as { _data?: { uncompressedSize?: number } })._data;
  return typeof data?.uncompressedSize === 'number' && data.uncompressedSize > 0
    ? data.uncompressedSize
    : 0;
}

/**
 * JSZip 3.10.1 运行时提供 internalStream()，但其自带类型声明（DefinitelyTyped 3.1）
 * 未暴露该方法。这里用最小结构性类型收窄代替 `any`，保持 strict TypeScript。
 */
type StreamingZipObject = JSZip.JSZipObject & {
  internalStream(type: 'uint8array'): JSZip.JSZipStreamHelper<Uint8Array>;
};

function asStreamingZipObject(file: JSZip.JSZipObject): StreamingZipObject {
  return file as StreamingZipObject;
}

/** S4：逐 chunk 实际解压字节记账的解压预算。 */
interface DecompressionBudget {
  /**
   * 流式读取条目的解压后字节，并按实际 chunk 大小校验单条目与总量预算。
   * - 预算超限：pause() 后抛 EpubBudgetExceededError（整书安全中止）。
   * - 条目损坏/长度校验失败：抛原始错误，且该条目的字节不计入总量预算。
   */
  readEntry(file: JSZip.JSZipObject, label: string, signal?: AbortSignal): Promise<Uint8Array>;
}

function concatChunks(chunks: Uint8Array[], totalLength: number): Uint8Array {
  if (chunks.length === 0) return new Uint8Array(0);
  if (chunks.length === 1) return chunks[0];
  const result = new Uint8Array(totalLength);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.length;
  }
  return result;
}

function createDecompressionBudget(limits: Required<EpubDecompressionLimits>): DecompressionBudget {
  // 只有完整成功读取的条目才提交到这里；失败条目（损坏、长度校验失败、
  // 预算中止）消耗的字节全部回滚，因此重复引用失败条目不会重复记账。
  let committedTotalBytes = 0;
  const committedEntries = new Map<string, number>();
  let exceeded: EpubBudgetExceededError | undefined;

  return {
    async readEntry(file, label, signal) {
      signal?.throwIfAborted();
      if (exceeded) throw exceeded;
      // 快速失败提示：声明值超限时连解压都不必开始。
      const declaredBytes = getDeclaredUncompressedSize(file);
      if (declaredBytes > limits.maxSingleEntryBytes) {
        throw new EpubBudgetExceededError({
          scope: 'single-entry',
          entryLabel: label,
          bytes: declaredBytes,
          limitBytes: limits.maxSingleEntryBytes,
          trigger: 'declared-hint',
        });
      }

      return new Promise<Uint8Array>((resolve, reject) => {
        const chunks: Uint8Array[] = [];
        let entryBytes = 0;
        let settled = false;
        const stream = asStreamingZipObject(file).internalStream('uint8array');

        const abort = (): void => {
          stream.pause();
          fail(signal?.reason);
        };
        const fail = (err: unknown): void => {
          if (settled) return;
          settled = true;
          signal?.removeEventListener('abort', abort);
          if (err instanceof EpubBudgetExceededError) exceeded = err;
          chunks.length = 0; // 失败条目不保留任何已读 chunk（也不计入总量）
          reject(err);
        };

        const abortWith = (details: EpubBudgetExceededErrorDetails): void => {
          // JSZip 没有 abort API：pause() 只阻止后续 DataWorker tick 继续喂入压缩块；
          // 当前这次 pako.push 仍会同步产出剩余 chunk（单个 16KiB 压缩块最坏约
          // 16MB），因此 settled 之后必须在 data 回调里直接忽略晚到的 chunk。
          stream.pause();
          fail(new EpubBudgetExceededError(details));
        };

        signal?.addEventListener('abort', abort, { once: true });
        stream
          .on('data', chunk => {
            if (settled) return;
            if (exceeded) {
              stream.pause();
              fail(exceeded);
              return;
            }
            entryBytes += chunk.length;
            if (entryBytes > limits.maxSingleEntryBytes) {
              abortWith({
                scope: 'single-entry',
                entryLabel: label,
                bytes: entryBytes,
                limitBytes: limits.maxSingleEntryBytes,
                trigger: 'actual-bytes',
              });
              return;
            }
            if (
              committedTotalBytes - (committedEntries.get(file.name) ?? 0) + entryBytes >
              limits.maxTotalUncompressedBytes
            ) {
              abortWith({
                scope: 'total',
                entryLabel: label,
                bytes: committedTotalBytes + entryBytes,
                limitBytes: limits.maxTotalUncompressedBytes,
                trigger: 'actual-bytes',
              });
              return;
            }
            chunks.push(chunk);
          })
          .on('error', err => {
            fail(err);
          })
          .on('end', () => {
            if (settled) return;
            const total = committedTotalBytes - (committedEntries.get(file.name) ?? 0) + entryBytes;
            if (total > limits.maxTotalUncompressedBytes) {
              abortWith({
                scope: 'total',
                entryLabel: label,
                bytes: total,
                limitBytes: limits.maxTotalUncompressedBytes,
                trigger: 'actual-bytes',
              });
              return;
            }
            settled = true;
            signal?.removeEventListener('abort', abort);
            // 只有完整成功读取的条目才计入总量；失败条目的字节全部回滚。
            committedTotalBytes = total;
            committedEntries.set(file.name, entryBytes);
            resolve(concatChunks(chunks, entryBytes));
          })
          .resume();
      });
    },
  };
}

export async function openLocalEpubArchive(
  data: Blob | ArrayBuffer | Uint8Array,
  limits: EpubDecompressionLimits = {},
): Promise<EpubArchive> {
  const zip = await JSZip.loadAsync(
    typeof Blob !== 'undefined' && data instanceof Blob ? await data.arrayBuffer() : data,
  );
  const budget = createDecompressionBudget({
    maxSingleEntryBytes: limits.maxSingleEntryBytes ?? EPUB_MAX_SINGLE_ENTRY_BYTES,
    maxTotalUncompressedBytes:
      limits.maxTotalUncompressedBytes ?? EPUB_MAX_TOTAL_UNCOMPRESSED_BYTES,
  });
  const queue = createEpubReadQueue();
  const fatalListeners = new Set<(error: Error) => void>();
  const entries: EpubEntry[] = Object.values(zip.files)
    .filter(file => !file.dir)
    .map(file => ({ name: file.name, estimatedBytes: getDeclaredUncompressedSize(file) }));
  // Keep only the most recent small raw chapter. A candidate search can then
  // reuse the same decode for the exact read without retaining the whole book.
  let recent: { name: string; html: string } | undefined;
  const readText = async (name: string, label: string, signal: AbortSignal): Promise<string> => {
    if (recent?.name === name) return recent.html;
    return decodeEpubText(await budget.readEntry(entry(name), label, signal), label);
  };
  function entry(name: string): JSZip.JSZipObject {
    const file = zip.file(name);
    if (!file) throw new Error(`EPUB 条目已缺失: ${name}`);
    return file;
  }
  function schedule<T>(
    options: EpubReadOptions | undefined,
    work: (signal: AbortSignal) => Promise<T>,
  ): Promise<T> {
    return queue.run(async signal => {
      try {
        return await work(signal);
      } catch (error) {
        if (error instanceof EpubBudgetExceededError) {
          const listeners = [...fatalListeners];
          dispose(error);
          for (const listener of listeners) listener(error);
        }
        throw error;
      }
    }, options);
  }
  function dispose(error?: Error): void {
    queue.dispose(error);
    fatalListeners.clear();
    recent = undefined;
    zip.files = {};
  }
  return {
    entries,
    readBytes(name, label, options) {
      return schedule(options, signal => budget.readEntry(entry(name), label, signal));
    },
    readText(name, label, options) {
      return schedule(options, signal => readText(name, label, signal));
    },
    readChapterText(name, label, options) {
      return schedule(options, async signal => {
        const html = await readText(name, label, signal);
        signal.throwIfAborted();
        if (html.length <= 512 * 1024) recent = { name, html };
        return extractEpubChapterText(html, signal);
      });
    },
    onFatalError(listener) {
      fatalListeners.add(listener);
      return () => fatalListeners.delete(listener);
    },
    dispose,
  };
}
