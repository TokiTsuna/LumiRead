import { createStore, shallowEqual } from '@/state/createStore';
import type { DocumentSearchDetails } from '@/hooks/useDocumentSearch';
import type { SearchOptions } from '@/utils/textMatches';
import { StorageService } from '@/services/storage';
import type { EpubParseResult } from '@/services/epubParser';
import type {
  BookMetadata,
  Bookmark,
  Highlight,
  SearchMatch,
  TextSelectionData,
} from '@/types/reader';
import { MAX_HIGHLIGHT_TEXT_LENGTH } from '@/utils/documentStream';
import { downloadText, exportHighlightsToMarkdown } from '@/utils/exporter';
import {
  exportFormatters,
  type HighlightExportFormat,
  type HighlightExportGroup,
} from '@/utils/exportFormatters';
import { copyTextToClipboard } from '@/utils/clipboard';
import { sanitizeFilename } from '@/utils/htmlUtils';
import { libraryWriteQueue } from '@/utils/writeQueue';
import { planHighlightUpdate } from '@/utils/highlightUpdates';
import { showToast } from '@/utils/toastBus';
import { createBookGuard, isSameBookSession, type BookSession } from '@/utils/withBookGuard';

export type HighlightExportScope = 'filtered' | 'book' | 'library';

interface HighlightsExportRequest {
  format: HighlightExportFormat;
  scope: HighlightExportScope;
  action: 'download' | 'copy';
  current?: HighlightExportGroup;
  filtered: readonly Highlight[];
}

async function getLibraryExportGroups(
  current?: HighlightExportGroup,
): Promise<HighlightExportGroup[]> {
  await libraryWriteQueue.flushBarrier();
  const [books, highlights] = await Promise.all([
    StorageService.getAllBooks(),
    StorageService.getAllHighlights(),
  ]);
  const highlightsByBook = new Map<string, Highlight[]>();
  for (const highlight of highlights) {
    const entries = highlightsByBook.get(highlight.bookId);
    if (entries) entries.push(highlight);
    else highlightsByBook.set(highlight.bookId, [highlight]);
  }
  return books.flatMap(book => {
    const entries = highlightsByBook.get(book.id);
    if (!entries?.length) return [];
    return [
      {
        book,
        highlights: entries,
        chapters: book.id === current?.book.id ? current.chapters : undefined,
      },
    ];
  });
}

export async function getHighlightExportGroups({
  scope,
  current,
  filtered,
}: Pick<HighlightsExportRequest, 'scope' | 'current' | 'filtered'>): Promise<
  HighlightExportGroup[]
> {
  return scope === 'library'
    ? await getLibraryExportGroups(current)
    : current
      ? [{ ...current, highlights: scope === 'filtered' ? filtered : current.highlights }]
      : [];
}

export async function exportHighlights(request: HighlightsExportRequest): Promise<boolean> {
  const { format, scope, action } = request;
  const groups = await getHighlightExportGroups(request);
  if (!groups.some(group => group.highlights.length > 0)) return false;
  const formatter = exportFormatters[format];
  const text = formatter.format({ groups, exportedAt: new Date() });
  if (action === 'copy') {
    if (!(await copyTextToClipboard(text))) throw new Error('无法复制到剪贴板');
  } else {
    const title = scope === 'library' ? 'LumiRead_全库' : sanitizeFilename(groups[0].book.title);
    const suffix = format === 'obsidian' || format === 'logseq' ? `_${format}` : '';
    downloadText(text, `${title}_读书笔记${suffix}.${formatter.extension}`, formatter.mimeType);
  }
  return true;
}

export interface HighlightReaderState {
  currentBook: BookMetadata | null;
  epubParseResult: EpubParseResult | null;
  currentChapterIndex: number;
}

interface HighlightActionsOptions {
  session: BookSession | undefined;
  getReader(): HighlightReaderState;
  getBookSession(): BookSession | undefined;
  getSelection(): TextSelectionData | null;
  setTextSelection(selection: TextSelectionData | null): void;
  getHighlights(): Highlight[];
  setHighlights(value: Highlight[] | ((prev: Highlight[]) => Highlight[])): void;
}

