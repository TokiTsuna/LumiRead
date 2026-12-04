import type { ReactNode } from 'react';
import { CommandPaletteModal } from '@/components/CommandPaletteModal';
import { useOptionalAnnotationsActions } from '@/hooks/useAnnotations';
import { toggleAlwaysOnTop } from '@/hooks/useAlwaysOnTop';
import { useReaderActions, useReaderSelector } from '@/hooks/useReader';
import { useTtsActions, useTtsSelector } from '@/hooks/useTTS';
import { useUIActions, useUISelector } from '@/hooks/useUI';
import { useSidebarVisibility } from '@/hooks/useSidebarVisibility';
import type { CommandEntry } from '@/services/commandRegistry';
import { shallowEqual } from '@/state/createStore';
import { THEME_CONFIGS, type TocItem } from '@/types/reader';
import { pdfExportLabel, printDocument } from '@/utils/printDocument';
import { showToast } from '@/utils/toastBus';
import { usePluginSlot } from '@/plugins/registry';

interface ReaderCommandPaletteProps {
  onClose: () => void;
  onExportNotes: () => void;
  onStartRsvp: () => void;
  onOpenInsights: () => void;
  onOpenPluginPanel?: (id: string) => void;
}

export function ReaderCommandPalette({
  onClose,
  onExportNotes,
  onStartRsvp,
  onOpenInsights,
  onOpenPluginPanel,
}: ReaderCommandPaletteProps): ReactNode {
  const pluginCommands = usePluginSlot('commands');
  const { books, toc, currentBook } = useReaderSelector(
    state => ({ books: state.books, toc: state.toc, currentBook: state.currentBook }),
    shallowEqual,
  );
  const { handleOpenFilePicker, handleSelectBook, selectTocItem, resetReaderSession } =
    useReaderActions();
  const isZenMode = useUISelector(state => state.isZenMode);
  const {
    cycleTheme,
    updateSettings,
    toggleZenMode,
    setIsZenMode,
    toggleSkimMode,
    getViewport,
    openSettings,
  } = useUIActions();
  const { setIsSidebarOpen } = useSidebarVisibility();
  const handleAddBookmark = useOptionalAnnotationsActions()?.handleAddBookmark;
  const toggleTts = useTtsActions()?.toggleTts;
  const isTtsActive = useTtsSelector(state => state.ttsState.isPlaying || state.isPreparingText);
  const api = typeof window === 'undefined' ? undefined : window.electronAPI;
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
  if (api?.checkForUpdates && openSettings)
    command(
      'software-update',
      '检查软件更新',
      () => openSettings('updates', 'updateStatus'),
      '版本 分支 update',
    );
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
  command('insights', '阅读统计与热力图', onOpenInsights, '阅读时长', 'reading insights');
  if (api?.isElectron) {
    command('always-on-top', '切换窗口置顶', () => toggleAlwaysOnTop(api), 'always on top', 'pin');
  }
  if (currentBook) {
    if (onOpenPluginPanel) {
      for (const { item } of pluginCommands)
        command(item.id, item.label, () => onOpenPluginPanel(item.id), 'AI summary');
    }
    command(
      'shelf',
      '回到书架',
      () => {
        if (isZenMode) setIsZenMode(false);
        resetReaderSession();
      },
      'return to shelf',
    );
    command(
      'bookmark',
      '添加当前书签',
      async () => {
        try {
          await handleAddBookmark?.();
        } catch (error) {
          console.error('保存书签失败', error);
          showToast('保存书签失败，请重试');
        }
      },
      'bookmark',
    );
    if (toggleTts) {
      command(
        'tts',
        isTtsActive ? '停止朗读' : '语音朗读',
        toggleTts,
        '语音朗读',
        'TTS',
        'read aloud',
      );
    }
    command('rsvp', 'ORP 焦点速读', onStartRsvp, 'RSVP', 'speed reading');
    command(
      'print',
      currentBook.format === 'epub' ? '打印当前章节' : '打印文档',
      () => printDocument(getViewport),
      'print',
    );
    if (api?.exportPdf) {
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
