import React, { useId } from 'react';
import { X } from 'lucide-react';
import { useOptionalUIActions, useUISelector } from '@/hooks/useUI';
import { READER_SHORTCUTS } from '@/constants/shortcuts';
import { ModalShell } from '@/components/ModalShell';

export interface HelpModalProps {
  isOpen?: boolean;
  onClose?: () => void;
}

export const HelpModal: React.FC<HelpModalProps> = ({
  isOpen: isOpenProp,
  onClose: onCloseProp,
}) => {
  const ui = useOptionalUIActions();
  const contextOpen = useUISelector(state => state.isHelpOpen, undefined, false);
  const isHelpOpen = isOpenProp ?? contextOpen;
  const closeHelp = onCloseProp ?? (() => ui?.setIsHelpOpen(false));
  const titleId = useId();

  return (
    <ModalShell
      modalId="help"
      isOpen={isHelpOpen}
      onClose={closeHelp}
      titleId={titleId}
      overlayClassName="p-4 backdrop-blur-sm"
      panelClassName="w-full max-w-md max-h-[90vh] overflow-hidden flex flex-col text-m3e-on-surface"
    >
      <div className="flex items-center justify-between border-b border-m3e-outline-variant/60 bg-m3e-container-low/80 px-6 py-4">
        <h2 id={titleId} className="text-sm font-semibold tracking-tight text-m3e-on-surface">
          快捷键指南
        </h2>
        <button
          type="button"
          aria-label="关闭帮助"
          onClick={closeHelp}
          className="theme-invert-hover inline-flex size-8 shrink-0 items-center justify-center rounded-full active:rounded-m3e-sm transition-[border-radius,background-color,color,transform] duration-m3e-spatial-fast ease-m3e-spatial-fast active:scale-95 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-m3e-primary"
        >
          <X aria-hidden="true" className="size-4" />
        </button>
      </div>
      <dl className="flex-1 overflow-y-auto px-6 py-4 space-y-1.5 text-xs">
        {READER_SHORTCUTS.map(({ keys, label }) => (
          <div
            key={label}
            className="flex items-center justify-between gap-3 py-1.5 border-b border-m3e-outline-variant/35 last:border-b-0"
          >
            <dt>
              <kbd className="rounded-m3e-xs border border-m3e-outline-variant/60 bg-m3e-container-high px-2 py-0.5 font-mono text-[11px] font-semibold text-m3e-on-surface">
                {keys.join(' / ')}
              </kbd>
            </dt>
            <dd className="text-right text-m3e-on-surface-variant">{label}</dd>
          </div>
        ))}
      </dl>
      <div className="px-6 pb-5 pt-2">
        <button
          type="button"
          onClick={closeHelp}
          className="theme-invert inline-flex w-full items-center justify-center rounded-full active:rounded-xl px-5 py-2.5 text-xs font-semibold shadow-m3e-1 transition-[border-radius,box-shadow,transform,opacity] duration-m3e-spatial-fast ease-m3e-spatial-fast hover:opacity-95 active:scale-[0.98] cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-m3e-primary"
        >
          关闭
        </button>
      </div>
    </ModalShell>
  );
};
