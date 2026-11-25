import type { JSDOM } from 'jsdom';
import type { ReactElement, ReactNode } from 'react';
import { act } from 'react';
import {
  installDomGlobals,
  registerDomCleanup,
  registerDomRootCleanup,
  type InstallDomGlobalsOptions,
} from './jsdom.ts';

/**
 * Component and hook tests share one cleanup order: unmount effects, remove the
 * root container, restore globals, then close the window. Load react-dom/client
 * only after installing the DOM so its event capability probe uses that DOM.
 */
export interface DomHarnessOptions extends InstallDomGlobalsOptions {
  /** 挂载容器标签，默认 div。 */
  containerTag?: 'div' | 'section';
}

/** jsdom has no layout boxes, so focus tests supply the expected offset parent. */
export function mockFocusableLayout(document: Document): void {
  Object.defineProperty(document.defaultView!.HTMLElement.prototype, 'offsetParent', {
    configurable: true,
    get(this: HTMLElement) {
      return this.closest('[hidden], [data-test-no-layout]') ? null : this.parentElement;
    },
  });
}

interface RootLike {
  render(node: ReactNode): void;
  unmount(): void;
}

/** An assertion failure must unmount effects before its document is closed. */
export function trackReactRoot<T extends RootLike>(root: T): T {
  const originalUnmount = root.unmount.bind(root);
  let unmounted = false;
  const unregister = registerDomRootCleanup(document, () => {
    act(() => root.unmount());
  });
  root.unmount = (): void => {
    if (unmounted) return;
    unmounted = true;
    unregister();
    originalUnmount();
  };
  return root;
}

export interface DomHarness {
  dom: JSDOM;
  window: JSDOM['window'];
  document: Document;
  container: HTMLElement;
  act: typeof import('react').act;
  render(element: ReactElement): Promise<void>;
  /** 在 act 内执行会触发状态更新的异步回调，并返回其结果。 */
  run<T>(fn: () => Promise<T> | T): Promise<T>;
  unmount(): Promise<void>;
  /** 幂等收尾：unmount → 移除容器 → 恢复全局并 close window。 */
  close(): Promise<void>;
}

export async function createDomHarness(options: DomHarnessOptions = {}): Promise<DomHarness> {
  const env = await installDomGlobals(options);
  const container = env.document.createElement(options.containerTag ?? 'div');
  env.document.body.appendChild(container);

  let root: RootLike | null = null;
  let closed = false;

  try {
    const React = (await import('react')).default;
    const { createRoot } = await import('react-dom/client');
    const { act } = React;
    root = trackReactRoot(createRoot(container));

    const render = async (element: ReactElement): Promise<void> => {
      await act(async () => {
        root!.render(element);
      });
    };

    const run = async <T>(fn: () => Promise<T> | T): Promise<T> => {
      let result!: T;
      await act(async () => {
        result = await fn();
      });
      return result;
    };

    const unmount = async (): Promise<void> => {
      if (!root) return;
      const rootToUnmount = root;
      root = null;
      await act(async () => {
        rootToUnmount.unmount();
      });
    };

    const close = async (): Promise<void> => {
      if (closed) return;
      closed = true;
      unregister();
      try {
        await unmount();
      } finally {
        container.remove();
        env.restore();
      }
    };
    const unregister = registerDomCleanup(close);

    return {
      dom: env.dom,
      window: env.window,
      document: env.document,
      container,
      act,
      render,
      run,
      unmount,
      close,
    };
  } catch (error) {
    container.remove();
    env.restore();
    throw error;
  }
}
