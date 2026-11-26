import { useId, useState } from 'react';
import { X } from 'lucide-react';
import { ModalShell } from '@/components/ModalShell';
import { m3eIconButton } from '@/components/ui/m3e';
import { getReadingInsights, loadReadingStats } from '@/services/readingStats';

interface ReadingInsightsModalProps {
  onClose: () => void;
}

const LEVELS = [
  { label: '0 分', className: 'bg-m3e-container-high' },
  { label: '<10 分', className: 'bg-m3e-primary/30' },
  { label: '10–29 分', className: 'bg-m3e-primary/60' },
  { label: '≥30 分', className: 'bg-m3e-primary' },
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
      panelClassName="w-full max-w-lg max-h-[90vh] overflow-y-auto text-m3e-on-surface"
    >
      <header className="flex items-center justify-between border-b border-m3e-outline-variant/55 bg-m3e-container-low/80 px-5 py-4">
        <h2 id={titleId} className="text-lg font-bold tracking-tight">
          阅读统计
        </h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="关闭阅读统计"
          className={m3eIconButton({ variant: 'standard', size: 'sm' })}
        >
          <X aria-hidden="true" className="size-4" />
        </button>
      </header>
      <dl className="grid grid-cols-2 divide-x divide-m3e-outline-variant/45 border-b border-m3e-outline-variant/55">
        <div className="p-5">
          <dt className="text-xs text-m3e-on-surface-variant">连续阅读</dt>
          <dd className="mt-1 font-mono text-2xl font-bold tabular-nums">{currentStreak} 天</dd>
        </div>
        <div className="p-5">
          <dt className="text-xs text-m3e-on-surface-variant">近 12 周阅读时长</dt>
          <dd className="mt-1 font-mono text-2xl font-bold tabular-nums">
            {duration(totalSeconds)}
          </dd>
        </div>
      </dl>
      <figure aria-label="近 12 周每日阅读热力图" className="space-y-3 px-5 py-5">
        <figcaption className="flex justify-between gap-2 font-mono text-xs text-m3e-on-surface-variant">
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
                className={`aspect-square rounded-m3e-xs border border-m3e-outline-variant/45 ${LEVELS[level(seconds)].className}`}
              >
                <span className="sr-only">{label}</span>
              </li>
            );
          })}
        </ul>
        <div
          role="group"
          aria-label="阅读时长图例"
          className="flex flex-wrap justify-end gap-x-3 gap-y-1 font-mono text-[11px] text-m3e-on-surface-variant"
        >
          {LEVELS.map(({ className, label }) => (
            <span key={label} className="flex items-center gap-1.5">
              <span
                aria-hidden="true"
                className={`size-2.5 rounded-m3e-xs border border-m3e-outline-variant/45 ${className}`}
              />
              {label}
            </span>
          ))}
        </div>
      </figure>
    </ModalShell>
  );
}
