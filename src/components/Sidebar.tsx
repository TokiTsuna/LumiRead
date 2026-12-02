import { originalText, useScriptConverter } from '@/hooks/useScriptConverter';
import type { TocItem } from '@/types/reader';
import React, {
  useState,
  useMemo,
  useLayoutEffect,
  useEffect,
  useContext,
  useRef,
  useCallback,
  useDeferredValue,
  useId,
} from 'react';
import { X } from 'lucide-react';
import { cn, m3eIconButton } from '@/components/ui/m3e';
import { BookMetadata, Highlight, SidebarTab } from '../types/reader';
import { useOptionalUIActions, useUIActions, useUISelector } from '@/hooks/useUI';
import { usePresence } from '../hooks/usePresence';
import { ReaderContext, ReaderStoreContext } from '@/contexts/ReaderContext';
import { useReaderActions, useReaderSelector } from '@/hooks/useReader';
import { shallowEqual } from '@/state/createStore';
import { useAnnotationsActions, useAnnotationsSelector } from '@/hooks/useAnnotations';
import { showToast } from '../utils/toastBus';
import {
  extractDocumentAssets,
  queryDocumentAssetElement,
  type DocumentAsset,
} from '@/utils/documentAssets';
import { revealFoldScope } from '@/utils/readerNavigation';
import { scrollReaderElement } from '@/utils/readerScroll';
import { TocTab } from './sidebar/TocTab';
import { AssetsTab } from './sidebar/AssetsTab';
import { LibraryTab } from './sidebar/LibraryTab';
import { SearchTab } from './sidebar/SearchTab';
import {
  loadSearchHistory,
  rememberSearch,
  type SearchHistoryEntry,
} from '@/services/searchHistory';
import { normalizeSearchQuery, validateSearchQuery, type SearchOptions } from '@/utils/textMatches';
import { HighlightsTab } from './sidebar/HighlightsTab';
import { BookmarksTab } from './sidebar/BookmarksTab';
import { sidebarTabs, SidebarTabNav } from './sidebar/SidebarTabNav';
import { SidebarResizeHandle } from './sidebar/SidebarResizeHandle';
import { DEFAULT_SIDEBAR_WIDTH } from '@/contexts/UIContext';
import { VaultTab } from './sidebar/VaultTab';
import { DeleteConfirmDialog } from './sidebar/DeleteConfirmDialog';
import { useSidebarVisibility } from '@/hooks/useSidebarVisibility';
import { ExportHighlightsModal } from '@/components/ExportHighlightsModal';
import {
  buildTocActiveMap,
  buildTocIndex,
  filterTocTree,
  formatTocNumber,
  isTocItemDirectActive,
  type TocActiveState,
} from './sidebar/tocUtils';

// B-34：原有公共纯函数继续从 Sidebar.tsx 导出，保持外部 API 与测试导入路径不变。
export { buildTocActiveMap, filterTocTree, formatTocNumber, isTocItemDirectActive };
export type { TocActiveState };

type PendingDelete =
  | { kind: 'book'; id: string; title: string }
  | { kind: 'highlight'; id: string }
  | { kind: 'bookmark'; id: string };

function LiveAssetsPanel({
  children,
}: {
  children: (assetsContent: React.ReactElement, count: number) => React.ReactElement;
}): React.ReactElement {
  const uiActions = useOptionalUIActions();
  const getViewport = uiActions?.getViewport;
  const readerScope = useContext(ReaderStoreContext);
  const legacyReader = useContext(ReaderContext);
  const navigation = readerScope?.navigation ?? legacyReader?.navigation;
  const { bookId, format, openSequence, chapterIndex, contentRevision } = useReaderSelector(
    state => ({
      bookId: state.currentBook?.id,
      format: state.currentBook?.format,
      openSequence: state.openSequence,
      chapterIndex: state.currentChapterIndex,
      contentRevision:
        state.mdParseResult?.html ?? state.epubParseResult?.activeChapter?.htmlContent ?? '',
    }),
    shallowEqual,
  );
  const [assets, setAssets] = useState<DocumentAsset[]>([]);

  useEffect(() => {
    let cancelled = false;
    void Promise.resolve().then(() => {
      if (cancelled) return;
      const content =
        getViewport?.()?.getContentElement() ??
        (typeof document !== 'undefined'
          ? document.querySelector<HTMLElement>('.reader-content')
          : null);
      setAssets(extractDocumentAssets(content));
    });
    return () => {
      cancelled = true;
    };
  }, [getViewport, bookId, openSequence, chapterIndex, contentRevision]);

  const handleSelectAsset = useCallback(
    (asset: DocumentAsset) => {
      if (navigation) {
        navigation.dispatch({
          type: 'asset',
          bookId,
          chapterIndex: format === 'epub' ? chapterIndex : 0,
          assetId: asset.assetId,
          highlightFlash: true,
          notFoundToast: '未找到目标内容块',
        });
        return;
      }
      const viewport = getViewport?.() ?? null;
      const content =
        viewport?.getContentElement() ??
        (typeof document !== 'undefined'
          ? document.querySelector<HTMLElement>('.reader-content')
          : null);
      const target = queryDocumentAssetElement(content, asset.assetId);
      if (target) {
        revealFoldScope(target);
        scrollReaderElement(
          target,
          { behavior: 'smooth', block: 'center' },
          viewport?.getScrollContainer() ?? null,
        );
      }
    },
    [navigation, bookId, format, chapterIndex, getViewport],
  );

  return children(<AssetsTab assets={assets} onSelectAsset={handleSelectAsset} />, assets.length);
}

