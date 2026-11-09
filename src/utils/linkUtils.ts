/**
 * Link-scheme helpers. URI schemes are case-insensitive; all checks must
 * normalize to lowercase before deciding whether a link is external, blocked,
 * or internal.
 */

const SCHEME_REGEX = /^[a-zA-Z][a-zA-Z0-9+.-]*$/;

export function getHrefScheme(href: string): string {
  if (!href) return '';
  const colon = href.indexOf(':');
  if (colon === -1) return '';
  const scheme = href.slice(0, colon);
  return SCHEME_REGEX.test(scheme) ? scheme.toLowerCase() : '';
}

export function isExternalHref(href: string): boolean {
  const scheme = getHrefScheme(href);
  return scheme === 'http' || scheme === 'https' || scheme === 'mailto' || scheme === 'tel';
}

export function isBlockedEmbeddedHref(href: string): boolean {
  const scheme = getHrefScheme(href);
  return scheme === 'data' || scheme === 'blob';
}

/**
 * C-70：容错解码。属性里的编码串可能被手工篡改/截断（如畸形的
 * `data-wikilink="%E0%A4%A"`），URIError 不得冒泡到全局点击/导航处理。
 * 解码失败时原样返回输入（与 useEpubNavigation/useTocNavigation 的既有策略一致）。
 */
export function safeDecodeURIComponent(value: string): string {
  if (!value) return value;
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}
