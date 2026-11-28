import type { ReactElement, ReactNode } from 'react';
import { cn } from '@/components/ui/m3e';

interface SidebarMetaStripProps {
  children: ReactNode;
  action?: ReactNode;
  className?: string;
}

export function SidebarMetaStrip({
  children,
  action,
  className,
}: SidebarMetaStripProps): ReactElement {
  return (
    <div
      className={cn(
        'flex shrink-0 items-center justify-between gap-2 border-b border-m3e-outline-variant/40 px-2.5 py-1 font-mono text-[10px] tabular-nums text-m3e-on-surface-variant',
        className,
      )}
    >
      <span className="min-w-0">{children}</span>
      {action}
    </div>
  );
}
