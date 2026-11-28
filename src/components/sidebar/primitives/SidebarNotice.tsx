import type { ReactElement, ReactNode } from 'react';
import { cn } from '@/components/ui/m3e';

interface SidebarNoticeProps {
  tone: 'error' | 'info';
  children: ReactNode;
}

export function SidebarNotice({ tone, children }: SidebarNoticeProps): ReactElement {
  return (
    <p
      role={tone === 'error' ? 'alert' : 'status'}
      className={cn(
        'rounded-m3e-sm px-2.5 py-1.5 text-xs',
        tone === 'error'
          ? 'bg-m3e-error-container text-m3e-on-error-container'
          : 'bg-m3e-container-high text-m3e-on-surface-variant',
      )}
    >
      {children}
    </p>
  );
}
