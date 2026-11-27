import type { ReactNode } from 'react';
import { ChevronsDown, Pause } from 'lucide-react';
import { M3ESlider } from '@/components/ui/M3ESlider';
import { cn, m3eIconButton } from '@/components/ui/m3e';
import { MAX_AUTO_SCROLL_SPEED, MIN_AUTO_SCROLL_SPEED } from '@/hooks/useAutoScroll';

interface AutoScrollBarProps {
  isRunning: boolean;
  canScroll: boolean;
  speed: number;
  setSpeed: (speed: number) => void;
  toggle: () => void;
}

export function AutoScrollBar({
  isRunning,
  canScroll,
  speed,
  setSpeed,
  toggle,
}: AutoScrollBarProps): ReactNode {
  return (
    <div
      role="group"
      aria-label="自动滚屏控制"
      className="relative flex shrink-0 items-center gap-1 rounded-full border border-m3e-outline-variant/70 bg-m3e-container-low p-0.5"
    >
      <button
        type="button"
        aria-label="自动滚屏"
        aria-keyshortcuts="A"
        aria-pressed={isRunning}
        title={isRunning ? '暂停自动滚屏 (A)' : '启动自动滚屏 (A)'}
        onClick={toggle}
        className={m3eIconButton({
          variant: isRunning ? 'filled' : 'standard',
          size: 'sm',
          className: 'size-6 p-1',
        })}
      >
        {isRunning ? (
          <Pause aria-hidden="true" className="size-3.5" />
        ) : (
          <ChevronsDown aria-hidden="true" className="size-3.5" />
        )}
      </button>
      {canScroll ? (
        <div
          className={cn(
            'absolute bottom-full right-0 mb-2 items-center gap-1.5 rounded-full border border-m3e-outline-variant bg-m3e-container-high px-2 shadow-m3e-2 sm:static sm:mb-0 sm:flex sm:border-0 sm:bg-transparent sm:p-0 sm:pr-1.5 sm:shadow-none',
            isRunning ? 'flex' : 'hidden',
          )}
        >
          <M3ESlider
            aria-label="自动滚屏速度"
            min={MIN_AUTO_SCROLL_SPEED}
            max={MAX_AUTO_SCROLL_SPEED}
            value={speed}
            valueText={`${speed} px/s`}
            onChange={setSpeed}
            showValueIndicator={false}
            className="h-6 w-16 shrink-0 sm:w-14 lg:w-20"
          />
          <span className="shrink-0 whitespace-nowrap text-[10px] tabular-nums text-m3e-on-surface-variant">
            {speed} px/s
          </span>
        </div>
      ) : null}
    </div>
  );
}
