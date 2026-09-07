import React, { useState, useMemo, useEffect, useRef, useCallback } from 'react';
import { ChevronRight, ChevronDown, Trash2, Download, X } from 'lucide-react';
import { TocItem, SidebarTab } from '../types/reader';
import { useUI } from '../hooks/useUI';
import { usePresence } from '../hooks/usePresence';
import { useReader } from '../hooks/useReader';
import { useAnnotations } from '../hooks/useAnnotations';
import { matchEpubHref } from '../services/epubParser';
import { showToast } from '../utils/toastBus';

const SidebarComponent: React.FC = () => {
  const { isSidebarOpen, setIsSidebarOpen, sidebarTab, setSidebarTab } = useUI();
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

  useEffect(() => {
    const handleSearchHotkey = (e: KeyboardEvent) => {
      // Do not steal focus from any open modal (Settings/Help/Mermaid)
      if (typeof document !== 'undefined' && document.querySelector('[data-modal]')) {
        return;
      }
      if ((e.ctrlKey || e.metaKey) && (e.key === 'f' || e.key === 'F')) {
        e.preventDefault();
        if (!isSidebarOpen) {
          setIsSidebarOpen(true);
        }
        if (sidebarTab !== 'search') {
          setSidebarTab('search');
        }
        focusSearchInput();
      }
    };
    window.addEventListener('keydown', handleSearchHotkey);
    return () => window.removeEventListener('keydown', handleSearchHotkey);
  }, [isSidebarOpen, sidebarTab, setIsSidebarOpen, setSidebarTab, focusSearchInput]);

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

  const toggleCollapse = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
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

  const filteredToc = useMemo(() => {
    // Filter TOC by keyword. Keep recursion inside the memoized calculation.
    const filterTocTree = (items: TocItem[], query: string): TocItem[] => {
      if (!query) return items;
      const lower = query.toLowerCase();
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
    };

    return filterTocTree(toc, tocFilter);
  }, [toc, tocFilter]);

  const filteredHighlights = useMemo(() => {
    if (highlightColorFilter === 'all') return highlights;
    return highlights.filter(h => h.color === highlightColorFilter);
  }, [highlights, highlightColorFilter]);

  // Normalize and compare TOC href / active IDs with path boundary safety
  const matchTocHref = (active: string | null, targetHref: string | undefined): boolean => {
    return matchEpubHref(active, targetHref);
  };

  const checkIsDirectActive = (item: TocItem): boolean => {
    if (activeTocId === item.id) return true;
    if (item.targetId && activeTocId === item.targetId) return true;
    if (item.href && matchTocHref(activeTocId, item.href)) return true;
    return false;
  };

  // Check if an item or any of its descendants is currently active
  const isItemOrChildActive = (item: TocItem): boolean => {
    if (checkIsDirectActive(item)) {
      return true;
    }
    if (item.children) {
      return item.children.some(child => isItemOrChildActive(child));
    }
    return false;
  };

  // Recursive TOC renderer with Swiss Guide-Line Hierarchical Tree (Option A)
  const renderTocList = (items: TocItem[], level = 1, parentPrefix = '') => {
    if (!items || items.length === 0) return null;

    return (
      <ul
        className={`space-y-1 ${
          level > 1 ? 'ml-3 pl-2.5 border-l-2 transition-colors duration-150' : ''
        }`}
        style={level > 1 ? { borderColor: 'currentColor', opacity: 0.95 } : undefined}
      >
        {items.map((item, idx) => {
          const isCollapsed = !!collapsedItems[item.id];
          const hasChildren = item.children && item.children.length > 0;
          const isDirectActive = checkIsDirectActive(item);
          const hasActiveDescendant = !isDirectActive && isItemOrChildActive(item);

          // Numbering scheme: Level 1: "01", Level 2: "1.1", Level 3: "1.1.1"
          const currentPrefix =
            level === 1
              ? String(idx + 1).padStart(2, '0')
              : parentPrefix
                ? `${parentPrefix}.${idx + 1}`
                : String(idx + 1);

          return (
            <li key={item.id} className="relative">
              <div
                onClick={() => selectTocItem(item)}
                className={`group flex items-center justify-between py-1.5 px-2 rounded-xs cursor-pointer transition-all duration-150 ${
                  level === 1
                    ? isDirectActive
                      ? 'border-l-3 border-swiss-red bg-current/10 font-bold text-current shadow-xs text-xs'
                      : hasActiveDescendant
                        ? 'border-l-2 border-swiss-red/50 bg-current/4 font-semibold text-current text-xs'
                        : 'text-current font-semibold hover:bg-current/5 text-xs'
                    : level === 2
                      ? isDirectActive
                        ? 'border-l-2 border-swiss-red bg-current/10 font-bold text-swiss-red dark:text-rose-400 text-[11.5px]'
                        : 'text-current/85 hover:bg-current/5 hover:text-current font-medium text-[11.5px]'
                      : isDirectActive
                        ? 'border-l-2 border-swiss-red bg-current/10 font-bold text-swiss-red text-[11px]'
                        : 'text-current/70 hover:bg-current/5 hover:text-current font-normal text-[11px]'
                }`}
              >
                <div className="flex items-center gap-2 min-w-0 flex-1">
                  {/* Expand/collapse button or Tree marker */}
                  {hasChildren ? (
                    <button
                      type="button"
                      onClick={e => toggleCollapse(item.id, e)}
                      className="p-0.5 hover:bg-current/20 rounded transition-colors shrink-0"
                      title={isCollapsed ? '展开子节' : '折叠子节'}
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

                  {/* Prefix badge */}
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
                </div>
              </div>

              {/* Recursive child list */}
              {hasChildren &&
                !isCollapsed &&
                renderTocList(item.children!, level + 1, currentPrefix)}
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
          onClick={() => setIsSidebarOpen(false)}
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
                value={tocFilter}
                onChange={e => setTocFilter(e.target.value)}
                className="w-full px-2.5 py-1.5 bg-inherit border border-current/20 text-xs outline-none focus:border-current/80 placeholder:text-current/40"
              />
              {tocFilter && (
                <button
                  onClick={() => setTocFilter('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-xs opacity-50 hover:opacity-100"
                >
                  ✕
                </button>
              )}
            </div>

            {filteredToc.length > 0 ? (
              renderTocList(filteredToc)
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
                    onClick={() => {
                      Promise.resolve(handleSelectBook(b.id)).catch(err => {
                        console.error('Failed to select book:', err);
                        showToast('打开书籍失败，请重试');
                      });
                    }}
                    className={`p-2.5 border transition-all cursor-pointer group flex items-start justify-between gap-2 ${
                      currentBook?.id === b.id
                        ? 'border-swiss-red bg-current/5'
                        : 'border-current/15 hover:border-current/40 hover:bg-current/3'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 mb-1 font-mono text-[10px]">
                        <span className="px-1 border border-current/30 font-bold uppercase">
                          {b.format}
                        </span>
                        <span className="opacity-50">{b.readingProgress || 0}%</span>
                      </div>
                      <h4
                        className="text-xs font-bold truncate tracking-tight mb-0.5"
                        title={b.title}
                      >
                        {b.title}
                      </h4>
                      {b.author && (
                        <div className="text-[10px] opacity-50 truncate">{b.author}</div>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={e => {
                        e.stopPropagation();
                        if (confirm(`从书架删除《${b.title}》？`)) {
                          Promise.resolve(handleDeleteBook(b.id)).catch(err => {
                            console.error('Failed to delete book:', err);
                            showToast('删除书籍失败，请重试');
                          });
                        }
                      }}
                      className="p-1 opacity-0 group-hover:opacity-100 hover:text-red-500 transition-opacity"
                      title="删除此书"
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
                  找到 {searchResults.length} 条匹配结果
                </div>
                {searchResults.map(match => (
                  <div
                    key={match.id}
                    onClick={() => handleSelectSearchResult(match)}
                    className="p-2 border border-current/15 hover:border-current/40 hover:bg-current/5 transition-all cursor-pointer text-xs"
                  >
                    {match.chapterTitle && (
                      <div className="font-mono text-[10px] opacity-50 mb-1 truncate">
                        {match.chapterTitle}
                      </div>
                    )}
                    <p className="line-clamp-2 leading-relaxed opacity-90">{match.snippet}</p>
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
                className="bg-inherit border border-current/20 px-2 py-1 text-xs outline-none cursor-pointer"
              >
                <option value="all" className="bg-zinc-800 text-white">
                  全部颜色
                </option>
                <option value="yellow" className="bg-zinc-800 text-yellow-400">
                  荧光黄
                </option>
                <option value="green" className="bg-zinc-800 text-green-400">
                  清新绿
                </option>
                <option value="blue" className="bg-zinc-800 text-blue-400">
                  湖水蓝
                </option>
                <option value="pink" className="bg-zinc-800 text-pink-400">
                  淡粉红
                </option>
                <option value="purple" className="bg-zinc-800 text-purple-400">
                  罗兰紫
                </option>
              </select>

              {highlights.length > 0 && (
                <button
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
                    onClick={() => handleSelectHighlight(hl)}
                    className="p-2.5 border border-current/15 hover:border-current/40 hover:bg-current/5 transition-all cursor-pointer group text-xs relative"
                  >
                    <div className="flex items-center justify-between mb-1.5 font-mono text-[10px]">
                      <span className="flex items-center gap-1.5">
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
                      <button
                        onClick={e => {
                          e.stopPropagation();
                          handleDeleteHighlight(hl.id);
                        }}
                        className="opacity-0 group-hover:opacity-100 hover:text-red-500 transition-opacity"
                        title="删除高亮"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                    <p className="line-clamp-3 leading-relaxed opacity-90 pl-1 border-l-2 border-current/30">
                      {hl.text}
                    </p>
                    {hl.note && (
                      <div className="mt-2 pt-1.5 border-t border-current/10 font-mono text-[11px] opacity-75">
                        ✍️ {hl.note}
                      </div>
                    )}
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
                    onClick={() => handleSelectBookmark(bm)}
                    className="p-2.5 border border-current/15 hover:border-current/40 hover:bg-current/5 transition-all cursor-pointer group flex items-start justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="font-mono text-[10px] opacity-50 mb-0.5">
                        {new Date(bm.createdAt).toLocaleDateString()} · 进度{' '}
                        {Math.round(parseFloat(bm.location) || 0)}%
                      </div>
                      <h4 className="font-bold truncate tracking-tight" title={bm.title}>
                        {bm.title}
                      </h4>
                    </div>
                    <button
                      onClick={e => {
                        e.stopPropagation();
                        handleDeleteBookmark(bm.id);
                      }}
                      className="opacity-0 group-hover:opacity-100 hover:text-red-500 transition-opacity p-0.5"
                      title="删除书签"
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
