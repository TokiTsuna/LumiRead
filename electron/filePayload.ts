import path from 'path';

export interface BinaryPayloadResult {
  name: string;
  path: string;
  data: ArrayBuffer;
  isBinary: true;
  sourceToken?: string;
  fileSize?: number;
  contentFingerprint?: string;
}

export interface TextPayloadResult {
  name: string;
  path: string;
  content: string;
  isBinary: false;
  sourceToken?: string;
  fileSize?: number;
}

export type FilePayloadResult = BinaryPayloadResult | TextPayloadResult;

/**
 * Construct binary file payload with ArrayBuffer for Electron IPC.
 *
 * - Exclusive Buffer (covers its whole backing store): hands off `buffer.buffer`
 *   directly as a zero-copy ArrayBuffer handoff. Note that Electron IPC still
 *   copies the bytes once via the structured clone algorithm when the payload
 *   crosses process boundaries, so "zero-copy" only covers this function.
 * - Pooled / non-exclusive Buffer: copies only this view, so the rest of the
 *   shared pool is never transferred and later mutations to the pool cannot
 *   leak into the payload.
 */
export function buildBinaryPayload(filePath: string, buffer: Buffer): BinaryPayloadResult {
  const name = path.basename(filePath);
  // Only a Buffer spanning its entire backing ArrayBuffer can be handed off
  // without revealing unrelated bytes or observing later pool mutations.
  const isExclusive = buffer.byteOffset === 0 && buffer.byteLength === buffer.buffer.byteLength;
  const data = isExclusive
    ? (buffer.buffer as ArrayBuffer)
    : (buffer.buffer.slice(
        buffer.byteOffset,
        buffer.byteOffset + buffer.byteLength,
      ) as ArrayBuffer);
  return {
    name,
    path: filePath,
    data,
    isBinary: true,
  };
}

/**
 * Construct text file payload for Electron IPC
 */
export function buildTextPayload(filePath: string, content: string): TextPayloadResult {
  const name = path.basename(filePath);
  return {
    name,
    path: filePath,
    content,
    isBinary: false,
  };
}

/**
 * Construct payload from disk file buffer or text content based on file extension
 */
export function createFilePayload(filePath: string, rawData: Buffer | string): FilePayloadResult {
  const ext = path.extname(filePath).toLowerCase();
  const isBinary = ext === '.epub';
  if (isBinary && Buffer.isBuffer(rawData)) {
    return buildBinaryPayload(filePath, rawData);
  }
  const content =
    typeof rawData === 'string'
      ? rawData
      : Buffer.isBuffer(rawData)
        ? rawData.toString('utf-8')
        : String(rawData);
  return buildTextPayload(filePath, content);
}
