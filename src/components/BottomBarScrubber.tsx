import { useId, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import type { ChapterTick } from '@/utils/chapterTicks';

interface BottomBarScrubberProps {
  value: number;
  ticks: readonly ChapterTick[];
  getChapterTitle(percent: number): string | undefined;
  onCommit(percent: number): void;
}

interface Preview {
  percent: number;
  title: string | undefined;
  source: 'pointer' | 'keyboard';
}

function clampPercent(value: number): number {
  return Math.max(0, Math.min(100, Math.round(value)));
}

function pointerPercent(event: PointerEvent<HTMLDivElement>): number {
  const { left, width } = event.currentTarget.getBoundingClientRect();
  return width > 0 ? clampPercent(((event.clientX - left) / width) * 100) : 0;
}

function keyboardPercent(key: string, value: number): number | undefined {
  switch (key) {
    case 'ArrowLeft':
    case 'ArrowDown':
      return clampPercent(value - 1);
    case 'ArrowRight':
    case 'ArrowUp':
      return clampPercent(value + 1);
    case 'PageDown':
      return clampPercent(value - 10);
    case 'PageUp':
      return clampPercent(value + 10);
    case 'Home':
      return 0;
    case 'End':
      return 100;
  }
}

export function BottomBarScrubber({
  value,
  ticks,
  getChapterTitle,
  onCommit,
}: BottomBarScrubberProps) {
  const rawId = useId();
  const maskId = `m3e-scrubber-mask-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const [preview, setPreview] = useState<Preview | null>(null);
  const pointerId = useRef<number | null>(null);
  const displayedPercent = preview?.percent ?? value;
  const valueText = preview?.title
    ? `${preview.title} · ${displayedPercent}%`
    : `${displayedPercent}%`;

  const updatePreview = (percent: number, source: Preview['source']) => {
    if (preview?.percent !== percent || preview.source !== source) {
      setPreview({ percent, source, title: getChapterTitle(percent) });
    }
  };

  const finishPointer = (event: PointerEvent<HTMLDivElement>, commit: boolean) => {
    if (pointerId.current !== event.pointerId) return;
    pointerId.current = null;
    setPreview(null);
    if (commit) onCommit(pointerPercent(event));
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey || pointerId.current !== null) return;
    const staged = preview?.source === 'keyboard' ? preview.percent : undefined;
    const next = keyboardPercent(event.key, staged ?? value);
    if (next !== undefined) {
      event.preventDefault();
      updatePreview(next, 'keyboard');
    } else if (staged !== undefined && ['Enter', ' ', 'Escape'].includes(event.key)) {
      event.preventDefault();
      setPreview(null);
      if (event.key !== 'Escape') onCommit(staged);
    }
  };

  return (
    <div
      role="slider"
      aria-label="阅读进度"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={displayedPercent}
      aria-valuetext={valueText}
      aria-description="使用方向键预览，按 Enter 确认跳转"
      tabIndex={0}
      className="group/scrubber relative flex h-6 w-28 shrink-0 touch-none cursor-pointer items-center rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-m3e-primary sm:w-44"
      onPointerDown={event => {
        if (event.button !== 0 || pointerId.current !== null) return;
        event.preventDefault();
        event.currentTarget.focus({ preventScroll: true });
        pointerId.current = event.pointerId;
        event.currentTarget.setPointerCapture(event.pointerId);
        updatePreview(pointerPercent(event), 'pointer');
      }}
      onPointerMove={event => {
        if (
          pointerId.current === event.pointerId ||
          (pointerId.current === null && preview?.source !== 'keyboard')
        ) {
          updatePreview(pointerPercent(event), 'pointer');
        }
      }}
      onPointerUp={event => finishPointer(event, true)}
      onPointerCancel={event => finishPointer(event, false)}
      onLostPointerCapture={event => finishPointer(event, false)}
      onPointerLeave={() => {
        if (pointerId.current === null && preview?.source === 'pointer') setPreview(null);
      }}
      onBlur={() => {
        if (preview?.source === 'keyboard') setPreview(null);
      }}
      onKeyDown={handleKeyDown}
    >
      <svg className="pointer-events-none h-5 w-full overflow-visible" aria-hidden="true">
        <defs>
          <mask id={maskId} maskUnits="userSpaceOnUse" x="0" y="0" width="100%" height="20">
            <rect width="100%" height="20" fill="white" />
            <svg x={`${displayedPercent}%`} y="0" width="1" height="1" overflow="visible">
              <path
                data-scrubber-gap-mask="true"
                d="M -9.5 6 H 9.5 V 7 A 1.5 1.5 0 0 0 8 8.5 V 11.5 A 1.5 1.5 0 0 0 9.5 13 V 14 H -9.5 V 13 A 1.5 1.5 0 0 0 -8 11.5 V 8.5 A 1.5 1.5 0 0 0 -9.5 7 Z"
                fill="black"
              />
            </svg>
          </mask>
        </defs>
        <g mask={`url(#${maskId})`}>
          <rect width="100%" y="7" height="6" rx="3" className="fill-m3e-container-highest" />
          <rect
            width={`${displayedPercent}%`}
            y="7"
            height="6"
            rx="3"
            className="fill-m3e-primary"
          />
          <svg x="100%" y="0" width="1" height="1" overflow="visible">
            <circle cx="-3" cy="10" r="1.5" className="fill-m3e-primary/60" />
          </svg>
          {ticks.map(tick => (
            <rect
              key={tick.positionPercent}
              x={`${tick.positionPercent}%`}
              y="7"
              width="1.5"
              height="6"
              rx="0.75"
              className={
                tick.positionPercent < displayedPercent
                  ? 'fill-m3e-on-primary/70'
                  : 'fill-m3e-on-surface opacity-35'
              }
            >
              <title>{tick.title}</title>
            </rect>
          ))}
        </g>
        <svg x={`${displayedPercent}%`} y="0" width="1" height="1" overflow="visible">
          <path
            data-scrubber-handle="true"
            d="M -2 4 A 2 2 0 0 1 2 4 V 16 A 2 2 0 0 1 -2 16 Z"
            className="fill-m3e-primary [transform-box:fill-box] origin-center transition-transform duration-m3e-spatial-fast ease-m3e-spatial-fast group-hover/scrubber:scale-y-110 group-active/scrubber:scale-x-75"
          />
        </svg>
      </svg>
      {preview ? (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute bottom-full left-0 z-10 mb-2 max-w-[min(20rem,calc(100vw-2rem))] truncate rounded-full border border-m3e-outline-variant/70 bg-m3e-container-highest px-3 py-1 text-[11px] font-medium text-m3e-on-surface shadow-m3e-2"
        >
          {valueText}
        </span>
      ) : null}
    </div>
  );
}
