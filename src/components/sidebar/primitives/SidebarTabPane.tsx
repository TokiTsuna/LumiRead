import type { ReactElement, ReactNode } from 'react';
import { cn } from '@/components/ui/m3e';

interface SidebarTabPaneProps {
  headerBar?: ReactNode;
  toolbar?: ReactNode;
  toolbarClassName?: string;
  metaStrip?: ReactNode;
  children: ReactNode;
}

export function SidebarTabPane({
  headerBar,
  toolbar,
  toolbarClassName,
  metaStrip,
  children,
}: SidebarTabPaneProps): ReactElement {
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {headerBar}
      {toolbar ? (
        <div className={cn('flex shrink-0 flex-col gap-1.5 px-2.5 pb-1 pt-1.5', toolbarClassName)}>
          {toolbar}
        </div>
      ) : null}
      {metaStrip}
      <div className="flex min-h-0 flex-1 flex-col">{children}</div>
    </div>
  );
}
