import { createHash } from 'node:crypto';
import fs from 'node:fs';
import type { FileHandle } from 'node:fs/promises';
import path from 'node:path';
import type { BinaryFileContent, TextFileContent } from '../shared/ipcContract';
import jschardet from 'jschardet';
import { decodeTextBuffer, type DecodedTextResult } from '../shared/textEncoding';
import { checkFileSizeLimit, isAllowedSourcePath, isHtmlArchivePath } from './policy';

type BufferedFileContent = BinaryFileContent | TextFileContent;

export function decodeLocalTextBuffer(buffer: ArrayBuffer | Uint8Array): DecodedTextResult {
  return decodeTextBuffer(buffer, jschardet.detect);
}

interface FileFingerprint {
  fileSize: number;
  contentFingerprint: string;
}

function sha256(bytes: Buffer | string): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function isEpubPath(filePath: string): boolean {
  return path.extname(filePath).toLowerCase() === '.epub';
}

/** 独占 Buffer 直接交出 backing ArrayBuffer；共享视图只复制当前文件字节。 */
export function buildBinaryPayload(
  filePath: string,
  buffer: Buffer,
  contentFingerprint = sha256(buffer),
): BinaryFileContent {
  const backing = buffer.buffer;
  const isExclusive = buffer.byteOffset === 0 && buffer.byteLength === backing.byteLength;
  return {
    name: path.basename(filePath),
    path: filePath,
    fileSize: buffer.byteLength,
    contentFingerprint,
    data: isExclusive && backing instanceof ArrayBuffer ? backing : new Uint8Array(buffer).buffer,
    isBinary: true,
  };
}

export function buildTextPayload(
  filePath: string,
  content: string,
  fingerprint: FileFingerprint = {
    fileSize: Buffer.byteLength(content),
    contentFingerprint: sha256(content),
  },
  decodedBytesDiffer = false,
): TextFileContent {
  const name = path.basename(filePath);
  const legacyTextFingerprint = !content.trim()
    ? sha256(`${name}:${content.length}`)
    : decodedBytesDiffer
      ? sha256(content)
      : undefined;
  return {
    name,
    path: filePath,
    content,
    isBinary: false,
    ...fingerprint,
    ...(legacyTextFingerprint !== undefined ? { legacyTextFingerprint } : {}),
  };
}

export function createFilePayload(
  filePath: string,
  rawData: Buffer | string,
  contentFingerprint = sha256(rawData),
): BufferedFileContent {
  if (typeof rawData === 'string') {
    return buildTextPayload(filePath, rawData, {
      fileSize: Buffer.byteLength(rawData),
      contentFingerprint,
    });
  }
  if (isEpubPath(filePath)) return buildBinaryPayload(filePath, rawData, contentFingerprint);
  if (path.extname(filePath).toLowerCase() === '.mhtml') {
    return buildTextPayload(filePath, rawData.toString('latin1'), {
      fileSize: rawData.byteLength,
      contentFingerprint,
    });
  }

  const { text, isNonUtf8, hasBom } = decodeLocalTextBuffer(rawData);
  return buildTextPayload(
    filePath,
    text,
    { fileSize: rawData.byteLength, contentFingerprint },
    isNonUtf8 || hasBom,
  );
}

export async function statOpenedFile(fh: FileHandle, realPath: string): Promise<fs.Stats> {
  const stat = await fh.stat();
  if (!stat.isFile()) throw new Error('只允许读取普通文件');

  // 尽量检测 realpath 到 open 之间的路径替换（包括上层目录）；
  // 通过检查后的 FD 读取，而不是再次按路径打开。
  const current = await fs.promises.lstat(realPath);
  if (
    !current.isFile() ||
    current.dev !== stat.dev ||
    current.ino !== stat.ino ||
    (await fs.promises.realpath(realPath)) !== realPath
  ) {
    throw new Error('文件路径在打开时已变化，请重试');
  }
  return stat;
}

interface ReadFileOptions {
  authorizePath?: (realPath: string) => boolean;
  minimumSize?: number;
}

export function openLocalFile(realPath: string): Promise<FileHandle> {
  const flags =
    fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0) | (fs.constants.O_NONBLOCK ?? 0);
  return fs.promises.open(realPath, flags);
}

async function readOpenedFile(
  fh: FileHandle,
  realPath: string,
  minimumSize: number,
): Promise<BufferedFileContent> {
  const before = await statOpenedFile(fh, realPath);
  checkFileSizeLimit(before.size, isEpubPath(realPath), isHtmlArchivePath(realPath));
  if (before.size < minimumSize) throw new Error('文件大小低于主进程读取阈值');
  const buffer = Buffer.allocUnsafeSlow(before.size);
  const hash = createHash('sha256');
  let offset = 0;
  // 额外读至多一个字节以检测增长，不因文件在读取过程中变大而突破内存上限。
  const stream = fh.createReadStream({ autoClose: false, start: 0, end: before.size });
  for await (const chunk of stream) {
    if (offset + chunk.length > buffer.length) throw new Error('文件大小在读取时已变化，请重试');
    buffer.set(chunk, offset);
    offset += chunk.length;
    hash.update(chunk);
  }
  const after = await fh.stat();
  if (
    offset !== before.size ||
    after.size !== before.size ||
    after.mtimeMs !== before.mtimeMs ||
    after.ctimeMs !== before.ctimeMs
  ) {
    throw new Error('文件内容在读取时已变化，请重试');
  }
  return createFilePayload(realPath, buffer, hash.digest('hex'));
}

/** 先验证规范化路径及凭证，再用同一 FD 检查类型、大小并读取。 */
export async function readFilePayload(
  filePath: string,
  { authorizePath, minimumSize = 0 }: ReadFileOptions = {},
): Promise<BufferedFileContent> {
  if (!isAllowedSourcePath(filePath)) throw new Error('不允许读取此文件路径');
  const realPath = await fs.promises.realpath(filePath);
  if (!isAllowedSourcePath(realPath) || (authorizePath && !authorizePath(realPath))) {
    throw new Error('本地文件路径或凭证不匹配，请重新定位文件');
  }
  const fh = await openLocalFile(realPath);
  try {
    return await readOpenedFile(fh, realPath, minimumSize);
  } finally {
    await fh.close();
  }
}
