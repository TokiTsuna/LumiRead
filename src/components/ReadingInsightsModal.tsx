import { useId, useState } from 'react';
import { X } from 'lucide-react';
import { ModalShell } from '@/components/ModalShell';
import { getReadingInsights, loadReadingStats } from '@/services/readingStats';

interface ReadingInsightsModalProps {
  onClose: () => void;
}

const LEVELS = [
  { label: '0 分', className: 'bg-current/5' },
  { label: '<10 分', className: 'bg-swiss-red/30' },
  { label: '10–29 分', className: 'bg-swiss-red/60' },
  { label: '≥30 分', className: 'bg-swiss-red' },
];

function duration(seconds: number): string {
  if (seconds === 0) return '0 分钟';
  if (seconds < 60) return '不足 1 分钟';
  const minutes = Math.floor(seconds / 60);
  return minutes < 60 ? `${minutes} 分钟` : `${Math.floor(minutes / 60)} 小时 ${minutes % 60} 分钟`;
}

function level(seconds: number): number {
  if (seconds >= 1800) return 3;
  if (seconds >= 600) return 2;
  return seconds > 0 ? 1 : 0;
}

export function ReadingInsightsModal({ onClose }: ReadingInsightsModalProps) {
  const titleId = useId();
  const [insights] = useState(() => {
    const now = new Date();
    return getReadingInsights(loadReadingStats(now), now);
  });
  const { days, currentStreak, totalSeconds } = insights;

  return (
    <ModalShell
      modalId="reading-insights"
      isOpen
      exitMs={0}
      onClose={onClose}
      titleId={titleId}
      panelClassName="w-full max-w-lg max-h-[90vh] overflow-y-auto border-2 border-current shadow-xl"
    >
      <header className="flex items-center justify-between border-b border-current/25 px-5 py-4">
        <h2 id={titleId} className="text-lg font-bold tracking-tight">
          阅读统计
        </h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="关闭阅读统计"
          className="grid size-8 place-items-center border border-current/20 hover:bg-current/10"
        >
          <X aria-hidden="true" className="size-4" />
        </button>
      </header>
      <dl className="grid grid-cols-2 divide-x divide-current/25 border-b border-current/25">
        <div className="p-5">
          <dt className="text-xs">连续阅读</dt>
          <dd className="mt-1 font-mono text-2xl font-bold tabular-nums">{currentStreak} 天</dd>
        </div>
        <div className="p-5">
          <dt className="text-xs">近 12 周阅读时长</dt>
          <dd className="mt-1 font-mono text-2xl font-bold tabular-nums">
            {duration(totalSeconds)}
          </dd>
        </div>
      </dl>
      <figure aria-label="近 12 周每日阅读热力图" className="space-y-3 px-5 py-5">
        <figcaption className="flex justify-between gap-2 font-mono text-xs">
          <time dateTime={days[0]?.date}>{days[0]?.date}</time>
          <time dateTime={days.at(-1)?.date}>{days.at(-1)?.date}</time>
        </figcaption>
        <ul role="list" className="grid grid-flow-col grid-cols-12 grid-rows-7 gap-1">
          {days.map(({ date, seconds }) => {
            const label = `${date} · ${duration(seconds)}`;
            return (
              <li
                key={date}
                title={label}
                className={`aspect-square border border-current/15 ${LEVELS[level(seconds)].className}`}
              >
                <span className="sr-only">{label}</span>
              </li>
            );
          })}
        </ul>
        <div
          role="group"
          aria-label="阅读时长图例"
          className="flex flex-wrap justify-end gap-x-3 gap-y-1 font-mono text-[11px]"
        >
          {LEVELS.map(({ className, label }) => (
            <span key={label} className="flex items-center gap-1.5">
              <span
                aria-hidden="true"
                className={`size-2.5 border border-current/15 ${className}`}
              />
              {label}
            </span>
          ))}
        </div>
      </figure>
    </ModalShell>
  );
}
