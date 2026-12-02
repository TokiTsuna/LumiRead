import { useState, type ReactElement, type ReactNode } from 'react';
import { BookMetadataModal } from '@/components/BookMetadataModal';
import { ContinueReadingSection } from '@/components/library/ContinueReadingSection';
import { LibraryBookCard, type LibraryBookCardProps } from '@/components/library/LibraryBookCard';
import { LibraryBookRow } from '@/components/library/LibraryBookRow';
import { LibraryHeader } from '@/components/library/LibraryHeader';
import { LibrarySeriesSection } from '@/components/library/LibrarySeriesSection';
import { LibraryToolbar, type LibraryLayout } from '@/components/library/LibraryToolbar';
import { DeleteConfirmDialog } from '@/components/sidebar/DeleteConfirmDialog';
import { useLibraryView } from '@/hooks/useLibraryView';
import { useReaderActions } from '@/hooks/useReader';
import type { BookMetadata } from '@/types/reader';
import {
  countReadingStatuses,
  hasLibraryFilters,
  selectContinueReading,
} from '@/utils/libraryMetrics';
import { groupBooksBySeries } from '@/utils/seriesGrouping';
import { showToast } from '@/utils/toastBus';

interface LibraryShelfProps {
  books: readonly BookMetadata[];
  onOpen: (id: string) => void;
  onOpenFile: () => void;
  onOpenSampleMd: () => void;
  onOpenSampleEpub: () => void;
  onOpenVault?: () => void;
}

interface LibraryBookListProps extends Omit<LibraryBookCardProps, 'book'> {
  books: readonly BookMetadata[];
  label: string;
  view: LibraryLayout;
}

function LibraryBookList({ books, label, view, ...actions }: LibraryBookListProps): ReactElement {
  const Book = view === 'grid' ? LibraryBookCard : LibraryBookRow;
  return (
    <div>
      {view === 'list' ? (
        <div
          aria-hidden="true"
          className="flex items-center gap-2 border-b border-m3e-outline-variant px-1 pb-2 text-xs font-medium text-m3e-on-surface-variant"
        >
          <div className="library-list-columns min-w-0 flex-1">
            <span>书籍</span>
            <span>格式</span>
            <span>进度</span>
            <span className="library-list-secondary hidden">最后阅读</span>
          </div>
          <span className="w-[4.25rem] shrink-0 text-right">操作</span>
        </div>
      ) : null}
      <ul
        role="list"
        aria-label={label}
        className={
          view === 'grid'
            ? 'grid grid-cols-[repeat(auto-fill,minmax(min(100%,8.5rem),1fr))] items-start gap-x-5 gap-y-7 [@container_library-shelf_(min-width:60rem)]:grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))]'
            : undefined
        }
      >
        {books.map(book => (
          <Book key={book.id} book={book} {...actions} />
        ))}
      </ul>
    </div>
  );
}

function SeriesBookLists({
  onToggle,
  collapsed,
  ...list
}: LibraryBookListProps & {
  collapsed: Record<string, boolean>;
  onToggle: (key: string) => void;
}): ReactElement {
  const blocks: ReactNode[] = [];
  let standalone: BookMetadata[] = [];
  function flushStandalone(): void {
    if (!standalone.length) return;
    blocks.push(
      <LibraryBookList
        key={`books:${standalone[0].id}`}
        {...list}
        books={standalone}
        label="独立书籍"
      />,
    );
    standalone = [];
  }
  for (const entry of groupBooksBySeries(list.books)) {
    if (entry.kind === 'book') {
      standalone.push(entry.book);
    } else {
      flushStandalone();
      const { group } = entry;
      blocks.push(
        <LibrarySeriesSection
          key={`series:${group.key}`}
          group={group}
          collapsed={Boolean(collapsed[group.key])}
          onToggle={() => onToggle(group.key)}
        >
          <LibraryBookList {...list} books={group.books} label={`${group.name} 丛书`} />
        </LibrarySeriesSection>,
      );
    }
  }
  flushStandalone();
  return <div className="space-y-5">{blocks}</div>;
}

export function LibraryShelf({ books, onOpen, ...headerActions }: LibraryShelfProps): ReactElement {
  const reader = useReaderActions();
  const library = useLibraryView(books);
  const [view, setView] = useState<LibraryLayout>('grid');
  const [groupBySeries, setGroupBySeries] = useState(false);
  const [collapsedSeries, setCollapsedSeries] = useState<Record<string, boolean>>({});
  const [continueCollapsed, setContinueCollapsed] = useState(false);
  const [pendingRemoval, setPendingRemoval] = useState<BookMetadata>();
  const counts = countReadingStatuses(library.booksWithProgress);
  const [primary, ...queue] = hasLibraryFilters(library.filter)
    ? []
    : selectContinueReading(library.booksWithProgress);
  const list: LibraryBookListProps = {
    books: library.visibleBooks,
    label: '书架书籍',
    view,
    onOpen,
    onEdit: library.setEditingId,
    onRemove: setPendingRemoval,
    onUpdate: reader.handleUpdateBookMetadata,
  };

  async function removeBook(book: BookMetadata): Promise<void> {
    setPendingRemoval(undefined);
    try {
      if (!(await reader.handleDeleteBook(book.id))) return;
      showToast('已从书架移出');
      requestAnimationFrame(() => {
        if (document.activeElement === document.body) {
          document.querySelector<HTMLElement>('[data-library-home-focus]')?.focus();
        }
      });
    } catch (error) {
      console.error('Failed to remove book from shelf:', error);
      showToast('移出书架失败，请重试');
    }
  }

  return (
    <section
      aria-label="书架"
      className="mx-auto max-w-[90rem] space-y-6 px-4 pb-10 pt-6 [container:library-shelf/inline-size] sm:px-8 sm:pt-8 lg:px-10"
    >
      <LibraryHeader counts={counts} {...headerActions} />
      {primary ? (
        <ContinueReadingSection
          primary={primary}
          queue={queue}
          collapsed={continueCollapsed}
          onToggle={() => setContinueCollapsed(value => !value)}
          onOpen={onOpen}
        />
      ) : null}
      <LibraryToolbar
        library={library}
        counts={counts}
        view={view}
        onView={setView}
        groupBySeries={groupBySeries}
        onToggleGrouping={() => setGroupBySeries(value => !value)}
      />
      {library.visibleBooks.length ? (
        groupBySeries ? (
          <SeriesBookLists
            {...list}
            collapsed={collapsedSeries}
            onToggle={key =>
              setCollapsedSeries(previous => ({ ...previous, [key]: !previous[key] }))
            }
          />
        ) : (
          <LibraryBookList {...list} />
        )
      ) : (
        <p
          role="status"
          className="rounded-m3e-lg border border-m3e-outline-variant bg-m3e-container-low px-4 py-8 text-center text-sm text-m3e-on-surface-variant"
        >
          没有符合筛选条件的书籍
        </p>
      )}
      {library.editingBook ? (
        <BookMetadataModal
          key={library.editingBook.id}
          book={library.editingBook}
          onSave={reader.handleUpdateBookMetadata}
          onClose={() => library.setEditingId(undefined)}
        />
      ) : null}
      <DeleteConfirmDialog
        open={Boolean(pendingRemoval)}
        title="从书架移出"
        message={`从书架移出《${pendingRemoval?.title ?? ''}》？该书的高亮、书签与阅读进度会一并删除，且无法撤销。`}
        confirmLabel="移出书架"
        onConfirm={() => {
          if (pendingRemoval) void removeBook(pendingRemoval);
        }}
        onCancel={() => setPendingRemoval(undefined)}
      />
    </section>
  );
}
