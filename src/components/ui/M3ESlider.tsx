import { type ReactElement, useId } from 'react';
import { cn } from '@/components/ui/m3e';

export interface M3ESliderProps {
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (value: number) => void;
  valueText?: string;
  showValueIndicator?: boolean;
  compact?: boolean;
  disabled?: boolean;
  id?: string;
  className?: string;
  'aria-label'?: string;
  'aria-labelledby'?: string;
}

/** Return the discrete step count when `min..max` divides evenly into 1..12 steps, else null. */
export function getDiscreteStepCount(min: number, max: number, step: number): number | null {
  if (!(step > 0 && max > min)) return null;
  const rawCount = (max - min) / step;
  const count = Math.round(rawCount);
  if (Math.abs(rawCount - count) >= 1e-6) return null;
  return count >= 1 && count <= 12 ? count : null;
}

/**
 * Material 3 Expressive slider primitive with background-independent dual-track 6px SVG mask gap,
 * vertical capsule handle (h-6 w-2), trailing stop dot, floating value indicator, and discrete ticks.
 */
export function M3ESlider({
  value,
  min,
  max,
  step = 1,
  onChange,
  valueText,
  showValueIndicator = true,
  compact = false,
  disabled = false,
  id,
  className,
  'aria-label': ariaLabel,
  'aria-labelledby': ariaLabelledBy,
}: M3ESliderProps): ReactElement {
  const rawId = useId();
  const maskId = `m3e-slider-mask-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const percent = max > min ? Math.min(100, Math.max(0, ((value - min) / (max - min)) * 100)) : 0;
  const displayText = valueText ?? String(value);
  const discreteSteps = compact ? null : getDiscreteStepCount(min, max, step);
  const stepPositions =
    discreteSteps !== null
      ? Array.from({ length: discreteSteps + 1 }, (_, index) => ({
          position: (index / discreteSteps) * 100,
          isStart: index === 0,
          isEnd: index === discreteSteps,
        }))
      : null;

  return (
    <div
      className={cn(
        'group/slider relative flex h-8 flex-1 items-center px-1',
        disabled ? 'opacity-45' : undefined,
        className,
      )}
    >
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        aria-label={ariaLabel}
        aria-labelledby={ariaLabelledBy}
        aria-valuetext={displayText}
        onChange={event => onChange(Number(event.target.value))}
        className="peer absolute inset-0 z-10 h-full w-full cursor-pointer opacity-0 disabled:cursor-not-allowed"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none relative flex h-8 w-full items-center rounded-full peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-m3e-primary"
      >
        <svg className="pointer-events-none h-8 w-full overflow-visible" aria-hidden="true">
          <defs>
            <mask id={maskId} maskUnits="userSpaceOnUse" x="0" y="0" width="100%" height="32">
              <rect width="100%" height="32" fill="white" />
              <svg x={`${percent}%`} y="0" width="1" height="1" overflow="visible">
                <path
                  data-slider-gap-mask="true"
                  d={
                    compact
                      ? 'M -7 10 H 7 V 22 H -7 Z'
                      : 'M -12 8 H 12 V 9 A 2 2 0 0 0 10 11 V 21 A 2 2 0 0 0 12 23 V 24 H -12 V 23 A 2 2 0 0 0 -10 21 V 11 A 2 2 0 0 0 -12 9 Z'
                  }
                  fill="black"
                />
              </svg>
            </mask>
          </defs>
          <g mask={`url(#${maskId})`} data-slider-tracks="true">
            <rect
              data-slider-inactive-track="true"
              y={compact ? 11 : 9}
              width="100%"
              height={compact ? 10 : 14}
              rx={compact ? 5 : 7}
              className="fill-m3e-container-highest"
            />
            <rect
              data-slider-active-track="true"
              y={compact ? 11 : 9}
              width={`${percent}%`}
              height={compact ? 10 : 14}
              rx={compact ? 5 : 7}
              className="fill-m3e-primary"
            />
            {stepPositions !== null ? (
              stepPositions.map(tick => {
                const tickClass =
                  tick.position < percent ? 'fill-m3e-on-primary/70' : 'fill-m3e-primary/60';
                if (tick.isStart) {
                  return (
                    <svg key={tick.position} x="0%" y="0" width="1" height="1" overflow="visible">
                      <circle data-slider-tick="true" cx="7" cy="16" r="2" className={tickClass} />
                    </svg>
                  );
                }
                if (tick.isEnd) {
                  return (
                    <svg key={tick.position} x="100%" y="0" width="1" height="1" overflow="visible">
                      <circle
                        data-slider-tick="true"
                        data-slider-stop-dot="true"
                        cx="-7"
                        cy="16"
                        r="2"
                        className={tickClass}
                      />
                    </svg>
                  );
                }
                return (
                  <circle
                    key={tick.position}
                    data-slider-tick="true"
                    cx={`${tick.position}%`}
                    cy="16"
                    r="2"
                    className={tickClass}
                  />
                );
              })
            ) : (
              <svg x="100%" y="0" width="1" height="1" overflow="visible">
                <circle
                  data-slider-stop-dot="true"
                  cx="-7"
                  cy="16"
                  r="2"
                  className="fill-m3e-primary/60"
                />
              </svg>
            )}
          </g>
          <svg x={`${percent}%`} y="0" width="1" height="1" overflow="visible">
            <rect
              data-slider-handle="true"
              x={compact ? -3 : -4}
              y={compact ? 5 : 4}
              width={compact ? 6 : 8}
              height={compact ? 22 : 24}
              rx={compact ? 3 : 4}
              className="fill-m3e-primary [transform-box:fill-box] origin-center transition-transform duration-m3e-spatial-fast ease-m3e-spatial-fast group-hover/slider:scale-y-105 group-active/slider:scale-x-75"
            />
            {showValueIndicator ? (
              <foreignObject
                x="-80"
                y="-34"
                width="160"
                height="32"
                className="pointer-events-none overflow-visible"
              >
                <div className="flex h-full w-full items-end justify-center pb-1.5">
                  <span
                    data-slider-tooltip="true"
                    className="whitespace-nowrap rounded-full bg-m3e-primary px-2.5 py-0.5 font-mono text-[10px] font-semibold text-m3e-on-primary shadow-m3e-2 opacity-0 scale-90 transition-[opacity,transform] duration-m3e-spatial-fast ease-m3e-spatial-fast group-hover/slider:opacity-100 group-hover/slider:scale-100 group-focus-within/slider:opacity-100 group-focus-within/slider:scale-100"
                  >
                    {displayText}
                  </span>
                </div>
              </foreignObject>
            ) : null}
          </svg>
        </svg>
      </div>
    </div>
  );
}
