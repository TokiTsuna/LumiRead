import { useRef, type ReactElement } from 'react';
import { LibraryEmptyState } from '@/components/library/LibraryEmptyState';
import { LibraryShelf } from '@/components/library/LibraryShelf';
import { useReaderActions, useReaderSelector } from '@/hooks/useReader';
import { useOptionalUIActions } from '@/hooks/useUI';
import type { BookMetadata } from '@/types/reader';
import { showToast } from '@/utils/toastBus';

export interface DropZoneProps {
  onFileLoaded?: (file: File) => void;
  onOpenFilePicker?: () => Promise<void> | void;
  onOpenSampleMd?: () => void;
  onOpenSampleEpub?: () => void;
  recentBooks?: BookMetadata[];
  onSelectBook?: (id: string) => void;
}

const EMPTY_SHELF: readonly BookMetadata[] = [];

function runLibraryAction(action: () => void | Promise<void>, errorMessage: string): void {
  void Promise.resolve()
    .then(action)
    .catch(error => {
      console.error(errorMessage, error);
      showToast(errorMessage);
    });
}

export function DropZone(props: DropZoneProps): ReactElement {
  const reader = useReaderActions();
  const books = useReaderSelector(state => state.books);
  const ui = useOptionalUIActions();
  const shelf = props.recentBooks ?? books ?? EMPTY_SHELF;
  const fileInputRef = useRef<HTMLInputElement>(null);
  const sampleActions = {
    onOpenSampleMd: () =>
      runLibraryAction(
        props.onOpenSampleMd ?? reader.handleOpenSampleMd,
        '打开 MD 示例失败，请重试',
      ),
    onOpenSampleEpub: () =>
      runLibraryAction(
        props.onOpenSampleEpub ?? reader.handleOpenSampleEpub,
        '打开 EPUB 示例失败，请重试',
      ),
  };
  const onSelectBook = props.onSelectBook ?? reader.handleSelectBook;

  function loadFile(file: File, source: 'input' | 'drop'): void {
    runLibraryAction(
      () =>
        props.onFileLoaded ? props.onFileLoaded(file) : reader.handleFileLoaded(file, { source }),
      '文件读取失败，请重试',
    );
  }

  function openFile(): void {
    if (
      !props.onFileLoaded &&
      typeof window !== 'undefined' &&
      window.electronAPI?.openNativeFileDialog
    ) {
      runLibraryAction(
        props.onOpenFilePicker ?? reader.handleOpenFilePicker,
        '打开文件失败，请重试',
      );
    } else {
      fileInputRef.current?.click();
    }
  }

  const openVault =
    ui && typeof window !== 'undefined' && window.electronAPI?.isElectron
      ? () => {
          ui.setSidebarTab('vault');
          ui.setIsSidebarOpen(true, true);
        }
      : undefined;

  return (
    <div className="min-h-0 flex-1 overflow-y-auto text-m3e-on-surface">
      <input
        ref={fileInputRef}
        type="file"
        accept=".md,.markdown,.epub,.txt,.html,.htm,.mhtml"
        onChange={event => {
          const file = event.currentTarget.files?.[0];
          if (file) loadFile(file, 'input');
          event.currentTarget.value = '';
        }}
        className="hidden"
      />
      {shelf.length === 0 ? (
        <LibraryEmptyState
          onOpenFile={openFile}
          onDropFile={file => loadFile(file, 'drop')}
          {...sampleActions}
        />
      ) : (
        <LibraryShelf
          books={shelf}
          onOpen={id => runLibraryAction(() => onSelectBook(id), '打开书籍失败，请重试')}
          onOpenFile={openFile}
          {...sampleActions}
          onOpenVault={openVault}
        />
      )}
    </div>
  );
}
