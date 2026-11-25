import React, { useState, useRef } from 'react';
import { UploadCloud, ArrowRight } from 'lucide-react';
import { BookMetadata } from '../types/reader';

import { useReaderActions, useReaderSelector } from '@/hooks/useReader';
import { useProgressSelector } from '@/hooks/useProgress';
import { mergePersistedProgress } from '@/state/progressStore';
import { showToast } from '../utils/toastBus';

interface DropZoneProps {
  onFileLoaded?: (file: File) => void;
  onOpenFilePicker?: () => Promise<void> | void;
  onOpenSampleMd?: () => void;
  onOpenSampleEpub?: () => void;
  recentBooks?: BookMetadata[];
  onSelectBook?: (id: string) => void;
}

export const DropZone: React.FC<DropZoneProps> = props => {
  const reader = useReaderActions();
  const books = useReaderSelector(state => state.books);
  const persisted = useProgressSelector(state => state.persistedByBookId);
  const onOpenFilePicker = props.onOpenFilePicker || reader.handleOpenFilePicker;
  const onOpenSampleMd = props.onOpenSampleMd || reader.handleOpenSampleMd;
  const onOpenSampleEpub = props.onOpenSampleEpub || reader.handleOpenSampleEpub;
  const recentBooks =
    props.recentBooks || books?.map(book => mergePersistedProgress(book, persisted[book.id]));
  const onSelectBook = props.onSelectBook || reader.handleSelectBook;

  const [isDragOver, setIsDragOver] = useState(false);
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
    <div className="flex-1 overflow-y-auto px-4 sm:px-8 py-12 md:py-20 flex flex-col items-center justify-center select-none font-sans">
      <div className="w-full max-w-2xl space-y-8">
        {/* Minimalist Title */}
        <div className="text-center space-y-1">
          <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tighter uppercase">
            LUMI<span className="text-swiss-red">/</span>READ
          </h1>
          <p className="text-xs font-mono opacity-50 uppercase tracking-widest">
            MARKDOWN & EPUB READER
          </p>
        </div>

        {/* Drop Box Zone */}
        <div
          role="button"
          tabIndex={0}
          aria-label="打开 Markdown 或 EPUB 文件"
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
          className={`p-10 sm:p-14 border-2 transition-all duration-150 cursor-pointer flex flex-col items-center justify-center text-center group ${
            isDragOver
              ? 'border-swiss-red bg-current/5 scale-[1.005]'
              : 'border-current/25 hover:border-current bg-current/2'
          }`}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept=".md,.markdown,.epub,.txt"
            onChange={handleFileInputChange}
            className="hidden"
          />

          <div className="w-10 h-10 border border-current flex items-center justify-center mb-3 theme-invert-on-group transition-colors">
            <UploadCloud className="w-5 h-5" />
          </div>

          <h3 className="text-sm font-bold uppercase tracking-tight mb-1">
            拖拽文件至此处，或 <span className="underline underline-offset-4">点击选取文件</span>
          </h3>
          <p className="text-[11px] font-mono opacity-40">支持 .md · .epub · .txt 格式</p>
        </div>

        {/* Quick Sample Launchers */}
        <div className="flex gap-3 font-mono text-xs">
          <button
            onClick={() => {
              Promise.resolve(onOpenSampleMd()).catch(err => {
                console.error('Failed to open sample markdown:', err);
                showToast('打开 MD 示例失败，请重试');
              });
            }}
            className="flex-1 py-2.5 px-3 border border-current/20 hover:border-current hover:bg-current/5 transition-all text-center cursor-pointer flex items-center justify-center gap-1.5"
          >
            <span className="font-bold">MD 示例</span>
            <span className="opacity-40 text-[10px]">Markdown Guide</span>
          </button>
          <button
            onClick={() => {
              Promise.resolve(onOpenSampleEpub()).catch(err => {
                console.error('Failed to open sample EPUB:', err);
                showToast('打开 EPUB 示例失败，请重试');
              });
            }}
            className="flex-1 py-2.5 px-3 border border-current/20 hover:border-current hover:bg-current/5 transition-all text-center cursor-pointer flex items-center justify-center gap-1.5"
          >
            <span className="font-bold">EPUB 示例</span>
            <span className="opacity-40 text-[10px]">孙子兵法</span>
          </button>
        </div>

        {/* Recent Books */}
        {recentBooks.length > 0 && (
          <div className="space-y-2 pt-2 border-t border-current/15">
            <div className="font-mono text-[10px] uppercase tracking-wider opacity-50">
              最近阅读
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {recentBooks.slice(0, 4).map(b => (
                <div
                  key={b.id}
                  className="border border-current/15 hover:border-current transition-all flex items-center justify-between gap-2 text-xs"
                >
                  {/* B-35: the recent-book row action is a native button, not a clickable div. */}
                  <button
                    type="button"
                    onClick={() => {
                      Promise.resolve(onSelectBook(b.id)).catch(err => {
                        console.error('Failed to select recent book:', err);
                        showToast('打开书籍失败，请重试');
                      });
                    }}
                    className="min-w-0 flex-1 text-left p-2.5 cursor-pointer"
                  >
                    <span className="block font-bold truncate tracking-tight mb-0.5">
                      {b.title}
                    </span>
                    <span className="flex items-center gap-2 font-mono text-[10px] opacity-50">
                      <span className="uppercase font-semibold">[{b.format}]</span>
                      <span>{b.readingProgress || 0}%</span>
                    </span>
                  </button>
                  <ArrowRight className="w-3.5 h-3.5 opacity-40 shrink-0 mr-2.5" />
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
