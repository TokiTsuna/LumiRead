import fs from 'node:fs';
import path from 'node:path';
import { format } from 'node:util';

const MAX_LOG_BYTES = 2 * 1024 * 1024;
const RETAINED_LOGS = 3;

export function createDesktopLogger(
  directory: string,
): (message: string, details?: unknown) => void {
  const filename = path.join(directory, 'lumiread.log');
  return (message, details) => {
    const entry = `${new Date().toISOString()} ${format(message, ...(details === undefined ? [] : [details]))}\n`;
    try {
      fs.mkdirSync(directory, { recursive: true });
      if (
        (fs.statSync(filename, { throwIfNoEntry: false })?.size ?? 0) + Buffer.byteLength(entry) >
        MAX_LOG_BYTES
      ) {
        for (let index = RETAINED_LOGS; index > 0; index--) {
          const previous = index === 1 ? filename : `${filename}.${index - 1}`;
          if (fs.existsSync(previous)) fs.renameSync(previous, `${filename}.${index}`);
        }
      }
      fs.appendFileSync(filename, entry, { mode: 0o600 });
    } catch (error) {
      console.error('无法写入桌面日志', error);
      console.error(entry);
    }
  };
}