export type HighlightPatch = Partial<Pick<Highlight, 'color' | 'note'>>;

export function createHighlightActions(options: HighlightActionsOptions) {
  const guard = createBookGuard({
    getBookSession: options.getBookSession,
    refetch: StorageService.getHighlights,
    setState: options.setHighlights,
  });
  const setHighlights = options.setHighlights;
  const handleAddHighlight = async (
    color: Highlight['color'],
    note?: string,
    selectionOverride?: TextSelectionData | null,
  ): Promise<boolean> => {
    const { currentBook, epubParseResult, currentChapterIndex } = options.getReader();
    const currentSession = options.session;
    if (!currentBook || !currentSession || currentBook.id !== currentSession.bookId) return false;
    if (!isSameBookSession(currentSession, options.getBookSession())) return false;
    const { bookId } = currentSession;
    const effectiveSelection =
      selectionOverride !== undefined ? selectionOverride : options.getSelection();
    if (!effectiveSelection) return false;

    const textToHighlight = (effectiveSelection.sourceText ?? effectiveSelection.text).trim();
    if (!textToHighlight) return false;

    // B-28: hard cap on persisted highlight text (Aho-Corasick trie is built
    // per character on every injection; oversized selections are rejected).
    if (textToHighlight.length > MAX_HIGHLIGHT_TEXT_LENGTH) {
      showToast(`所选文字过长（超过 ${MAX_HIGHLIGHT_TEXT_LENGTH} 字符），暂不支持高亮`);
      return false;
    }

    const currentChapterHref =
      currentBook.format === 'epub' && epubParseResult
        ? epubParseResult.chapters[currentChapterIndex]?.href
        : undefined;
    let newHighlight: Highlight = {
      id: crypto.randomUUID(),
      bookId,
      text: textToHighlight,
      color,
      note: note?.trim(),
      targetId: effectiveSelection.targetId,
      chapterHref: effectiveSelection.chapterHref || currentChapterHref,
      occurrenceIndex: effectiveSelection.occurrenceIndex,
      range: effectiveSelection.range,
      createdAt: Date.now(),
    };

    let saved = false;
    let duplicate = false;
    let replacedIds: string[] = [];
    const res = await guard.run(
      async signal => {
        const existing = await StorageService.getHighlights(bookId);
        signal.throwIfAborted();
        const update = planHighlightUpdate(newHighlight, existing);
        duplicate = update.duplicate;
        if (duplicate) return;
        newHighlight = update.highlight;
        replacedIds = update.replacedIds;
        saved = await StorageService.saveHighlight(newHighlight, replacedIds, signal);
      },
      currentSession,
      () => {
        if (saved)
          setHighlights(prev => [...prev.filter(h => !replacedIds.includes(h.id)), newHighlight]);
      },
    );
    if (res.status === 'book_switched' || res.status === 'no_book') return saved;
    if (res.status === 'mutate_error') {
      showToast('保存划线失败，请稍后重试');
      return false;
    }
    if (duplicate) {
      showToast('该段文字已存在相同颜色的高亮');
      return false;
    }
    if (!saved) {
      showToast('书籍不存在，高亮未保存');
      return false;
    }
    if (isSameBookSession(currentSession, options.getBookSession())) options.setTextSelection(null);
    return true;
  };
  const handleUpdateHighlight = async (id: string, patch: HighlightPatch): Promise<boolean> => {
    const session = options.session;
    if (!session) return false;
    let updated: Highlight | undefined;
    const result = await guard.run(
      async signal => {
        // Read inside the queue so a note save cannot undo a preceding color change.
        const stored = (await StorageService.getHighlights(session.bookId)).find(h => h.id === id);
        signal.throwIfAborted();
        if (!stored) return;
        const next = {
          ...stored,
          color: patch.color ?? stored.color,
          note: patch.note === undefined ? stored.note : patch.note.trim() || undefined,
        };
        if (await StorageService.saveHighlight(next, [], signal)) updated = next;
      },
      session,
      () =>
        setHighlights(prev =>
          prev.map(highlight => (highlight.id === updated?.id ? updated : highlight)),
        ),
    );
    if (result.status === 'mutate_error') showToast('更新高亮失败，请稍后重试');
    if (result.status === 'success' && !updated) showToast('该高亮已不存在');
    return updated !== undefined;
  };

  const handleExportHighlights = (): boolean => {
    const { currentBook, epubParseResult } = options.getReader();
    const highlights = options.getHighlights();
    if (!currentBook || highlights.length === 0) {
      showToast('暂无可导出的划线与批注');
      return false;
    }
    const success = exportHighlightsToMarkdown(currentBook, highlights, epubParseResult?.chapters);
    if (!success) {
      showToast('暂无可导出的划线与批注');
      return false;
    }
    return true;
  };

  return { handleAddHighlight, handleUpdateHighlight, handleExportHighlights };
}

