import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/** A persisted credential grants access to one OS-selected file, never an arbitrary renderer path. */
export function createSourceFileToken(filePath: string, key: Buffer): string {
  return createHmac('sha256', key).update(filePath).digest('hex');
}

export function verifySourceFileToken(filePath: string, token: string, key: Buffer): boolean {
  if (!/^[a-f0-9]{64}$/.test(token)) return false;
  return timingSafeEqual(
    Buffer.from(token, 'hex'),
    Buffer.from(createSourceFileToken(filePath, key), 'hex'),
  );
}

/** The installation key survives restarts; it never crosses the preload bridge. */
export function loadSourceFileKey(userDataPath: string): Buffer {
  const keyPath = path.join(userDataPath, 'source-file-key');
  fs.mkdirSync(userDataPath, { recursive: true });
  try {
    const key = fs.readFileSync(keyPath);
    if (key.length !== 32) throw new Error('本地文件凭证密钥无效，请重新打开文件');
    return key;
  } catch (error) {
    if (!(error instanceof Error) || !('code' in error) || error.code !== 'ENOENT') throw error;
    const key = randomBytes(32);
    fs.writeFileSync(keyPath, key, { flag: 'wx', mode: 0o600 });
    return key;
  }
}
