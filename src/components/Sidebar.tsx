import React, { useState, useMemo, useEffect, useRef, useCallback } from 'react';
import { ChevronRight, ChevronDown, Trash2, Download, X } from 'lucide-react';
import { TocItem, SidebarTab } from '../types/reader';
import { useUI } from '../hooks/useUI';
import { usePresence } from '../hooks/usePresence';
import { useReader } from '../hooks/useReader';
import { useAnnotations } from '../hooks/useAnnotations';
import { matchEpubHref } from '../services/epubParser';
import { showToast } from '../utils/toastBus';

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

const SidebarComponent: React.FC = () => {
  const { isSidebarOpen, setIsSidebarOpen, sidebarTab, setSidebarTab, searchFocusRequest } =
    useUI();
  const { shouldRender: shouldRenderSidebar } = usePresence(isSidebarOpen, 200);

  const {
    toc,
    activeTocId,
    selectTocItem,
    books,
    currentBook,
    handleSelectBook,
    handleDeleteBook,
  } = useReader();

  const {
    highlights,
    handleSelectHighlight,
    handleDeleteHighlight,
    handleExportHighlights,
    bookmarks,
    handleSelectBookmark,
    handleDeleteBookmark,
    handleSearch,
    handleSelectSearchResult,
    searchQuery,
    setSearchQuery,
    searchResults,
    setSearchResults,
    searchTruncated,
    searchTotal,
  } = useAnnotations();

  const [searchInputVal, setSearchInputVal] = useState('');
  const [tocFilter, setTocFilter] = useState('');
  const [highlightColorFilter, setHighlightColorFilter] = useState<string>('all');
  const [collapsedItems, setCollapsedItems] = useState<Record<string, boolean>>({});
  const searchInputRef = useRef<HTMLInputElement>(null);

  const focusSearchInput = useCallback(() => {
    const timer = setTimeout(() => {
      if (searchInputRef.current) {
        searchInputRef.current.focus();
        searchInputRef.current.select();
      }
    }, 50);
    return () => clearTimeout(timer);
  }, []);

  // Focus and select search input when switching to search tab or opening sidebar
  useEffect(() => {
    if (isSidebarOpen && sidebarTab === 'search') {
      return focusSearchInput();
    }
  }, [isSidebarOpen, sidebarTab, focusSearchInput]);

  // B-33: Ctrl/Cmd+F is handled once in useHotkeys; it bumps searchFocusRequest and
  // the sidebar only reacts to that request (no second window keydown listener here).
  useEffect(() => {
    if (searchFocusRequest === 0) return;
    return focusSearchInput();
  }, [searchFocusRequest, focusSearchInput]);

  // Clear search results and reset TOC collapsed state on book switch
  useEffect(() => {
    setSearchInputVal('');
    setSearchQuery('');
    setSearchResults([]);
    setCollapsedItems({});
    setTocFilter('');
    setHighlightColorFilter('all');
  }, [currentBook?.id, setSearchQuery, setSearchResults]);

  // Clear search results when the input is emptied or edited to a different query,
  // so the visible result list always matches what the user is currently searching for.
  useEffect(() => {
    const trimmed = searchInputVal.trim();
    if (!trimmed || trimmed !== searchQuery) {
      setSearchQuery('');
      setSearchResults([]);
    }
  }, [searchInputVal, searchQuery, setSearchQuery, setSearchResults]);

  const toggleCollapse = (id: string) => {
    setCollapsedItems(prev => ({ ...prev, [id]: !prev[id] }));
  };

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const query = searchInputVal.trim();
    if (!query) return;
    setSearchQuery(query);
    const results = handleSearch(query);
    setSearchResults(results);
  };

  const { filteredToc, tocActiveMap } = useMemo(() => {
    const filtered = filterTocTree(toc, tocFilter);
    // B-29: one post-order pass over the visible tree; render only does O(1) lookups.
    return { filteredToc: filtered, tocActiveMap: buildTocActiveMap(filtered, activeTocId) };
  }, [toc, tocFilter, activeTocId]);

  const filteredHighlights = useMemo(() => {
    if (highlightColorFilter === 'all') return highlights;
    return highlights.filter(h => h.color === highlightColorFilter);
  }, [highlights, highlightColorFilter]);

  // C-18: filtering should reveal matches nested in collapsed sections, so collapse is
  // ignored while a filter is active. Numbering is hidden in filter mode so the filtered
  // subset never renumbers; non-filtered collapse/numbering behavior is unchanged.
  const isFilteringToc = tocFilter.trim().length > 0;

  // Recursive TOC renderer with Swiss Guide-Line Hierarchical Tree (Option A)
  const renderTocList = (
    items: TocItem[],
    activeMap: Map<string, TocActiveState>,
    level = 1,
    parentPrefix = '',
  ) => {
    if (!items || items.length === 0) return null;

    return (
      <ul
        className={`space-y-1 ${
          level > 1
            ? 'ml-3 pl-2.5 border-l-2 border-current opacity-95 transition-colors duration-150'
            : ''
        }`}
      >
        {items.map((item, idx) => {
          const activeState = activeMap.get(item.id);
          const isDirectActive = activeState?.direct ?? false;
          const hasActiveDescendant = !isDirectActive && (activeState?.descendant ?? false);
          const isCollapsed = !isFilteringToc && !!collapsedItems[item.id];
          const hasChildren = item.children && item.children.length > 0;
          const currentPrefix = formatTocNumber(level, idx, parentPrefix);

          return (
            <li key={item.id} className="relative">
              <div
                className={`group flex items-center justify-between gap-2 py-1.5 px-2 rounded-xs transition-all duration-150 ${
                  level === 1
                    ? isDirectActive
                      ? 'border-l-3 border-swiss-red bg-current/10 font-bold text-current shadow-xs text-xs'
                      : hasActiveDescendant
                        ? 'border-l-2 border-swiss-red/50 bg-current/4 font-semibold text-current text-xs'
                        : 'text-current font-semibold hover:bg-current/5 text-xs'
                    : level === 2
                      ? isDirectActive
                        ? 'border-l-2 border-swiss-red bg-current/10 font-bold text-swiss-red dark:text-rose-400 text-[11.5px]'
                        : hasActiveDescendant
                          ? 'border-l-2 border-swiss-red/40 bg-current/4 font-semibold text-current text-[11.5px]'
                          : 'text-current/85 hover:bg-current/5 hover:text-current font-medium text-[11.5px]'
                      : isDirectActive
                        ? 'border-l-2 border-swiss-red bg-current/10 font-bold text-swiss-red text-[11px]'
                        : hasActiveDescendant
                          ? 'border-l-2 border-swiss-red/30 bg-current/3 font-medium text-current text-[11px]'
                          : 'text-current/70 hover:bg-current/5 hover:text-current font-normal text-[11px]'
                }`}
              >
                {/* B-35: fold toggle and row action are siblings — never a button in a button. */}
                {hasChildren ? (
                  <button
                    type="button"
                    onClick={() => toggleCollapse(item.id)}
                    className="p-0.5 hover:bg-current/20 rounded transition-colors shrink-0 cursor-pointer"
                    title={isCollapsed ? '展开子节' : '折叠子节'}
                    aria-label={isCollapsed ? '展开子节' : '折叠子节'}
                    aria-expanded={!isCollapsed}
                  >
                    {isCollapsed ? (
                      <ChevronRight className="w-3.5 h-3.5 opacity-70 group-hover:opacity-100" />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5 opacity-70 group-hover:opacity-100" />
                    )}
                  </button>
                ) : level > 1 ? (
                  <span className="font-mono text-[9px] opacity-35 shrink-0 select-none">└</span>
                ) : null}

                <button
                  type="button"
                  onClick={() => selectTocItem(item)}
                  className="flex items-center gap-2 min-w-0 flex-1 text-left cursor-pointer"
                >
                  {/* Prefix badge */}
                  {!isFilteringToc && (
                    <span
                      className={`font-mono shrink-0 select-none ${
                        level === 1
                          ? isDirectActive
                            ? 'text-swiss-red font-bold text-[10px]'
                            : 'opacity-40 group-hover:opacity-80 text-[10px]'
                          : 'text-[9.5px] opacity-40 group-hover:opacity-75'
                      }`}
                    >
                      {currentPrefix}
                    </span>
                  )}

                  {/* Title */}
                  <span
                    className={`truncate tracking-tight ${
                      level === 1 ? 'leading-tight' : 'leading-snug'
                    }`}
                    title={item.title}
                  >
                    {item.title}
                  </span>

                  {/* Reading Status Pill for active child */}
                  {isDirectActive && level > 1 && (
                    <span className="ml-auto font-mono text-[8px] bg-swiss-red text-white px-1 py-0.2 rounded-xs font-bold shrink-0">
                      READING
                    </span>
                  )}
                </button>
              </div>

              {/* Recursive child list */}
              {hasChildren &&
                !isCollapsed &&
                renderTocList(item.children!, activeMap, level + 1, currentPrefix)}
            </li>
          );
        })}
      </ul>
    );
  };

  if (!shouldRenderSidebar) return null;

  return (
    <aside
      data-open={isSidebarOpen || undefined}
      className="sidebar fixed inset-y-0 left-0 z-40 max-w-[85vw] bg-inherit border-r border-current/15 flex flex-col select-none md:relative font-sans"
    >
      {/* Top Header */}
      <div className="p-3 border-b border-current/15 flex items-center justify-between font-mono text-xs">
        <div className="flex items-center gap-2 font-bold tracking-wider">
          <span className="w-2 h-2 bg-swiss-red inline-block" />
          <span>目录导航</span>
        </div>
        <button
          type="button"
          onClick={() => setIsSidebarOpen(false)}
          aria-label="关闭侧边栏"
          className="p-1 hover:bg-current hover:text-theme-paper-bg md:hidden cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Tab Navigation */}
      <div className="grid grid-cols-5 border-b border-current/15 font-mono text-[11px]">
        {[
          { id: 'toc', label: '大纲' },
          { id: 'library', label: '书架' },
          { id: 'search', label: '搜索' },
          { id: 'highlights', label: '笔记' },
          { id: 'bookmarks', label: '书签' },
        ].map(tab => (
          <button
            key={tab.id}
            onClick={() => setSidebarTab(tab.id as SidebarTab)}
            className={`py-2 text-center border-r last:border-r-0 border-current/15 transition-all cursor-pointer font-medium ${
              sidebarTab === tab.id
                ? 'bg-current/10 text-current border-b-2 border-b-swiss-red font-bold'
                : 'text-current/60 hover:text-current hover:bg-current/5'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Tab Contents */}
      <div className="flex-1 overflow-y-auto p-3">
        {/* 1. TOC Tab */}
        {sidebarTab === 'toc' && (
          <div className="space-y-3">
            <div className="relative">
              <input
                type="text"
                placeholder="筛选章节..."
                aria-label="筛选目录章节"
                value={tocFilter}
                onChange={e => setTocFilter(e.target.value)}
                className="w-full px-2.5 py-1.5 bg-inherit border border-current/20 text-xs outline-none focus:border-current/80 placeholder:text-current/40"
              />
              {tocFilter && (
                <button
                  type="button"
                  onClick={() => setTocFilter('')}
                  aria-label="清空筛选"
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-xs opacity-50 hover:opacity-100 cursor-pointer"
                >
                  ✕
                </button>
              )}
            </div>

            {filteredToc.length > 0 ? (
              renderTocList(filteredToc, tocActiveMap)
            ) : (
              <div className="py-12 text-center text-xs opacity-40">
                {toc.length === 0 ? '暂无目录' : '未找到匹配章节'}
              </div>
            )}
          </div>
        )}

        {/* 2. Library Tab */}
        {sidebarTab === 'library' && (
          <div className="space-y-2">
            {books.length > 0 ? (
              <div className="space-y-2">
                {books.map(b => (
                  <div
                    key={b.id}
                    className={`p-2.5 border transition-all group flex items-start justify-between gap-2 ${
                      currentBook?.id === b.id
                        ? 'border-swiss-red bg-current/5'
                        : 'border-current/15 hover:border-current/40 hover:bg-current/3'
                    }`}
                  >
                    {/* B-35: row action is a native button; the delete button is its sibling. */}
                    <button
                      type="button"
                      onClick={() => {
                        Promise.resolve(handleSelectBook(b.id)).catch(err => {
                          console.error('Failed to select book:', err);
                          showToast('打开书籍失败，请重试');
                        });
                      }}
                      className="min-w-0 flex-1 text-left cursor-pointer"
                    >
                      <span className="flex items-center gap-1.5 mb-1 font-mono text-[10px]">
                        <span className="px-1 border border-current/30 font-bold uppercase">
                          {b.format}
                        </span>
                        <span className="opacity-50">{b.readingProgress || 0}%</span>
                      </span>
                      <span
                        className="block text-xs font-bold truncate tracking-tight mb-0.5"
                        title={b.title}
                      >
                        {b.title}
                      </span>
                      {b.author && (
                        <span className="block text-[10px] opacity-50 truncate">{b.author}</span>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        if (confirm(`从书架删除《${b.title}》？`)) {
                          Promise.resolve(handleDeleteBook(b.id)).catch(err => {
                            console.error('Failed to delete book:', err);
                            showToast('删除书籍失败，请重试');
                          });
                        }
                      }}
                      className="p-1 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 hover:text-red-500 transition-opacity"
                      title="删除此书"
                      aria-label={`删除《${b.title}》`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <div className="py-12 text-center text-xs opacity-40">
                书架空空如也，拖入文件即可阅读
              </div>
            )}
          </div>
        )}

        {/* 3. Search Tab */}
        {sidebarTab === 'search' && (
          <div className="space-y-3">
            <form onSubmit={handleSearchSubmit} className="relative">
              <input
                ref={searchInputRef}
                type="text"
                placeholder="搜索文档全文内容..."
                aria-label="搜索文档全文"
                value={searchInputVal}
                onChange={e => setSearchInputVal(e.target.value)}
                className="w-full px-2.5 py-1.5 bg-inherit border border-current/20 text-xs outline-none focus:border-current/80 placeholder:text-current/40 pr-16"
              />
              <div className="absolute right-1 top-1/2 -translate-y-1/2 flex items-center gap-1">
                {searchInputVal && (
                  <button
                    type="button"
                    onClick={() => setSearchInputVal('')}
                    className="p-1 text-xs opacity-50 hover:opacity-100 cursor-pointer"
                    title="清空"
                    aria-label="清空搜索"
                  >
                    ✕
                  </button>
                )}
                <button
                  type="submit"
                  className="px-2 py-0.5 border border-current/20 hover:bg-current/10 text-[10px] font-mono cursor-pointer"
                >
                  查找
                </button>
              </div>
            </form>

            {searchResults.length > 0 ? (
              <div className="space-y-2">
                <div className="font-mono text-[10px] opacity-50 pb-1 border-b border-current/10">
                  {searchTruncated
                    ? `显示前 ${searchResults.length} 条（共 ${searchTotal} 条，未覆盖全部章节）`
                    : `找到 ${searchResults.length} 条匹配结果`}
                </div>
                {searchResults.map(match => (
                  <div
                    key={match.id}
                    className="border border-current/15 hover:border-current/40 hover:bg-current/5 transition-all text-xs"
                  >
                    {/* B-35: search result navigation goes through a native button. */}
                    <button
                      type="button"
                      onClick={() => handleSelectSearchResult(match)}
                      className="w-full p-2 text-left cursor-pointer"
                    >
                      {match.chapterTitle && (
                        <span className="block font-mono text-[10px] opacity-50 mb-1 truncate">
                          {match.chapterTitle}
                        </span>
                      )}
                      <span className="line-clamp-2 leading-relaxed opacity-90 block">
                        {match.snippet}
                      </span>
                    </button>
                  </div>
                ))}
              </div>
            ) : searchQuery ? (
              <div className="py-12 text-center text-xs opacity-40">未找到匹配内容</div>
            ) : (
              <div className="py-12 text-center text-xs opacity-40">输入关键词并回车开始搜索</div>
            )}
          </div>
        )}

        {/* 4. Highlights Tab */}
        {sidebarTab === 'highlights' && (
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2 pb-2 border-b border-current/15">
              <select
                value={highlightColorFilter}
                onChange={e => setHighlightColorFilter(e.target.value)}
                aria-label="按高亮颜色筛选笔记"
                className="bg-inherit border border-current/20 px-2 py-1 text-xs outline-none cursor-pointer [color-scheme:light_dark]"
              >
                <option value="all">全部颜色</option>
                <option value="yellow">荧光黄</option>
                <option value="green">清新绿</option>
                <option value="blue">湖水蓝</option>
                <option value="pink">淡粉红</option>
                <option value="purple">罗兰紫</option>
              </select>

              {highlights.length > 0 && (
                <button
                  type="button"
                  onClick={handleExportHighlights}
                  title="导出笔记为 Markdown"
                  className="flex items-center gap-1 px-2 py-1 border border-current/20 hover:bg-current/10 text-xs cursor-pointer font-mono"
                >
                  <Download className="w-3 h-3" />
                  <span>导出</span>
                </button>
              )}
            </div>

            {filteredHighlights.length > 0 ? (
              <div className="space-y-2.5">
                {filteredHighlights.map(hl => (
                  <div
                    key={hl.id}
                    className="p-2.5 border border-current/15 hover:border-current/40 hover:bg-current/5 transition-all group text-xs relative"
                  >
                    <div className="flex items-start justify-between gap-2">
                      {/* B-35: row action is a native button; delete stays a sibling. */}
                      <button
                        type="button"
                        onClick={() => handleSelectHighlight(hl)}
                        className="min-w-0 flex-1 text-left cursor-pointer"
                      >
                        <span className="flex items-center gap-1.5 mb-1.5 font-mono text-[10px]">
                          <span
                            className={`w-2 h-2 rounded-full ${
                              hl.color === 'yellow'
                                ? 'bg-yellow-400'
                                : hl.color === 'green'
                                  ? 'bg-green-400'
                                  : hl.color === 'blue'
                                    ? 'bg-blue-400'
                                    : hl.color === 'pink'
                                      ? 'bg-pink-400'
                                      : 'bg-purple-400'
                            }`}
                          />
                          <span className="opacity-50">
                            {new Date(hl.createdAt).toLocaleDateString()}
                          </span>
                        </span>
                        <span className="block line-clamp-3 leading-relaxed opacity-90 pl-1 border-l-2 border-current/30">
                          {hl.text}
                        </span>
                        {hl.note && (
                          <span className="block mt-2 pt-1.5 border-t border-current/10 font-mono text-[11px] opacity-75">
                            ✍️ {hl.note}
                          </span>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteHighlight(hl.id)}
                        className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100 hover:text-red-500 transition-opacity"
                        title="删除高亮"
                        aria-label="删除高亮"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="py-12 text-center text-xs opacity-40">
                {highlights.length === 0 ? '划词文本即可快速添加荧光高亮与笔记' : '无该颜色高亮'}
              </div>
            )}
          </div>
        )}

        {/* 5. Bookmarks Tab */}
        {sidebarTab === 'bookmarks' && (
          <div className="space-y-2">
            {bookmarks.length > 0 ? (
              <div className="space-y-2">
                {bookmarks.map(bm => (
                  <div
                    key={bm.id}
                    className="p-2.5 border border-current/15 hover:border-current/40 hover:bg-current/5 transition-all group flex items-start justify-between gap-2 text-xs"
                  >
                    {/* B-35: row action is a native button; delete stays a sibling. */}
                    <button
                      type="button"
                      onClick={() => handleSelectBookmark(bm)}
                      className="min-w-0 flex-1 text-left cursor-pointer"
                    >
                      <span className="block font-mono text-[10px] opacity-50 mb-0.5">
                        {new Date(bm.createdAt).toLocaleDateString()} · 进度{' '}
                        {Math.round(parseFloat(bm.location) || 0)}%
                      </span>
                      <span className="block font-bold truncate tracking-tight" title={bm.title}>
                        {bm.title}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteBookmark(bm.id)}
                      className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100 hover:text-red-500 transition-opacity p-0.5"
                      title="删除书签"
                      aria-label="删除书签"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <div className="py-12 text-center text-xs opacity-40">
                点击顶部书签图标即可保存阅读书签
              </div>
            )}
          </div>
        )}
      </div>
    </aside>
  );
};

export const Sidebar = React.memo(SidebarComponent);
