import { useState } from 'react';
import type { TextRules } from '@/utils/textCleanupRules';

interface Props {
  rules: TextRules;
  onChange(rules: NonNullable<TextRules>): void;
}

export function TextRuleEditor({ rules = [], onChange }: Props) {
  const [find, setFind] = useState('');
  const [replacement, setReplacement] = useState('');
  const [editing, setEditing] = useState<number | null>(null);
  function reset() {
    setFind('');
    setReplacement('');
    setEditing(null);
  }
  return (
    <fieldset className="space-y-2">
      <legend>文本清洗（TXT、Markdown）</legend>
      <p className="text-xs">按列表顺序匹配原文。替换为空会删除匹配文字。</p>
      <ol>
        {rules.map((rule, index) => (
          <li key={index} className="flex items-center gap-2">
            <label className="min-w-0 flex-1 break-all">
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
              />
              {rule.find} → {rule.replace || '（删除）'}
            </label>
            <button
              type="button"
              onClick={() => {
                setEditing(index);
                setFind(rule.find);
                setReplacement(rule.replace);
              }}
            >
              编辑
            </button>
            <button
              type="button"
              onClick={() => {
                reset();
                onChange(rules.filter((_, i) => i !== index));
              }}
            >
              删除
            </button>
          </li>
        ))}
      </ol>
      <div className="flex flex-wrap gap-2">
        <input
          aria-label="查找文字"
          placeholder="查找文字"
          maxLength={64}
          value={find}
          onChange={e => setFind(e.target.value)}
        />
        <input
          aria-label="替换文字"
          placeholder="替换文字"
          value={replacement}
          onChange={e => setReplacement(e.target.value)}
        />
        <button
          type="button"
          disabled={!find || (editing === null && rules.length >= 100)}
          onClick={() => {
            const rule = {
              find,
              replace: replacement,
              enabled: editing === null || rules[editing].enabled,
            };
            onChange(
              editing === null
                ? [...rules, rule]
                : rules.map((item, i) => (i === editing ? rule : item)),
            );
            reset();
          }}
        >
          {editing === null ? '添加规则' : '保存修改'}
        </button>
        {editing !== null && (
          <button type="button" onClick={reset}>
            取消
          </button>
        )}
      </div>
    </fieldset>
  );
}
