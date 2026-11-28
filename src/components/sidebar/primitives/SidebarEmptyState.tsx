import type { LucideIcon } from 'lucide-react';
import type { ReactElement, ReactNode } from 'react';

interface SidebarEmptyStateProps {
  icon: LucideIcon;
  title: string;
  description?: string;
  action?: ReactNode;
}

export function SidebarEmptyState({
  icon: Icon,
  title,
  description,
  action,
}: SidebarEmptyStateProps): ReactElement {
  return (
    <div className="flex flex-col items-center gap-2 px-4 py-8 text-center">
      <span className="flex size-10 items-center justify-center rounded-m3e-md bg-m3e-container-high text-m3e-primary">
        <Icon aria-hidden="true" className="size-5" />
      </span>
      <p className="text-xs font-semibold text-m3e-on-surface">{title}</p>
      {description ? (
        <p className="text-[11px] text-m3e-on-surface-variant">{description}</p>
      ) : null}
      {action}
    </div>
  );
}
