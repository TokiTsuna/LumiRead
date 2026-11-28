import type { ReactElement } from 'react';
import { M3ELoadingIndicator } from '@/components/ui/M3ELoadingIndicator';

export function SidebarLoadingState({ label }: { label: string }): ReactElement {
  return (
    <div
      role="status"
      className="flex items-center justify-center gap-2 px-4 py-8 text-xs text-m3e-on-surface-variant"
    >
      <M3ELoadingIndicator size="sm" decorative />
      {label}
    </div>
  );
}
