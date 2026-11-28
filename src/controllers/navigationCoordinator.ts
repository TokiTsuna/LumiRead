import { queryDocumentAssetElement } from '@/utils/documentAssets';
import { safeDecodeURIComponent } from '@/utils/linkUtils';
import { findMarkdownHeading } from '@/utils/wikiLinks';

export type NavigationIntent = { recordHistory?: boolean } & (
  | {
      type: 'toc';
      bookId?: string;
      targetId?: string;
      chapterIndex?: number;
      /** null 表示显式清除旧锚点并落到章节起点（如 EPUB 无 hash TOC 跳转）。 */
      anchor?: string | null;
    }
  | {
      type: 'search';
      bookId?: string;
      matchIndex: number;
      chapterIndex?: number;
    }
  | {
      type: 'highlight';
      bookId?: string;
      highlightId: string;
      targetId?: string;
      chapterIndex?: number;
    }
  | {
      type: 'bookmark';
      bookId?: string;
      ratio: number;
      chapterIndex?: number;
    }
  | ({ type: 'position'; bookId?: string; chapterIndex?: number } & (
      { ratio: number } | { page: number }
    ))
  | {
      type: 'anchor';
      bookId?: string;
      anchor: string | null;
      chapterIndex?: number;
      highlightFlash?: boolean;
      fallbackToTop?: boolean;
      notFoundToast?: string;
    }
  | {
      type: 'footnote';
      bookId?: string;
      targetId: string;
      flashVariant: 'ref' | 'backref';
    }
  | {
      type: 'asset';
      bookId?: string;
      assetId: string;
      chapterIndex?: number;
      highlightFlash?: boolean;
      notFoundToast?: string;
    }
);

export interface NavigationSnapshot {
  readonly token: number;
  readonly intent: NavigationIntent | null;
}

export interface NavigationCoordinator {
  getSnapshot(): NavigationSnapshot;
  subscribe(listener: () => void): () => void;
  /** 原子递增 token 并写入新意图，自动使所有尚未执行的旧导航意图失效。 */
  dispatch(intent: NavigationIntent, onConsume?: () => void): number;
  /** 取消当前待执行意图；若提供 expectedToken，仅在令牌匹配时取消。 */
  cancel(expectedToken?: number): void;
  /** 消费并清空与 token 匹配的意图；若已被更新意图取代则返回 null。 */
  consume(token: number): NavigationIntent | null;
  /** 由活跃 Viewer 的 useNavigationExecutor 注册，供独立 Hook 判断是否存在主执行器。 */
  registerExecutor(): () => void;
  hasExecutor(): boolean;
  hasPendingIntent(): boolean;
  /** Record a departure once, even when a jump also crosses a book or chapter boundary. */
  recordDeparture(snapshot?: { token: number; intent: NavigationIntent }): void;
}

export function createNavigationCoordinator(onDeparture?: () => void): NavigationCoordinator {
  let snapshot: NavigationSnapshot = { token: 0, intent: null };
  let activeExecutors = 0;
  let recordedToken: number | undefined;
  let onConsume: (() => void) | undefined;
  const listeners = new Set<() => void>();

  function emit(): void {
    for (const listener of Array.from(listeners)) {
      listener();
    }
  }

  return {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    dispatch(intent, callback) {
      const token = snapshot.token + 1;
      onConsume = callback;
      snapshot = { token, intent };
      emit();
      return token;
    },
    cancel(expectedToken) {
      if (expectedToken !== undefined && snapshot.token !== expectedToken) return;
      onConsume = undefined;
      if (snapshot.intent === null && expectedToken === undefined) {
        snapshot = { token: snapshot.token + 1, intent: null };
        emit();
        return;
      }
      snapshot = { token: snapshot.token + 1, intent: null };
      emit();
    },
    consume(token) {
      if (snapshot.token !== token || !snapshot.intent) return null;
      const intent = snapshot.intent;
      const callback = onConsume;
      onConsume = undefined;
      snapshot = { token, intent: null };
      callback?.();
      emit();
      return intent;
    },
    registerExecutor() {
      activeExecutors++;
      return () => {
        activeExecutors = Math.max(0, activeExecutors - 1);
      };
    },
    hasExecutor: () => activeExecutors > 0,
    hasPendingIntent: () => snapshot.intent !== null,
    recordDeparture(departure) {
      if (!onDeparture) return;
      if (departure) {
        if (departure.intent.recordHistory === false || departure.token === recordedToken) return;
        recordedToken = departure.token;
      }
      onDeparture();
    },
  };
}

/**
 * 在正文容器内解析锚点元素：
 * - Markdown：优先精确 ID → `heading-<id>` → `findMarkdownHeading`（slug / 纯文本）。
 * - EPUB：优先内容区内 ID → `[id]` / `[name]` 精确匹配。
 */
export function resolveAnchorElement(
  content: HTMLElement | null,
  rawAnchor: string,
  format: 'markdown' | 'epub',
): HTMLElement | null {
  const stripped = rawAnchor.replace(/^#/, '');
  // EPUB 锚点在点击或 TOC 解析阶段已精确解码一次，避免二次解码破坏含 %25 的合法 ID。
  const anchor = (format === 'epub' ? stripped : safeDecodeURIComponent(stripped)).trim();
  if (!anchor) return null;

  const doc = content?.ownerDocument ?? (typeof document !== 'undefined' ? document : null);
  const css = doc?.defaultView?.CSS ?? (typeof CSS !== 'undefined' ? CSS : undefined);

  if (content) {
    const bySelector = css?.escape
      ? content.querySelector<HTMLElement>(`#${css.escape(anchor)}`)
      : null;
    if (bySelector) return bySelector;

    const byId = doc?.getElementById(anchor);
    if (byId && content.contains(byId)) return byId;

    if (format === 'epub') {
      return (
        Array.from(content.querySelectorAll<HTMLElement>('[id], [name]')).find(
          el => el.id === anchor || el.getAttribute('name') === anchor,
        ) ?? null
      );
    }

    const byPrefix = css?.escape
      ? content.querySelector<HTMLElement>(`#${css.escape(`heading-${anchor}`)}`)
      : Array.from(content.querySelectorAll<HTMLElement>('[id]')).find(
          el => el.id === anchor || el.id === `heading-${anchor}`,
        );
    if (byPrefix) return byPrefix;

    return findMarkdownHeading(content, anchor) ?? queryDocumentAssetElement(content, anchor);
  }

  if (!doc) return null;
  if (format === 'markdown') {
    return doc.getElementById(anchor) ?? doc.getElementById(`heading-${anchor}`);
  }
  return doc.getElementById(anchor);
}
