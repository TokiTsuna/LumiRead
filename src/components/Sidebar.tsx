import React, { useState, useMemo, useEffect, useRef } from 'react';
import {
  ChevronRight,
  ChevronDown,
  Trash2,
  Download,
  X,
} from 'lucide-react';
import { TocItem, BookMetadata, Highlight, Bookmark, SearchMatch } from '../types/reader';

export type SidebarTab = 'toc' | 'library' | 'search' | 'highlights' | 'bookmarks';

interface SidebarProps {
  isOpen: boolean;
  onClose: () => void;
  activeTab: SidebarTab;
  onTabChange: (tab: SidebarTab) => void;
  toc: TocItem[];
  activeTocId: string | null;
  onSelectTocItem: (item: TocItem) => void;
  books: BookMetadata[];
  currentBook: BookMetadata | null;
  onSelectBook: (bookId: string) => void;
  onDeleteBook: (bookId: string) => void;
  highlights: Highlight[];
  onSelectHighlight: (highlight: Highlight) => void;
  onDeleteHighlight: (id: string) => void;
  onExportHighlights: () => void;
  bookmarks: Bookmark[];
  onSelectBookmark: (bookmark: Bookmark) => void;
  onDeleteBookmark: (id: string) => void;
  onSearch: (query: string) => SearchMatch[];
  onSelectSearchResult: (match: SearchMatch) => void;
  searchQuery: string;
  onSearchQueryChange: (q: string) => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  isOpen,
  onClose,
  activeTab,
  onTabChange,
  toc,
  activeTocId,
  onSelectTocItem,
  books,
  currentBook,
  onSelectBook,
  onDeleteBook,
  highlights,
  onSelectHighlight,
  onDeleteHighlight,
  onExportHighlights,
  bookmarks,
  onSelectBookmark,
  onDeleteBookmark,
  onSearch,
  onSelectSearchResult,
  searchQuery,
  onSearchQueryChange,
}) => {
  const [tocFilter, setTocFilter] = useState('');
  const [searchResults, setSearchResults] = useState<SearchMatch[]>([]);
  const [highlightColorFilter, setHighlightColorFilter] = useState<string>('all');
  const [collapsedItems, setCollapsedItems] = useState<Record<string, boolean>>({});
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (activeTab === 'search') {
      setTimeout(() => searchInputRef.current?.focus(), 100);
    }
  }, [activeTab]);

  const toggleCollapse = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setCollapsedItems(prev => ({ ...prev, [id]: !prev[id] }));
  };

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!searchQuery.trim()) return;
    const results = onSearch(searchQuery);
    setSearchResults(results);
  };

  // Filter TOC by keyword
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

  const filteredToc = useMemo(() => {
    return filterTocTree(toc, tocFilter);
  }, [toc, tocFilter]);

  const filteredHighlights = useMemo(() => {
    if (highlightColorFilter === 'all') return highlights;
    return highlights.filter(h => h.color === highlightColorFilter);
  }, [highlights, highlightColorFilter]);

  // Check if an item or any of its descendants is currently active
  const isItemOrChildActive = (item: TocItem): boolean => {
    if (activeTocId === item.id || (item.targetId && activeTocId === item.targetId) || (item.href && activeTocId === item.href)) {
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
          level > 1
            ? 'ml-3 pl-2.5 border-l-2 transition-colors duration-150'
            : ''
        }`}
        style={level > 1 ? { borderColor: 'currentColor', opacity: 0.95 } : undefined}
      >
        {items.map((item, idx) => {
          const isCollapsed = !!collapsedItems[item.id];
          const hasChildren = item.children && item.children.length > 0;
          const isDirectActive =
            activeTocId === item.id ||
            (item.targetId && activeTocId === item.targetId) ||
            (item.href && activeTocId === item.href);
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
                onClick={() => onSelectTocItem(item)}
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
                    <span className="font-mono text-[9px] opacity-35 shrink-0 select-none">
                      └
                    </span>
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
              {hasChildren && !isCollapsed && renderTocList(item.children!, level + 1, currentPrefix)}
            </li>
          );
        })}
      </ul>
    );
  };

  if (!isOpen) return null;

  return (
    <aside
      className="fixed inset-y-0 left-0 z-40 w-72 max-w-[85vw] bg-inherit border-r border-current/15 flex flex-col transition-transform duration-150 select-none md:relative font-sans"
    >
      {/* Top Header */}
      <div className="p-3 border-b border-current/15 flex items-center justify-between font-mono text-xs">
        <div className="flex items-center gap-2 font-bold tracking-wider">
          <span className="w-2 h-2 bg-swiss-red inline-block" />
          <span>目录导航</span>
        </div>
        <button
          onClick={onClose}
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
            onClick={() => onTabChange(tab.id as SidebarTab)}
            className={`py-2 text-center border-r last:border-r-0 border-current/15 transition-all cursor-pointer font-medium ${
              activeTab === tab.id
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
        {activeTab === 'toc' && (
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
        {activeTab === 'library' && (
          <div className="space-y-2">
            {books.length > 0 ? (
              <div className="space-y-2">
                {books.map(b => (
                  <div
                    key={b.id}
                    onClick={() => onSelectBook(b.id)}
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
                      <h4 className="text-xs font-bold truncate tracking-tight mb-0.5" title={b.title}>
                        {b.title}
                      </h4>
                      {b.author && (
                        <div className="text-[10px] opacity-50 truncate">
                          {b.author}
                        </div>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={e => {
                        e.stopPropagation();
                        if (confirm(`从书架删除《${b.title}》？`)) {
                          onDeleteBook(b.id);
                        }
                      }}
                      className="p-1 opacity-0 group-hover:opacity-100 hover:text-swiss-red transition-all cursor-pointer"
                      title="删除"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <div className="py-8 text-center text-xs opacity-40">
                书架暂无书籍
              </div>
            )}
          </div>
        )}

        {/* 3. Search Tab */}
        {activeTab === 'search' && (
          <div className="space-y-3">
            <form onSubmit={handleSearchSubmit} className="space-y-2">
              <input
                ref={searchInputRef}
                type="text"
                placeholder="搜索全文关键字..."
                value={searchQuery}
                onChange={e => onSearchQueryChange(e.target.value)}
                className="w-full px-2.5 py-1.5 bg-inherit border border-current/20 text-xs outline-none focus:border-current/80 placeholder:text-current/40"
              />
              <button
                type="submit"
                className="w-full py-1.5 border border-current/30 hover:bg-current hover:text-theme-paper-bg transition-colors text-xs font-bold cursor-pointer"
              >
                搜索
              </button>
            </form>

            {searchResults.length > 0 ? (
              <div className="space-y-2">
                <div className="text-[10px] font-mono opacity-50">
                  找到 {searchResults.length} 条结果
                </div>
                {searchResults.map((m, idx) => (
                  <div
                    key={m.id || idx}
                    onClick={() => onSelectSearchResult(m)}
                    className="p-2 border border-current/15 hover:border-current/60 transition-all text-xs cursor-pointer"
                  >
                    {m.chapterTitle && (
                      <div className="text-[10px] font-bold opacity-60 mb-0.5 truncate">
                        {m.chapterTitle}
                      </div>
                    )}
                    <p className="line-clamp-2 text-[11px] opacity-80 leading-relaxed">
                      {m.snippet}
                    </p>
                  </div>
                ))}
              </div>
            ) : (
              <div className="py-8 text-center text-xs opacity-40">
                {searchQuery ? '未找到相关结果' : '输入关键字搜索'}
              </div>
            )}
          </div>
        )}

        {/* 4. Highlights Tab */}
        {activeTab === 'highlights' && (
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-1 pb-1 border-b border-current/15">
              <div className="flex items-center gap-1">
                {['all', 'yellow', 'green', 'blue', 'pink', 'purple'].map(color => (
                  <button
                    key={color}
                    onClick={() => setHighlightColorFilter(color)}
                    className={`w-3.5 h-3.5 border transition-transform ${
                      highlightColorFilter === color ? 'ring-2 ring-current scale-110' : 'opacity-50'
                    } ${
                      color === 'all'
                        ? 'bg-inherit text-[8px] flex items-center justify-center font-bold'
                        : color === 'yellow'
                        ? 'bg-yellow-400'
                        : color === 'green'
                        ? 'bg-emerald-400'
                        : color === 'blue'
                        ? 'bg-blue-400'
                        : color === 'pink'
                        ? 'bg-pink-400'
                        : 'bg-purple-400'
                    }`}
                  >
                    {color === 'all' ? '*' : ''}
                  </button>
                ))}
              </div>

              {highlights.length > 0 && (
                <button
                  onClick={onExportHighlights}
                  title="导出为 Markdown"
                  className="flex items-center gap-1 px-2 py-0.5 border border-current/20 hover:bg-current hover:text-theme-paper-bg text-[10px] font-medium transition-colors cursor-pointer"
                >
                  <Download className="w-3 h-3" />
                  <span>导出</span>
                </button>
              )}
            </div>

            {filteredHighlights.length > 0 ? (
              <div className="space-y-2">
                {filteredHighlights.map(h => (
                  <div
                    key={h.id}
                    onClick={() => onSelectHighlight(h)}
                    className="p-2.5 border border-current/15 hover:border-current/60 transition-all text-xs cursor-pointer group"
                  >
                    <div className="flex items-center justify-between mb-1">
                      <span className="text-[9px] uppercase font-mono font-bold opacity-60">
                        [{h.color}]
                      </span>
                      <button
                        type="button"
                        onClick={e => {
                          e.stopPropagation();
                          onDeleteHighlight(h.id);
                        }}
                        className="opacity-0 group-hover:opacity-100 hover:text-swiss-red p-0.5"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <blockquote className="border-l-2 border-current/40 pl-2 text-[11px] opacity-90 line-clamp-3 mb-1.5 font-serif">
                      "{h.text}"
                    </blockquote>
                    {h.note && (
                      <div className="p-1.5 border border-current/10 bg-current/5 text-[11px] font-sans">
                        ✍️ {h.note}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <div className="py-8 text-center text-xs opacity-40">
                暂无划词高亮
              </div>
            )}
          </div>
        )}

        {/* 5. Bookmarks Tab */}
        {activeTab === 'bookmarks' && (
          <div className="space-y-2">
            {bookmarks.length > 0 ? (
              bookmarks.map(bm => (
                <div
                  key={bm.id}
                  onClick={() => onSelectBookmark(bm)}
                  className="p-2 border border-current/15 hover:border-current/60 transition-all text-xs cursor-pointer flex items-center justify-between group"
                >
                  <div className="min-w-0 flex-1">
                    <h5 className="font-medium truncate mb-0.5">{bm.title}</h5>
                    <div className="text-[9px] font-mono opacity-40">
                      {new Date(bm.createdAt).toLocaleDateString()}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={e => {
                      e.stopPropagation();
                      onDeleteBookmark(bm.id);
                    }}
                    className="opacity-0 group-hover:opacity-100 hover:text-swiss-red p-1"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))
            ) : (
              <div className="py-8 text-center text-xs opacity-40">
                暂无书签
              </div>
            )}
          </div>
        )}
      </div>
    </aside>
  );
};
