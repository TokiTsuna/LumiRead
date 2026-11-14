import type { JSDOM } from 'jsdom';

/**
 * C-43：统一安装/恢复测试所需的 JSDOM 全局。
 *
 * 旧测试在 5-6 个文件里各自复制了 10+ 处安装代码，安装集合不一致
 * （有的 6 项、有的 8 项、有的 9 项），而且渲染/导入抛错时不会恢复全局，
 * 会污染后续测试文件。所有 jsdom 组件/Context 测试应只通过本 helper 安装全局：
 *
 *   const domHandle = await installDomGlobals();
 *   try { ... } finally { domHandle.restore(); }
 *
 * 规则：react-dom/client 只能在 installDomGlobals 之后动态 import
 * （静态 import 会在 JSDOM 安装前缓存 canUseDOM=false，导致整个测试进程的
 * React 事件失效）；需要同时创建 root 的调用方请使用 jsdomHarness.ts。
 */
export interface InstallDomGlobalsOptions {
  html?: string;
  url?: string;
  /**
   * 是否在 restore() 时关闭 JSDOM window（默认 true）。
   * C-59 目标：13/14 个 JSDOM 文件统一 close。mermaid 测试依赖模块级串行渲染队列，
   * 队列任务可能跨用例推进并读写 document；关闭旧 window 会让后续用例的队列推进
   * 失效（已实测）。该文件显式传 false，属有记录的例外。
   */
  closeWindow?: boolean;
  /**
   * 追加安装的全局（例如 ResizeObserver / CSS / requestAnimationFrame 的
   * 可控实现）。restore() 会把这些键一并恢复。
   */
  overrides?: Record<string, unknown>;
}

export interface DomGlobalsHandle {
  dom: JSDOM;
  window: JSDOM['window'];
  document: Document;
  /** 幂等：恢复所有被改写的全局，并 close() 对应的 JSDOM window。 */
  restore(): void;
}

type GlobalRecord = { [key: string]: unknown };

export async function installDomGlobals(
  options: InstallDomGlobalsOptions = {},
): Promise<DomGlobalsHandle> {
  const { JSDOM: JSDOMClass } = await import('jsdom');
  const dom = new JSDOMClass(options.html ?? '<!doctype html><html><body></body></html>', {
    url: options.url ?? 'http://localhost/',
  });

  const previous = new Map<string, { had: boolean; value: unknown }>();
  let restored = false;

  const restore = (): void => {
    if (restored) return;
    restored = true;
    try {
      for (const [key, entry] of previous) {
        if (entry.had) {
          (globalThis as GlobalRecord)[key] = entry.value;
        } else {
          delete (globalThis as GlobalRecord)[key];
        }
      }
    } finally {
      if (options.closeWindow !== false) dom.window.close();
    }
  };

  try {
    const globals: Record<string, unknown> = {
      window: dom.window,
      document: dom.window.document,
      HTMLElement: dom.window.HTMLElement,
      Element: dom.window.Element,
      Node: dom.window.Node,
      MutationObserver: dom.window.MutationObserver,
      IS_REACT_ACT_ENVIRONMENT: true,
      // 与旧测试默认值保持一致：默认不自动执行动画帧；需要驱动 rAF 的用例
      // 通过 overrides 注入可控队列。
      requestAnimationFrame: () => 1,
      cancelAnimationFrame: () => {},
      alert: () => {},
    };

    // 追加/覆盖全局（例如可控 rAF、ResizeObserver、CSS）一并纳入恢复集合。
    Object.assign(globals, options.overrides ?? {});

    for (const key of Object.keys(globals)) {
      previous.set(key, {
        had: key in globalThis,
        value: (globalThis as GlobalRecord)[key],
      });
      (globalThis as GlobalRecord)[key] = globals[key];
    }

    return {
      dom,
      window: dom.window,
      document: dom.window.document,
      restore,
    };
  } catch (error) {
    // 安装中途失败也必须还原已安装的键并关闭 window，避免泄漏到后续文件。
    restore();
    throw error;
  }
}
