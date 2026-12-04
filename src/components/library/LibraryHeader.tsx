import { lazy, Suspense, useState, useSyncExternalStore, type ReactElement } from 'react';
import { ArrowUpRight, BookOpen, FileText, FolderOpen, FolderTree } from 'lucide-react';
import { M3ESplitButton } from '@/components/ui/M3ESplitButton';
import { m3eChip } from '@/components/ui/m3e';
import {
  getReadingInsights,
  loadReadingStats,
  subscribeReadingStats,
} from '@/services/readingStats';
import type { ReadingStatusCounts } from '@/utils/libraryMetrics';
import { useShelfImportActions } from '@/hooks/useShelfImportActions';

interface LibraryHeaderProps {
  counts: ReadingStatusCounts;
  onOpenFile: () => void;
  onOpenSampleMd: () => void;
  onOpenSampleEpub: () => void;
  onOpenVault?: () => void;
}

const ReadingInsightsModal = lazy(() =>
  import('@/components/ReadingInsightsModal').then(module => ({
    default: module.ReadingInsightsModal,
  })),
);

function getReadingStreak(): number {
  const now = new Date();
  return getReadingInsights(loadReadingStats(now), now).currentStreak;
}

export function LibraryHeader({
  counts,
  onOpenFile,
  onOpenSampleMd,
  onOpenSampleEpub,
  onOpenVault,
}: LibraryHeaderProps): ReactElement {
  const [insightsOpen, setInsightsOpen] = useState(false);
  const shelfImports = useShelfImportActions();
  const streak = useSyncExternalStore(subscribeReadingStats, getReadingStreak, () => 0);

  return (
    <header className="flex flex-wrap items-end justify-between gap-4 border-b border-m3e-outline-variant pb-5">
      <div className="min-w-0">
        <h1
          tabIndex={-1}
          data-library-home-focus=""
          className="w-fit rounded-m3e-xs text-4xl font-black leading-none tracking-tight focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-m3e-primary sm:text-[2.75rem]"
        >
          书架
        </h1>
        <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2">
          <p className="font-mono text-xs tabular-nums text-m3e-on-surface-variant sm:text-sm">
            {counts.total} 册 · 在读 {counts.reading} · 已读完 {counts.finished}
          </p>
          {streak > 0 ? (
            <button
              type="button"
              onClick={() => setInsightsOpen(true)}
              className={m3eChip({
                className:
                  'rounded-full border-transparent bg-m3e-tertiary-container text-m3e-on-tertiary-container hover:bg-m3e-secondary-container hover:text-m3e-on-secondary-container',
              })}
            >
              <span aria-hidden="true" className="relative grid size-2 place-items-center">
                <span className="absolute size-full rounded-full bg-current opacity-40 motion-safe:animate-[ping_1.6s_cubic-bezier(0,0,0.2,1)_2]" />
                <span className="size-1.5 rounded-full bg-current" />
              </span>
              连续阅读 {streak} 天
              <ArrowUpRight aria-hidden="true" className="size-3.5" />
            </button>
          ) : null}
        </div>
      </div>
      <M3ESplitButton
        groupLabel="导入书籍"
        ariaLabel="打开文件"
        label="打开文件"
        menuLabel="更多打开方式"
        icon={<FolderOpen aria-hidden="true" className="size-4" />}
        onPrimaryClick={onOpenFile}
        variant="filled"
        size="md"
        className="[&_button]:motion-reduce:active:scale-100"
        items={[
          ...shelfImports.items,
          {
            id: 'sample-md',
            label: '打开 Markdown 示例',
            icon: <FileText className="size-4" />,
            onSelect: onOpenSampleMd,
          },
          {
            id: 'sample-epub',
            label: '打开 EPUB 示例',
            icon: <BookOpen className="size-4" />,
            onSelect: onOpenSampleEpub,
          },
          ...(onOpenVault
            ? [
                {
                  id: 'vault',
                  label: '打开侧栏本地文件夹',
                  icon: <FolderTree className="size-4" />,
                  onSelect: onOpenVault,
                },
              ]
            : []),
        ]}
      />
      {shelfImports.dialog}
      {insightsOpen ? (
        <Suspense fallback={null}>
          <ReadingInsightsModal onClose={() => setInsightsOpen(false)} />
        </Suspense>
      ) : null}
    </header>
  );
}
