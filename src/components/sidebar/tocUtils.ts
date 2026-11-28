/**
 * B-34：Sidebar 的纯函数与展示工具。
 *
 * 这些函数不依赖 React/Context/DOM 状态，便于各自单测；Sidebar.tsx 继续
 * re-export 其中原有的公共函数，保持对外 API 不变。
 */
import { TocItem } from '../../types/reader';
import { matchEpubHref, normalizeEpubHref, safeDecodeURI } from '@/utils/epubPaths';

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

interface IndexedTocItem {
  id: string;
  index: number;
  parent?: IndexedTocItem;
}

function pathSuffixes(path: string): string[] {
  const suffixes = [path];
  for (let slash = path.indexOf('/'); slash !== -1; slash = path.indexOf('/', slash + 1)) {
    suffixes.push(path.slice(slash + 1));
  }
  return suffixes;
}

/** Build lookup tables once per TOC version. ScrollSpy updates only the active ancestry. */
export function buildTocIndex(toc: TocItem[]): {
  rows: IndexedTocItem[];
  isUnread(id: string, readThrough: number | undefined): boolean;
  unreadAfter(active: string | null): number | undefined;
  ancestryFor(id: string): string[];
  activeFlags(active: string | null): Map<string, TocActiveState>;
} {
  const rows: IndexedTocItem[] = [];
  const ids = new Map<string, IndexedTocItem>();
  const aliases = new Map<string, IndexedTocItem[]>();
  const paths = new Map<string, IndexedTocItem[]>();
  const suffixes = new Map<string, IndexedTocItem[]>();

  const mapRow = (map: Map<string, IndexedTocItem[]>, key: string, row: IndexedTocItem) => {
    const existing = map.get(key);
    if (existing) existing.push(row);
    else map.set(key, [row]);
  };
  const visit = (items: TocItem[], parent?: IndexedTocItem) => {
    for (const item of items) {
      const row = { id: item.id, index: rows.length, parent };
      rows.push(row);
      ids.set(item.id, row);
      mapRow(aliases, item.id, row);
      if (item.targetId && item.targetId !== item.id) mapRow(aliases, item.targetId, row);
      if (item.href) {
        const path = normalizeEpubHref(item.href);
        const hash = safeDecodeURI(item.hash || item.href.split('#')[1] || '');
        for (const fragment of new Set([item.hash ? hash : '', hash])) {
          mapRow(paths, path + '\0' + fragment, row);
          for (const suffix of pathSuffixes(path).slice(1))
            mapRow(suffixes, suffix + '\0' + fragment, row);
        }
      }
      if (item.children?.length) visit(item.children, row);
    }
  };
  visit(toc);
  function hrefRows(active: string, fragment: string): IndexedTocItem[] {
    const path = normalizeEpubHref(active);
    if (!path) return [];
    return [
      ...(suffixes.get(path + '\0' + fragment) ?? []),
      ...pathSuffixes(path).flatMap(suffix => paths.get(suffix + '\0' + fragment) ?? []),
    ];
  }
  function unreadAfter(active: string | null): number | undefined {
    if (!active) return undefined;
    const direct = aliases.get(active)?.[0]?.index;
    if (direct !== undefined) return direct;
    const fragment = active.split('#')[1];
    const anchored = fragment ? hrefRows(active, safeDecodeURI(fragment)) : [];
    const matches = anchored.length ? anchored : hrefRows(active, '');
    return matches.reduce<number | undefined>(
      (first, row) => (first === undefined ? row.index : Math.min(first, row.index)),
      undefined,
    );
  }
  return {
    rows,
    unreadAfter,
    ancestryFor(id) {
      const ancestors: string[] = [];
      for (let parent = ids.get(id)?.parent; parent; parent = parent.parent) {
        ancestors.push(parent.id);
      }
      return ancestors;
    },
    isUnread(id, readThrough) {
      return readThrough !== undefined && (ids.get(id)?.index ?? 0) > readThrough;
    },
    activeFlags(active) {
      const flags = new Map<string, TocActiveState>();
      if (!active) return flags;
      for (const row of [...(aliases.get(active) ?? []), ...hrefRows(active, '')]) {
        flags.set(row.id, { direct: true, descendant: flags.get(row.id)?.descendant ?? false });
        for (let parent = row.parent; parent; parent = parent.parent) {
          const prior = flags.get(parent.id);
          if (prior?.descendant) break;
          flags.set(parent.id, { direct: prior?.direct ?? false, descendant: true });
        }
      }
      return flags;
    },
  };
}

export function computeUnreadTocIds(toc: TocItem[], activeTocId: string): ReadonlySet<string> {
  const index = buildTocIndex(toc);
  const readThrough = index.unreadAfter(activeTocId);
  return new Set(
    readThrough === undefined ? [] : index.rows.slice(readThrough + 1).map(row => row.id),
  );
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

export function collectCollapseAllTargets(toc: TocItem[]): string[] {
  const targets: string[] = [];
  function visit(items: TocItem[]): void {
    for (const item of items) {
      if (!item.children?.length) continue;
      targets.push(item.id);
      visit(item.children);
    }
  }
  visit(toc);
  return toc.length === 1 && targets.length > 1 ? targets.slice(1) : targets;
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
      return 'bg-emerald-400';
    case 'blue':
      return 'bg-blue-400';
    case 'pink':
      return 'bg-pink-400';
    default:
      return 'bg-purple-400';
  }
}

export function highlightColorBorderClass(color: string): string {
  switch (color) {
    case 'yellow':
      return 'border-yellow-400';
    case 'green':
      return 'border-emerald-400';
    case 'blue':
      return 'border-blue-400';
    case 'pink':
      return 'border-pink-400';
    default:
      return 'border-purple-400';
  }
}
