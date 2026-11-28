import React, { useState, useRef } from 'react';
import { UploadCloud, LayoutGrid, List, Layers, ChevronDown, ChevronRight } from 'lucide-react';
import { cn, m3eButton } from '@/components/ui/m3e';
import { BookMetadata } from '../types/reader';

import { useReaderActions, useReaderSelector } from '@/hooks/useReader';
import { useLibraryView } from '@/hooks/useLibraryView';
import { BookCover } from '@/components/BookCover';
import { BookMetadataModal } from '@/components/BookMetadataModal';
import { LibraryBookActions } from '@/components/LibraryBookActions';
import { LibraryFilters } from '@/components/LibraryFilters';
import {
  formatSeriesProgressLabel,
  formatSeriesVolumeBadge,
  groupBooksBySeries,
  type ShelfEntry,
} from '@/utils/seriesGrouping';
import { showToast } from '../utils/toastBus';

interface DropZoneProps {
  onFileLoaded?: (file: File) => void;
  onOpenFilePicker?: () => Promise<void> | void;
  onOpenSampleMd?: () => void;
  onOpenSampleEpub?: () => void;
  recentBooks?: BookMetadata[];
  onSelectBook?: (id: string) => void;
}

const EMPTY_SHELF: BookMetadata[] = [];

