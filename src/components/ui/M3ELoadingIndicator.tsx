import type { ReactElement } from 'react';
import { cn } from '@/components/ui/m3e';

export type M3ELoadingIndicatorSize = 'sm' | 'md' | 'lg';

export interface M3ELoadingIndicatorProps {
  size?: M3ELoadingIndicatorSize;
  label?: string;
  decorative?: boolean;
  className?: string;
}

const INITIAL_POLYGON_PATH =
  'M24 10.1C26.4 10.1 29.1 9.6 31.9 10.3C34.7 11 37 13.3 37.7 16.1C38.4 18.9 37.9 21.6 37.9 24C37.9 26.4 38.4 29.1 37.7 31.9C37 34.7 34.7 37 31.9 37.7C29.1 38.4 26.4 37.9 24 37.9C21.6 37.9 18.9 38.4 16.1 37.7C13.3 37 11 34.7 10.3 31.9C9.6 29.1 10.1 26.4 10.1 24C10.1 21.6 9.6 18.9 10.3 16.1C11 13.3 13.3 11 16.1 10.3C18.9 9.6 21.6 10.1 24 10.1Z';

const SIZE_CLASSES: Record<M3ELoadingIndicatorSize, string> = {
  sm: 'size-5 p-0.5',
  md: 'size-10 p-1.5',
  lg: 'size-12 p-2',
};

/**
 * Material 3 Expressive morphing polygon loading indicator contained inside a primary-container badge,
 * gracefully degrading to a static ring under prefers-reduced-motion: reduce.
 */
export function M3ELoadingIndicator({
  size = 'md',
  label = '加载中…',
  decorative = false,
  className,
}: M3ELoadingIndicatorProps): ReactElement {
  return (
    <span
      role={decorative ? undefined : 'status'}
      aria-live={decorative ? undefined : 'polite'}
      aria-hidden={decorative ? true : undefined}
      className={cn(
        'inline-flex shrink-0 items-center justify-center rounded-full bg-m3e-primary-container text-m3e-on-primary-container',
        SIZE_CLASSES[size],
        className,
      )}
    >
      {decorative ? null : <span className="sr-only">{label}</span>}
      <svg
        viewBox="0 0 48 48"
        aria-hidden="true"
        className="m3e-loading-svg size-full overflow-visible"
      >
        <path className="m3e-loading-shape fill-current" d={INITIAL_POLYGON_PATH} />
        <circle
          className="m3e-loading-reduced-ring fill-none stroke-current"
          cx="24"
          cy="24"
          r="11"
          strokeWidth="3.5"
        />
      </svg>
    </span>
  );
}
