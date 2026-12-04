import fs from 'node:fs';
import path from 'node:path';
import { format } from 'node:util';

const MAX_LOG_BYTES = 2 * 1024 * 1024;
const RETAINED_LOGS = 3;
const REDACTED = '[REDACTED]';
const SENSITIVE_KEY =
  /(?:authorization|cookie|token|apikey|password|secret|credential|sessionkey|privatekey|accesskey)/i;

function redactText(text: string): string {
  return text
    .replace(/\bhttps?:\/\/[^\s<>"'`]+/gi, raw => {
      const url = URL.parse(raw);
      if (!url) return REDACTED;
      url.username = '';
      url.password = '';
      url.search = '';
      url.hash = '';
      return url.href;
    })
    .replace(
      /\b((?:proxy[-_ ]?)?authorization|(?:set[-_ ]?)?cookie)\s*[:=]\s*[^\r\n]+/gi,
      `$1: ${REDACTED}`,
    )
    .replace(
      /\b([\w-]*(?:token|api[_-]?key|password|secret|credential|access[_-]?key)[\w-]*)["']?\s*[:=]\s*(?:"[^"]*"|'[^']*'|[^\s,;&}]+)/gi,
      `$1: ${REDACTED}`,
    )
    .replace(/\b(Bearer|Basic)\s+[a-z0-9._~+/=-]+/gi, `$1 ${REDACTED}`);
}

function redactDetails(value: unknown, seen = new WeakSet(), depth = 0): unknown {
  if (typeof value === 'string') return redactText(value);
  if (typeof value !== 'object' || value === null) return value;
  if (depth >= 10 || seen.has(value)) return REDACTED;
  seen.add(value);
  const next = (item: unknown) => redactDetails(item, seen, depth + 1);
  if (value instanceof Error) return redactText(`${value.name}: ${value.message}`);
  if (value instanceof URL) return redactText(value.href);
  if (value instanceof Headers || value instanceof Map) {
    return Object.fromEntries(
      Array.from(value, ([key, item]) => [
        typeof key === 'string' ? redactText(key) : REDACTED,
        typeof key === 'string' && !SENSITIVE_KEY.test(key.replace(/[^a-z]/gi, ''))
          ? next(item)
          : REDACTED,
      ]),
    );
  }
  if (Array.isArray(value)) return value.map(next);
  return Object.fromEntries(
    Object.entries(Object.getOwnPropertyDescriptors(value))
      .filter(([, descriptor]) => descriptor.enumerable)
      .map(([key, descriptor]) => [
        redactText(key),
        SENSITIVE_KEY.test(key.replace(/[^a-z]/gi, '')) ? REDACTED : next(descriptor.value),
      ]),
  );
}

export function createDesktopLogger(
  directory: string,
): (message: string, details?: unknown) => void {
  const filename = path.join(directory, 'lumiread.log');
  return (message, details) => {
    const entry = `${new Date().toISOString()} ${redactText(format(message, ...(details === undefined ? [] : [redactDetails(details)])))}\n`;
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
      console.error('无法写入桌面日志', redactDetails(error));
      console.error(entry);
    }
  };
}
