import React, { useState, useRef } from 'react';
import { UploadCloud, LayoutGrid, List } from 'lucide-react';
import { BookMetadata } from '../types/reader';

import { useReaderActions, useReaderSelector } from '@/hooks/useReader';
import { useLibraryView } from '@/hooks/useLibraryView';
import { BookCover } from '@/components/BookCover';
import { BookMetadataModal } from '@/components/BookMetadataModal';
import { LibraryBookActions } from '@/components/LibraryBookActions';
import { LibraryFilters } from '@/components/LibraryFilters';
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
  const fileInputRef = useRef<HTMLInputElement>(null);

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
    <div className="min-h-0 flex-1 overflow-y-auto px-4 py-6 font-sans sm:px-8 lg:px-10">
      <div className="mx-auto w-full max-w-[90rem] space-y-7">
        <div className="border-b-2 border-current pb-3">
          <h1 className="text-2xl font-black uppercase tracking-tighter sm:text-3xl">
            LUMI<span className="text-swiss-red">/</span>READ
          </h1>
        </div>

        <div className="grid items-stretch gap-2 lg:grid-cols-[minmax(0,2fr)_minmax(14rem,1fr)]">
          <div
            role="button"
            tabIndex={0}
            aria-label="打开文件"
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
            className={`group flex cursor-pointer items-center gap-3 border-2 border-dashed px-3 py-3 transition-colors sm:px-4 ${
              isDragOver
                ? 'border-swiss-red bg-current/5'
                : 'border-current/25 hover:border-current bg-current/2'
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept=".md,.markdown,.epub,.txt,.html,.htm,.mhtml"
              onChange={handleFileInputChange}
              className="hidden"
            />

            <div className="theme-invert-on-group flex size-9 shrink-0 items-center justify-center border border-current/50">
              <UploadCloud aria-hidden="true" className="size-4" />
            </div>

            <div className="min-w-0">
              <h3 className="text-xs font-bold tracking-tight sm:text-sm">
                拖拽文件至此处，或{' '}
                <span className="underline underline-offset-4">点击选取文件</span>
              </h3>
              <p className="font-mono text-[11px] opacity-70">
                支持 Markdown · EPUB · TXT · HTML · MHTML
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2 font-mono text-xs">
            <button
              type="button"
              onClick={() => {
                Promise.resolve(onOpenSampleMd()).catch(err => {
                  console.error('Failed to open sample markdown:', err);
                  showToast('打开 MD 示例失败，请重试');
                });
              }}
              className="flex min-w-0 cursor-pointer flex-col items-start justify-center border border-current/25 px-3 py-2 text-left transition-colors hover:border-current hover:bg-current/5"
            >
              <span className="font-bold">MD 示例</span>
              <span className="text-[10px] opacity-70">Markdown Guide</span>
            </button>
            <button
              type="button"
              onClick={() => {
                Promise.resolve(onOpenSampleEpub()).catch(err => {
                  console.error('Failed to open sample EPUB:', err);
                  showToast('打开 EPUB 示例失败，请重试');
                });
              }}
              className="flex min-w-0 cursor-pointer flex-col items-start justify-center border border-current/25 px-3 py-2 text-left transition-colors hover:border-current hover:bg-current/5"
            >
              <span className="font-bold">EPUB 示例</span>
              <span className="text-[10px] opacity-70">孙子兵法</span>
            </button>
          </div>
        </div>

        <section aria-label="书架" className="space-y-4">
          <div className="flex items-center justify-between gap-3 border-b border-current/20 pb-2">
            <div className="flex min-w-0 items-baseline gap-3">
              <h2 className="text-2xl font-extrabold tracking-tight">书架</h2>
              <span className="font-mono text-xs opacity-70">
                {library.visibleBooks.length} 本书
              </span>
            </div>
            <div role="group" aria-label="书架视图" className="flex border border-current/25">
              <button
                type="button"
                aria-label="封面网格视图"
                title="封面网格视图"
                aria-pressed={view === 'grid'}
                onClick={() => setView('grid')}
                className={`p-1.5 ${view === 'grid' ? 'theme-invert' : 'hover:bg-current/10'}`}
              >
                <LayoutGrid aria-hidden="true" className="size-4" />
              </button>
              <button
                type="button"
                aria-label="列表视图"
                title="列表视图"
                aria-pressed={view === 'list'}
                onClick={() => setView('list')}
                className={`border-l border-current/25 p-1.5 ${view === 'list' ? 'theme-invert' : 'hover:bg-current/10'}`}
              >
                <List aria-hidden="true" className="size-4" />
              </button>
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
            <ul
              role="list"
              aria-label="书架书籍"
              className={
                view === 'grid'
                  ? 'grid grid-cols-[repeat(auto-fill,minmax(min(100%,9rem),1fr))] items-start gap-x-4 gap-y-5'
                  : 'space-y-1'
              }
            >
              {library.visibleBooks.map(book => (
                <li
                  key={book.id}
                  className={
                    view === 'grid'
                      ? 'min-w-0 border-b border-current/20'
                      : 'flex min-w-0 items-center gap-1 border-b border-current/20'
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
                        ? 'block w-full min-w-0 cursor-pointer text-left hover:opacity-85'
                        : 'flex min-w-0 flex-1 cursor-pointer items-center gap-3 py-1.5 text-left hover:bg-current/5'
                    }
                  >
                    <span className={view === 'grid' ? 'block' : 'block w-9 shrink-0'}>
                      <BookCover book={book} />
                    </span>
                    <span className={view === 'grid' ? 'mt-2 block min-w-0' : 'block min-w-0'}>
                      <span
                        title={book.title}
                        className="block truncate text-sm font-bold tracking-tight"
                      >
                        {book.title}
                      </span>
                      {book.author ? (
                        <span className="block truncate text-xs opacity-70">{book.author}</span>
                      ) : null}
                      <span className="block truncate font-mono text-[10px] opacity-70">
                        <span className="uppercase">[{book.format}]</span> · {book.readingProgress}%
                      </span>
                    </span>
                  </button>
                  <div
                    className={
                      view === 'grid'
                        ? 'flex items-center justify-between gap-1 py-1'
                        : 'flex shrink-0 items-center gap-1'
                    }
                  >
                    <span
                      className="hidden min-w-0 truncate text-[10px] opacity-70 sm:block"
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
              ))}
            </ul>
          ) : (
            <p className="border border-dashed border-current/25 p-8 text-center text-sm opacity-75">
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
