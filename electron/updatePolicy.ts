import { createPublicKey, verify, type KeyObject } from 'node:crypto';
import { isIP } from 'node:net';
import { isValidGitBranchName } from '../shared/channelSlug';
import {
  UPDATE_REPOSITORY,
  type ChannelManifest,
  type MirrorMode,
  type UpdateErrorCode,
} from '../shared/updateContract';
import { isValidMirrorBaseUrl, parseChannelManifest } from '../shared/updateValidators';

export const GITHUB_WEB = `https://github.com/${UPDATE_REPOSITORY}`;
export const GITHUB_API = 'https://api.github.com';

declare const __LUMIREAD_UPDATE_PUBLIC_KEY__: string;
export const UPDATE_PUBLIC_KEY =
  typeof __LUMIREAD_UPDATE_PUBLIC_KEY__ === 'string' ? __LUMIREAD_UPDATE_PUBLIC_KEY__ : '';

export class UpdateError extends Error {
  constructor(
    readonly code: UpdateErrorCode,
    message: string,
  ) {
    super(message);
  }
}

function isPublicIp(address: string): boolean {
  if (isIP(address) === 6) {
    // Only global unicast; exclude tunnels and special-purpose assignments.
    const [prefix, next = '0'] = address.split(':');
    return (
      /^[23]/.test(prefix) &&
      prefix !== '2002' &&
      prefix !== '3fff' &&
      !(prefix === '2001' && (parseInt(next || '0', 16) <= 0x1ff || next === 'db8'))
    );
  }
  if (isIP(address) !== 4) return false;
  const [a, b, c] = address.split('.').map(Number);
  return (
    a > 0 &&
    a < 224 &&
    a !== 10 &&
    a !== 127 &&
    !(a === 100 && b >= 64 && b <= 127) &&
    !(a === 169 && b === 254) &&
    !(a === 172 && b >= 16 && b <= 31) &&
    !(a === 192 && (b === 168 || (b === 0 && (c === 0 || c === 2)))) &&
    !(a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) &&
    !(a === 203 && b === 0 && c === 113)
  );
}

function publicHost(url: URL): string {
  const host = url.hostname.toLowerCase().replace(/^\[|\]$|\.$/g, '');
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    !host ||
    (isIP(host)
      ? !isPublicIp(host)
      : !host.includes('.') || /\.(?:localhost|local|internal|home\.arpa)$/.test(host))
  ) {
    throw new UpdateError('invalid-url', 'Update request requires a public HTTPS destination');
  }
  return host;
}

export function isAllowedMirrorBaseUrl(value: unknown): value is string {
  if (!isValidMirrorBaseUrl(value)) return false;
  try {
    return !!publicHost(new URL(value));
  } catch {
    return false;
  }
}

export function isAllowedUpdateLink(value: unknown): value is string {
  if (
    typeof value !== 'string' ||
    !value.startsWith(`${GITHUB_WEB}/`) ||
    /[\\\s\p{Cc}]/u.test(value)
  )
    return false;
  const url = URL.parse(value);
  return !!url && url.href.startsWith(`${GITHUB_WEB}/`);
}

export type UpdateRequestInit = RequestInit & { cache?: 'no-cache' | 'no-store' };
type UpdateFetch = (url: string, init?: UpdateRequestInit) => Promise<Response>;
type ResolveHost = (hostname: string) => Promise<string[]>;

export async function abortable<T>(operation: Promise<T>, signal?: AbortSignal | null): Promise<T> {
  if (!signal) return operation;
  let abort: () => void = () => {};
  try {
    return await Promise.race([
      operation,
      new Promise<never>((_resolve, reject) => {
        abort = () => reject(signal.reason);
        if (signal.aborted) abort();
        else signal.addEventListener('abort', abort, { once: true });
      }),
    ]);
  } finally {
    signal.removeEventListener('abort', abort);
  }
}

export function createUpdateFetch(fetchImpl: UpdateFetch, resolveHost?: ResolveHost): UpdateFetch {
  return async (input, init) => {
    let url = URL.parse(input);
    const headers = new Headers(init?.headers);
    if (url?.origin !== GITHUB_API) headers.delete('authorization');
    for (let hop = 0; url && hop <= 5; hop++) {
      const hostname = publicHost(url);
      init?.signal?.throwIfAborted();
      if (resolveHost && !isIP(hostname)) {
        const addresses = await abortable(resolveHost(hostname), init?.signal);
        if (!addresses.length || !addresses.every(isPublicIp)) {
          throw new UpdateError(
            'invalid-url',
            'Update host did not resolve to public IP addresses',
          );
        }
      }
      init?.signal?.throwIfAborted();
      const response = await abortable(
        fetchImpl(url.href, { ...init, headers, redirect: 'manual', credentials: 'omit' }),
        init?.signal,
      );
      if (![301, 302, 303, 307, 308].includes(response.status)) return response;
      const location = response.headers.get('location');
      await response.body?.cancel();
      const next = location && URL.parse(location, url.href);
      if (!next) break;
      if (next.origin !== url.origin) headers.delete('authorization');
      url = next;
    }
    throw new UpdateError('invalid-url', 'Update redirect was invalid or exceeded five hops');
  };
}

export function verifyUpdateSignature(
  json: string,
  signature: string | null,
  mode: MirrorMode,
  key: KeyObject | string | null,
): boolean {
  if (!key) return mode === 'direct';
  if (!signature || !/^[A-Za-z0-9+/]{86}==$/.test(signature.trim())) return false;
  try {
    const publicKey =
      typeof key === 'string'
        ? createPublicKey(
            key.includes('BEGIN PUBLIC KEY')
              ? key.replaceAll('\\n', '\n')
              : { key: Buffer.from(key, 'base64'), format: 'der', type: 'spki' },
          )
        : key;
    return (
      publicKey.asymmetricKeyType === 'ed25519' &&
      verify(null, Buffer.from(json), publicKey, Buffer.from(signature, 'base64'))
    );
  } catch {
    return false;
  }
}

export function parseVerifiedManifest(
  json: string,
  branch: string,
  expectedSlug: string,
): ChannelManifest {
  const manifest = parseChannelManifest(json);
  if (
    !manifest ||
    !isValidGitBranchName(branch) ||
    manifest.repo !== UPDATE_REPOSITORY ||
    manifest.branch !== branch ||
    manifest.slug !== expectedSlug ||
    ('channelId' in manifest && manifest.channelId !== expectedSlug)
  ) {
    throw new UpdateError(
      'invalid-metadata',
      'Update manifest is invalid or belongs to another channel',
    );
  }
  return manifest;
}
