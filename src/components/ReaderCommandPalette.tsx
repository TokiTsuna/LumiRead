import type { ReactNode } from 'react';
import { CommandPaletteModal } from '@/components/CommandPaletteModal';
import { useReaderActions, useReaderSelector } from '@/hooks/useReader';
import { useUIActions } from '@/hooks/useUI';
import type { CommandEntry } from '@/services/commandRegistry';
import { shallowEqual } from '@/state/createStore';
import { THEME_CONFIGS, type TocItem } from '@/types/reader';
import { pdfExportLabel, printDocument } from '@/utils/printDocument';

interface ReaderCommandPaletteProps {
  onClose: () => void;
  onExportNotes: () => void;
  onStartRsvp: () => void;
}

export function ReaderCommandPalette({
  onClose,
  onExportNotes,
  onStartRsvp,
}: ReaderCommandPaletteProps): ReactNode {
  const { books, toc, currentBook } = useReaderSelector(
    state => ({ books: state.books, toc: state.toc, currentBook: state.currentBook }),
    shallowEqual,
  );
  const { handleOpenFilePicker, handleSelectBook, selectTocItem } = useReaderActions();
  const {
    cycleTheme,
    updateSettings,
    toggleZenMode,
    toggleSkimMode,
    setIsSidebarOpen,
    getViewport,
  } = useUIActions();
  const entries: CommandEntry[] = [];
  function command(
    id: string,
    label: string,
    run: CommandEntry['run'],
    ...keywords: string[]
  ): void {
    entries.push({ id, kind: 'command', label, run, keywords });
  }

  command('open', '打开本地文档', handleOpenFilePicker, '打开文件', 'open file');
  command('theme', '切换主题', cycleTheme, 'cycle theme');
  for (const theme of THEME_CONFIGS) {
    command(
      `theme-${theme.id}`,
      `切换主题：${theme.name}`,
      () => updateSettings({ theme: theme.id }),
      `theme ${theme.id}`,
    );
  }
  command(
    'scroll',
    '切换阅读模式：连续滚动',
    () => updateSettings({ readingMode: 'scroll' }),
    'reading mode scroll',
  );
  command(
    'paginated',
    '切换阅读模式：双栏分页',
    () => updateSettings({ readingMode: 'paginated' }),
    'reading mode paginated',
  );
  command('zen', '切换禅模式', toggleZenMode, 'zen mode');
  command('skim', '切换骨架速览模式', toggleSkimMode, 'skim mode', '仅看标题与代码');
  command(
    'sidebar',
    '展开 / 收起侧边栏',
    () => setIsSidebarOpen(open => !open),
    '切换侧栏',
    'toggle sidebar',
  );
  command('export-notes', '导出笔记', onExportNotes, '高亮与批注', 'export notes');
  if (currentBook) {
    command('rsvp', 'ORP 焦点速读', onStartRsvp, 'RSVP', 'speed reading');
    command(
      'print',
      currentBook.format === 'epub' ? '打印当前章节' : '打印文档',
      () => printDocument(getViewport),
      'print',
    );
    if (window.electronAPI?.exportPdf) {
      command(
        'export-pdf',
        pdfExportLabel(currentBook.format),
        () => printDocument(getViewport, currentBook.title),
        'export pdf',
      );
    }
  }

  function addOutline(items: readonly TocItem[]): void {
    for (const item of items) {
      entries.push({
        id: `outline-${item.id}`,
        kind: 'outline',
        label: item.title,
        run: () => selectTocItem(item),
      });
      if (item.children?.length) addOutline(item.children);
    }
  }
  addOutline(toc);
  for (const book of books) {
    entries.push({
      id: `book-${book.id}`,
      kind: 'book',
      label: book.title,
      keywords: [book.author ?? '', book.format],
      run: () => handleSelectBook(book.id),
    });
  }
  return <CommandPaletteModal entries={entries} onClose={onClose} />;
}
