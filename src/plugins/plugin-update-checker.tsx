import { useEffect, useRef, useState, type ReactNode } from 'react';
import { m3eButton } from '@/components/ui/m3e';
import type { PluginResponse } from '../../shared/pluginManifest';
import type { PluginAction } from './registry';
import { pluginErrorMessage } from './plugin-runtime';

export function PluginUpdateChecker({ action }: { action: PluginAction }): ReactNode {
  const [release, setRelease] = useState<Extract<PluginResponse, { kind: 'release' }>>();
  const [message, setMessage] = useState('');
  const [pending, setPending] = useState(false);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  function check(): void {
    if (!action.request || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setPending(true);
    setMessage('');
    setRelease(undefined);
    void action
      .request({}, controller.signal)
      .then(result => {
        if (controller.signal.aborted) return;
        if (!result.ok) setMessage(pluginErrorMessage(result.code));
        else if (result.value.kind === 'release') setRelease(result.value);
        else setMessage('GitHub Releases 上没有更新的版本。');
      })
      .catch(() => setMessage('检查更新失败。'))
      .finally(() => {
        request.current = null;
        if (!controller.signal.aborted) setPending(false);
      });
  }
  return (
    <div className="space-y-2">
      <button
        className={m3eButton({ variant: 'tonal', size: 'sm' })}
        type="button"
        disabled={pending}
        onClick={check}
      >
        {pending ? '正在检查…' : '手动检查 GitHub Releases'}
      </button>
      {message ? (
        <p role="status" className="text-xs">
          {message}
        </p>
      ) : null}
      {release ? (
        <div className="space-y-2">
          <p className="font-semibold">{release.tag}</p>
          {release.notes ? (
            <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-words text-xs">
              {release.notes}
            </pre>
          ) : null}
          <button
            className={m3eButton({ variant: 'tonal', size: 'sm' })}
            type="button"
            onClick={() => {
              void window.electronAPI
                ?.openExternal(release.url)
                .catch(() => setMessage('无法打开发布页。'));
            }}
          >
            打开下载页
          </button>
        </div>
      ) : null}
    </div>
  );
}
