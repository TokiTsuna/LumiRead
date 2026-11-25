import { BOOK_ASSET_SCHEME } from './ipcContract';

const UNSAFE_SEGMENT = /[\\/:]/u;
const WINDOWS_DEVICE = /^(?:con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[1-9¹²³]) *(?:\.|$)/i;

function isSafeSegment(segment: string): boolean {
  return (
    segment.length > 0 &&
    !UNSAFE_SEGMENT.test(segment) &&
    !/[. ]$/.test(segment) &&
    !WINDOWS_DEVICE.test(segment) &&
    !Array.from(segment).some(char => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127)
  );
}

/** Decode each segment before joining, including checks for nested escape aliases. */
export function decodeRelativeAssetPath(path: string): string[] | null {
  if (path.length > 32_767) return null;
  const segments = path.split('/');
  try {
    return segments.every(segment => {
      let text = decodeURIComponent(segment);
      for (let pass = 0; pass < 4 && isSafeSegment(text); pass++) {
        let next: string;
        try {
          next = decodeURIComponent(text);
        } catch {
          return true;
        }
        if (next === text) return true;
        text = next;
      }
      return false;
    })
      ? segments.map(segment => decodeURIComponent(segment))
      : null;
  } catch {
    return null;
  }
}

export function bookAssetUrl(kind: 'md' | 'epub', sessionId: string, segments: string[]): string {
  return `${BOOK_ASSET_SCHEME}://${kind}/${sessionId}/${segments.map(encodeURIComponent).join('/')}`;
}

export function relativeMarkdownReference(value: string): {
  encodedPath: string;
  segments: string[];
  hash: string;
} | null {
  const [pathname, hash = ''] = value.trim().split('#', 2);
  const encodedPath = pathname.replace(/^(?:\.\/)+/, '').split('?', 1)[0];
  const segments = decodeRelativeAssetPath(encodedPath);
  return segments ? { encodedPath, segments, hash } : null;
}