export interface AnnotationsContextType {
  highlights: Highlight[];
  bookmarks: Bookmark[];
  searchQuery: string;
  setSearchQuery: (query: string) => void;
  searchResults: SearchMatch[];
  setSearchResults: (update: SearchMatch[] | ((previous: SearchMatch[]) => SearchMatch[])) => void;
  /** True when the rendered search results are capped (real total is larger). */
  searchTruncated: boolean;
  /** Real total match count, independent of the rendered result cap. */
  searchTotal: number;
  searchDetails?: DocumentSearchDetails;
  isSearching?: boolean;
  handleAddHighlight: (
    color: Highlight['color'],
    note?: string,
    selectionOverride?: TextSelectionData | null,
  ) => Promise<boolean>;
  handleUpdateHighlight: (id: string, patch: HighlightPatch) => Promise<boolean>;
  handleDeleteHighlight: (id: string) => Promise<void>;
  handleSelectHighlight: (hl: Highlight) => void;
  handleAddBookmark: () => Promise<void>;
  handleDeleteBookmark: (id: string) => Promise<void>;
  handleSelectBookmark: (bm: Bookmark) => void;
  handleSearch: (query: string, options?: SearchOptions) => SearchMatch[];
  stepSearch?: (direction: -1 | 1) => void;
  handleSelectSearchResult: (match: SearchMatch) => void;
  handleExportHighlights: () => boolean | void;
}

export type AnnotationsState = Pick<
  AnnotationsContextType,
  | 'highlights'
  | 'bookmarks'
  | 'searchQuery'
  | 'searchResults'
  | 'searchTruncated'
  | 'searchTotal'
  | 'searchDetails'
  | 'isSearching'
>;
export type AnnotationsActions = Omit<AnnotationsContextType, keyof AnnotationsState>;

export function createAnnotationsController() {
  const store = createStore<AnnotationsState>({
    highlights: [],
    bookmarks: [],
    searchQuery: '',
    searchResults: [],
    searchTruncated: false,
    searchTotal: 0,
    isSearching: false,
  });
  let latest: AnnotationsActions | undefined;
  const actions: AnnotationsActions = {
    setSearchQuery: query => latest?.setSearchQuery(query),
    setSearchResults: update => latest?.setSearchResults(update),
    handleAddHighlight: (color, note, selection) =>
      latest?.handleAddHighlight(color, note, selection) ?? Promise.resolve(false),
    handleUpdateHighlight: (id, patch) =>
      latest?.handleUpdateHighlight(id, patch) ?? Promise.resolve(false),
    handleDeleteHighlight: async id => latest?.handleDeleteHighlight(id),
    handleSelectHighlight: highlight => latest?.handleSelectHighlight(highlight),
    handleAddBookmark: async () => latest?.handleAddBookmark(),
    handleDeleteBookmark: async id => latest?.handleDeleteBookmark(id),
    handleSelectBookmark: bookmark => latest?.handleSelectBookmark(bookmark),
    handleSearch: (query, options) => latest?.handleSearch(query, options) ?? [],
    stepSearch: direction => latest?.stepSearch?.(direction),
    handleSelectSearchResult: match => latest?.handleSelectSearchResult(match),
    handleExportHighlights: () => latest?.handleExportHighlights(),
  };
  return {
    store,
    actions,
    publish(state: AnnotationsState, nextActions: AnnotationsActions) {
      latest = nextActions;
      store.setState(previous => (shallowEqual(previous, state) ? previous : state));
    },
  };
}
