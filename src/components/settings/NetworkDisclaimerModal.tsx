import { useId, useRef, useState, type ReactElement } from 'react';
import { ModalShell } from '@/components/ModalShell';
import { m3eButton } from '@/components/ui/m3e';
import {
  CURRENT_DISCLAIMER_VERSION,
  NETWORK_DISCLAIMER_SECTIONS,
  NETWORK_DISCLAIMER_TITLE,
} from '../../../shared/pluginManifest';

interface NetworkDisclaimerModalProps {
  readonly reviewOnly: boolean;
  readonly pending: boolean;
  readonly error: string;
  readonly onClose: () => void;
  readonly onConfirm: () => void;
}

export function NetworkDisclaimerModal({
  reviewOnly,
  pending,
  error,
  onClose,
  onConfirm,
}: NetworkDisclaimerModalProps): ReactElement {
  const titleId = useId();
  const descriptionId = useId();
  const cancelRef = useRef<HTMLButtonElement>(null);
  const [checked, setChecked] = useState(false);
  return (
    <ModalShell
      modalId="network-disclaimer"
      isOpen
      onClose={onClose}
      exitMs={0}
      confirmDialog
      titleId={titleId}
      descriptionId={descriptionId}
      initialFocusRef={cancelRef}
      panelClassName="w-full max-w-lg space-y-4 p-5 text-m3e-on-surface"
    >
      <h2 id={titleId} className="text-base font-semibold">
        {NETWORK_DISCLAIMER_TITLE}（v{CURRENT_DISCLAIMER_VERSION}）
      </h2>
      <div
        className="plugin-disclaimer-copy space-y-3 text-sm"
        role="region"
        aria-labelledby={titleId}
        tabIndex={0}
      >
        {NETWORK_DISCLAIMER_SECTIONS.map(([title, body]) => (
          <p key={title}>
            <strong>{title}。</strong>
            {body}
          </p>
        ))}
      </div>
      <p id={descriptionId} className="text-sm text-m3e-on-surface-variant">
        {reviewOnly
          ? '您可在「扩展与联网」中撤销同意。'
          : '请阅读说明，勾选后即可同意并开启联网扩展。'}
      </p>
      {reviewOnly ? null : (
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={checked}
            disabled={pending}
            onChange={event => setChecked(event.currentTarget.checked)}
          />
          我已阅读并同意上述说明
        </label>
      )}
      {error ? (
        <p role="alert" className="text-sm">
          {error}
        </p>
      ) : null}
      <div className="flex justify-end gap-2">
        <button
          ref={cancelRef}
          type="button"
          disabled={pending}
          onClick={onClose}
          className={m3eButton({ variant: 'tonal', size: 'sm' })}
        >
          {reviewOnly ? '关闭' : '暂不开启'}
        </button>
        {reviewOnly ? null : (
          <button
            type="button"
            disabled={!checked || pending}
            onClick={onConfirm}
            className={m3eButton({ size: 'sm' })}
          >
            同意并开启
          </button>
        )}
      </div>
    </ModalShell>
  );
}
