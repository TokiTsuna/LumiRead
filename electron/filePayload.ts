import path from 'path';

export interface BinaryPayloadResult {
  name: string;
  path: string;
  data: ArrayBuffer;
  isBinary: true;
}

export interface TextPayloadResult {
  name: string;
  path: string;
  content: string;
  isBinary: false;
}

export type FilePayloadResult = BinaryPayloadResult | TextPayloadResult;

/**
 * Construct binary file payload with ArrayBuffer for Electron IPC (zero-copy, single transfer)
 */
export function buildBinaryPayload(filePath: string, buffer: Buffer): BinaryPayloadResult {
  const name = path.basename(filePath);
  const arrayBuffer = buffer.buffer.slice(
    buffer.byteOffset,
    buffer.byteOffset + buffer.byteLength,
  ) as ArrayBuffer;
  return {
    name,
    path: filePath,
    data: arrayBuffer,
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
