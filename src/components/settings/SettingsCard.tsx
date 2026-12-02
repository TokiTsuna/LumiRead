import type { ReactNode } from 'react';
import { cn } from '@/components/ui/m3e';

interface SettingsCardProps {
  title: string;
  children: ReactNode;
  target?: string;
  headingAside?: ReactNode;
  className?: string;
}

export function SettingsCard({
  title,
  children,
  target,
  headingAside,
  className,
}: SettingsCardProps) {
  return (
    <section data-setting={target} data-setting-key={target} className="min-w-0">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2 px-1">
        <h4 className="text-xs font-semibold tracking-wide text-m3e-on-surface-variant">{title}</h4>
        {headingAside}
      </div>
      <div className={cn('workbench-card space-y-3', className)}>{children}</div>
    </section>
  );
}
