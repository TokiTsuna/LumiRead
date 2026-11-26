import { decodeRelativeAssetPath, relativeMarkdownReference } from '../../shared/bookAssetPaths';

export function vaultAncestorsExpanded(path: string, expanded: ReadonlySet<string>): boolean {
  for (let end = path.lastIndexOf('/'); end > 0; end = path.lastIndexOf('/', end - 1)) {
    if (!expanded.has(path.slice(0, end))) return false;
  }
  return true;
}

export function documentRelativeReference(
  href: string,
  vaultRelativePath?: string,
): ReturnType<typeof relativeMarkdownReference> {
  if (!vaultRelativePath) return relativeMarkdownReference(href);
  const [pathname, hash = ''] = href.trim().split('#', 2);
  const segments = vaultRelativePath.split('/').slice(0, -1);
  for (const segment of pathname.split('?', 1)[0].split('/')) {
    if (segment === '.') continue;
    if (segment === '..') {
      if (segments.pop() === undefined) return null;
    } else {
      const decoded = decodeRelativeAssetPath(segment);
      if (!decoded) return null;
      segments.push(decoded[0]);
    }
  }
  const encodedPath = segments.map(encodeURIComponent).join('/');
  return decodeRelativeAssetPath(encodedPath) ? { encodedPath, segments, hash } : null;
}
