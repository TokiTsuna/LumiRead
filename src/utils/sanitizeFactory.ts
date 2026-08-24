import DOMPurify, { Config } from 'dompurify';

export type DOMPurifyInstance = typeof DOMPurify;

let cachedPurifier: DOMPurifyInstance | null = null;

/**
 * Creates or retrieves a typed DOMPurify instance across browser and Node environments.
 * In browser environments, returns the global/default DOMPurify instance.
 * In Node/test environments, constructs and caches a singleton DOMPurify instance using JSDOM.
 */
export function createPurifier(): DOMPurifyInstance {
  if (cachedPurifier) {
    return cachedPurifier;
  }

  // 1. If DOMPurify has sanitize directly (browser with global window, or pre-bound)
  if (typeof DOMPurify?.sanitize === 'function') {
    cachedPurifier = DOMPurify;
    return cachedPurifier;
  }

  // 2. If DOMPurify is a factory function expecting a window object
  const win = typeof window !== 'undefined' ? window : (globalThis as { window?: unknown }).window;
  if (win && typeof (DOMPurify as unknown as (w: unknown) => DOMPurifyInstance) === 'function') {
    const factory = DOMPurify as unknown as (w: unknown) => DOMPurifyInstance;
    cachedPurifier = factory(win);
    if (cachedPurifier && typeof cachedPurifier.sanitize === 'function') {
      return cachedPurifier;
    }
  }

  // 3. Fallback for Node / test runner environment using JSDOM
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { JSDOM } = require('jsdom');
    const dom = new JSDOM('');
    const factory = DOMPurify as unknown as (window: unknown) => DOMPurifyInstance;
    cachedPurifier = factory(dom.window);
    return cachedPurifier;
  } catch (err) {
    console.error('Failed to initialize DOMPurify instance with JSDOM:', err);
    throw new Error('DOMPurify initialization failed: no DOM environment available');
  }
}

/**
 * Safely sanitizes HTML/SVG using DOMPurify with fail-closed guarantee.
 * If sanitization throws or fails, returns an empty string and logs an error.
 */
export function sanitizeSafe(
  dirty: string,
  config?: Config
): string {
  if (!dirty) return '';
  try {
    const purifier = createPurifier();
    let safeConfig: Config | undefined;
    if (config) {
      safeConfig = { ...config };
      for (const key of Object.keys(config) as (keyof Config)[]) {
        const val = config[key];
        if (Array.isArray(val)) {
          Reflect.set(safeConfig, key, [...val]);
        }
      }
    }
    return purifier.sanitize(dirty, safeConfig) as string;
  } catch (err) {
    console.error('DOMPurify sanitization error (fail-closed):', err);
    return '';
  }
}
