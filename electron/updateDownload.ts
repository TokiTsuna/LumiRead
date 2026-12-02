import { createHash, type Hash } from 'node:crypto';
import { open, rename, rm, statfs, type FileHandle } from 'node:fs/promises';
import type { UpdateAssetInfo } from '../shared/updateContract';
import { abortable, UpdateError } from './updatePolicy';
import { isMissingFile, openUpdateFile } from './updateStorage';

interface TransferOptions {
  asset: UpdateAssetInfo;
  destination: string;
  directory: string;
  controller: AbortController;
  request(headers: Headers, signal: AbortSignal): Promise<Response>;
  progress(received: number): void;
  verifying(): void;
}

function badAsset(): UpdateError {
  return new UpdateError('integrity', 'Update asset size or SHA-512 did not match the manifest');
}

export async function writeUpdateChunk(
  file: FileHandle,
  bytes: Uint8Array,
  position: number,
): Promise<void> {
  for (let offset = 0; offset < bytes.length;) {
    const { bytesWritten } = await file.write(
      bytes,
      offset,
      bytes.length - offset,
      position + offset,
    );
    if (!bytesWritten) throw new UpdateError('storage', 'Could not write the update file');
    offset += bytesWritten;
  }
}

async function hashFilePrefix(
  file: FileHandle,
  size: number,
  hash: Hash,
  copy?: FileHandle,
  signal?: AbortSignal,
): Promise<void> {
  const buffer = Buffer.allocUnsafe(128 * 1024);
  for (let offset = 0; offset < size;) {
    signal?.throwIfAborted();
    const { bytesRead } = await file.read(
      buffer,
      0,
      Math.min(buffer.length, size - offset),
      offset,
    );
    if (!bytesRead) throw badAsset();
    const bytes = buffer.subarray(0, bytesRead);
    hash.update(bytes);
    if (copy) await writeUpdateChunk(copy, bytes, offset);
    offset += bytesRead;
  }
  if ((await file.stat()).size !== size) throw badAsset();
}

export async function verifyUpdateAsset(
  source: string,
  asset: UpdateAssetInfo,
  copyTo?: string,
  signal?: AbortSignal,
): Promise<void> {
  const file = await openUpdateFile(source);
  let copy: FileHandle | undefined;
  let valid = false;
  try {
    if ((await file.stat()).size !== asset.size) throw badAsset();
    if (copyTo) copy = await open(copyTo, 'wx', 0o700);
    const hash = createHash('sha512');
    await hashFilePrefix(file, asset.size, hash, copy, signal);
    if (hash.digest('hex') !== asset.sha512) throw badAsset();
    await copy?.sync();
    valid = true;
  } finally {
    await Promise.all([file.close(), copy?.close()]);
    if (copy && copyTo && !valid) await rm(copyTo, { force: true });
  }
}

async function openPartial(filePath: string): Promise<FileHandle> {
  try {
    return await openUpdateFile(filePath, 'r+');
  } catch (error) {
    if (!isMissingFile(error)) throw error;
    return open(filePath, 'wx+', 0o600);
  }
}

async function connect(options: TransferOptions, offset: number): Promise<Response> {
  const headers = new Headers({ 'Accept-Encoding': 'identity' });
  if (offset) headers.set('Range', `bytes=${offset}-`);
  const { controller } = options;
  const timeout = setTimeout(
    () => controller.abort(new UpdateError('network', 'Update connection timed out')),
    8_000,
  );
  try {
    return await abortable(options.request(headers, controller.signal), controller.signal);
  } finally {
    clearTimeout(timeout);
  }
}

async function receive(
  options: TransferOptions,
  response: Response,
  file: FileHandle,
  offset: number,
  hash: Hash,
): Promise<number> {
  const { asset, controller } = options;
  const reader = response.body?.getReader();
  if (!reader) throw badAsset();
  const timeout = () =>
    setTimeout(
      () => controller.abort(new UpdateError('network', 'Update download stalled')),
      30_000,
    );
  let idle = timeout();
  let complete = false;
  try {
    const length = response.headers.get('Content-Length');
    const encoding = response.headers.get('Content-Encoding');
    if (
      (encoding !== null && encoding !== 'identity') ||
      (length !== null && Number(length) > asset.size - offset)
    )
      throw badAsset();
    while (true) {
      const { value, done } = await abortable(reader.read(), controller.signal);
      if (done) break;
      if (!value.length) continue;
      clearTimeout(idle);
      if (offset + value.length > asset.size) throw badAsset();
      await writeUpdateChunk(file, value, offset);
      hash.update(value);
      offset += value.length;
      options.progress(offset);
      idle = timeout();
    }
    complete = true;
    return offset;
  } finally {
    clearTimeout(idle);
    if (!complete) void reader.cancel().catch(() => {});
  }
}

async function streamToFile(options: TransferOptions, file: FileHandle): Promise<void> {
  const { asset, controller } = options;
  let offset = (await file.stat()).size;
  if (offset > asset.size) {
    await file.truncate(0);
    offset = 0;
  }
  const hash = createHash('sha512');
  if (offset < asset.size) {
    let response = await connect(options, offset);
    if (offset && response.status === 416) {
      void response.body?.cancel().catch(() => {});
      await file.truncate(0);
      offset = 0;
      response = await connect(options, 0);
    }
    if (response.status === 200 && offset) {
      await file.truncate(0);
      offset = 0;
    } else if (
      response.status !== 200 &&
      !(
        response.status === 206 &&
        offset > 0 &&
        response.headers.get('Content-Range') === `bytes ${offset}-${asset.size - 1}/${asset.size}`
      )
    ) {
      void response.body?.cancel().catch(() => {});
      if (response.ok) throw badAsset();
      throw new UpdateError('network', `Update asset request failed (${response.status})`);
    }
    try {
      await hashFilePrefix(file, offset, hash, undefined, controller.signal);
      options.progress(offset);
      offset = await receive(options, response, file, offset, hash);
    } catch (error) {
      controller.abort(error);
      throw error;
    }
  } else {
    await hashFilePrefix(file, offset, hash, undefined, controller.signal);
  }
  options.verifying();
  if (offset !== asset.size || hash.digest('hex') !== asset.sha512) throw badAsset();
  await file.sync();
  controller.signal.throwIfAborted();
}

export async function downloadUpdateAsset(options: TransferOptions): Promise<void> {
  const { directory, destination, asset, controller } = options;
  try {
    await verifyUpdateAsset(destination, asset);
    controller.signal.throwIfAborted();
    options.progress(asset.size);
    return;
  } catch (error) {
    if (controller.signal.aborted) throw controller.signal.reason;
    if (error instanceof UpdateError && error.code === 'integrity')
      await rm(destination, { force: true });
    else if (!isMissingFile(error)) throw error;
  }
  const { bavail, bsize } = await statfs(directory, { bigint: true });
  if (bavail * bsize * 2n < BigInt(asset.size) * 5n)
    throw new UpdateError('insufficient-space', 'Not enough space to stage this update');
  const partial = `${destination}.part`;
  const file = await openPartial(partial);
  try {
    try {
      await streamToFile(options, file);
    } finally {
      await file.close();
    }
    await rename(partial, destination);
  } catch (error) {
    if (error instanceof UpdateError && error.code === 'integrity')
      await rm(partial, { force: true });
    throw error;
  }
}
