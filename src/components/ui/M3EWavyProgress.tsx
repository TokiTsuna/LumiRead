import { type ReactElement, useId } from 'react';
import { cn } from '@/components/ui/m3e';

export interface M3EWavyProgressProps {
  value: number;
  active?: boolean;
  className?: string;
  'aria-label'?: string;
  'aria-valuetext'?: string;
}

const WAVE_CYCLE = ' c4.4 -3.1 7.6 -3.1 12 0 s7.6 3.1 12 0';
const WAVE_PATH = `M-24 6${WAVE_CYCLE.repeat(42)}`;

/**
 * Material 3 Expressive wavy linear progress indicator: flows gently while active,
 * flattens smoothly into a straight track when paused, completed, or under reduced motion.
 */
export function M3EWavyProgress({
  value,
  active = true,
  className,
  'aria-label': ariaLabel = '进度',
  'aria-valuetext': ariaValueText,
}: M3EWavyProgressProps): ReactElement {
  const rawId = useId();
  const safeId = rawId.replace(/[^a-zA-Z0-9_-]/g, '');
  const clipId = `m3e-wavy-clip-${safeId}`;
  const maskId = `m3e-wavy-mask-${safeId}`;
  const clamped = Math.min(100, Math.max(0, Number.isFinite(value) ? value : 0));
  const rounded = Math.round(clamped);
  const isWavy = active && clamped > 0 && clamped < 100;

  return (
    <div
      role="progressbar"
      aria-label={ariaLabel}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={rounded}
      aria-valuetext={ariaValueText ?? `${rounded}%`}
      data-wavy-state={isWavy ? 'wavy' : 'flat'}
      className={cn('relative flex h-3 w-full items-center', className)}
    >
      <svg className="block h-3 w-full overflow-hidden" aria-hidden="true">
        <defs>
          <clipPath id={clipId}>
            <rect y="0" width={`${clamped}%`} height="12" />
          </clipPath>
          <mask id={maskId} maskUnits="userSpaceOnUse" x="0" y="0" width="100%" height="12">
            <rect width="100%" height="12" fill="white" />
            {clamped > 0 ? (
              <>
                <rect width={`${clamped}%`} height="12" fill="black" />
                <svg x={`${clamped}%`} y="0" width="1" height="1" overflow="visible">
                  <rect x="0" y="0" width="4" height="12" fill="black" />
                </svg>
              </>
            ) : null}
          </mask>
        </defs>
        {clamped < 100 ? (
          <g mask={`url(#${maskId})`} data-wavy-inactive="true">
            <rect y="4.5" width="100%" height="3" rx="1.5" className="fill-m3e-container-highest" />
            <svg x="100%" y="0" width="1" height="1" overflow="visible">
              <circle
                data-wavy-stop-dot="true"
                cx="-2"
                cy="6"
                r="1.75"
                className="fill-m3e-primary"
              />
            </svg>
          </g>
        ) : null}
        {clamped > 0 ? (
          <g clipPath={`url(#${clipId})`} data-wavy-active="true">
            <g className="m3e-wavy-amplitude">
              <path
                d={WAVE_PATH}
                fill="none"
                strokeWidth="3"
                strokeLinecap="round"
                vectorEffect="non-scaling-stroke"
                className="m3e-wavy-flow stroke-m3e-primary"
              />
            </g>
          </g>
        ) : null}
      </svg>
    </div>
  );
}
