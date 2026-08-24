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
