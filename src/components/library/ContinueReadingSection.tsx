import { useEffect, useId, type ReactElement } from 'react';
import { ArrowRight, ChevronDown } from 'lucide-react';
import { BookCover } from '@/components/BookCover';
import { LibraryProgress } from '@/components/library/LibraryProgress';
import { cn, m3eButton, m3eIconButton } from '@/components/ui/m3e';
import { useUISelector } from '@/hooks/useUI';
import type { BookMetadata } from '@/types/reader';
import { BOOK_FORMAT_LABELS } from '@/utils/bookCoverStyle';
import { formatLastRead, getBookProgressPercent } from '@/utils/libraryMetrics';
import {
  calculateReadingQuota,
  getLocalIsoDate,
  readDailyQuotaBaseline,
  readOrInitDailyQuotaBaseline,
} from '@/utils/readingQuota';
import { DEFAULT_READING_SPEED_CPM, estimateReadingMinutes } from '@/utils/readingTime';

interface ContinueReadingSectionProps {
  primary: BookMetadata;
  queue: readonly BookMetadata[];
  collapsed: boolean;
  onToggle: () => void;
  onOpen: (id: string) => void;
}

function ReadingQuotaBadge({
  book,
  speed,
}: {
  book: BookMetadata;
  speed: number;
}): ReactElement | null {
  const day = getLocalIsoDate();
  const { id, targetFinishDate, readingProgress, readingStatus, wordCount } = book;
  useEffect(() => {
    if (targetFinishDate) readOrInitDailyQuotaBaseline(id, readingProgress);
  }, [id, day, targetFinishDate, readingProgress]);
  if (!targetFinishDate) return null;

  const quota = calculateReadingQuota({
    currentProgress: readingStatus === 'finished' ? 100 : readingProgress,
    targetFinishDate,
    totalWords: wordCount,
    readingSpeedCpm: speed,
    startOfDayProgress: readDailyQuotaBaseline(id, day),
    today: day,
  });
  if (!quota) return null;
  const label = quota.isTodayMet
    ? '今日达标 ✓'
    : quota.todayMinutes !== undefined
      ? `今日目标 ${quota.todayMinutes}m`
      : `今日目标 +${quota.todayDeltaPercent}%`;
  return (
    <span className="rounded-full bg-m3e-tertiary-container px-2.5 py-1 font-mono text-xs text-m3e-on-tertiary-container">
      {label}
    </span>
  );
}