export const DropZone: React.FC<DropZoneProps> = props => {
  const reader = useReaderActions();
  const books = useReaderSelector(state => state.books);
  const onOpenFilePicker = props.onOpenFilePicker || reader.handleOpenFilePicker;
  const onOpenSampleMd = props.onOpenSampleMd || reader.handleOpenSampleMd;
  const onOpenSampleEpub = props.onOpenSampleEpub || reader.handleOpenSampleEpub;
  const shelf = props.recentBooks ?? books ?? EMPTY_SHELF;
  const library = useLibraryView(shelf);
  const onSelectBook = props.onSelectBook || reader.handleSelectBook;

  const [isDragOver, setIsDragOver] = useState(false);
  const [view, setView] = useState<'grid' | 'list'>('grid');
  const [groupBySeries, setGroupBySeries] = useState(false);
  const [collapsedSeries, setCollapsedSeries] = useState<Record<string, boolean>>({});
  const fileInputRef = useRef<HTMLInputElement>(null);

  const listLayoutClass =
    view === 'grid'
      ? 'grid grid-cols-[repeat(auto-fill,minmax(min(100%,10.5rem),1fr))] items-stretch gap-3.5'
      : 'space-y-2';

  const toggleSeriesCollapsed = (key: string) => {
    setCollapsedSeries(prev => ({ ...prev, [key]: !prev[key] }));
  };

  const renderBookCard = (book: BookMetadata) => {
    const progressPercent = Math.min(100, Math.max(0, book.readingProgress));
    const seriesBadge = formatSeriesVolumeBadge(book);
    return (
      <li
        key={book.id}
        className={
          view === 'grid'
            ? 'group flex min-w-0 flex-col rounded-m3e-lg border border-m3e-outline-variant/55 bg-m3e-container-low p-3 text-m3e-on-surface transition-[background-color,border-color,box-shadow] duration-m3e-effects hover:bg-m3e-container-default hover:border-m3e-outline-variant hover:shadow-m3e-1'
            : 'flex min-w-0 items-center gap-2 rounded-m3e-lg border border-m3e-outline-variant/55 bg-m3e-container-low px-3 py-2 text-m3e-on-surface transition-colors duration-m3e-effects hover:bg-m3e-container-default hover:border-m3e-outline-variant'
        }
      >
        <button
          type="button"
          aria-label={`打开《${book.title}》`}
          onClick={() => {
            Promise.resolve(onSelectBook(book.id)).catch(err => {
              console.error('Failed to open book from shelf:', err);
              showToast('打开书籍失败，请重试');
            });
          }}
          className={
            view === 'grid'
              ? 'block w-full min-w-0 flex-1 cursor-pointer text-left'
              : 'flex min-w-0 flex-1 cursor-pointer items-center gap-3 py-1 text-left'
          }
        >
          <span
            className={
              view === 'grid'
                ? 'block overflow-hidden rounded-m3e-md'
                : 'block w-10 shrink-0 overflow-hidden rounded-m3e-sm'
            }
          >
            <BookCover book={book} />
          </span>
          <span className={view === 'grid' ? 'mt-2.5 block min-w-0' : 'block min-w-0 flex-1'}>
            <span
              title={book.title}
              className="block truncate text-sm font-bold tracking-tight text-m3e-on-surface"
            >
              {book.title}
            </span>
            {book.author ? (
              <span className="mt-0.5 block truncate text-xs text-m3e-on-surface-variant">
                {book.author}
              </span>
            ) : null}
            <span className="mt-1.5 flex items-center gap-1.5 font-mono text-[10px] text-m3e-on-surface-variant">
              <span className="rounded-full bg-m3e-container-highest px-2 py-0.5 font-bold uppercase text-m3e-on-surface-variant">
                {book.format}
              </span>
              <span className="tabular-nums">{progressPercent}%</span>
              {seriesBadge ? (
                <span className="min-w-0 truncate rounded-full bg-m3e-secondary-container/75 px-2 py-0.5 text-m3e-on-secondary-container">
                  {seriesBadge}
                </span>
              ) : null}
            </span>
            <span
              aria-hidden="true"
              className="mt-1.5 block h-1.5 w-full overflow-hidden rounded-full bg-m3e-container-highest"
            >
              <span
                className="block h-full rounded-full bg-m3e-primary transition-[width] duration-m3e-effects"
                style={{ width: `${progressPercent}%` }}
              />
            </span>
          </span>
        </button>
        <div
          className={
            view === 'grid'
              ? 'mt-2 flex items-center justify-between gap-1 border-t border-m3e-outline-variant/40 pt-1.5'
              : 'flex shrink-0 items-center gap-1'
          }
        >
          <span
            className="hidden min-w-0 truncate text-[10px] text-m3e-on-surface-variant sm:block"
            title={book.tags?.join(' · ')}
          >
            {book.tags?.join(' · ')}
          </span>
          <span className="ml-auto flex shrink-0">
            <LibraryBookActions
              book={book}
              onEdit={library.setEditingId}
              onUpdate={reader.handleUpdateBookMetadata}
            />
          </span>
        </div>
      </li>
    );
  };

  const renderGroupedShelf = (entries: readonly ShelfEntry[]) => {
    const blocks: React.ReactNode[] = [];
    let standaloneBatch: BookMetadata[] = [];

    const flushStandalone = (keyPrefix: number) => {
      if (standaloneBatch.length === 0) return;
      blocks.push(
        <ul
          key={`standalone-${keyPrefix}`}
          role="list"
          aria-label="独立书籍"
          className={listLayoutClass}
        >
          {standaloneBatch.map(renderBookCard)}
        </ul>,
      );
      standaloneBatch = [];
    };

    entries.forEach((entry, index) => {
      if (entry.kind === 'book') {
        standaloneBatch.push(entry.book);
        return;
      }
      flushStandalone(index);
      const { group } = entry;
      const collapsed = Boolean(collapsedSeries[group.key]);
      blocks.push(
        <section
          key={`series:${group.key}`}
          data-series-group={group.key}
          className="space-y-3 rounded-m3e-xl border border-m3e-outline-variant/55 bg-m3e-container-low/45 p-3.5"
        >
          <button
            type="button"
            aria-expanded={!collapsed}
            onClick={() => toggleSeriesCollapsed(group.key)}
            className="flex w-full flex-wrap items-center justify-between gap-2 text-left cursor-pointer rounded-m3e-md px-1 py-0.5 hover:bg-m3e-state-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-m3e-primary"
          >
            <span className="flex min-w-0 items-center gap-2">
              {collapsed ? (
                <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-m3e-primary" />
              ) : (
                <ChevronDown aria-hidden="true" className="size-4 shrink-0 text-m3e-primary" />
              )}
              <span className="truncate text-sm font-bold text-m3e-on-surface">{group.name}</span>
            </span>
            <span className="rounded-full bg-m3e-secondary-container px-2.5 py-0.5 font-mono text-[11px] font-semibold text-m3e-on-secondary-container">
              {formatSeriesProgressLabel(group)}
            </span>
          </button>
          {!collapsed ? (
            <ul role="list" aria-label={`${group.name} 丛书`} className={listLayoutClass}>
              {group.books.map(renderBookCard)}
            </ul>
          ) : null}
        </section>,
      );
    });

    flushStandalone(entries.length);
    return <div className="space-y-4">{blocks}</div>;
  };

  const loadFile = (file: File, source: 'drop' | 'input') =>
    props.onFileLoaded ? props.onFileLoaded(file) : reader.handleFileLoaded(file, { source });

  const handleOpenZone = () => {
    if (
      !props.onFileLoaded &&
      typeof window !== 'undefined' &&
      window.electronAPI?.openNativeFileDialog
    ) {
      Promise.resolve(onOpenFilePicker()).catch(err => {
        console.error('Failed to open file picker:', err);
        showToast('打开文件失败，请重试');
      });
      return;
    }
    fileInputRef.current?.click();
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragOver(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    if (e.currentTarget.contains(e.relatedTarget as Node)) {
      return;
    }
    setIsDragOver(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragOver(false);
    const files = Array.from(e.dataTransfer.files || []);
    if (files.length === 0) return;
    if (files.length > 1) {
      showToast('一次仅支持打开一个文件，已打开第一个');
    }
    Promise.resolve(loadFile(files[0], 'drop')).catch(err => {
      console.error('Failed to load dropped file:', err);
      showToast('文件读取失败，请重试');
    });
  };

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      Promise.resolve(loadFile(e.target.files[0], 'input')).catch(err => {
        console.error('Failed to load selected file:', err);
        showToast('文件读取失败，请重试');
      });
    }
    e.target.value = '';
  };

  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-4 py-6 font-sans text-m3e-on-surface sm:px-8 lg:px-10">
      <div className="mx-auto w-full max-w-[90rem] space-y-7">
        <div className="border-b border-m3e-outline-variant/60 pb-4 flex flex-wrap items-end justify-between gap-2">
          <div>
            <h1 className="text-3xl font-black uppercase tracking-tighter text-m3e-on-surface sm:text-4xl">
              LUMI<span className="text-m3e-primary">/</span>READ
            </h1>
            <p className="mt-1 text-xs text-m3e-on-surface-variant">
              专注离线阅读 · Markdown · EPUB · TXT · HTML
            </p>
          </div>
        </div>

        <div className="grid items-stretch gap-3 lg:grid-cols-[minmax(0,2fr)_minmax(15rem,1fr)]">
          <div
            role="button"
            tabIndex={0}
            aria-label="打开文件"
            data-drag-active={isDragOver ? 'true' : undefined}
            data-m3e-motion="spatial"
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onDrop={handleDrop}
            onClick={handleOpenZone}
            onKeyDown={e => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                handleOpenZone();
              }
            }}
            className={cn(
              'group flex cursor-pointer items-center gap-4 rounded-m3e-xl border-2 border-dashed px-5 py-5 transition-[transform,background-color,border-color,box-shadow] duration-m3e-spatial-fast ease-m3e-spatial-fast focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-m3e-primary',
              isDragOver
                ? 'scale-[0.985] bg-m3e-primary-container border-m3e-primary text-m3e-on-primary-container shadow-m3e-2'
                : 'bg-m3e-container-low border-m3e-outline-variant text-m3e-on-surface shadow-m3e-1 hover:bg-m3e-container-default hover:border-m3e-outline',
            )}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept=".md,.markdown,.epub,.txt,.html,.htm,.mhtml"
              onChange={handleFileInputChange}
              className="hidden"
            />

            <div className="theme-invert-on-group flex size-12 shrink-0 items-center justify-center rounded-m3e-lg border border-m3e-outline-variant/80 bg-m3e-container-high text-m3e-on-surface transition-colors duration-m3e-effects">
              <UploadCloud aria-hidden="true" className="size-5" />
            </div>

            <div className="min-w-0 flex-1">
              <h3 className="text-sm font-bold tracking-tight sm:text-base">
                拖拽文件至此处，或{' '}
                <span className="underline decoration-m3e-primary/70 underline-offset-4">
                  点击选取文件
                </span>
              </h3>
              <p
                className={cn(
                  'mt-1 font-mono text-[11px]',
                  isDragOver ? 'text-m3e-on-primary-container' : 'text-m3e-on-surface-variant',
                )}
              >
                支持 Markdown · EPUB · TXT · HTML · MHTML
              </p>
            </div>

            <span
              aria-hidden="true"
              className={m3eButton({
                variant: 'filled',
                size: 'md',
                className:
                  'hidden sm:inline-flex shrink-0 pointer-events-none px-5 py-2.5 text-xs font-semibold',
              })}
            >
              选取文件
            </span>
          </div>

          <div className="rounded-m3e-xl border border-m3e-outline-variant/60 bg-m3e-container-low p-4 flex flex-col justify-between gap-3">
            <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-m3e-on-surface-variant">
              快速体验示例文档
            </span>
            <div className="grid grid-cols-2 gap-2.5 font-mono text-xs">
              <button
                type="button"
                onClick={() => {
                  Promise.resolve(onOpenSampleMd()).catch(err => {
                    console.error('Failed to open sample markdown:', err);
                    showToast('打开 MD 示例失败，请重试');
                  });
                }}
                className={m3eButton({
                  variant: 'tonal',
                  size: 'md',
                  className:
                    'flex-1 justify-start text-left py-2.5 px-4 flex-col items-start gap-0.5 rounded-full active:rounded-m3e-md',
                })}
              >
                <span className="font-bold">MD 示例</span>
                <span className="text-[10px] font-normal">Markdown Guide</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  Promise.resolve(onOpenSampleEpub()).catch(err => {
                    console.error('Failed to open sample EPUB:', err);
                    showToast('打开 EPUB 示例失败，请重试');
                  });
                }}
                className={m3eButton({
                  variant: 'tonal',
                  size: 'md',
                  className:
                    'flex-1 justify-start text-left py-2.5 px-4 flex-col items-start gap-0.5 rounded-full active:rounded-m3e-md',
                })}
              >
                <span className="font-bold">EPUB 示例</span>
                <span className="text-[10px] font-normal">孙子兵法</span>
              </button>
            </div>
          </div>
        </div>

        <section aria-label="书架" className="space-y-4">
          <div className="flex items-center justify-between gap-3 border-b border-m3e-outline-variant/55 pb-3">
            <div className="flex min-w-0 items-center gap-3">
              <h2 className="text-2xl font-extrabold tracking-tight text-m3e-on-surface">书架</h2>
              <span className="rounded-full bg-m3e-container-high px-2.5 py-0.5 font-mono text-xs font-medium text-m3e-on-surface-variant">
                {library.visibleBooks.length} 本书
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                aria-label="按丛书分组"
                title="按丛书折叠 / 分组"
                aria-pressed={groupBySeries}
                onClick={() => setGroupBySeries(prev => !prev)}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer',
                  groupBySeries
                    ? 'border-transparent bg-m3e-primary-container text-m3e-on-primary-container font-semibold shadow-m3e-1'
                    : 'border-m3e-outline-variant/70 bg-m3e-container-low text-m3e-on-surface-variant hover:text-m3e-on-surface hover:bg-m3e-state-hover',
                )}
              >
                <Layers aria-hidden="true" className="size-3.5" />
                <span className="hidden sm:inline">按丛书分组</span>
              </button>
              <div
                role="group"
                aria-label="书架视图"
                className="inline-flex items-center gap-0.5 rounded-full border border-m3e-outline-variant/70 bg-m3e-container-low p-0.5"
              >
                <button
                  type="button"
                  aria-label="封面网格视图"
                  title="封面网格视图"
                  aria-pressed={view === 'grid'}
                  onClick={() => setView('grid')}
                  className={cn(
                    'inline-flex items-center justify-center rounded-full p-1.5 transition-[background-color,color,box-shadow] duration-m3e-effects cursor-pointer',
                    view === 'grid'
                      ? 'bg-m3e-secondary-container text-m3e-on-secondary-container shadow-m3e-1'
                      : 'text-m3e-on-surface-variant hover:text-m3e-on-surface hover:bg-m3e-state-hover',
                  )}
                >
                  <LayoutGrid aria-hidden="true" className="size-4" />
                </button>
                <button
                  type="button"
                  aria-label="列表视图"
                  title="列表视图"
                  aria-pressed={view === 'list'}
                  onClick={() => setView('list')}
                  className={cn(
                    'inline-flex items-center justify-center rounded-full p-1.5 transition-[background-color,color,box-shadow] duration-m3e-effects cursor-pointer',
                    view === 'list'
                      ? 'bg-m3e-secondary-container text-m3e-on-secondary-container shadow-m3e-1'
                      : 'text-m3e-on-surface-variant hover:text-m3e-on-surface hover:bg-m3e-state-hover',
                  )}
                >
                  <List aria-hidden="true" className="size-4" />
                </button>
              </div>
            </div>
          </div>
          {shelf.length ? (
            <LibraryFilters
              value={library.filter}
              onChange={library.setFilter}
              availableTags={library.availableTags}
            />
          ) : null}
          {library.visibleBooks.length ? (
            groupBySeries ? (
              renderGroupedShelf(groupBooksBySeries(library.visibleBooks))
            ) : (
              <ul role="list" aria-label="书架书籍" className={listLayoutClass}>
                {library.visibleBooks.map(renderBookCard)}
              </ul>
            )
          ) : (
            <p className="rounded-m3e-xl border border-dashed border-m3e-outline-variant bg-m3e-container-low/60 p-10 text-center text-sm text-m3e-on-surface-variant">
              {shelf.length ? '没有符合条件的书籍' : '书架空空如也，拖入文件即可阅读'}
            </p>
          )}
        </section>
      </div>
      {library.editingBook ? (
        <BookMetadataModal
          key={library.editingBook.id}
          book={library.editingBook}
          onSave={reader.handleUpdateBookMetadata}
          onClose={() => library.setEditingId(undefined)}
        />
      ) : null}
    </div>
  );
};
