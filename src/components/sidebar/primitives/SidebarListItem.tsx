import type { ReactElement, ReactNode } from 'react';
import { cn } from '@/components/ui/m3e';

interface SidebarListItemProps {
  variant: 'row' | 'card';
  active?: boolean;
  className?: string;
  children: ReactNode;
}

export function SidebarListItem({
  variant,
  active,
  className,
  children,
}: SidebarListItemProps): ReactElement {
  return (
    <div
      className={cn(
        'transition-colors duration-m3e-effects ease-m3e-effects',
        variant === 'card' ? 'rounded-m3e-md' : 'rounded-m3e-sm',
        active
          ? 'bg-m3e-primary-container text-m3e-on-primary-container'
          : variant === 'card'
            ? 'bg-m3e-container-default/80 text-m3e-on-surface hover:bg-m3e-container-high'
            : 'text-m3e-on-surface hover:bg-m3e-state-hover',
        className,
      )}
    >
      {children}
    </div>
  );
}