const SidebarComponent: React.FC = () => {
  const { sidebarTab, sidebarWidth, searchFocusRequest, spoilerFreeToc, scriptConversion } =
    useUISelector(
      state => ({
        sidebarTab: state.sidebarTab,
        sidebarWidth: state.sidebarWidth ?? DEFAULT_SIDEBAR_WIDTH,
        searchFocusRequest: state.searchFocusRequest,
        scriptConversion: state.settings.scriptConversion,
        spoilerFreeToc: state.settings.spoilerFreeToc,
      }),
      shallowEqual,
    );
  const { setSidebarTab, setSidebarWidth, updateSettings } = useUIActions();
  const { isSidebarOpen, setIsSidebarOpen } = useSidebarVisibility();
  const { shouldRender: shouldRenderSidebar } = usePresence(isSidebarOpen, 200);

  const {
    toc: sourceToc,
    activeTocId,
    books,
    currentBook,
  } = useReaderSelector(
    state => ({
      toc: state.toc,
      activeTocId: state.activeTocId,
      books: state.books,
      currentBook: state.currentBook,
    }),
    shallowEqual,
  );
  const { selectTocItem, handleSelectBook, handleDeleteBook, openFilePayload } = useReaderActions();

  const {
    highlights,
    bookmarks,
    searchQuery,
    searchResults,
    searchTruncated,
    searchTotal,
    searchDetails,
    isSearching,
  } = useAnnotationsSelector(state => state);
  const {
    handleSelectHighlight,
    handleUpdateHighlight,
    handleDeleteHighlight,
    handleAddBookmark,
    handleSelectBookmark,
    handleDeleteBookmark,
    handleSearch,
    handleSelectSearchResult,
    setSearchQuery,
  } = useAnnotationsActions();

  const [searchInputVal, setSearchInputVal] = useState('');
  const [searchOptions, setSearchOptions] = useState<SearchOptions>({});
  const [searchHistory, setSearchHistory] = useState<SearchHistoryEntry[]>(loadSearchHistory);
  const [tocFilter, setTocFilter] = useState('');
  const [tocSubView, setTocSubView] = useState<'toc' | 'assets'>('toc');
  const [highlightColorFilter, setHighlightColorFilter] = useState<string>('all');
  const [highlightQuery, setHighlightQuery] = useState('');
  const [exportOpen, setExportOpen] = useState(false);
  const [collapsedItems, setCollapsedItems] = useState<Record<string, boolean>>({});
  const [tocScrollRequest, setTocScrollRequest] = useState<{ key: string; nonce: number }>();
  const [pendingDelete, setPendingDelete] = useState<PendingDelete | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const idPrefix = useId();
  const deferredFilter = useDeferredValue(tocFilter);
  const deferredHighlightQuery = useDeferredValue(highlightQuery).trim().toLowerCase();
  const previousFocusRequest = useRef(searchFocusRequest);
  const applySidebarWidth = useCallback(
    (sidebar: HTMLElement | null) => {
      sidebar?.style.setProperty('--sidebar-width', `${sidebarWidth}px`);
    },
    [sidebarWidth],
  );

  // Conditional children have attached their refs before the parent's layout effect.
  // Prevent focus from scrolling the reader while the sidebar is transitioning.
  useLayoutEffect(() => {
    const requested = previousFocusRequest.current !== searchFocusRequest;
    previousFocusRequest.current = searchFocusRequest;
    if (!isSidebarOpen || sidebarTab !== 'search') return;
    if (!requested && document.activeElement?.getAttribute('role') === 'tab') return;
    searchInputRef.current?.focus({ preventScroll: true });
    searchInputRef.current?.select();
  }, [isSidebarOpen, sidebarTab, searchFocusRequest, shouldRenderSidebar]);

  // Clear search results when the input is emptied or edited to a different query,
  // so the visible result list always matches what the user is currently searching for.
  const handleSearchInputChange = (value: string) => {
    setSearchInputVal(value);
    const trimmed = normalizeSearchQuery(value, searchOptions);
    if (!trimmed || trimmed !== searchQuery) {
      setSearchQuery('');
    }
  };

  const toggleCollapse = useCallback((id: string) => {
    setCollapsedItems(prev => ({ ...prev, [id]: !prev[id] }));
  }, []);

  const toggleSpoilerFreeToc = useCallback(() => {
    updateSettings({ spoilerFreeToc: !spoilerFreeToc });
  }, [spoilerFreeToc, updateSettings]);

  const submitSearch = (input: string, options: SearchOptions) => {
    const query = normalizeSearchQuery(input, options);
    if (!query) return;
    handleSearch(query, options);
    if (!validateSearchQuery(query, options)) setSearchHistory(rememberSearch(query, options));
  };

  const changeSearchOptions = (options: SearchOptions) => {
    setSearchOptions(options);
    if (searchQuery) {
      if (normalizeSearchQuery(searchInputVal, options)) submitSearch(searchInputVal, options);
      else setSearchQuery('');
    }
  };

  const selectSearchHistory = ({ query, options }: SearchHistoryEntry) => {
    setSearchInputVal(query);
    setSearchOptions(options);
    submitSearch(query, options);
    searchInputRef.current?.focus({ preventScroll: true });
  };

  const convert = useScriptConverter(scriptConversion);
  const toc = useMemo(() => {
    function convertItems(items: TocItem[]): TocItem[] {
      return items.map(item => ({
        ...item,
        title: convert(item.title),
        children: item.children && convertItems(item.children),
      }));
    }
    return convert === originalText ? sourceToc : convertItems(sourceToc);
  }, [sourceToc, convert]);
  const filteredToc = useMemo(() => filterTocTree(toc, deferredFilter), [toc, deferredFilter]);
  const tocIndex = useMemo(() => buildTocIndex(toc), [toc]);
  const visibleIndex = useMemo(
    () => (filteredToc === toc ? tocIndex : buildTocIndex(filteredToc)),
    [filteredToc, toc, tocIndex],
  );
  const tocActiveMap = useMemo(
    () => visibleIndex.activeFlags(activeTocId),
    [visibleIndex, activeTocId],
  );
  const readThrough = tocIndex.unreadAfter(activeTocId);
  function locateActiveToc(): void {
    const row = readThrough === undefined ? undefined : tocIndex.rows[readThrough];
    if (!row) return;
    setTocFilter('');
    setCollapsedItems(previous => {
      const next = { ...previous };
      for (const id of tocIndex.ancestryFor(row.id)) delete next[id];
      return next;
    });
    setTocScrollRequest(previous => ({ key: row.id, nonce: (previous?.nonce ?? 0) + 1 }));
  }
  const isUnread = useCallback(
    (id: string) => tocIndex.isUnread(id, readThrough),
    [tocIndex, readThrough],
  );

  const filteredHighlights = useMemo(() => {
    if (highlightColorFilter === 'all' && !deferredHighlightQuery) return highlights;
    const normalizedQuery = convert(deferredHighlightQuery).toLowerCase();
    return highlights.filter(highlight => {
      if (highlightColorFilter !== 'all' && highlight.color !== highlightColorFilter) return false;
      if (!deferredHighlightQuery) return true;
      const rawText = highlight.text.toLowerCase();
      const displayText = convert(highlight.text).toLowerCase();
      const rawNote = highlight.note?.toLowerCase() ?? '';
      const displayNote = highlight.note ? convert(highlight.note).toLowerCase() : '';
      return (
        rawText.includes(deferredHighlightQuery) ||
        displayText.includes(normalizedQuery) ||
        rawNote.includes(deferredHighlightQuery) ||
        displayNote.includes(normalizedQuery)
      );
    });
  }, [highlights, highlightColorFilter, deferredHighlightQuery, convert]);

  const handleOpenBook = useCallback(
    (bookId: string) => {
      Promise.resolve(handleSelectBook(bookId)).catch(err => {
        console.error('Failed to select book:', err);
        showToast('打开书籍失败，请重试');
      });
    },
    [handleSelectBook],
  );

  const requestDeleteBook = useCallback((book: BookMetadata) => {
    setPendingDelete({ kind: 'book', id: book.id, title: book.title });
  }, []);

  const requestDeleteHighlight = useCallback((highlight: Highlight) => {
    setPendingDelete({ kind: 'highlight', id: highlight.id });
  }, []);

  const cancelDelete = useCallback(() => {
    setPendingDelete(null);
  }, []);

  const handleConfirmDelete = useCallback(() => {
    const target = pendingDelete;
    if (!target) return;
    setPendingDelete(null);

    if (target.kind === 'book') {
      Promise.resolve(handleDeleteBook(target.id))
        .then(deleted => {
          if (deleted) showToast('已删除书籍');
        })
        .catch(err => {
          console.error('Failed to delete book:', err);
          showToast('删除书籍失败，请重试');
        });
      return;
    }
    if (target.kind === 'highlight') {
      Promise.resolve(handleDeleteHighlight(target.id)).catch(err => {
        console.error('Failed to delete highlight:', err);
        showToast('删除划线失败，请重试');
      });
      return;
    }
    Promise.resolve(handleDeleteBookmark(target.id)).catch(err => {
      console.error('Failed to delete bookmark:', err);
      showToast('删除书签失败，请重试');
    });
  }, [pendingDelete, handleDeleteBook, handleDeleteHighlight, handleDeleteBookmark]);

  if (!shouldRenderSidebar) return null;

  const deleteDialogCopy =
    pendingDelete?.kind === 'book'
      ? {
          title: '删除书籍',
          message: `从书架删除《${pendingDelete.title}》？该书的高亮、书签与阅读进度会一并删除，且无法撤销。`,
        }
      : pendingDelete?.kind === 'highlight'
        ? { title: '删除高亮', message: '删除这条高亮？此操作无法撤销。' }
        : { title: '删除书签', message: '删除这个书签？此操作无法撤销。' };

  // Keep the narrow desktop drawer within the reader, below the window controls.
  const isElectron = typeof window !== 'undefined' && window.electronAPI?.isElectron === true;
  const drawerPosition = isElectron ? 'absolute' : 'fixed';
  const activeTabLabel = sidebarTabs(isElectron).find(tab => tab.id === sidebarTab)?.label;
  return (
    <>
      <div
        aria-hidden="true"
        data-print-hide=""
        className={cn(
          'inset-0 z-30 bg-[var(--theme-overlay)] md:hidden',
          drawerPosition,
          isSidebarOpen ? undefined : 'hidden',
        )}
        onClick={() => setIsSidebarOpen(false)}
      />
      <aside
        ref={applySidebarWidth}
        aria-label="阅读器侧边栏"
        data-open={isSidebarOpen || undefined}
        inert={!isSidebarOpen}
        className={cn(
          'sidebar inset-y-0 left-0 z-40 flex shrink-0 flex-col select-none font-sans bg-m3e-container-low text-m3e-on-surface rounded-r-m3e-xl shadow-m3e-3 border-r border-m3e-outline-variant/45 md:relative md:z-20 md:rounded-none md:shadow-none',
          drawerPosition,
        )}
      >
        <div className="flex h-9 shrink-0 items-center justify-between border-b border-m3e-outline-variant/40 px-3 text-xs md:hidden">
          <span className="font-semibold">{activeTabLabel}</span>
          <button
            type="button"
            onClick={() => setIsSidebarOpen(false)}
            aria-label="关闭侧边栏"
            className={m3eIconButton({
              variant: 'standard',
              size: 'sm',
              className: 'size-7 p-1 motion-reduce:active:scale-100',
            })}
          >
            <X aria-hidden="true" className="w-4 h-4" />
          </button>
        </div>

        <SidebarTabNav
          activeTab={sidebarTab}
          isElectron={isElectron}
          idPrefix={idPrefix}
          onSelectTab={(tab: SidebarTab) => setSidebarTab(tab)}
        />

        {sidebarTabs(isElectron)
          .filter(tab => tab.id !== sidebarTab)
          .map(tab => (
            <div
              key={tab.id}
              role="tabpanel"
              hidden
              id={`${idPrefix}-panel-${tab.id}`}
              aria-labelledby={`${idPrefix}-tab-${tab.id}`}
            />
          ))}
        <div
          key={sidebarTab}
          role="tabpanel"
          id={`${idPrefix}-panel-${sidebarTab}`}
          aria-labelledby={`${idPrefix}-tab-${sidebarTab}`}
          tabIndex={0}
          className="flex min-h-0 flex-1 flex-col"
        >
          {isElectron && sidebarTab === 'vault' ? (
            <VaultTab onOpenFile={openFilePayload} activeSourcePath={currentBook?.sourcePath} />
          ) : null}
          {sidebarTab === 'toc' && (
            <LiveAssetsPanel>
              {(assetsContent, assetsCount) => (
                <TocTab
                  toc={toc}
                  filteredToc={filteredToc}
                  activeFlags={tocActiveMap}
                  activeTocId={activeTocId}
                  onLocateActive={locateActiveToc}
                  scrollToKeyRequest={deferredFilter.trim() ? undefined : tocScrollRequest}
                  spoilerFreeToc={spoilerFreeToc ?? false}
                  isUnread={isUnread}
                  isFiltering={deferredFilter.trim().length > 0}
                  onToggleSpoilerFreeToc={toggleSpoilerFreeToc}
                  collapsedItems={collapsedItems}
                  filterQuery={tocFilter}
                  onFilterChange={setTocFilter}
                  onToggleCollapse={toggleCollapse}
                  onSetCollapsedItems={setCollapsedItems}
                  onSelect={selectTocItem}
                  subView={tocSubView}
                  onSubViewChange={setTocSubView}
                  assetsContent={assetsContent}
                  assetsCount={assetsCount}
                />
              )}
            </LiveAssetsPanel>
          )}

          {sidebarTab === 'library' && (
            <LibraryTab
              books={books}
              currentBookId={currentBook?.id}
              onOpenBook={handleOpenBook}
              onRequestDeleteBook={requestDeleteBook}
            />
          )}

          {sidebarTab === 'search' && (
            <SearchTab
              searchInputRef={searchInputRef}
              searchInputValue={searchInputVal}
              onSearchInputChange={handleSearchInputChange}
              onSearchSubmit={event => {
                event.preventDefault();
                submitSearch(searchInputVal, searchOptions);
              }}
              searchOptions={searchOptions}
              onSearchOptionsChange={changeSearchOptions}
              searchHistory={searchHistory}
              onSelectHistory={selectSearchHistory}
              searchError={searchDetails?.error}
              searchLimited={searchDetails?.outcome?.limited}
              searchQuery={searchQuery}
              searchResults={searchResults}
              searchTruncated={searchTruncated}
              searchTotal={searchTotal}
              isSearching={isSearching}
              onSelectResult={handleSelectSearchResult}
            />
          )}

          {sidebarTab === 'highlights' && (
            <HighlightsTab
              highlights={highlights}
              filteredHighlights={filteredHighlights}
              colorFilter={highlightColorFilter}
              onColorFilterChange={setHighlightColorFilter}
              query={highlightQuery}
              onQueryChange={setHighlightQuery}
              formatText={convert === originalText ? undefined : convert}
              onExport={() => setExportOpen(true)}
              onSelectHighlight={handleSelectHighlight}
              onUpdateHighlight={handleUpdateHighlight}
              onRequestDeleteHighlight={requestDeleteHighlight}
            />
          )}

          {sidebarTab === 'bookmarks' && (
            <BookmarksTab
              bookmarks={bookmarks}
              canAddBookmark={Boolean(currentBook)}
              onAddBookmark={async () => {
                try {
                  await handleAddBookmark();
                } catch (error) {
                  console.error('保存书签失败', error);
                  showToast('保存书签失败，请重试');
                }
              }}
              onSelectBookmark={handleSelectBookmark}
              onRequestDeleteBookmark={bookmark => {
                setPendingDelete({ kind: 'bookmark', id: bookmark.id });
              }}
            />
          )}
        </div>

        <DeleteConfirmDialog
          open={pendingDelete !== null}
          title={deleteDialogCopy.title}
          message={deleteDialogCopy.message}
          onConfirm={handleConfirmDelete}
          onCancel={cancelDelete}
        />
        {exportOpen ? (
          <ExportHighlightsModal
            highlights={highlights}
            filtered={filteredHighlights}
            initialScope={
              !currentBook || !highlights.length
                ? 'library'
                : highlightColorFilter === 'all' && !deferredHighlightQuery
                  ? 'book'
                  : 'filtered'
            }
            onClose={() => setExportOpen(false)}
          />
        ) : null}
        <SidebarResizeHandle width={sidebarWidth} onWidthChange={setSidebarWidth} />
      </aside>
    </>
  );
};

function BookSidebar(): React.ReactElement {
  const bookId = useReaderSelector(state => state.currentBook?.id);
  // Filters, collapsed rows and pending confirmations belong to one book's sidebar session.
  return <SidebarComponent key={bookId ?? 'library'} />;
}

export const Sidebar = React.memo(BookSidebar);
