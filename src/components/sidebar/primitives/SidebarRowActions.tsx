import type { ComponentPropsWithoutRef, ReactElement } from 'react';
import { m3eIconButton } from '@/components/ui/m3e';

interface SidebarRowActionProps extends ComponentPropsWithoutRef<'button'> {
  activeRow?: boolean;
  danger?: boolean;
}

export const SIDEBAR_REVEAL_ACTION =
  'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100';

export function SidebarRowAction({
  activeRow,
  danger,
  className,
  ...props
}: SidebarRowActionProps): ReactElement {
  return (
    <button
      type="button"
      {...props}
      className={sidebarRowActionClass({ activeRow, danger, className })}
    />
  );
}

export function sidebarRowActionClass({
  activeRow,
  danger,
  className,
}: Pick<SidebarRowActionProps, 'activeRow' | 'danger' | 'className'> = {}): string {
  return m3eIconButton({
    size: 'sm',
    className: [
      'size-6 p-0 transition-[opacity,border-radius,background-color,color,transform] focus-visible:-outline-offset-2 motion-reduce:active:scale-100',
      activeRow
        ? 'text-m3e-on-primary-container hover:text-m3e-on-primary-container hover:bg-m3e-on-primary-container/10 active:bg-m3e-on-primary-container/20 focus-visible:outline-m3e-on-primary-container'
        : '',
      danger && !activeRow ? 'hover:bg-m3e-error-container hover:text-m3e-on-error-container' : '',
      className,
    ]
      .filter(Boolean)
      .join(' '),
  });
}
