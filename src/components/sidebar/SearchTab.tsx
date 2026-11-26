import React from 'react';
import { X } from 'lucide-react';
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
  'rounded-m3e-sm border border-m3e-outline-variant/75 bg-m3e-container-default px-2.5 py-1 font-mono text-[11px] text-m3e-on-surface-variant transition-[border-radius,background-color,color,border-color] duration-m3e-spatial-fast ease-m3e-spatial-fast hover:bg-m3e-state-hover hover:text-m3e-on-surface active:rounded-m3e-xs aria-pressed:border-transparent aria-pressed:bg-m3e-secondary-container aria-pressed:text-m3e-on-secondary-container aria-pressed:font-semibold cursor-pointer';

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
        className="w-full rounded-full border border-m3e-outline-variant/75 bg-m3e-container-default pl-3.5 pr-20 py-1.5 text-xs text-m3e-on-surface outline-none transition-colors duration-m3e-effects ease-m3e-effects focus:border-m3e-primary focus:bg-m3e-surface placeholder:text-m3e-on-surface-variant"
      />
      <div className="absolute right-1.5 top-1/2 -translate-y-1/2 flex items-center gap-1">
        {searchInputValue && (
          <button
            type="button"
            onClick={() => onSearchInputChange('')}
            className="inline-flex size-6 items-center justify-center rounded-full text-xs text-m3e-on-surface-variant hover:text-m3e-on-surface hover:bg-m3e-state-hover cursor-pointer"
            title="清空"
            aria-label="清空搜索"
          >
            <X aria-hidden="true" className="size-3" />
          </button>
        )}
        <button
          type="submit"
          className="rounded-full bg-m3e-primary text-m3e-on-primary px-2.5 py-1 text-[10px] font-semibold transition-all duration-m3e-spatial-fast ease-m3e-spatial-fast active:scale-95 hover:brightness-105 cursor-pointer"
        >
          查找
        </button>
      </div>
    </form>

    <div role="group" aria-label="搜索选项" className="flex flex-wrap items-center gap-1.5 text-xs">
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
      <details className="rounded-m3e-md border border-m3e-outline-variant/50 bg-m3e-container-default px-2.5 py-1.5 text-xs text-m3e-on-surface">
        <summary className="cursor-pointer py-1 font-medium">搜索历史</summary>
        <ul className="max-h-32 overflow-auto">
          {searchHistory.map(entry => (
            <li key={entry.query}>
              <button
                type="button"
                title={entry.query}
                className="block w-full truncate rounded-m3e-sm px-2 py-1 text-left text-m3e-on-surface-variant hover:text-m3e-on-surface hover:bg-m3e-state-hover cursor-pointer"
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
      <p
        role="alert"
        className="rounded-m3e-md bg-m3e-error-container text-m3e-on-error-container px-3 py-2 text-xs font-medium"
      >
        {searchError}
      </p>
    ) : isSearching ? (
      <div role="status" className="py-12 text-center text-xs text-m3e-on-surface-variant">
        正在搜索书籍…
      </div>
    ) : searchResults.length > 0 ? (
      <div className="flex min-h-0 flex-1 flex-col gap-2">
        <div className="font-mono text-[10px] text-m3e-on-surface-variant pb-1.5 border-b border-m3e-outline-variant/45">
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
            <div className="rounded-m3e-md border border-m3e-outline-variant/55 bg-m3e-container-default hover:bg-m3e-container-high hover:border-m3e-outline-variant transition-colors duration-m3e-effects ease-m3e-effects text-xs text-m3e-on-surface">
              <button
                type="button"
                onClick={() => onSelectResult(match)}
                className="w-full p-2.5 text-left cursor-pointer"
              >
                {match.chapterTitle && (
                  <span className="block font-mono text-[10px] text-m3e-on-surface-variant mb-1 truncate">
                    {match.chapterTitle}
                  </span>
                )}
                <span className="line-clamp-2 leading-relaxed block text-m3e-on-surface">
                  {match.snippet}
                </span>
              </button>
            </div>
          )}
        />
      </div>
    ) : searchQuery ? (
      <div className="py-12 text-center text-xs text-m3e-on-surface-variant">未找到匹配内容</div>
    ) : (
      <div className="py-12 text-center text-xs text-m3e-on-surface-variant">
        输入关键词并回车开始搜索
      </div>
    )}
  </div>
);
