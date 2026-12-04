import { useEffect, useState, type ReactNode } from 'react';
import { AnchoredPopover } from '@/components/AnchoredPopover';
import { m3eButton } from '@/components/ui/m3e';
import { useStoreSelector } from '@/state/createStore';
import type { LumiPluginHost, PluginSelectionProps } from './registry';
import { createAIStore } from './plugin-ai-store';
import { sanitizeAiMarkdown } from './plugin-ai-markdown';

interface AiSelectionProps extends PluginSelectionProps {
  host: LumiPluginHost;
}

export function PluginAiSelection({
  host,
  selection,
  anchor,
  onClose,
  onSave,
}: AiSelectionProps): ReactNode {
  const [ai] = useState(createAIStore);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [context] = useState(() => selection.readContext?.());
  const [includeContext, setIncludeContext] = useState(true);
  const answer = useStoreSelector(ai.store, state => state);
  useEffect(() => () => ai.stop(), [ai]);

  async function save(): Promise<void> {
    setSaving(true);
    setSaveError('');
    try {
      if ((await onSave(answer.text)) !== false) onClose();
      else setSaveError('无法保存批注。');
    } catch {
      setSaveError('无法保存批注。');
    } finally {
      setSaving(false);
    }
  }
  return (
    <AnchoredPopover anchor={anchor} label="AI 划词解释" onClose={onClose}>
      <div className="space-y-2">
        <h3 className="font-semibold">AI 划词解释</h3>
        <p className="break-all text-xs">
          {host.config.origin} · {host.config.model}
        </p>
        <blockquote className="max-h-24 overflow-auto break-words text-xs">
          {selection.text}
        </blockquote>
        {context && answer.phase === 'idle' ? (
          <label className="block text-xs">
            <input
              type="checkbox"
              checked={includeContext}
              onChange={event => setIncludeContext(event.target.checked)}
            />{' '}
            同时发送选区前后各最多 500 字
          </label>
        ) : null}
        {answer.text ? (
          <div
            className="break-words"
            dangerouslySetInnerHTML={{ __html: sanitizeAiMarkdown(answer.text) }}
          />
        ) : null}
        {answer.error || saveError ? <p role="alert">{answer.error ?? saveError}</p> : null}
        {answer.phase === 'streaming' ? (
          <button type="button" className={m3eButton({ size: 'sm' })} onClick={ai.cancel}>
            停止生成
          </button>
        ) : answer.phase === 'ready' ? (
          <button
            type="button"
            className={m3eButton({ size: 'sm' })}
            disabled={saving}
            onClick={() => void save()}
          >
            存为批注
          </button>
        ) : (
          <button
            data-popover-focus=""
            type="button"
            className={m3eButton({ size: 'sm' })}
            onClick={() => {
              void ai.start(host.network.request, {
                operationId: 'explain',
                input: {
                  selectionText: selection.text,
                  ...(includeContext && context
                    ? { selectionContext: `${context.before}\n…\n${context.after}` }
                    : {}),
                },
              });
            }}
          >
            发送并解释
          </button>
        )}
      </div>
    </AnchoredPopover>
  );
}
