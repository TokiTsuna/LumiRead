/**
 * B-34：Sidebar 的纯函数与展示工具。
 *
 * 这些函数不依赖 React/Context/DOM 状态，便于各自单测；Sidebar.tsx 继续
 * re-export 其中原有的公共函数，保持对外 API 不变。
 */
import { TocItem } from '../../types/reader';
import { matchEpubHref, safeDecodeURI } from '@/services/epubParser';

export interface TocActiveState {
  /** 该项自身是否命中 activeTocId（id / targetId / 章节级 href 路径）。 */
  direct: boolean;
  /** 后代中是否存在命中项；不含自身，供祖先链样式使用。 */
  descendant: boolean;
}

/**
 * TOC 直接活跃判定（C-17）：id / targetId 命中总是直接活跃；href 路径命中只对
 * 章节级条目（无 hash）生效，避免同一 XHTML 的多个锚点条目因同一章路径同时点亮。
 */
export function isTocItemDirectActive(item: TocItem, activeTocId: string | null): boolean {
  if (!activeTocId) return false;
  if (item.id === activeTocId) return true;
  if (item.targetId && item.targetId === activeTocId) return true;
  if (!item.hash && item.href && matchEpubHref(activeTocId, item.href)) return true;
  return false;
}

/** 完整 TOC 的前序边界；精确 id/targetId 优先，避免 EPUB 祖先 href 抢先命中。 */
export function computeUnreadTocIds(toc: TocItem[], activeTocId: string): ReadonlySet<string> {
  if (!activeTocId) return new Set();
  const flattened: TocItem[] = [];
  const visit = (items: TocItem[]): void => {
    for (const item of items) {
      flattened.push(item);
      visit(item.children ?? []);
    }
  };
  visit(toc);

  let activeIndex = flattened.findIndex(
    item => item.id === activeTocId || item.targetId === activeTocId,
  );
  const fragment = activeTocId.split('#')[1];
  if (activeIndex < 0 && fragment) {
    activeIndex = flattened.findIndex(item => {
      const itemFragment = item.hash || item.href?.split('#')[1];
      return (
        !!itemFragment &&
        safeDecodeURI(itemFragment) === safeDecodeURI(fragment) &&
        matchEpubHref(item.href, activeTocId)
      );
    });
  }
  if (activeIndex < 0) {
    activeIndex = flattened.findIndex(item => isTocItemDirectActive(item, activeTocId));
  }
  return new Set(activeIndex < 0 ? [] : flattened.slice(activeIndex + 1).map(item => item.id));
}

/**
 * 一轮后序遍历构建 item.id → {direct, descendant} 活跃态表（B-29）。
 * 以 item.id 为键（过滤会 {...item} 克隆，对象键会失配）；activeTocId 为 null
 * 时短路返回空 Map，不遍历目录。
 */
export function buildTocActiveMap(
  toc: TocItem[],
  activeTocId: string | null,
): Map<string, TocActiveState> {
  const map = new Map<string, TocActiveState>();
  if (!activeTocId) return map;

  const visit = (item: TocItem): TocActiveState => {
    let hasActiveChild = false;
    for (const child of item.children ?? []) {
      const childState = visit(child);
      if (childState.direct || childState.descendant) hasActiveChild = true;
    }
    const state: TocActiveState = {
      direct: isTocItemDirectActive(item, activeTocId),
      descendant: hasActiveChild,
    };
    map.set(item.id, state);
    return state;
  };

  toc.forEach(visit);
  return map;
}

/**
 * TOC 关键词过滤（C-18）。父级命中时保留全部子级（产品语义：匹配章节含全部
 * 子节）；父级未命中时只保留有命中后代的子树。克隆节点保留原 id，因此过滤后
 * 活跃态 Map 仍可按 id 命中。
 */
export function filterTocTree(items: TocItem[], query: string): TocItem[] {
  const lower = query.trim().toLowerCase();
  if (!lower) return items;
  const result: TocItem[] = [];
  for (const item of items) {
    const match = item.title.toLowerCase().includes(lower);
    const filteredChildren = item.children ? filterTocTree(item.children, query) : [];
    if (match || filteredChildren.length > 0) {
      result.push({
        ...item,
        children: filteredChildren.length > 0 ? filteredChildren : item.children,
      });
    }
  }
  return result;
}

/** TOC 编号：Level 1 → "01"，Level 2 → "1.1"，Level 3 → "1.1.1"。 */
export function formatTocNumber(level: number, index: number, parentPrefix: string): string {
  if (level === 1) return String(index + 1).padStart(2, '0');
  return parentPrefix ? `${parentPrefix}.${index + 1}` : String(index + 1);
}

/**
 * 侧栏日期格式化纯函数：侧栏多处显示 `new Date(ts).toLocaleDateString()`，
 * 集中后可按传入 locale 单测，也避免在 render 体内重复构造日期格式器。
 */
export function formatSidebarDate(timestamp: number, locale?: string): string {
  if (!Number.isFinite(timestamp)) return '';
  return new Date(timestamp).toLocaleDateString(locale);
}

/** 书签 location 是字符串百分比；非法/缺失值按 0% 展示。 */
export function formatBookmarkProgress(location: string | number | undefined): string {
  const parsed = typeof location === 'number' ? location : parseFloat(location ?? '');
  return `${Math.round(Number.isFinite(parsed) ? parsed : 0)}%`;
}

/** 高亮颜色筛选值 → 圆点 class；未知颜色回退紫色（与历史按钮行为一致）。 */
export function highlightColorDotClass(color: string): string {
  switch (color) {
    case 'yellow':
      return 'bg-yellow-400';
    case 'green':
      return 'bg-green-400';
    case 'blue':
      return 'bg-blue-400';
    case 'pink':
      return 'bg-pink-400';
    default:
      return 'bg-purple-400';
  }
}
