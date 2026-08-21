import React, { useState, useMemo, useEffect, useRef } from 'react';
import {
  ListTree,
  Library,
  Search,
  Highlighter,
  Bookmark as BookmarkIcon,
  ChevronRight,
  ChevronDown,
  Trash2,
  Download,
  BookOpen,
  FileText,
  X,
  Sparkles,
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
  onOpenSampleMd: () => void;
  onOpenSampleEpub: () => void;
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
  onOpenSampleMd,
  onOpenSampleEpub,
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

  // Recursive TOC renderer
  const renderTocList = (items: TocItem[], level = 1) => {
    if (!items || items.length === 0) return null;

    return (
      <ul className={`space-y-0.5 ${level > 1 ? 'ml-3 pl-2 border-l border-current/10' : ''}`}>
        {items.map(item => {
          const isCollapsed = !!collapsedItems[item.id];
          const hasChildren = item.children && item.children.length > 0;
          const isActive = activeTocId === item.id || (item.targetId && activeTocId === item.targetId) || (item.href && activeTocId === item.href);

          return (
            <li key={item.id}>
              <div
                onClick={() => onSelectTocItem(item)}
                className={`group flex items-center justify-between py-1.5 px-2 rounded-lg text-xs cursor-pointer transition-all duration-150 ${
                  isActive
                    ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300 font-semibold shadow-xs'
                    : 'text-current/80 hover:bg-current/5 hover:text-current'
                }`}
                style={{ paddingLeft: `${Math.min(level * 4, 20)}px` }}
              >
                <div className="flex items-center gap-1.5 min-w-0 flex-1">
                  {hasChildren ? (
                    <button
                      type="button"
                      onClick={e => toggleCollapse(item.id, e)}
                      className="p-0.5 hover:bg-current/10 rounded transition-colors"
                    >
                      {isCollapsed ? (
                        <ChevronRight className="w-3.5 h-3.5 text-current/60" />
                      ) : (
                        <ChevronDown className="w-3.5 h-3.5 text-current/60" />
                      )}
                    </button>
                  ) : (
                    <span className="w-3.5 inline-block text-center text-current/30">•</span>
                  )}
                  <span className="truncate" title={item.title}>
                    {item.title}
                  </span>
                </div>
              </div>

              {hasChildren && !isCollapsed && renderTocList(item.children!, level + 1)}
            </li>
          );
        })}
      </ul>
    );
  };

  if (!isOpen) return null;

  return (
    <aside
      className="fixed inset-y-0 left-0 z-40 w-80 max-w-[85vw] bg-inherit border-r border-current/10 shadow-2xl flex flex-col transition-transform duration-200 select-none md:relative md:shadow-none"
    >
      {/* Top Header */}
      <div className="p-3 border-b border-current/10 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <BookOpen className="w-4 h-4 text-amber-600 dark:text-amber-400" />
          <span className="font-semibold text-xs tracking-wider uppercase opacity-80">导航面板</span>
        </div>
        <button
          onClick={onClose}
          className="p-1 rounded hover:bg-current/10 text-current/70 hover:text-current md:hidden cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Tab Switcher */}
      <div className="grid grid-cols-5 p-1.5 gap-1 border-b border-current/10 bg-current/5 text-xs">
        <button
          onClick={() => onTabChange('toc')}
          title="目录大纲"
          className={`py-1.5 rounded flex flex-col items-center justify-center gap-1 transition-all cursor-pointer ${
            activeTab === 'toc'
              ? 'bg-inherit shadow-xs font-semibold text-amber-600 dark:text-amber-400'
              : 'text-current/70 hover:text-current'
          }`}
        >
          <ListTree className="w-3.5 h-3.5" />
          <span className="text-[10px]">大纲</span>
        </button>

        <button
          onClick={() => onTabChange('library')}
          title="我的书架"
          className={`py-1.5 rounded flex flex-col items-center justify-center gap-1 transition-all cursor-pointer ${
            activeTab === 'library'
              ? 'bg-inherit shadow-xs font-semibold text-amber-600 dark:text-amber-400'
              : 'text-current/70 hover:text-current'
          }`}
        >
          <Library className="w-3.5 h-3.5" />
          <span className="text-[10px]">书架</span>
        </button>

        <button
          onClick={() => onTabChange('search')}
          title="全文搜索 (Ctrl+F)"
          className={`py-1.5 rounded flex flex-col items-center justify-center gap-1 transition-all cursor-pointer ${
            activeTab === 'search'
              ? 'bg-inherit shadow-xs font-semibold text-amber-600 dark:text-amber-400'
              : 'text-current/70 hover:text-current'
          }`}
        >
          <Search className="w-3.5 h-3.5" />
          <span className="text-[10px]">搜索</span>
        </button>

        <button
          onClick={() => onTabChange('highlights')}
          title="高亮与笔记"
          className={`py-1.5 rounded flex flex-col items-center justify-center gap-1 transition-all cursor-pointer ${
            activeTab === 'highlights'
              ? 'bg-inherit shadow-xs font-semibold text-amber-600 dark:text-amber-400'
              : 'text-current/70 hover:text-current'
          }`}
        >
          <Highlighter className="w-3.5 h-3.5" />
          <span className="text-[10px]">笔记</span>
        </button>

        <button
          onClick={() => onTabChange('bookmarks')}
          title="书签"
          className={`py-1.5 rounded flex flex-col items-center justify-center gap-1 transition-all cursor-pointer ${
            activeTab === 'bookmarks'
              ? 'bg-inherit shadow-xs font-semibold text-amber-600 dark:text-amber-400'
              : 'text-current/70 hover:text-current'
          }`}
        >
          <BookmarkIcon className="w-3.5 h-3.5" />
          <span className="text-[10px]">书签</span>
        </button>
      </div>

      {/* Tab Content */}
      <div className="flex-1 overflow-y-auto p-3">
        {/* 1. TOC Tab */}
        {activeTab === 'toc' && (
          <div className="space-y-3">
            <div className="relative">
              <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 opacity-40 pointer-events-none" />
              <input
                type="text"
                placeholder="筛选章节大纲..."
                value={tocFilter}
                onChange={e => setTocFilter(e.target.value)}
                className="w-full pl-8 pr-3 py-1.5 bg-current/5 border border-current/10 rounded-lg text-xs outline-none focus:border-amber-500/50"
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
              <div className="py-12 text-center text-xs opacity-50">
                {toc.length === 0 ? '暂无目录大纲' : '未找到匹配章节'}
              </div>
            )}
          </div>
        )}

        {/* 2. Library Tab */}
        {activeTab === 'library' && (
          <div className="space-y-3">
            <div className="flex items-center justify-between text-xs opacity-75 mb-1">
              <span>本地已存书籍 ({books.length})</span>
            </div>

            {/* Quick Demo Preloads */}
            <div className="p-2.5 rounded-lg border border-dashed border-current/20 bg-current/5 space-y-2">
              <div className="text-[11px] font-medium opacity-75 flex items-center gap-1">
                <Sparkles className="w-3 h-3 text-amber-500" />
                <span>预置精选样例</span>
              </div>
              <div className="flex gap-2">
                <button
                  onClick={onOpenSampleMd}
                  className="flex-1 px-2 py-1.5 bg-current/5 hover:bg-amber-500/15 hover:text-amber-700 dark:hover:text-amber-300 rounded text-xs transition-colors flex items-center justify-center gap-1 cursor-pointer"
                >
                  <FileText className="w-3 h-3" />
                  <span>MD 示例</span>
                </button>
                <button
                  onClick={onOpenSampleEpub}
                  className="flex-1 px-2 py-1.5 bg-current/5 hover:bg-amber-500/15 hover:text-amber-700 dark:hover:text-amber-300 rounded text-xs transition-colors flex items-center justify-center gap-1 cursor-pointer"
                >
                  <BookOpen className="w-3 h-3" />
                  <span>EPUB 示例</span>
                </button>
              </div>
            </div>

            {/* Books list */}
            {books.length > 0 ? (
              <div className="space-y-2">
                {books.map(b => (
                  <div
                    key={b.id}
                    onClick={() => onSelectBook(b.id)}
                    className={`p-2.5 rounded-lg border transition-all cursor-pointer group flex items-start justify-between gap-2 ${
                      currentBook?.id === b.id
                        ? 'border-amber-500/50 bg-amber-500/10 shadow-xs'
                        : 'border-current/10 hover:border-current/20 hover:bg-current/5'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 mb-1">
                        <span className="text-[10px] uppercase font-mono px-1.5 py-0.2 rounded bg-current/10 font-bold">
                          {b.format}
                        </span>
                        <h4 className="text-xs font-semibold truncate" title={b.title}>
                          {b.title}
                        </h4>
                      </div>
                      <div className="flex items-center justify-between text-[11px] opacity-65 mb-1">
                        <span>{b.author || '未知作者'}</span>
                        <span>{b.readingProgress || 0}%</span>
                      </div>
                      <div className="w-full h-1 bg-current/10 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-amber-500 transition-all duration-300"
                          style={{ width: `${b.readingProgress || 0}%` }}
                        />
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={e => {
                        e.stopPropagation();
                        if (confirm(`确定要从书架删除《${b.title}》吗？`)) {
                          onDeleteBook(b.id);
                        }
                      }}
                      className="p-1 rounded opacity-0 group-hover:opacity-100 hover:bg-red-500/10 hover:text-red-500 transition-all"
                      title="删除书籍"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <div className="py-8 text-center text-xs opacity-50">
                书架暂无书籍，拖拽文件或点击上方示例快速体验
              </div>
            )}
          </div>
        )}

        {/* 3. Search Tab */}
        {activeTab === 'search' && (
          <div className="space-y-3">
            <form onSubmit={handleSearchSubmit} className="space-y-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 opacity-40" />
                <input
                  ref={searchInputRef}
                  type="text"
                  placeholder="搜索全文关键字 (回车确认)..."
                  value={searchQuery}
                  onChange={e => onSearchQueryChange(e.target.value)}
                  className="w-full pl-8 pr-3 py-1.5 bg-current/5 border border-current/10 rounded-lg text-xs outline-none focus:border-amber-500/50"
                />
              </div>
              <button
                type="submit"
                className="w-full py-1.5 bg-amber-600 hover:bg-amber-700 text-white rounded-lg text-xs font-medium transition-colors cursor-pointer"
              >
                搜索文档
              </button>
            </form>

            {searchResults.length > 0 ? (
              <div className="space-y-2">
                <div className="text-[11px] opacity-60">找到 {searchResults.length} 条匹配结果</div>
                {searchResults.map((m, idx) => (
                  <div
                    key={m.id || idx}
                    onClick={() => onSelectSearchResult(m)}
                    className="p-2.5 rounded-lg border border-current/10 hover:border-amber-500/40 hover:bg-current/5 transition-all text-xs cursor-pointer"
                  >
                    {m.chapterTitle && (
                      <div className="text-[10px] font-semibold text-amber-600 dark:text-amber-400 mb-1 truncate">
                        {m.chapterTitle}
                      </div>
                    )}
                    <p className="line-clamp-2 text-[11px] opacity-80 leading-relaxed font-sans">
                      {m.snippet}
                    </p>
                  </div>
                ))}
              </div>
            ) : (
              <div className="py-8 text-center text-xs opacity-50">
                {searchQuery ? '未找到相关内容' : '输入关键词并在正文中快速检索'}
              </div>
            )}
          </div>
        )}

        {/* 4. Highlights Tab */}
        {activeTab === 'highlights' && (
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-1">
              <div className="flex items-center gap-1">
                {['all', 'yellow', 'green', 'blue', 'pink', 'purple'].map(color => (
                  <button
                    key={color}
                    onClick={() => setHighlightColorFilter(color)}
                    className={`w-5 h-5 rounded-full border transition-transform ${
                      highlightColorFilter === color ? 'scale-110 ring-2 ring-amber-500' : 'opacity-70 hover:opacity-100'
                    } ${
                      color === 'all'
                        ? 'bg-current/10 border-current/20 text-[9px] flex items-center justify-center'
                        : color === 'yellow'
                        ? 'bg-yellow-400 border-yellow-500'
                        : color === 'green'
                        ? 'bg-green-400 border-green-500'
                        : color === 'blue'
                        ? 'bg-blue-400 border-blue-500'
                        : color === 'pink'
                        ? 'bg-pink-400 border-pink-500'
                        : 'bg-purple-400 border-purple-500'
                    }`}
                  >
                    {color === 'all' ? 'All' : ''}
                  </button>
                ))}
              </div>

              {highlights.length > 0 && (
                <button
                  onClick={onExportHighlights}
                  title="导出高亮与笔记为 Markdown"
                  className="flex items-center gap-1 px-2 py-1 rounded bg-current/5 hover:bg-current/10 text-[10px] font-medium transition-colors"
                >
                  <Download className="w-3 h-3" />
                  <span>导出笔记</span>
                </button>
              )}
            </div>

            {filteredHighlights.length > 0 ? (
              <div className="space-y-2">
                {filteredHighlights.map(h => (
                  <div
                    key={h.id}
                    onClick={() => onSelectHighlight(h)}
                    className="p-2.5 rounded-lg border border-current/10 hover:border-amber-500/40 hover:bg-current/5 transition-all text-xs cursor-pointer group"
                  >
                    <div className="flex items-center justify-between mb-1.5">
                      <span
                        className={`inline-block w-2.5 h-2.5 rounded-full ${
                          h.color === 'yellow'
                            ? 'bg-yellow-400'
                            : h.color === 'green'
                            ? 'bg-green-400'
                            : h.color === 'blue'
                            ? 'bg-blue-400'
                            : h.color === 'pink'
                            ? 'bg-pink-400'
                            : 'bg-purple-400'
                        }`}
                      />
                      <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                        <button
                          type="button"
                          onClick={e => {
                            e.stopPropagation();
                            onDeleteHighlight(h.id);
                          }}
                          className="p-0.5 hover:text-red-500"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                    <blockquote className="border-l-2 border-current/30 pl-2 text-[11px] opacity-90 line-clamp-3 mb-1.5 italic font-serif">
                      "{h.text}"
                    </blockquote>
                    {h.note && (
                      <div className="p-1.5 rounded bg-current/5 text-[11px] font-sans opacity-85">
                        ✍️ {h.note}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <div className="py-8 text-center text-xs opacity-50">
                暂无划词高亮与笔记，选中文本即可高亮标记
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
                  className="p-2.5 rounded-lg border border-current/10 hover:border-amber-500/40 hover:bg-current/5 transition-all text-xs cursor-pointer flex items-center justify-between group"
                >
                  <div className="min-w-0 flex-1">
                    <h5 className="font-semibold truncate mb-0.5">{bm.title}</h5>
                    <div className="text-[10px] opacity-50">
                      {new Date(bm.createdAt).toLocaleDateString()}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={e => {
                      e.stopPropagation();
                      onDeleteBookmark(bm.id);
                    }}
                    className="p-1 rounded opacity-0 group-hover:opacity-100 hover:text-red-500 transition-all"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))
            ) : (
              <div className="py-8 text-center text-xs opacity-50">
                暂无书签，点击顶部书签图标快速添加
              </div>
            )}
          </div>
        )}
      </div>
    </aside>
  );
};
