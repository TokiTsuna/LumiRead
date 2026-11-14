import path from 'node:path';
import fs from 'node:fs';
import { isAllowedExtension } from './policy';

/** Parse file arguments without starting the Electron app. */
export function extractFilePathFromArgv(argv: string[], baseDir?: string): string | null {
  for (const arg of argv.slice(1)) {
    if (arg.startsWith('-')) continue;
    const resolved = path.resolve(baseDir ?? process.cwd(), arg);
    try {
      if (isAllowedExtension(resolved) && fs.statSync(resolved).isFile()) return resolved;
    } catch {
      // Ignore missing or inaccessible candidates and continue to the next argument.
    }
  }
  return null;
}
