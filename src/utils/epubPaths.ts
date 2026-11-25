// Utility: Safely decode URI components with fallback
export function safeDecodeURI(uri: string): string {
  if (!uri) return '';
  try {
    return decodeURIComponent(uri);
  } catch {
    return uri;
  }
}

// Utility: Normalize path relative to base directory.
// Contract: `baseDir` MUST already be decoded (e.g. output of getDir/resolvePath);
// only `relativePath` is decoded here (exactly once) — baseDir is never re-decoded (L8).
export function resolvePath(baseDir: string, relativePath: string): string {
  const cleanRel = safeDecodeURI(relativePath);
  const cleanBase = baseDir;
  if (cleanRel.startsWith('/')) return cleanRel.slice(1);
  const stack = cleanBase ? cleanBase.split('/').filter(Boolean) : [];
  const parts = cleanRel.split('/');

  for (const part of parts) {
    if (part === '.' || part === '') continue;
    if (part === '..') {
      if (stack.length > 0) stack.pop();
    } else {
      stack.push(part);
    }
  }
  return stack.join('/');
}

// Get directory name of a file path
export function getDir(path: string): string {
  const parts = safeDecodeURI(path).split('/');
  parts.pop();
  return parts.join('/');
}

// Normalize EPUB href for robust comparison (strips hash and leading slashes)
export function normalizeEpubHref(href: string): string {
  if (!href) return '';
  const hashIdx = href.indexOf('#');
  const rawPath = hashIdx !== -1 ? href.slice(0, hashIdx) : href;
  const clean = safeDecodeURI(rawPath).replace(/\\/g, '/');
  return clean.startsWith('/') ? clean.slice(1) : clean;
}

// Strictly compare two EPUB hrefs with path boundary protection (avoids ch1 matching ch11)
export function matchEpubHref(
  hrefA: string | null | undefined,
  hrefB: string | null | undefined,
): boolean {
  if (!hrefA || !hrefB) return false;
  const normA = normalizeEpubHref(hrefA);
  const normB = normalizeEpubHref(hrefB);
  if (!normA || !normB) return false;
  if (normA === normB) return true;

  // Suffix matching with '/' boundary
  if (normA.endsWith('/' + normB) || normB.endsWith('/' + normA)) {
    return true;
  }

  // Fallback to comparing last filename component only if at least one path is a bare filename
  const fileA = normA.split('/').pop();
  const fileB = normB.split('/').pop();
  if (fileA && fileB && fileA === fileB && (!normA.includes('/') || !normB.includes('/'))) {
    return true;
  }

  return false;
}
