import { realpath } from 'node:fs/promises';
import path from 'node:path';

export function isStrictlyInside(baseDir: string, target: string): boolean {
  const relative = path.relative(baseDir, target);
  return (
    relative !== '' &&
    relative !== '..' &&
    !relative.startsWith(`..${path.sep}`) &&
    !path.isAbsolute(relative)
  );
}

export async function resolveScopedPath(baseDir: string, segments: string[]): Promise<string> {
  const candidate = path.join(baseDir, ...segments);
  if (!isStrictlyInside(baseDir, candidate)) throw new Error('资源越界');
  const resolved = await realpath(candidate);
  if (!isStrictlyInside(baseDir, resolved)) throw new Error('资源越界');
  return resolved;
}
