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

  // Recursive TOC renderer with Swiss typography guides
  const renderTocList = (items: TocItem[], level = 1) => {
    if (!items || items.length === 0) return null;

    return (
      <ul className={`space-y-0.5 ${level > 1 ? 'ml-2 pl-2 border-l border-current/15' : ''}`}>
        {items.map((item, idx) => {
          const isCollapsed = !!collapsedItems[item.id];
          const hasChildren = item.children && item.children.length > 0;
          const isActive = activeTocId === item.id || (item.targetId && activeTocId === item.targetId) || (item.href && activeTocId === item.href);

          return (
            <li key={item.id}>
              <div
                onClick={() => onSelectTocItem(item)}
                className={`group flex items-center justify-between py-1.5 px-2 text-xs cursor-pointer transition-colors ${
                  isActive
                    ? 'border-l-2 border-swiss-red bg-current/10 font-bold text-current'
                    : 'text-current/80 hover:bg-current/5 hover:text-current'
                }`}
                style={{ paddingLeft: `${Math.min(level * 4, 16)}px` }}
              >
                <div className="flex items-center gap-2 min-w-0 flex-1">
                  {hasChildren ? (
                    <button
                      type="button"
                      onClick={e => toggleCollapse(item.id, e)}
                      className="p-0.5 hover:bg-current/15 transition-colors"
                    >
                      {isCollapsed ? (
                        <ChevronRight className="w-3 h-3 text-current/60" />
                      ) : (
                        <ChevronDown className="w-3 h-3 text-current/60" />
                      )}
                    </button>
                  ) : (
                    <span className="font-mono text-[9px] text-current/40 w-3 inline-block">
                      {String(idx + 1).padStart(2, '0')}
                    </span>
                  )}
                  <span className="truncate tracking-tight" title={item.title}>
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
      className="fixed inset-y-0 left-0 z-40 w-80 max-w-[85vw] bg-inherit border-r border-current/15 flex flex-col transition-transform duration-150 select-none md:relative font-sans"
    >
      {/* Top Swiss Header */}
      <div className="p-3 border-b border-current/15 flex items-center justify-between font-mono text-xs">
        <div className="flex items-center gap-2 font-bold tracking-wider">
          <span className="w-2 h-2 bg-swiss-red inline-block" />
          <span>INDEX // NAV</span>
        </div>
        <button
          onClick={onClose}
          className="p-1 hover:bg-current/10 text-current md:hidden cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Grid Tab Navigation */}
      <div className="grid grid-cols-5 border-b border-current/15 font-mono text-[10px]">
        {[
          { id: 'toc', label: 'TOC' },
          { id: 'library', label: 'SHELF' },
          { id: 'search', label: 'FIND' },
          { id: 'highlights', label: 'NOTE' },
          { id: 'bookmarks', label: 'MARK' },
        ].map(tab => (
          <button
            key={tab.id}
            onClick={() => onTabChange(tab.id as SidebarTab)}
            className={`py-2 text-center border-r last:border-r-0 border-current/15 transition-all cursor-pointer font-bold tracking-wider ${
              activeTab === tab.id
                ? 'bg-current/10 text-current border-b-2 border-b-swiss-red'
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
                placeholder="FILTER HEADINGS..."
                value={tocFilter}
                onChange={e => setTocFilter(e.target.value)}
                className="w-full px-2.5 py-1.5 bg-inherit border border-current/20 font-mono text-[11px] outline-none focus:border-current/80 placeholder:text-current/40 uppercase"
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
              <div className="py-12 text-center text-xs font-mono opacity-50">
                {toc.length === 0 ? 'NO OUTLINE AVAILABLE' : 'NO MATCH FOUND'}
              </div>
            )}
          </div>
        )}

        {/* 2. Library Tab */}
        {activeTab === 'library' && (
          <div className="space-y-3 font-mono">
            <div className="flex items-center justify-between text-[11px] opacity-75 pb-1 border-b border-current/15">
              <span>LIBRARY ARCHIVE ({books.length})</span>
            </div>

            {/* Quick Demo Preloads */}
            <div className="p-2.5 border border-current/20 bg-current/3 space-y-2 text-xs">
              <div className="text-[10px] font-bold opacity-75 tracking-wider uppercase">
                [PRELOADED SAMPLES]
              </div>
              <div className="flex gap-2 font-mono">
                <button
                  onClick={onOpenSampleMd}
                  className="flex-1 px-2 py-1.5 border border-current/20 hover:bg-current/10 text-xs transition-colors cursor-pointer text-center"
                >
                  MD GUIDE
                </button>
                <button
                  onClick={onOpenSampleEpub}
                  className="flex-1 px-2 py-1.5 border border-current/20 hover:bg-current/10 text-xs transition-colors cursor-pointer text-center"
                >
                  EPUB BOOK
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
                        <span className="opacity-60">{b.readingProgress || 0}% READ</span>
                      </div>
                      <h4 className="text-xs font-sans font-bold truncate tracking-tight mb-1" title={b.title}>
                        {b.title}
                      </h4>
                      <div className="text-[10px] font-mono opacity-50 truncate">
                        {b.author || 'UNKNOWN AUTHOR'}
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={e => {
                        e.stopPropagation();
                        if (confirm(`从本地书架移除《${b.title}》？`)) {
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
              <div className="py-8 text-center text-xs opacity-50 font-mono">
                NO STORED BOOKS
              </div>
            )}
          </div>
        )}

        {/* 3. Search Tab */}
        {activeTab === 'search' && (
          <div className="space-y-3 font-mono">
            <form onSubmit={handleSearchSubmit} className="space-y-2">
              <div className="relative">
                <input
                  ref={searchInputRef}
                  type="text"
                  placeholder="SEARCH KEYWORD..."
                  value={searchQuery}
                  onChange={e => onSearchQueryChange(e.target.value)}
                  className="w-full px-2.5 py-1.5 bg-inherit border border-current/20 text-xs outline-none focus:border-current/80 placeholder:text-current/40 uppercase"
                />
              </div>
              <button
                type="submit"
                className="w-full py-1.5 border border-current/30 hover:bg-current hover:text-theme-paper-bg transition-colors text-xs font-bold tracking-wider cursor-pointer uppercase"
              >
                EXECUTE SEARCH
              </button>
            </form>

            {searchResults.length > 0 ? (
              <div className="space-y-2">
                <div className="text-[10px] opacity-60 uppercase">
                  MATCHES: {searchResults.length}
                </div>
                {searchResults.map((m, idx) => (
                  <div
                    key={m.id || idx}
                    onClick={() => onSelectSearchResult(m)}
                    className="p-2 border border-current/15 hover:border-current/60 transition-all text-xs cursor-pointer"
                  >
                    {m.chapterTitle && (
                      <div className="text-[10px] font-bold opacity-60 mb-0.5 truncate uppercase">
                        [{m.chapterTitle}]
                      </div>
                    )}
                    <p className="line-clamp-2 text-[11px] opacity-85 leading-relaxed font-sans">
                      {m.snippet}
                    </p>
                  </div>
                ))}
              </div>
            ) : (
              <div className="py-8 text-center text-xs opacity-50">
                {searchQuery ? 'NO MATCH FOUND' : 'ENTER SEARCH QUERY'}
              </div>
            )}
          </div>
        )}

        {/* 4. Highlights Tab */}
        {activeTab === 'highlights' && (
          <div className="space-y-3 font-mono">
            <div className="flex items-center justify-between gap-1 pb-1 border-b border-current/15">
              <div className="flex items-center gap-1">
                {['all', 'yellow', 'green', 'blue', 'pink', 'purple'].map(color => (
                  <button
                    key={color}
                    onClick={() => setHighlightColorFilter(color)}
                    className={`w-4 h-4 border transition-transform ${
                      highlightColorFilter === color ? 'ring-2 ring-current scale-110' : 'opacity-60'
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
                  className="flex items-center gap-1 px-2 py-0.5 border border-current/20 hover:bg-current hover:text-theme-paper-bg text-[10px] font-bold transition-colors cursor-pointer"
                >
                  <Download className="w-3 h-3" />
                  <span>EXPORT</span>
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
                      <span className="text-[9px] uppercase tracking-wider font-bold">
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
                        <Trash2 className="w-3 h-3" />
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
              <div className="py-8 text-center text-xs opacity-50">
                NO ANNOTATIONS RECORDED
              </div>
            )}
          </div>
        )}

        {/* 5. Bookmarks Tab */}
        {activeTab === 'bookmarks' && (
          <div className="space-y-2 font-mono">
            {bookmarks.length > 0 ? (
              bookmarks.map(bm => (
                <div
                  key={bm.id}
                  onClick={() => onSelectBookmark(bm)}
                  className="p-2.5 border border-current/15 hover:border-current/60 transition-all text-xs cursor-pointer flex items-center justify-between group"
                >
                  <div className="min-w-0 flex-1">
                    <h5 className="font-sans font-bold truncate mb-0.5">{bm.title}</h5>
                    <div className="text-[9px] opacity-50">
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
              <div className="py-8 text-center text-xs opacity-50">
                NO BOOKMARKS
              </div>
            )}
          </div>
        )}
      </div>
    </aside>
  );
};
