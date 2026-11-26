const MAX_PART_BYTES = 64 * 1024 * 1024;
const MAX_TOTAL_BYTES = 128 * 1024 * 1024;
const MAX_HEADERS = 64 * 1024;
const MAX_PARTS = 10_000;
const MAX_MULTIPART_DEPTH = 8;

export interface ArchivePart {
  headers: Map<string, string>;
  type: string;
  body: string;
  size: number;
}

function headerBlock(source: string): { headers: Map<string, string>; body: string } | null {
  const separator = /\r?\n\r?\n/.exec(source.slice(0, MAX_HEADERS));
  if (!separator) return null;
  const headers = new Map<string, string>();
  const lines = source
    .slice(0, separator.index)
    .replace(/\r?\n[\t ]+/g, ' ')
    .split(/\r?\n/);
  for (const line of lines) {
    const colon = line.indexOf(':');
    if (colon <= 0) continue;
    const name = line.slice(0, colon).toLowerCase();
    if (!headers.has(name)) headers.set(name, line.slice(colon + 1).trim());
  }
  return { headers, body: source.slice(separator.index + separator[0].length) };
}

function mimeRoot(source: string): ReturnType<typeof headerBlock> {
  const raw = source.replace(/^(?:\uFEFF|\xEF\xBB\xBF)/, '');
  if (!/^[\w-]+:/.test(raw)) return null;
  const root = headerBlock(raw);
  return root && /^multipart\//i.test(root.headers.get('content-type') ?? '') ? root : null;
}

export function hasMimeHeader(source: string): boolean {
  return mimeRoot(source) !== null;
}

export function mimeParameter(header: string, name: string): string | undefined {
  for (const [, key, quoted, token] of header.matchAll(
    /;\s*([\w-]+)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^;\s]+))/g,
  )) {
    if (key.toLowerCase() === name) return quoted?.replace(/\\(.)/g, '$1') ?? token;
  }
  return undefined;
}

function* multipartBodies(body: string, boundary: string): Generator<string> {
  const marker = `--${boundary}`;
  let cursor = body.startsWith(marker) ? 0 : body.indexOf(`\n${marker}`) + 1;
  if (cursor === 0 && !body.startsWith(marker)) throw new Error('MHTML 缺少 MIME 分隔线');
  let start: number | undefined;
  while (cursor >= 0) {
    const end = body.indexOf('\n', cursor + marker.length);
    const lineEnd = end === -1 ? body.length : end;
    const suffix = body.slice(
      cursor + marker.length,
      Math.min(lineEnd, cursor + marker.length + 256),
    );
    if (suffix.length === lineEnd - cursor - marker.length && /^(?:--)?[\t ]*\r?$/.test(suffix)) {
      if (start !== undefined) {
        let partEnd = cursor - 1;
        if (body[partEnd - 1] === '\r') partEnd--;
        yield body.slice(start, partEnd);
      }
      if (suffix.startsWith('--')) return;
      start = lineEnd + 1;
    }
    const next = body.indexOf(`\n${marker}`, cursor + marker.length);
    cursor = next === -1 ? -1 : next + 1;
  }
  throw new Error('MHTML 缺少结束分隔线');
}

const BASE64_ALPHABET = /^[\da-z+/]$/i;
const BASE64_WHITESPACE = /[\t\n\f\r ]/g;

export function base64Size(value: string, limit: number): number {
  let length = 0;
  let padding = 0;
  for (const char of value) {
    if (char === ' ' || char === '\r' || char === '\n' || char === '\t' || char === '\f') continue;
    if (char === '=') padding++;
    else if (padding || !BASE64_ALPHABET.test(char)) return -1;
    length++;
    if (Math.floor((length * 3) / 4) - padding > limit) return limit + 1;
  }
  if (padding > 2 || length % 4 === 1 || (padding > 0 && length % 4 !== 0)) return -1;
  return Math.floor((length * 3) / 4) - padding;
}

function quotedPrintable(body: string, limit: number, into?: Uint8Array): number {
  let size = 0;
  for (let cursor = 0; cursor < body.length; cursor++) {
    let byte = body.charCodeAt(cursor);
    if (byte === 61) {
      if (body[cursor + 1] === '\n') {
        cursor++;
        continue;
      }
      if (body[cursor + 1] === '\r' && body[cursor + 2] === '\n') {
        cursor += 2;
        continue;
      }
      const hex = body.slice(cursor + 1, cursor + 3);
      if (/^[\da-f]{2}$/i.test(hex)) {
        byte = Number.parseInt(hex, 16);
        cursor += 2;
      }
    }
    if (into) into[size] = byte;
    if (++size > limit) break;
  }
  return size;
}

function transferEncoding(headers: Map<string, string>): string {
  return headers.get('content-transfer-encoding')?.toLowerCase() ?? '7bit';
}

export function decodeArchivePart(part: ArchivePart): Uint8Array<ArrayBuffer> {
  const encoding = transferEncoding(part.headers);
  if (encoding === 'quoted-printable') {
    const bytes = new Uint8Array(part.size);
    quotedPrintable(part.body, part.size, bytes);
    return bytes;
  }
  const binary = encoding === 'base64' ? atob(part.body.replace(BASE64_WHITESPACE, '')) : part.body;
  const bytes = new Uint8Array(part.size);
  for (let index = 0; index < bytes.length; index++) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

export function readMhtml(
  source: string,
  signal?: AbortSignal,
): {
  headers: Map<string, string>;
  parts: ArchivePart[];
} | null {
  const root = mimeRoot(source);
  if (!root) return null;
  const parts: ArchivePart[] = [];
  let traversed = 0;
  let total = 0;

  function collect(headers: Map<string, string>, body: string, depth: number): void {
    signal?.throwIfAborted();
    if (++traversed > MAX_PARTS || depth > MAX_MULTIPART_DEPTH)
      throw new Error('MHTML MIME 结构超出上限');
    const contentType = headers.get('content-type') ?? 'text/plain';
    const type = contentType.split(';', 1)[0].trim().toLowerCase();
    if (type.startsWith('multipart/')) {
      const boundary = mimeParameter(contentType, 'boundary');
      if (!boundary || boundary.length > 70) throw new Error('MHTML MIME 分隔线无效');
      for (const part of multipartBodies(body, boundary)) {
        const block = headerBlock(part);
        if (!block) throw new Error('MHTML MIME 部分缺少标头');
        collect(block.headers, block.body, depth + 1);
      }
      return;
    }
    const encoding = transferEncoding(headers);
    const limit = Math.min(MAX_PART_BYTES, MAX_TOTAL_BYTES - total);
    let size = body.length;
    if (encoding === 'base64') size = base64Size(body, limit);
    else if (encoding === 'quoted-printable') size = quotedPrintable(body, limit);
    else if (!['7bit', '8bit', 'binary'].includes(encoding))
      throw new Error('MHTML MIME 编码不受支持');
    if (size < 0) throw new Error('MHTML base64 编码无效');
    if (size > limit) throw new Error('MHTML 解码超出 64 MiB 单部分或 128 MiB 累计上限');
    total += size;
    parts.push({ headers, body, type, size });
  }

  collect(root.headers, root.body, 0);
  return { headers: root.headers, parts };
}
