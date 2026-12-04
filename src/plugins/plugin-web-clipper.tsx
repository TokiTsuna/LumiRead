import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { ModalShell } from '@/components/ModalShell';
import { m3eButton } from '@/components/ui/m3e';
import { sanitizeFilename } from '@/utils/htmlUtils';
import { useReaderActions } from '@/hooks/useReader';
import type { PluginAction } from './registry';
import { pluginErrorMessage } from './plugin-runtime';

interface ClipperProps {
  action: PluginAction;
  onClose(): void;
}

export function PluginWebClipper({ action, onClose }: ClipperProps): ReactNode {
  const { handleFileLoaded } = useReaderActions();
  const titleId = useId();
  const [pageUrl, setPageUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const running = useRef<AbortController | null>(null);
  useEffect(() => () => running.current?.abort(), []);

  function archive(): void {
    const page = URL.parse(pageUrl.trim());
    if (
      !page ||
      page.origin !== action.config?.origin ||
      page.username ||
      page.password ||
      page.hash
    ) {
      setMessage('请输入已授权 Origin 下的 HTTPS 网页 URL。');
      return;
    }
    if (!action.request || running.current) return;
    const controller = new AbortController();
    running.current = controller;
    setBusy(true);
    setMessage('');
    void action
      .request({ pageUrl: page.href }, controller.signal)
      .then(async result => {
        if (!result.ok) return setMessage(pluginErrorMessage(result.code));
        if (result.value.kind !== 'web-archive') return setMessage('无法识别网页归档。');
        const { parseDocument } = await import('@/services/engine/documentWorkerClient');
        const parsed = await parseDocument(
          { format: 'html', source: result.value.mhtml },
          controller.signal,
        );
        controller.signal.throwIfAborted();
        const title = sanitizeFilename(result.value.title).slice(0, 100) || '网页归档';
        const file = new File(
          ['<!doctype html><meta charset="utf-8"><body>', parsed.html],
          title + '.html',
          { type: 'text/html' },
        );
        if (file.size > 10 * 1024 * 1024) return setMessage('净化后的归档超过离线存储上限。');
        await handleFileLoaded(file, { source: 'input' });
        onClose();
      })
      .catch(() => {
        if (!controller.signal.aborted) setMessage('网页归档失败。');
      })
      .finally(() => {
        if (running.current === controller) {
          running.current = null;
          setBusy(false);
        }
      });
  }
  return (
    <ModalShell
      modalId="web-clipper"
      isOpen
      titleId={titleId}
      onClose={onClose}
      panelClassName="w-full max-w-md space-y-3 p-5"
    >
      <h2 id={titleId} className="font-semibold">
        归档网页
      </h2>
      <p className="break-all text-xs">已授权 Origin · {action.config?.origin}</p>
      <form
        className="space-y-3"
        onSubmit={event => {
          event.preventDefault();
          archive();
        }}
      >
        <label className="block text-sm">
          网页 URL
          <input
            type="url"
            required
            value={pageUrl}
            disabled={busy}
            maxLength={8192}
            onChange={event => setPageUrl(event.target.value)}
            className="block w-full rounded-m3e-sm border border-m3e-outline-variant bg-m3e-surface p-2"
          />
        </label>
        {message ? <p role="alert">{message}</p> : null}
        <button className={m3eButton({ size: 'sm' })} type="submit" disabled={busy}>
          {busy ? '正在归档…' : '抓取并收入书架'}
        </button>
        <button
          className={m3eButton({ variant: 'text', size: 'sm' })}
          type="button"
          onClick={onClose}
        >
          取消
        </button>
      </form>
    </ModalShell>
  );
}
