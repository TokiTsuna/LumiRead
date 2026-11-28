import { useState, type KeyboardEvent } from 'react';
import { Check, Pencil, Plus, Trash2, X } from 'lucide-react';
import { cn, m3eButton } from '@/components/ui/m3e';
import type { TextRules } from '@/utils/textCleanupRules';

interface Props {
  rules: TextRules;
  onChange(rules: NonNullable<TextRules>): void;
}

const INPUT_CLASS =
  'w-full rounded-m3e-md border border-m3e-outline-variant/75 bg-m3e-container-lowest px-3 py-2 text-xs text-m3e-on-surface placeholder:text-m3e-on-surface-variant/75 outline-none transition-colors hover:border-m3e-outline focus-visible:border-m3e-primary focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-m3e-primary';

export function TextRuleEditor({ rules = [], onChange }: Props) {
  const [find, setFind] = useState('');
  const [replacement, setReplacement] = useState('');
  const [editing, setEditing] = useState<number | null>(null);
  const canSubmit = Boolean(find) && (editing !== null || rules.length < 100);

  function reset() {
    setFind('');
    setReplacement('');
    setEditing(null);
  }

  function commitRule() {
    if (!canSubmit) return;
    const rule = {
      find,
      replace: replacement,
      enabled: editing === null || rules[editing].enabled,
    };
    onChange(
      editing === null ? [...rules, rule] : rules.map((item, i) => (i === editing ? rule : item)),
    );
    reset();
  }

  function handleInputKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Enter') {
      event.preventDefault();
      commitRule();
    }
  }

  return (
    <fieldset className="p-4 rounded-m3e-lg bg-m3e-container-low border border-m3e-outline-variant/60 space-y-3">
      <legend className="sr-only">文本清洗（TXT、Markdown）</legend>
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-[11px] font-mono font-bold text-m3e-on-surface-variant uppercase tracking-wider">
          // 文本清洗（TXT、Markdown）
        </h3>
        <span className="rounded-full bg-m3e-container-high px-2 py-0.5 font-mono text-[10px] font-medium text-m3e-on-surface-variant">
          {rules.length} / 100
        </span>
      </div>
      <p className="text-[11px] text-m3e-on-surface-variant">
        按列表顺序匹配原文，替换文字留空时会删除匹配文字。
      </p>
      {rules.length > 0 ? (
        <ol className="space-y-1.5 max-h-48 overflow-y-auto pr-0.5">
          {rules.map((rule, index) => (
            <li
              key={index}
              className={cn(
                'flex items-center gap-2 rounded-m3e-md border px-3 py-2 text-xs transition-colors',
                editing === index
                  ? 'border-m3e-primary bg-m3e-primary-container/35'
                  : 'border-m3e-outline-variant/55 bg-m3e-container-lowest/80',
              )}
            >
              <label className="flex min-w-0 flex-1 items-center gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={rule.enabled}
                  onChange={() =>
                    onChange(
                      rules.map((item, i) =>
                        i === index ? { ...item, enabled: !item.enabled } : item,
                      ),
                    )
                  }
                  className="size-3.5 shrink-0 cursor-pointer rounded accent-m3e-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-m3e-primary"
                />
                <span
                  className={cn(
                    'min-w-0 flex-1 break-all font-mono text-[11px] text-m3e-on-surface',
                    !rule.enabled && 'opacity-50 line-through',
                  )}
                >
                  {rule.find}
                  <span className="mx-1.5 text-m3e-on-surface-variant">→</span>
                  {rule.replace || (
                    <span className="italic text-m3e-on-surface-variant">（删除）</span>
                  )}
                </span>
              </label>
              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    setEditing(index);
                    setFind(rule.find);
                    setReplacement(rule.replace);
                  }}
                  className={m3eButton({
                    variant: 'outlined',
                    size: 'sm',
                    className: 'px-2.5 py-1 text-[11px]',
                  })}
                >
                  <Pencil aria-hidden="true" className="size-3" />
                  <span>编辑</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    reset();
                    onChange(rules.filter((_, i) => i !== index));
                  }}
                  className={m3eButton({
                    variant: 'text',
                    tone: 'danger',
                    size: 'sm',
                    className: 'px-2 py-1 text-[11px]',
                  })}
                >
                  <Trash2 aria-hidden="true" className="size-3" />
                  <span>删除</span>
                </button>
              </div>
            </li>
          ))}
        </ol>
      ) : null}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-center">
        <input
          aria-label="查找文字"
          placeholder="查找文字"
          maxLength={64}
          value={find}
          onChange={e => setFind(e.target.value)}
          onKeyDown={handleInputKeyDown}
          className={INPUT_CLASS}
        />
        <input
          aria-label="替换文字"
          placeholder="替换文字"
          value={replacement}
          onChange={e => setReplacement(e.target.value)}
          onKeyDown={handleInputKeyDown}
          className={INPUT_CLASS}
        />
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={!canSubmit}
            onClick={commitRule}
            className={m3eButton({
              variant: 'filled',
              size: 'sm',
              className: 'h-[34px] shrink-0 px-3.5 whitespace-nowrap',
            })}
          >
            {editing === null ? (
              <Plus aria-hidden="true" className="size-3.5" />
            ) : (
              <Check aria-hidden="true" className="size-3.5" />
            )}
            <span>{editing === null ? '添加规则' : '保存修改'}</span>
          </button>
          {editing !== null && (
            <button
              type="button"
              onClick={reset}
              className={m3eButton({
                variant: 'outlined',
                size: 'sm',
                className: 'h-[34px] shrink-0 px-3 whitespace-nowrap',
              })}
            >
              <X aria-hidden="true" className="size-3.5" />
              <span>取消</span>
            </button>
          )}
        </div>
      </div>
    </fieldset>
  );
}
