import React from 'react';
import { VirtualSidebarList } from './VirtualSidebarList';
import type { SearchMatch } from '../../types/reader';
import type { SearchHistoryEntry } from '@/services/searchHistory';
import type { SearchOptions } from '@/utils/textMatches';

const SEARCH_TOGGLES = [
  { key: 'caseSensitive', label: '区分大小写', text: 'Aa' },
  { key: 'wholeWord', label: '全词匹配', text: 'W' },
  { key: 'regex', label: '正则表达式', text: '.*' },
] as const;
const toggleClass =
  'px-2 py-1 border border-current/20 font-mono hover:bg-current/10 aria-pressed:border-current aria-pressed:bg-current/15';

export interface SearchTabProps {
  searchInputRef: React.RefObject<HTMLInputElement | null>;
  searchInputValue: string;
  onSearchInputChange: (value: string) => void;
  onSearchSubmit: (event: React.FormEvent) => void;
  searchOptions: SearchOptions;
  onSearchOptionsChange: (options: SearchOptions) => void;
  searchHistory: SearchHistoryEntry[];
  onSelectHistory: (entry: SearchHistoryEntry) => void;
  searchError?: string;
  searchLimited?: boolean;
  searchQuery: string;
  searchResults: SearchMatch[];
  searchTruncated: boolean;
  searchTotal: number;
  isSearching?: boolean;
  onSelectResult: (match: SearchMatch) => void;
}

/** B-34：全文搜索 Tab（纯展示；输入状态与提交逻辑由 Sidebar 持有）。 */
export const SearchTab: React.FC<SearchTabProps> = ({
  searchInputRef,
  searchInputValue,
  onSearchInputChange,
  onSearchSubmit,
  searchOptions,
  onSearchOptionsChange,
  searchHistory,
  onSelectHistory,
  searchError,
  searchLimited,
  searchQuery,
  searchResults,
  searchTruncated,
  searchTotal,
  isSearching,
  onSelectResult,
}) => (
  <div className="flex min-h-0 flex-1 flex-col gap-3">
    <form onSubmit={onSearchSubmit} className="relative">
      <input
        ref={searchInputRef}
        type="text"
        placeholder="搜索文档全文内容..."
        aria-label="搜索文档全文"
        value={searchInputValue}
        onChange={e => onSearchInputChange(e.target.value)}
        className="w-full px-2.5 py-1.5 bg-inherit border border-current/20 text-xs outline-none focus:border-current/80 placeholder:text-current/40 pr-16"
      />
      <div className="absolute right-1 top-1/2 -translate-y-1/2 flex items-center gap-1">
        {searchInputValue && (
          <button
            type="button"
            onClick={() => onSearchInputChange('')}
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

    <div role="group" aria-label="搜索选项" className="flex flex-wrap items-center gap-1 text-xs">
      {SEARCH_TOGGLES.map(({ key, label, text }) => (
        <button
          key={key}
          type="button"
          aria-label={label}
          title={label}
          aria-pressed={Boolean(searchOptions[key])}
          className={toggleClass}
          onClick={() => onSearchOptionsChange({ ...searchOptions, [key]: !searchOptions[key] })}
        >
          {text}
        </button>
      ))}
      <button
        type="button"
        aria-pressed={searchOptions.scope === 'chapter'}
        className={toggleClass}
        onClick={() =>
          onSearchOptionsChange({
            ...searchOptions,
            scope: searchOptions.scope === 'chapter' ? 'book' : 'chapter',
          })
        }
      >
        仅本章
      </button>
    </div>

    {searchHistory.length ? (
      <details className="border-b border-current/15 pb-2 text-xs">
        <summary className="cursor-pointer py-1">搜索历史</summary>
        <ul className="max-h-32 overflow-auto">
          {searchHistory.map(entry => (
            <li key={entry.query}>
              <button
                type="button"
                title={entry.query}
                className="block w-full truncate px-2 py-1 text-left hover:bg-current/10"
                onClick={event => {
                  event.currentTarget.closest('details')?.removeAttribute('open');
                  onSelectHistory(entry);
                }}
              >
                {entry.query}
              </button>
            </li>
          ))}
        </ul>
      </details>
    ) : null}

    {searchError ? (
      <p role="alert" className="border border-current/30 p-2 text-xs">
        {searchError}
      </p>
    ) : isSearching ? (
      <div role="status" className="py-12 text-center text-xs opacity-60">
        正在搜索书籍…
      </div>
    ) : searchResults.length > 0 ? (
      <div className="flex min-h-0 flex-1 flex-col gap-2">
        <div className="font-mono text-[10px] opacity-50 pb-1 border-b border-current/10">
          {searchLimited
            ? `已达 50,000 条正则匹配上限，列出其中 ${searchResults.length} 条`
            : searchTruncated
              ? `列出 ${searchResults.length} 条（共 ${searchTotal} 条）`
              : `找到 ${searchResults.length} 条匹配结果`}
        </div>
        <VirtualSidebarList
          items={searchResults}
          label="搜索结果"
          rowHeight={76}
          variableHeight
          renderRow={match => (
            <div className="border border-current/15 hover:border-current/40 hover:bg-current/5 transition-all text-xs">
              <button
                type="button"
                onClick={() => onSelectResult(match)}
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
          )}
        />
      </div>
    ) : searchQuery ? (
      <div className="py-12 text-center text-xs opacity-40">未找到匹配内容</div>
    ) : (
      <div className="py-12 text-center text-xs opacity-40">输入关键词并回车开始搜索</div>
    )}
  </div>
);
