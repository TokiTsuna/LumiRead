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

export function createVaultToken(realPath: string, key: Buffer): string {
  return createHmac('sha256', key).update('v1:dir:\0').update(realPath).digest('hex');
}

export function verifyVaultToken(realPath: string, token: string, key: Buffer): boolean {
  return (
    /^[a-f0-9]{64}$/.test(token) &&
    timingSafeEqual(Buffer.from(token, 'hex'), Buffer.from(createVaultToken(realPath, key), 'hex'))
  );
}

const KEY_BYTES = 32;
const ENCRYPTED_HEADER = Buffer.from('LumiRead source-file-key v1\n');

export interface SourceKeyStorage {
  isEncryptionAvailable(): boolean;
  encryptString(value: string): Buffer;
  decryptString(value: Buffer): string;
}

interface SourceFileKeyResult {
  key: Buffer;
  wasReset: boolean;
}

function writeKeyAtomically(keyPath: string, contents: Buffer): void {
  const temporaryPath = `${keyPath}.${randomBytes(8).toString('hex')}.tmp`;
  const fd = fs.openSync(temporaryPath, 'wx', 0o600);
  try {
    try {
      fs.writeFileSync(fd, contents);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(temporaryPath, keyPath);
  } finally {
    fs.rmSync(temporaryPath, { force: true });
  }
}

function readKeyFile(keyPath: string): Buffer | null {
  try {
    return fs.readFileSync(keyPath);
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return null;
    throw error;
  }
}

function decryptKey(ciphertext: Buffer, storage: SourceKeyStorage): Buffer | null {
  try {
    const hex = storage.decryptString(ciphertext);
    return /^[a-f0-9]{64}$/.test(hex) ? Buffer.from(hex, 'hex') : null;
  } catch {
    return null;
  }
}

/** 密钥不经过 electronAPI；密文损坏时保留备份，旧凭证需要重新定位。 */
export function loadSourceFileKey(
  userDataPath: string,
  storage: SourceKeyStorage,
): SourceFileKeyResult {
  const keyPath = path.join(userDataPath, 'source-file-key');
  fs.mkdirSync(userDataPath, { recursive: true });
  const existing = readKeyFile(keyPath);
  const canEncrypt = storage.isEncryptionAvailable();
  if (existing?.subarray(0, ENCRYPTED_HEADER.length).equals(ENCRYPTED_HEADER)) {
    // 密钥环暂不可用不等于密文损坏，不能因此覆盖密钥。
    if (!canEncrypt) throw new Error('系统加密存储暂不可用');
    const key = decryptKey(existing.subarray(ENCRYPTED_HEADER.length), storage);
    if (key) return { key, wasReset: false };
  } else if (existing?.length === KEY_BYTES) {
    if (canEncrypt) writeKeyAtomically(keyPath, serializeKey(existing, storage));
    return { key: existing, wasReset: false };
  }

  const key = randomBytes(KEY_BYTES);
  const serialized = canEncrypt ? serializeKey(key, storage) : key;
  if (existing) {
    const backupPath = `${keyPath}.corrupt-${randomBytes(8).toString('hex')}`;
    fs.writeFileSync(backupPath, existing, { flag: 'wx', mode: 0o600 });
  }
  writeKeyAtomically(keyPath, serialized);
  return { key, wasReset: existing !== null };
}

function serializeKey(key: Buffer, storage: SourceKeyStorage): Buffer {
  return Buffer.concat([ENCRYPTED_HEADER, storage.encryptString(key.toString('hex'))]);
}
