import type { ConstructorOptions, JSDOM } from 'jsdom';

const DOM_GLOBALS = [
  'window',
  'document',
  'HTMLElement',
  'HTMLDivElement',
  'HTMLButtonElement',
  'HTMLInputElement',
  'Element',
  'Node',
  'NodeFilter',
  'MutationObserver',
  'DOMParser',
  'Range',
  'KeyboardEvent',
  'MouseEvent',
  'Event',
  'CustomEvent',
  'localStorage',
  'getComputedStyle',
] as const;

export interface InstallDomGlobalsOptions extends ConstructorOptions {
  html?: string;
  globals?: readonly string[] | false;
  clearGlobals?: readonly string[];
  overrides?: Record<string, unknown>;
  windowOverrides?: Record<string, unknown>;
}

export interface DomGlobalsHandle {
  dom: JSDOM;
  window: JSDOM['window'];
  document: Document;
  patch(target: object, values: Record<string, unknown>): void;
  restore(): void;
}

const cleanups = new Set<() => void | Promise<void>>();
const documentCleanups = new WeakMap<Document, Set<() => void>>();
const CLOCK_GLOBALS = new Set<PropertyKey>([
  'Date',
  'setTimeout',
  'clearTimeout',
  'setInterval',
  'clearInterval',
]);

/** Pure service tests also need to remove globals they introduced without creating a DOM. */
export function captureGlobalState(): () => void {
  const descriptors = new Map(
    Reflect.ownKeys(globalThis).map(key => [
      key,
      Object.getOwnPropertyDescriptor(globalThis, key)!,
    ]),
  );
  return () => {
    for (const key of Reflect.ownKeys(globalThis)) {
      if (!CLOCK_GLOBALS.has(key) && !descriptors.has(key)) Reflect.deleteProperty(globalThis, key);
    }
    for (const [key, descriptor] of descriptors) {
      if (!CLOCK_GLOBALS.has(key)) Object.defineProperty(globalThis, key, descriptor);
    }
  };
}

export function registerDomRootCleanup(document: Document, cleanup: () => void): () => void {
  const roots = documentCleanups.get(document);
  if (!roots) throw new Error('React roots require a managed DOM environment');
  roots.add(cleanup);
  return () => roots.delete(cleanup);
}

/** Safety net for assertion/setup failures; explicit finally cleanup remains idempotent. */
export function registerDomCleanup(cleanup: () => void | Promise<void>): () => void {
  cleanups.add(cleanup);
  return () => cleanups.delete(cleanup);
}

export async function cleanupDomEnvironments(): Promise<void> {
  const errors: unknown[] = [];
  for (const cleanup of Array.from(cleanups).reverse()) {
    try {
      await cleanup();
    } catch (error) {
      errors.push(error);
    } finally {
      cleanups.delete(cleanup);
    }
  }
  if (errors.length) throw new AggregateError(errors, 'DOM cleanup failed');
}

/** Install only the requested globals and restore descriptors, added properties and DOM patches. */
export async function installDomGlobals(
  options: InstallDomGlobalsOptions = {},
): Promise<DomGlobalsHandle> {
  const { JSDOM } = await import('jsdom');
  const { html, globals, clearGlobals, overrides, windowOverrides, ...domOptions } = options;
  const dom = new JSDOM(html ?? '<!doctype html><html><body></body></html>', {
    url: 'http://localhost/',
    ...domOptions,
  });
  const roots = new Set<() => void>();
  documentCleanups.set(dom.window.document, roots);
  const snapshots = new Map<object, Map<PropertyKey, PropertyDescriptor>>();
  const track = (target: object): void => {
    if (snapshots.has(target)) return;
    const descriptors = new Map<PropertyKey, PropertyDescriptor>();
    for (const key of Reflect.ownKeys(target)) {
      const descriptor = Object.getOwnPropertyDescriptor(target, key);
      if (descriptor) descriptors.set(key, descriptor);
    }
    snapshots.set(target, descriptors);
  };
  track(globalThis);
  track(dom.window);
  for (const name of DOM_GLOBALS) {
    const candidates: unknown[] = [
      Object.getOwnPropertyDescriptor(globalThis, name)?.value,
      Reflect.get(dom.window, name),
    ];
    for (const target of candidates) {
      if ((typeof target === 'object' && target !== null) || typeof target === 'function') {
        if (name !== 'localStorage') track(target);
        const prototype: unknown = Reflect.get(target, 'prototype');
        if (typeof prototype === 'object' && prototype !== null) track(prototype);
      }
    }
  }
  // URL methods are shared with Node in several existing adapters.
  track(URL);
  track(URL.prototype);
  const patch = (target: object, values: Record<string, unknown>): void => {
    track(target);
    for (const [key, value] of Object.entries(values)) {
      Object.defineProperty(target, key, { value, configurable: true, writable: true });
    }
  };
  const closeWindow = dom.window.close.bind(dom.window);
  let restored = false;
  let unregister = (): void => {};
  const restore = (): void => {
    if (restored) return;
    restored = true;
    unregister();
    const errors: unknown[] = [];
    try {
      for (const cleanup of Array.from(roots).reverse()) {
        try {
          cleanup();
        } catch (error) {
          errors.push(error);
        }
      }
      for (const [target, descriptors] of Array.from(snapshots).reverse()) {
        try {
          for (const key of Reflect.ownKeys(target)) {
            if (target === globalThis && CLOCK_GLOBALS.has(key)) continue;
            if (!descriptors.has(key) && !Reflect.deleteProperty(target, key)) {
              throw new Error(`Cannot restore added DOM property ${String(key)}`);
            }
          }
          for (const [key, descriptor] of descriptors) {
            // Native test clocks own their lifecycle and may already have reset before afterEach.
            if (target === globalThis && CLOCK_GLOBALS.has(key)) continue;
            Object.defineProperty(target, key, descriptor);
          }
        } catch (error) {
          errors.push(error);
        }
      }
    } finally {
      closeWindow();
    }
    if (errors.length) throw new AggregateError(errors, 'DOM restoration failed');
  };
  unregister = registerDomCleanup(restore);
  try {
    if (globals !== false) {
      const values: Record<string, unknown> = {
        IS_REACT_ACT_ENVIRONMENT: true,
        requestAnimationFrame: () => 1,
        cancelAnimationFrame: () => {},
        alert: () => {},
      };
      for (const key of globals ?? DOM_GLOBALS) {
        const value: unknown = Reflect.get(dom.window, key);
        values[key] =
          key === 'getComputedStyle' && typeof value === 'function'
            ? dom.window.getComputedStyle.bind(dom.window)
            : value;
      }
      patch(globalThis, values);
    }
    for (const key of clearGlobals ?? []) Reflect.deleteProperty(globalThis, key);
    patch(globalThis, overrides ?? {});
    patch(dom.window, windowOverrides ?? {});
    if (overrides && 'alert' in overrides) patch(dom.window, { alert: overrides.alert });
    if (overrides && 'localStorage' in overrides)
      patch(dom.window, { localStorage: overrides.localStorage });
    dom.window.close = restore;
    return { dom, window: dom.window, document: dom.window.document, patch, restore };
  } catch (error) {
    restore();
    throw error;
  }
}
