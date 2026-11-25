import type { FileHandle } from 'node:fs/promises';
import { Readable } from 'node:stream';
import yauzl from 'yauzl';
import {
  EpubBudgetExceededError,
  EPUB_MAX_SINGLE_ENTRY_BYTES,
  EPUB_MAX_TOTAL_UNCOMPRESSED_BYTES,
  type EpubDecompressionLimits,
} from '../shared/epubBudget';

const READ_CHUNK = 64 * 1024;
const MAX_INDEX_ENTRIES = 65_536;
const MAX_INDEX_NAME_BYTES = 8 * 1024 * 1024;

class FileHandleReader extends yauzl.RandomAccessReader {
  constructor(private readonly handle: FileHandle) {
    super();
  }

  override _readStreamForRange(start: number, end: number): Readable {
    const { handle } = this;
    return Readable.from(
      (async function* () {
        let offset = start;
        while (offset < end) {
          const buffer = Buffer.allocUnsafe(Math.min(READ_CHUNK, end - offset));
          const { bytesRead } = await handle.read(buffer, 0, buffer.length, offset);
          if (!bytesRead) throw new Error('EPUB 文件在读取时已截断');
          offset += bytesRead;
          yield buffer.subarray(0, bytesRead);
        }
      })(),
      { objectMode: false, highWaterMark: READ_CHUNK },
    );
  }
}

export interface DiskEpubReader {
  entries: { name: string; estimatedBytes: number }[];
  read(name: string): Promise<ReadableStream<Uint8Array<ArrayBuffer>> | null>;
  close(): Promise<void>;
}

async function readIndex(zip: yauzl.ZipFile, signal?: AbortSignal) {
  const index = new Map<string, yauzl.Entry>();
  if (zip.entryCount > MAX_INDEX_ENTRIES) throw new Error('EPUB 条目数量超限');
  let nameBytes = 0;
  for await (const entry of zip.eachEntry()) {
    signal?.throwIfAborted();
    nameBytes += Buffer.byteLength(entry.fileName);
    if (nameBytes > MAX_INDEX_NAME_BYTES) throw new Error('EPUB 条目索引超限');
    if (entry.fileName.endsWith('/')) continue;
    if (index.has(entry.fileName)) throw new Error('EPUB 包含重复条目');
    // Keep only the fields used by yauzl's entry stream. Extra fields and
    // comments can account for most of an otherwise small EPUB archive.
    const indexedEntry = new yauzl.Entry();
    indexedEntry.fileName = entry.fileName;
    indexedEntry.compressedSize = entry.compressedSize;
    indexedEntry.uncompressedSize = entry.uncompressedSize;
    indexedEntry.relativeOffsetOfLocalHeader = entry.relativeOffsetOfLocalHeader;
    indexedEntry.compressionMethod = entry.compressionMethod;
    indexedEntry.generalPurposeBitFlag = entry.generalPurposeBitFlag;
    index.set(entry.fileName, indexedEntry);
  }
  return index;
}

/** Owns the handle, including when the central directory cannot be opened. */
export async function openDiskEpubReader(
  handle: FileHandle,
  size: number,
  limits: EpubDecompressionLimits = {},
  onFatal?: (error: EpubBudgetExceededError) => void,
  signal?: AbortSignal,
): Promise<DiskEpubReader> {
  let zip: yauzl.ZipFile | undefined;
  try {
    signal?.throwIfAborted();
    zip = await yauzl.fromRandomAccessReaderPromise(new FileHandleReader(handle), size, {
      autoClose: false,
      strictFileNames: true,
      validateEntrySizes: false,
    });
    return createReader(handle, zip, await readIndex(zip, signal), limits, onFatal);
  } catch (error) {
    zip?.close();
    await handle.close();
    throw error;
  }
}

function createReader(
  handle: FileHandle,
  zip: yauzl.ZipFile,
  index: ReadonlyMap<string, yauzl.Entry>,
  {
    maxSingleEntryBytes = EPUB_MAX_SINGLE_ENTRY_BYTES,
    maxTotalUncompressedBytes = EPUB_MAX_TOTAL_UNCOMPRESSED_BYTES,
  }: EpubDecompressionLimits,
  onFatal?: (error: EpubBudgetExceededError) => void,
): DiskEpubReader {
  const streams = new Set<Readable>();
  // Count each entry's high-water mark, including partial and concurrent reads.
  const seen = new Map<string, number>();
  let total = 0;
  let closing: Promise<void> | undefined;
  let fatal: EpubBudgetExceededError | undefined;

  function close(): Promise<void> {
    if (closing) return closing;
    for (const stream of streams) stream.destroy();
    streams.clear();
    zip.close();
    closing = handle.close();
    return closing;
  }

  function account(entryLabel: string, bytes: number): void {
    const increase = Math.max(0, bytes - (seen.get(entryLabel) ?? 0));
    const scope = bytes > maxSingleEntryBytes ? 'single-entry' : 'total';
    if (scope === 'single-entry' || total + increase > maxTotalUncompressedBytes) {
      fatal = new EpubBudgetExceededError({
        scope,
        entryLabel,
        bytes: scope === 'single-entry' ? bytes : total + increase,
        limitBytes: scope === 'single-entry' ? maxSingleEntryBytes : maxTotalUncompressedBytes,
        trigger: 'actual-bytes',
      });
      onFatal?.(fatal);
      void close().catch(console.error);
      throw fatal;
    }
    if (increase > 0) {
      seen.set(entryLabel, bytes);
      total += increase;
    }
  }

  function ensureOpen(): void {
    if (fatal) throw fatal;
    if (closing) throw new Error('EPUB 阅读会话已关闭');
  }

  return {
    entries: [...index.values()].map(entry => ({
      name: entry.fileName,
      estimatedBytes: entry.uncompressedSize,
    })),
    async read(name) {
      ensureOpen();
      const entry = index.get(name);
      if (!entry) return null;
      const source = await zip.openReadStreamPromise(entry);
      if (closing) source.destroy();
      ensureOpen();
      streams.add(source);
      const iterator: AsyncIterator<Uint8Array<ArrayBuffer>> = source[Symbol.asyncIterator]();
      let bytes = 0;
      const finish = () => {
        streams.delete(source);
        source.destroy();
      };
      return new ReadableStream({
        async pull(controller) {
          try {
            ensureOpen();
            const chunk = await iterator.next();
            ensureOpen();
            if (chunk.done) {
              if (bytes !== entry.uncompressedSize) throw new Error('EPUB 条目尺寸不符');
              finish();
              controller.close();
              return;
            }
            bytes += chunk.value.byteLength;
            account(name, bytes);
            controller.enqueue(chunk.value);
          } catch (error) {
            finish();
            controller.error(error);
          }
        },
        cancel: finish,
      });
    },
    close,
  };
}
