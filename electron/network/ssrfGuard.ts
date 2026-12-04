import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';
import { PluginPolicyError } from './policyStore';

export type PluginDnsLookup = (hostname: string) => Promise<readonly string[]>;
export type PluginFetchInit = RequestInit & { cache?: 'no-store' };
export interface PinnedDestination {
  readonly url: URL;
  readonly addresses: readonly string[];
}

const ipv4Blocked = new BlockList();
for (const [address, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 3],
  ['168.63.129.16', 32],
] as const)
  ipv4Blocked.addSubnet(address, prefix, 'ipv4');

const ipv6Global = new BlockList();
ipv6Global.addSubnet('2000::', 3, 'ipv6');
const ipv6Blocked = new BlockList();
for (const [address, prefix] of [
  ['2001::', 23],
  ['2001:db8::', 32],
  ['2002::', 16],
  ['3ffe::', 16],
  ['3fff::', 20],
] as const)
  ipv6Blocked.addSubnet(address, prefix, 'ipv6');

function normalizeAddress(address: string): string {
  if (isIP(address) !== 6 || address.includes('%')) return address;
  const canonical = new URL(`http://[${address}]`).hostname.slice(1, -1);
  const mapped = /^::ffff:([a-f\d]+):([a-f\d]+)$/.exec(canonical);
  if (!mapped) return canonical;
  const high = Number.parseInt(mapped[1], 16);
  const low = Number.parseInt(mapped[2], 16);
  return [high >> 8, high & 255, low >> 8, low & 255].join('.');
}

function isPublic(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return !ipv4Blocked.check(address, 'ipv4');
  return (
    family === 6 &&
    !address.includes('%') &&
    ipv6Global.check(address, 'ipv6') &&
    !ipv6Blocked.check(address, 'ipv6')
  );
}

const systemLookup: PluginDnsLookup = async hostname =>
  (await lookup(hostname, { all: true, verbatim: true })).map(result => result.address);

export async function resolvePluginDestination(
  url: URL,
  resolve: PluginDnsLookup = systemLookup,
  confirmedLoopbackOrigin?: string,
): Promise<PinnedDestination> {
  const denied = () => new PluginPolicyError('blocked-destination');
  if (url.username || url.password || url.hash || url.href.length > 8192) throw denied();
  const hostname = url.hostname.replace(/^\[|\]$/g, '');
  if (
    url.origin === confirmedLoopbackOrigin &&
    ['https:', 'http:'].includes(url.protocol) &&
    (hostname === '::1' || (isIP(hostname) === 4 && hostname.startsWith('127.')))
  ) {
    return { url, addresses: [hostname] };
  }
  if (url.protocol !== 'https:') throw denied();
  let results: readonly string[];
  try {
    results = isIP(hostname) ? [hostname] : await resolve(hostname);
  } catch {
    throw denied();
  }
  const addresses = [...new Set(results.map(normalizeAddress))];
  if (!addresses.length || addresses.length > 64 || addresses.some(address => !isPublic(address))) {
    throw denied();
  }
  return { url, addresses };
}

interface RedirectOptions {
  readonly resolve?: PluginDnsLookup;
  readonly confirmedLoopbackOrigin?: string;
  readonly maxRedirects?: number;
  readonly approve: (url: URL, crossOrigin: boolean) => boolean;
  readonly fetch: (target: PinnedDestination, init: PluginFetchInit) => Promise<Response>;
  readonly assertCurrent?: () => void;
}

const REDIRECTS = new Set([301, 302, 303, 307, 308]);

export async function followPluginRedirects(
  initial: URL,
  init: RequestInit,
  options: RedirectOptions,
): Promise<Response> {
  let url = initial;
  const headers = new Headers(init.headers);
  const seen = new Set<string>();
  const limit = Math.min(5, options.maxRedirects ?? 5);
  for (let hop = 0; ; hop++) {
    const crossOrigin = url.origin !== initial.origin;
    options.assertCurrent?.();
    if (!options.approve(url, crossOrigin) || seen.has(url.href)) {
      throw new PluginPolicyError('blocked-destination');
    }
    seen.add(url.href);
    const target = await resolvePluginDestination(
      url,
      options.resolve,
      options.confirmedLoopbackOrigin,
    );
    options.assertCurrent?.();
    const response = await options.fetch(target, {
      ...init,
      headers: new Headers(headers),
      redirect: 'manual',
      credentials: 'omit',
      cache: 'no-store',
    });
    if (!REDIRECTS.has(response.status)) return response;
    const location = response.headers.get('location');
    await response.body?.cancel();
    const next = location && URL.parse(location, url.href);
    if (!next || hop >= limit || (url.protocol === 'https:' && next.protocol !== 'https:')) {
      throw new PluginPolicyError('blocked-destination');
    }
    if (next.origin !== url.origin) {
      if (
        options.confirmedLoopbackOrigin ||
        (init.method ?? 'GET') !== 'GET' ||
        init.body != null
      ) {
        throw new PluginPolicyError('blocked-destination');
      }
      for (const name of [...headers.keys()]) {
        if (name !== 'accept' && name !== 'accept-language') headers.delete(name);
      }
      next.search = '';
    }
    url = next;
  }
}