export function ContinueReadingSection({
  primary,
  queue,
  collapsed,
  onToggle,
  onOpen,
}: ContinueReadingSectionProps): ReactElement {
  const contentId = useId();
  const speed = useUISelector(
    state => state.settings.readingSpeedCpm,
    undefined,
    DEFAULT_READING_SPEED_CPM,
  );
  const progress = getBookProgressPercent(primary);
  const remaining = primary.wordCount
    ? estimateReadingMinutes(
        primary.wordCount *
          (primary.readingStatus === 'finished'
            ? 0
            : Math.min(1, Math.max(0, 1 - primary.readingProgress / 100))),
        speed,
      )
    : undefined;

  return (
    <section aria-label="继续阅读" className="space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-lg font-bold tracking-tight">继续阅读</h2>
        <button
          type="button"
          aria-label={collapsed ? '展开继续阅读' : '折叠继续阅读'}
          aria-expanded={!collapsed}
          aria-controls={contentId}
          title={collapsed ? '展开继续阅读' : '折叠继续阅读'}
          onClick={onToggle}
          className={m3eIconButton({ size: 'sm', className: 'motion-reduce:active:scale-100' })}
        >
          <ChevronDown
            aria-hidden="true"
            className={cn(
              'size-4 motion-safe:transition-transform duration-m3e-spatial-fast ease-m3e-spatial-fast',
              collapsed && '-rotate-90',
            )}
          />
        </button>
      </div>
      <div id={contentId} hidden={collapsed}>
        {!collapsed ? (
          <div
            className={cn(
              'grid items-stretch gap-3',
              queue.length > 0 && 'library-continue-layout',
            )}
          >
            <div className="flex min-w-0 flex-wrap items-center gap-4 rounded-m3e-lg bg-m3e-container-low p-4 ring-1 ring-inset ring-m3e-outline-variant sm:gap-5 sm:p-5">
              <div className="w-[clamp(3.75rem,19cqw,7.5rem)] shrink-0 self-start shadow-m3e-1 sm:self-center">
                <BookCover book={primary} />
              </div>
              <div className="min-w-0 flex-1 basis-36 space-y-2">
                <div className="flex flex-wrap items-center gap-2 font-mono text-xs text-m3e-on-surface-variant">
                  <span>{formatLastRead(primary.lastReadAt)}</span>
                  <span className="rounded-full bg-m3e-container-high px-2 py-0.5 font-bold">
                    {BOOK_FORMAT_LABELS[primary.format]}
                  </span>
                </div>
                <div>
                  <h3
                    title={primary.title}
                    className="line-clamp-2 break-words text-xl font-black leading-tight tracking-tight sm:text-2xl"
                  >
                    {primary.title}
                  </h3>
                  {primary.author ? (
                    <p className="mt-0.5 truncate text-sm text-m3e-on-surface-variant">
                      {primary.author}
                    </p>
                  ) : null}
                </div>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-m3e-on-surface-variant">
                  {remaining !== undefined && remaining > 0 ? (
                    <span>全书剩余约 {remaining} 分钟</span>
                  ) : null}
                  <ReadingQuotaBadge key={primary.id} book={primary} speed={speed} />
                </div>
                <div className="flex items-center gap-2.5">
                  <LibraryProgress value={progress} />
                  <span className="shrink-0 font-mono text-xs font-medium tabular-nums text-m3e-on-surface-variant">
                    {progress}%
                  </span>
                </div>
                <button
                  type="button"
                  aria-label={`继续阅读《${primary.title}》`}
                  onClick={() => onOpen(primary.id)}
                  className={m3eButton({
                    variant: 'filled',
                    size: 'sm',
                    className: 'mt-1 motion-reduce:active:scale-100',
                  })}
                >
                  继续阅读
                  <ArrowRight aria-hidden="true" className="size-4" />
                </button>
              </div>
            </div>
            {queue.length ? (
              <ul
                aria-label="近期续读"
                role="list"
                className="flex min-w-0 flex-col justify-center divide-y divide-m3e-outline-variant rounded-m3e-lg bg-m3e-container-low px-2 ring-1 ring-inset ring-m3e-outline-variant"
              >
                {queue.map(book => {
                  const value = getBookProgressPercent(book);
                  return (
                    <li
                      key={book.id}
                      className="relative flex min-w-0 items-center gap-3 rounded-m3e-md px-2 py-2 hover:bg-m3e-state-hover"
                    >
                      <span className="block w-7 shrink-0">
                        <BookCover book={book} size="sm" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <button
                          type="button"
                          aria-label={`继续阅读《${book.title}》`}
                          onClick={() => onOpen(book.id)}
                          title={book.title}
                          className="library-open-book block max-w-full text-left text-sm font-bold"
                        >
                          <span className="block truncate">{book.title}</span>
                        </button>
                        <span className="block truncate text-xs text-m3e-on-surface-variant">
                          {[book.author, formatLastRead(book.lastReadAt)]
                            .filter(Boolean)
                            .join(' · ')}
                        </span>
                      </span>
                      <span className="w-11 shrink-0 space-y-1 text-right font-mono text-xs tabular-nums text-m3e-on-surface-variant">
                        <span className="block">{value}%</span>
                        <LibraryProgress value={value} />
                      </span>
                    </li>
                  );
                })}
              </ul>
            ) : null}
          </div>
        ) : null}
      </div>
    </section>
  );
}
