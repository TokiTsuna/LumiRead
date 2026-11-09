import type { JSDOM } from 'jsdom';
import type { ReactElement, ReactNode } from 'react';
import { installDomGlobals, type InstallDomGlobalsOptions } from './jsdom.ts';

/**
 * C-59：hook 测试共用的 JSDOM + React root 装置。
 *
 * 统一创建 window、安装/恢复全局、创建 root，并提供 render/act/unmount/close。
 * 14 个 hook 测试过去各自复制约 300 行 JSDOM 装置且几乎都不 close window；
 * 迁移后 cleanup 顺序固定为 root.unmount() → dom.window.close()。
 *
 * 注意：react-dom/client 只会在这里（installDomGlobals 之后）被动态 import，
 * 不能在文件顶部静态 import，否则整个测试进程的 React 事件会失效。
 */
export interface DomHarnessOptions extends InstallDomGlobalsOptions {
  /** 挂载容器标签，默认 div。 */
  containerTag?: 'div' | 'section';
}

interface RootLike {
  render(node: ReactNode): void;
  unmount(): void;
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
    root = createRoot(container) as RootLike;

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
      try {
        await unmount();
      } finally {
        container.remove();
        env.restore();
      }
    };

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
