import { randomUUID } from 'node:crypto';
import { defaultTreeAdapter as tree, parse, type DefaultTreeAdapterTypes } from 'parse5';
import type { PluginNetworkAdapter } from './bridge';
import { PluginPolicyError } from './policyStore';

export function rasterMime(bytes: Uint8Array, header: string): string | undefined {
  const mime = header.split(';', 1)[0].trim().toLowerCase();
  const prefix = Buffer.from(bytes.subarray(0, 64)).toString('latin1');
  const valid = {
    'image/png': prefix.startsWith('\x89PNG\r\n\x1a\n'),
    'image/jpeg': prefix.startsWith('\xff\xd8\xff'),
    'image/gif': /^GIF8[79]a/.test(prefix),
    'image/webp': prefix.startsWith('RIFF') && prefix.slice(8, 12) === 'WEBP',
    'image/avif':
      prefix.slice(4, 8) === 'ftyp' &&
      [prefix.slice(8, 12), ...(prefix.slice(16).match(/.{4}/g) ?? [])].some(brand =>
        /^avi[fs]$/.test(brand),
      ),
  };
  return Object.hasOwn(valid, mime) && valid[mime as keyof typeof valid] ? mime : undefined;
}

function inspectPage(html: string, page: URL): { title: string; images: URL[] } {
  const root = parse(html);
  const nodes: DefaultTreeAdapterTypes.ChildNode[] = [...root.childNodes];
  const sources: string[] = [];
  let title = '';
  let base: URL | undefined;
  while (nodes.length) {
    const node = nodes.pop()!;
    if (!tree.isElementNode(node) || node.namespaceURI !== 'http://www.w3.org/1999/xhtml') continue;
    const attribute = (name: string) => node.attrs.find(attr => attr.name === name)?.value;
    if (node.tagName === 'title' && !title) {
      title = node.childNodes
        .filter(tree.isTextNode)
        .map(text => text.value)
        .join('')
        .trim()
        .slice(0, 120);
    }
    if (node.tagName === 'base' && !base && attribute('href')) {
      base = URL.parse(attribute('href')!, page.href) ?? page;
    }
    if (node.tagName === 'img' && sources.length < 64 && attribute('src'))
      sources.push(attribute('src')!);
    if (!['template', 'noscript', 'iframe', 'object'].includes(node.tagName)) {
      for (let i = node.childNodes.length - 1; i >= 0; i--) nodes.push(node.childNodes[i]);
    }
  }
  const unique = new Map<string, URL>();
  for (const src of sources) {
    const url = URL.parse(src, (base ?? page).href);
    if (url?.origin !== page.origin || url.username || url.password) continue;
    url.hash = '';
    unique.set(url.href, url);
  }
  return { title: title || page.hostname, images: [...unique.values()].slice(0, 16) };
}

export function createClipAdapter(): PluginNetworkAdapter {
  return {
    allowsUrl: url => url.protocol === 'https:',
    prepare(input, origin) {
      const url = input.pageUrl && URL.parse(input.pageUrl);
      if (!url || url.origin !== origin || url.username || url.password || url.hash) {
        throw new PluginPolicyError('blocked-destination');
      }
      return { url, accept: 'text/html' };
    },
    decode() {
      throw new Error('Expected archived page');
    },
    async collect(page, fetchImage) {
      if (!/^text\/html(?:\s*;|$)/i.test(page.mime))
        throw new PluginPolicyError('invalid-response');
      const charset = /charset\s*=\s*"?([\w-]+)/i.exec(page.mime)?.[1] ?? 'utf-8';
      let html: string;
      try {
        html = new TextDecoder(charset).decode(page.bytes);
      } catch {
        throw new PluginPolicyError('invalid-response');
      }
      const { title, images } = inspectPage(html, page.url);
      const boundary = `lumiread-${randomUUID()}`;
      const parts: string[] = [
        `MIME-Version: 1.0\r\nContent-Type: multipart/related; boundary="${boundary}"\r\n\r\n`,
      ];
      function addPart(type: string, url: URL, bytes: Buffer): void {
        parts.push(
          `--${boundary}\r\nContent-Type: ${type}\r\nContent-Location: ${url.href}\r\nContent-Transfer-Encoding: base64\r\n\r\n`,
          bytes.toString('base64').replace(/.{76}/g, '$&\r\n'),
          '\r\n',
        );
      }
      addPart('text/html; charset=utf-8', page.url, Buffer.from(html, 'utf8'));
      for (const url of images) {
        try {
          const image = await fetchImage(url);
          const mime = rasterMime(image.bytes, image.mime);
          if (mime) addPart(mime, url, Buffer.from(image.bytes));
        } catch (error) {
          if (
            !(error instanceof PluginPolicyError) ||
            !['blocked-destination', 'invalid-response', 'budget-exceeded'].includes(error.code)
          )
            throw error;
          if (error.code === 'budget-exceeded') break;
        }
      }
      const mhtml = parts.join('') + `--${boundary}--\r\n`;
      if (mhtml.length > 8 * 1024 * 1024) throw new PluginPolicyError('budget-exceeded');
      return { kind: 'web-archive', title, mhtml };
    },
  };
}
