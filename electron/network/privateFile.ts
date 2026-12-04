import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

export function readPrivateFile(filename: string, maxBytes: number): Buffer | undefined {
  const before = fs.lstatSync(filename, { throwIfNoEntry: false });
  if (!before) return undefined;
  if (!before.isFile() || before.nlink !== 1 || before.size > maxBytes) {
    throw new Error('Invalid private file');
  }
  const fd = fs.openSync(filename, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
  try {
    const opened = fs.fstatSync(fd);
    if (!opened.isFile() || opened.ino !== before.ino || opened.dev !== before.dev) {
      throw new Error('Private file changed');
    }
    const buffer = Buffer.alloc(maxBytes + 1);
    const bytes = fs.readSync(fd, buffer);
    if (bytes > maxBytes || bytes !== opened.size) throw new Error('Invalid private file size');
    return buffer.subarray(0, bytes);
  } finally {
    fs.closeSync(fd);
  }
}

export function writePrivateFile(filename: string, data: string | Buffer): void {
  const existing = fs.lstatSync(filename, { throwIfNoEntry: false });
  if (existing && (!existing.isFile() || existing.nlink !== 1)) {
    throw new Error('Invalid private file destination');
  }
  const temporary = path.join(
    path.dirname(filename),
    `.${path.basename(filename)}.${randomUUID()}.tmp`,
  );
  const fd = fs.openSync(temporary, 'wx', 0o600);
  try {
    try {
      fs.writeFileSync(fd, data);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(temporary, filename);
  } finally {
    fs.rmSync(temporary, { force: true });
  }
  // Directory fsync is only supported by some filesystems. At this point the rename has committed.
  if (process.platform === 'win32') return;
  try {
    const directory = fs.openSync(path.dirname(filename), 'r');
    try {
      fs.fsyncSync(directory);
    } finally {
      fs.closeSync(directory);
    }
  } catch (error) {
    process.emitWarning('Unable to sync plugin storage directory', { code: 'PLUGIN_DIR_SYNC' });
    if (error instanceof Error && process.env.NODE_ENV === 'development') {
      process.emitWarning(error.name);
    }
  }
}
