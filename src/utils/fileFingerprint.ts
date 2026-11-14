/**
 * fileFingerprint.ts - Stable content fingerprints for bookshelf deduplication.
 *
 * Opening the same file should update the existing bookshelf entry instead of
 * creating a duplicate. Electron payloads may also carry an absolute path, but
 * a path alone cannot identify a book after the file is replaced. Both Electron
 * and Web imports use the content fingerprint as the book's identity.
 */

function bytesToHex(bytes: Uint8Array): string {
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

async function sha256Hex(data: Uint8Array): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (subtle) {
    const digest = await subtle.digest('SHA-256', data as unknown as BufferSource);
    return bytesToHex(new Uint8Array(digest));
  }

  // Non-secure-context fallback: deterministic FNV-1a 32-bit fingerprint.
  // Still stable for dedup, though not cryptographically collision-resistant.
  let hash = 0x811c9dc5;
  for (let i = 0; i < data.length; i++) {
    hash ^= data[i];
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `fnv-${hash.toString(16)}`;
}

/**
 * Computes a stable fingerprint for decoded text content (Markdown/TXT).
 */
export async function computeTextFingerprint(text: string): Promise<string> {
  return sha256Hex(new TextEncoder().encode(text));
}

/**
 * Computes a file-level text fingerprint.
 *
 * Empty/whitespace-only files all share the same content hash, which would make
 * different empty files collide on the bookshelf. For those files we include the
 * file name and size so each empty file keeps its own identity.
 */
export async function computeTextFingerprintForFile(
  text: string,
  name: string,
  size: number,
): Promise<string> {
  return text.trim() ? computeTextFingerprint(text) : computeTextFingerprint(`${name}:${size}`);
}

/**
 * Computes a stable fingerprint for binary content (EPUB).
 */
export async function computeBufferFingerprint(data: ArrayBuffer | Uint8Array): Promise<string> {
  const bytes =
    data instanceof Uint8Array
      ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
      : new Uint8Array(data);
  return sha256Hex(bytes);
}
