import { useState, type FormEvent, type ReactElement, type ReactNode, type RefObject } from 'react';
import { Clock, Search, SearchX } from 'lucide-react';
import { AnchoredPopover } from '@/components/AnchoredPopover';
import {
  cn,
  m3eButton,
  m3eChip,
  m3eConnectedGroup,
  m3eConnectedSegment,
  m3eIconButton,
  M3E_MENU_ITEM_CLASSES,
  M3E_POPOVER_CLASSES,
} from '@/components/ui/m3e';
import { VirtualSidebarList } from './VirtualSidebarList';
import type { SearchMatch } from '@/types/reader';
import type { SearchHistoryEntry } from '@/services/searchHistory';
import type { SearchOptions } from '@/utils/textMatches';
import { SidebarTabPane } from './primitives/SidebarTabPane';
import { SidebarSearchField } from './primitives/SidebarSearchField';
import { SidebarMetaStrip } from './primitives/SidebarMetaStrip';
import { SidebarLoadingState } from './primitives/SidebarLoadingState';
import { SidebarNotice } from './primitives/SidebarNotice';
import { SidebarEmptyState } from './primitives/SidebarEmptyState';
import { SidebarListItem } from './primitives/SidebarListItem';

const SEARCH_TOGGLES = [
  { key: 'caseSensitive', label: '区分大小写', text: 'Aa' },
  { key: 'wholeWord', label: '全词匹配', text: 'W' },
  { key: 'regex', label: '正则表达式', text: '.*' },
] as const;

export interface SearchTabProps {
  searchInputRef: RefObject<HTMLInputElement | null>;
  searchInputValue: string;
  onSearchInputChange: (value: string) => void;
  onSearchSubmit: (event: FormEvent) => void;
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

function renderSnippet({ snippet, snippetMatch }: SearchMatch): ReactNode {
  if (!snippetMatch || snippetMatch.start >= snippetMatch.end) return snippet;
  const { start, end } = snippetMatch;
  return (
    <>
      {snippet.slice(0, start)}
      <mark className="rounded-[3px] bg-[var(--search-highlight-bg)] px-0.5 text-[color:var(--search-highlight-text)]">
        {snippet.slice(start, end)}
      </mark>
      {snippet.slice(end)}
    </>
  );
}

export function SearchTab({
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
}: SearchTabProps): ReactElement {
  const [historyAnchor, setHistoryAnchor] = useState<HTMLButtonElement | null>(null);
  const showResults = !searchError && !isSearching && searchResults.length > 0;

  return (
    <SidebarTabPane
      toolbar={
        <>
          <form onSubmit={onSearchSubmit} className="flex">
            <SidebarSearchField
              inputRef={searchInputRef}
              label="搜索文档全文"
              placeholder="搜索文档全文内容..."
              value={searchInputValue}
              onChange={onSearchInputChange}
              clearLabel="清空搜索"
              className="h-8"
              trailing={
                <button
                  type="submit"
                  className={m3eButton({
                    size: 'sm',
                    className: 'h-6 shrink-0 px-2 py-0 text-[10px] motion-reduce:active:scale-100',
                  })}
                >
                  查找
                </button>
              }
            />
          </form>
          <div className="flex items-center justify-between gap-1.5">
            <div role="group" aria-label="搜索选项" className="flex min-w-0 items-center gap-1.5">
              <div className={m3eConnectedGroup('p-px')}>
                {SEARCH_TOGGLES.map(({ key, label, text }) => (
                  <button
                    key={key}
                    type="button"
                    aria-label={label}
                    title={label}
                    aria-pressed={Boolean(searchOptions[key])}
                    className={m3eConnectedSegment({
                      active: Boolean(searchOptions[key]),
                      className: cn(
                        'h-5 min-w-6 px-1 font-mono text-[10px] focus-visible:-outline-offset-2 motion-reduce:active:scale-100',
                        searchOptions[key] && 'focus-visible:outline-m3e-on-primary-container',
                      ),
                    })}
                    onClick={() =>
                      onSearchOptionsChange({ ...searchOptions, [key]: !searchOptions[key] })
                    }
                  >
                    {text}
                  </button>
                ))}
              </div>
              <button
                type="button"
                aria-pressed={searchOptions.scope === 'chapter'}
                className={m3eChip({
                  selected: searchOptions.scope === 'chapter',
                  className: 'h-6 whitespace-nowrap px-1.5 py-0 font-sans text-[11px]',
                })}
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
              <button
                type="button"
                aria-haspopup="dialog"
                aria-expanded={Boolean(historyAnchor)}
                className={m3eIconButton({
                  size: 'sm',
                  className:
                    'h-6 gap-1 whitespace-nowrap px-1.5 py-0 text-[10px] motion-reduce:active:scale-100',
                })}
                onClick={event => setHistoryAnchor(historyAnchor ? null : event.currentTarget)}
              >
                <Clock aria-hidden="true" className="size-3" />
                搜索历史
              </button>
            ) : null}
          </div>
          {historyAnchor ? (
            <AnchoredPopover
              anchor={historyAnchor}
              onClose={() => setHistoryAnchor(null)}
              label="搜索历史"
              portal
              className={cn(M3E_POPOVER_CLASSES, 'w-60 p-2')}
            >
              <ul className="mt-8 max-h-52 overflow-y-auto">
                {searchHistory.map(entry => (
                  <li key={entry.query}>
                    <button
                      type="button"
                      title={entry.query}
                      className={cn(M3E_MENU_ITEM_CLASSES, 'block truncate')}
                      onClick={() => {
                        setHistoryAnchor(null);
                        onSelectHistory(entry);
                      }}
                    >
                      {entry.query}
                    </button>
                  </li>
                ))}
              </ul>
            </AnchoredPopover>
          ) : null}
        </>
      }
      metaStrip={
        showResults ? (
          <SidebarMetaStrip>
            {searchLimited
              ? `已达 50,000 条正则匹配上限，列出其中 ${searchResults.length} 条`
              : searchTruncated
                ? `列出 ${searchResults.length} 条（共 ${searchTotal} 条）`
                : `找到 ${searchResults.length} 条匹配结果`}
          </SidebarMetaStrip>
        ) : null
      }
    >
      {searchError ? (
        <div className="px-2.5">
          <SidebarNotice tone="error">{searchError}</SidebarNotice>
        </div>
      ) : isSearching ? (
        <SidebarLoadingState label="正在搜索书籍…" />
      ) : showResults ? (
        <VirtualSidebarList
          items={searchResults}
          label="搜索结果"
          rowHeight={76}
          variableHeight
          rowGapClassName="pb-1.5"
          renderRow={match => (
            <SidebarListItem variant="card">
              <button
                type="button"
                onClick={() => onSelectResult(match)}
                className="w-full cursor-pointer rounded-m3e-md p-2.5 text-left text-xs focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-m3e-primary"
              >
                {match.chapterTitle ? (
                  <span className="mb-1 block truncate font-mono text-[10px] text-m3e-on-surface-variant">
                    {match.chapterTitle}
                  </span>
                ) : null}
                <span className="line-clamp-2 block leading-relaxed">{renderSnippet(match)}</span>
              </button>
            </SidebarListItem>
          )}
        />
      ) : searchQuery ? (
        <SidebarEmptyState icon={SearchX} title="未找到匹配内容" />
      ) : (
        <SidebarEmptyState
          icon={Search}
          title="搜索文档全文"
          description="输入关键词并回车开始搜索"
        />
      )}
    </SidebarTabPane>
  );
}
