import React, { useId } from 'react';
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
      panelClassName="w-full max-w-md max-h-[90vh] overflow-y-auto border-2 border-current shadow-2xl p-5 space-y-4 text-current"
    >
      <div className="flex items-center justify-between border-b border-current/20 pb-3">
        <h2 id={titleId} className="font-bold text-xs">
          快捷键指南
        </h2>
        <button
          aria-label="关闭帮助"
          onClick={closeHelp}
          className="theme-invert-hover p-1 cursor-pointer"
        >
          ✕
        </button>
      </div>
      <dl className="space-y-2 text-xs opacity-90">
        {READER_SHORTCUTS.map(({ keys, label }) => (
          <div key={label} className="flex justify-between gap-3 py-1 border-b border-current/10">
            <dt>
              <kbd className="font-mono font-bold">{keys.join(' / ')}</kbd>
            </dt>
            <dd className="text-right">{label}</dd>
          </div>
        ))}
      </dl>
      <button
        onClick={closeHelp}
        className="theme-invert w-full py-1.5 font-bold text-xs cursor-pointer"
      >
        关闭
      </button>
    </ModalShell>
  );
};
