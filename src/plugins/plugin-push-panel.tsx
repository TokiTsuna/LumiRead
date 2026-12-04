import { useEffect, useEffectEvent, useState, type ReactNode } from 'react';
import { m3eButton } from '@/components/ui/m3e';
import { getHighlightExportGroups } from '@/controllers/annotationsController';
import { matchEpubHref } from '@/utils/epubPaths';
import { pluginRegistry, type PluginAction } from './registry';
import { pluginErrorMessage } from './plugin-runtime';
import { readPushReceipts, storePushReceipts, trackPush } from './pluginDb';
import { hashPluginContent, type PluginInput } from '../../shared/pluginManifest';
import type { PluginPushItem } from '../../shared/pluginPolicyContract';

interface PushPanelProps {
  action: PluginAction;
  selection: Parameters<typeof getHighlightExportGroups>[0];
  onClose(): void;
}

interface PushRow {
  id: string;
  fingerprint?: string;
  item: PluginPushItem;
}
interface PushPlan {
  rows: PushRow[];
  remaining: number;
  skipped: number;
}

async function preparePush({ action, selection }: PushPanelProps): Promise<PushPlan> {
  const [groups, sent] = await Promise.all([
    getHighlightExportGroups(selection),
    readPushReceipts(action.id),
  ]);
  const manifest = pluginRegistry.store
    .getState()
    .plugins.find(entry => entry.manifest.pluginId === action.id)?.manifest;
  const local = manifest?.networkScope.tier === 'local-only';
  const destination = JSON.stringify(action.config ?? {});
  const rows: PushRow[] = [];
  const encoder = new TextEncoder();
  let size = 0;
  let remaining = 0;
  let skipped = 0;
  for (const group of groups) {
    for (const highlight of group.highlights) {
      const { book } = group;
      const chapter = group.chapters?.find(chapter =>
        matchEpubHref(chapter.href, highlight.chapterHref),
      );
      const values: PluginInput = {
        highlightText: highlight.text,
        annotationNote: highlight.note ?? '',
        bookTitle: book.title,
        author: book.author ?? '',
      };
      const input = Object.fromEntries(
        (manifest?.dataEgress ?? []).map(field => [field, values[field] ?? '']),
      );
      const item: PluginPushItem = local
        ? {
            kind: 'local',
            highlightId: highlight.id,
            bookId: book.id,
            bookTitle: book.title,
            text: highlight.text,
            note: highlight.note,
            color: highlight.color,
            chapter: chapter?.title || highlight.chapterHref,
          }
        : { kind: 'remote', input };
      const id = await hashPluginContent(
        JSON.stringify([action.id, destination, book.id, highlight.id]),
      );
      const fingerprint = local ? await hashPluginContent(JSON.stringify(item)) : undefined;
      if (sent.has(id) && sent.get(id) === fingerprint) {
        skipped++;
        continue;
      }
      remaining++;
      if (rows.length === 50) continue;
      size += encoder.encode(JSON.stringify(item)).byteLength;
      if (size <= 480 * 1024) rows.push({ id, fingerprint, item });
    }
  }
  return { rows, remaining, skipped };
}

export function PluginPushPanel(props: PushPanelProps): ReactNode {
  const { action, onClose } = props;
  const { current, filtered, scope } = props.selection;
  const [plan, setPlan] = useState<PushPlan>();
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState('');
  const prepare = useEffectEvent(() => preparePush(props));
  useEffect(() => {
    let current = true;
    void prepare()
      .then(value => {
        if (current) setPlan(value);
      })
      .catch(() => {
        if (current) setMessage('无法读取推送记录。');
      });
    return () => {
      current = false;
    };
  }, [action, scope, filtered, current?.book.id, current?.highlights]);

  function push(): void {
    if (!plan?.rows.length || !action.push || pending) return;
    const target = action.push;
    const job = trackPush(action.id, async () => {
      const result = await target(plan.rows.map(row => row.item));
      if (!result.ok) return pluginErrorMessage(result.code);
      if (result.value.kind !== 'push-results') return '服务返回了无法识别的数据。';
      const { sent, failure } = result.value;
      if (sent)
        await storePushReceipts(
          action.id,
          plan.rows.slice(0, sent).map(({ id, fingerprint }) => ({ id, fingerprint })),
        );
      return `已推送 ${sent} 条。${failure ? pluginErrorMessage(failure) : ''}`;
    });
    if (!job) {
      setMessage('该目标已有一个推送任务。');
      return;
    }
    setPending(true);
    void job
      .then(async summary => {
        setMessage(summary);
        setPlan(await preparePush(props));
      })
      .catch(() => {
        setPlan(undefined);
        setMessage('无法保存推送回执。请核对目标服务后再重试。');
      })
      .finally(() => setPending(false));
  }

  return (
    <div className="space-y-2 border-t border-m3e-outline-variant px-6 py-4">
      <p className="font-semibold">{action.label}</p>
      <p className="break-all text-xs">{action.config?.origin ?? action.config?.vaultPath}</p>
      {plan ? (
        <p>
          待推送 {plan.remaining} 条 · 已跳过 {plan.skipped} 条
        </p>
      ) : message ? null : (
        <p>正在读取推送记录…</p>
      )}
      {message ? <p role="status">{message}</p> : null}
      <button
        type="button"
        className={m3eButton({ variant: 'filled', size: 'sm' })}
        onClick={push}
        disabled={pending || !plan?.rows.length}
      >
        {pending ? '正在推送…' : `确认推送${plan?.rows.length ? ` ${plan.rows.length} 条` : ''}`}
      </button>
      <button
        type="button"
        className={m3eButton({ variant: 'text', size: 'sm' })}
        onClick={onClose}
        disabled={pending}
      >
        返回导出
      </button>
    </div>
  );
}
