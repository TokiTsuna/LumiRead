import { useState, type ReactNode } from 'react';
import { ChevronsDown, Minus, Pause, Plus } from 'lucide-react';
import { AnchoredPopover } from '@/components/AnchoredPopover';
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

const AUTO_SCROLL_SPEED_STEP = 5;

const AUTO_SCROLL_SPEED_PRESETS = [
  { label: '慢', value: 30 },
  { label: '中', value: 60 },
  { label: '快', value: 120 },
] as const;

function clampAutoScrollSpeed(value: number): number {
  return Math.max(MIN_AUTO_SCROLL_SPEED, Math.min(MAX_AUTO_SCROLL_SPEED, value));
}

export function AutoScrollBar({
  isRunning,
  canScroll,
  speed,
  setSpeed,
  toggle,
}: AutoScrollBarProps): ReactNode {
  const [speedAnchor, setSpeedAnchor] = useState<HTMLButtonElement | null>(null);

  if ((!canScroll || !isRunning) && speedAnchor !== null) {
    setSpeedAnchor(null);
  }

  if (!canScroll) return null;

  if (!isRunning) {
    return (
      <button
        type="button"
        aria-label="自动滚屏"
        aria-keyshortcuts="A"
        aria-pressed={false}
        title={`启动自动滚屏 (A) · 当前 ${speed} px/s`}
        onClick={toggle}
        className={m3eIconButton({
          variant: 'standard',
          size: 'sm',
          className: 'size-7 p-1',
        })}
      >
        <ChevronsDown aria-hidden="true" className="size-3.5" />
      </button>
    );
  }

  const speedOpen = speedAnchor !== null;

  return (
    <div
      role="group"
      aria-label="自动滚屏控制"
      className="h-7 inline-flex shrink-0 items-center gap-0.5 rounded-full bg-m3e-primary-container px-1 text-m3e-on-primary-container"
    >
      <button
        type="button"
        aria-label="自动滚屏"
        aria-pressed={true}
        aria-keyshortcuts="A"
        title="暂停自动滚屏 (A)"
        onClick={toggle}
        className={m3eIconButton({
          variant: 'filled',
          size: 'sm',
          className: 'size-5 p-0.5',
        })}
      >
        <Pause aria-hidden="true" className="size-3" />
      </button>
      <button
        type="button"
        aria-label="减慢滚屏速度"
        title="减慢滚屏速度 (-5 px/s)"
        disabled={speed <= MIN_AUTO_SCROLL_SPEED}
        onClick={() => setSpeed(clampAutoScrollSpeed(speed - AUTO_SCROLL_SPEED_STEP))}
        className="inline-flex size-5 shrink-0 items-center justify-center rounded-full text-m3e-on-primary-container transition-colors hover:bg-m3e-state-hover active:bg-m3e-state-pressed focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-m3e-primary enabled:cursor-pointer disabled:pointer-events-none disabled:opacity-40"
      >
        <Minus aria-hidden="true" className="size-3" />
      </button>
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={speedOpen}
        title="点击精细调节滚屏速度"
        onPointerDown={event => {
          if (speedOpen) event.stopPropagation();
        }}
        onClick={event => {
          const button = event.currentTarget;
          setSpeedAnchor(current => (current ? null : button));
        }}
        className="inline-flex h-5 items-center rounded-full px-1.5 font-mono text-[11px] font-semibold tabular-nums text-m3e-on-primary-container transition-colors hover:bg-m3e-state-hover active:bg-m3e-state-pressed focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-m3e-primary cursor-pointer"
      >
        {speed} px/s
      </button>
      <button
        type="button"
        aria-label="加快滚屏速度"
        title="加快滚屏速度 (+5 px/s)"
        disabled={speed >= MAX_AUTO_SCROLL_SPEED}
        onClick={() => setSpeed(clampAutoScrollSpeed(speed + AUTO_SCROLL_SPEED_STEP))}
        className="inline-flex size-5 shrink-0 items-center justify-center rounded-full text-m3e-on-primary-container transition-colors hover:bg-m3e-state-hover active:bg-m3e-state-pressed focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-m3e-primary enabled:cursor-pointer disabled:pointer-events-none disabled:opacity-40"
      >
        <Plus aria-hidden="true" className="size-3" />
      </button>
      {speedAnchor ? (
        <AnchoredPopover
          anchor={speedAnchor}
          label="调节自动滚屏速度"
          onClose={() => setSpeedAnchor(null)}
        >
          <div className="mb-3 flex items-center justify-between pr-8">
            <span className="text-sm font-semibold tracking-tight text-m3e-on-surface">
              自动滚屏速度
            </span>
            <span className="font-mono text-xs font-semibold tabular-nums text-m3e-primary">
              {speed} px/s
            </span>
          </div>
          <M3ESlider
            aria-label="自动滚屏速度"
            min={MIN_AUTO_SCROLL_SPEED}
            max={MAX_AUTO_SCROLL_SPEED}
            value={speed}
            valueText={`${speed} px/s`}
            onChange={value => setSpeed(clampAutoScrollSpeed(value))}
            showValueIndicator={false}
            className="w-full"
          />
          <div role="group" aria-label="滚屏速度预设" className="mt-3 flex items-center gap-1.5">
            {AUTO_SCROLL_SPEED_PRESETS.map(preset => {
              const selected = speed === preset.value;
              return (
                <button
                  key={preset.value}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => setSpeed(preset.value)}
                  className={cn(
                    'flex-1 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-m3e-primary',
                    selected
                      ? 'border-transparent bg-m3e-primary text-m3e-on-primary'
                      : 'border-m3e-outline-variant bg-m3e-container-low text-m3e-on-surface-variant hover:bg-m3e-secondary-container hover:text-m3e-on-secondary-container',
                  )}
                >
                  {preset.label} ({preset.value})
                </button>
              );
            })}
          </div>
        </AnchoredPopover>
      ) : null}
    </div>
  );
}
