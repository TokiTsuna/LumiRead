import { useEffect, useState, type ReactNode } from 'react';
import { m3eButton } from '@/components/ui/m3e';
import type { PluginPermissionManifest, PluginResult } from '../../shared/pluginManifest';
import type {
  PluginConfig,
  PluginGrant,
  PluginPolicySnapshot,
  SecretMeta,
} from '../../shared/pluginPolicyContract';
import { pluginErrorMessage } from './plugin-runtime';

interface ConnectionProps {
  manifest: PluginPermissionManifest;
  grant?: PluginGrant;
  snapshot: PluginPolicySnapshot;
  pending: boolean;
  submit(action: () => Promise<PluginResult<PluginPolicySnapshot>>): void;
}

const button = m3eButton({ variant: 'tonal', size: 'sm' });

export function PluginConnectionSettings({
  manifest,
  grant,
  snapshot,
  submit,
  pending,
}: ConnectionProps): ReactNode {
  const { pluginId, networkScope, credentialSlots } = manifest;
  const config = grant?.config;
  const api = window.electronAPI?.plugins;
  const secrets = window.electronAPI?.secrets;
  const [status, setStatus] = useState<SecretMeta['status']>();
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const ai = pluginId.startsWith('ai-assistant');
  const webhook = pluginId === 'highlight-push';
  const [provider, setProvider] = useState(config?.provider ?? 'openai');
  const [webhookMode, setWebhookMode] = useState(config?.webhookMode ?? 'json');
  const slot =
    !webhook || (config?.webhookMode && config.webhookMode !== 'json')
      ? credentialSlots?.[0]
      : undefined;
  const origin = config?.origin;

  useEffect(() => {
    if (!slot || !secrets?.listMeta || !origin) return;
    let current = true;
    void secrets
      .listMeta(pluginId)
      .then(result => {
        if (current) setStatus(result.ok ? result.value[0]?.status : undefined);
      })
      .catch(() => {
        if (current) setStatus(undefined);
      });
    return () => {
      current = false;
    };
  }, [slot, pluginId, secrets, origin, snapshot.revision]);

  async function changeSecret(remove: boolean): Promise<void> {
    if (!secrets || !slot || !origin || saving) return;
    const change = { revision: snapshot.revision, target: { pluginId, origin, slot } };
    setSaving(true);
    setError('');
    try {
      if (remove) {
        const result = await secrets.delete(change);
        if (!result.ok) setError(pluginErrorMessage(result.code));
        else setStatus('missing');
      } else {
        const result = await secrets.set(change);
        if (!result.ok) setError(pluginErrorMessage(result.code));
        else setStatus(result.value.status);
      }
    } catch {
      setError('无法更新凭证。');
    } finally {
      setSaving(false);
    }
  }

  if (!api || grant?.pendingCleanup) return null;
  if (pluginId === 'highlight-push-obsidian') {
    return (
      <>
        {config?.vaultPath ? <p className="break-all text-xs">{config.vaultPath}</p> : null}
        <button
          type="button"
          disabled={pending}
          className={button}
          onClick={() => submit(() => api.chooseVault({ revision: snapshot.revision, pluginId }))}
        >
          选择 Obsidian Vault
        </button>
      </>
    );
  }
  const fixed =
    networkScope.tier === 'fixed-remote'
      ? networkScope.origins[0]
      : 'origin' in networkScope
        ? networkScope.origin
        : undefined;
  const defaultOrigin =
    origin ??
    fixed ??
    (pluginId === 'ai-assistant-ollama'
      ? 'http://127.0.0.1:11434'
      : pluginId === 'ai-assistant'
        ? 'https://api.openai.com'
        : '');
  return (
    <>
      {!grant?.package && (ai || fixed === undefined || pluginId === 'highlight-push-anki') ? (
        <form
          className="space-y-2"
          key={snapshot.revision}
          onSubmit={event => {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            const rawOrigin =
              webhook && webhookMode === 'flomo'
                ? 'https://flomoapp.com'
                : String(data.get('origin') ?? fixed ?? '').trim();
            const normalized = URL.parse(rawOrigin);
            if (
              !normalized ||
              normalized.username ||
              normalized.password ||
              normalized.search ||
              normalized.hash ||
              normalized.pathname !== '/'
            ) {
              setError('请输入包含协议和端口的服务 Origin。');
              return;
            }
            const next: PluginConfig = {
              origin: normalized.origin,
              ...(ai
                ? {
                    model: String(data.get('model') ?? '').trim(),
                    provider: pluginId === 'ai-assistant-ollama' ? 'ollama' : provider,
                  }
                : {}),
              ...(data.get('path') ? { path: String(data.get('path')).trim() } : {}),
              ...(data.get('deck') ? { deck: String(data.get('deck')).trim() } : {}),
              ...(webhook ? { webhookMode } : {}),
            };
            setError('');
            submit(() =>
              api.updatePluginConfig({ revision: snapshot.revision, pluginId, config: next }),
            );
          }}
        >
          {webhook ? (
            <label className="block text-xs">
              Webhook 类型
              <select
                value={webhookMode}
                onChange={event => {
                  const value = event.target.value;
                  if (value === 'json' || value === 'private-json' || value === 'flomo')
                    setWebhookMode(value);
                }}
                className="block w-full rounded-m3e-sm border border-m3e-outline-variant bg-m3e-surface p-2"
              >
                <option value="json">通用 JSON</option>
                <option value="private-json">私密 Webhook URL（n8n 等）</option>
                <option value="flomo">flomo</option>
              </select>
            </label>
          ) : null}
          {fixed === undefined && !(webhook && webhookMode === 'flomo') ? (
            <label className="block text-xs">
              服务 Origin
              <input
                name="origin"
                required
                type="url"
                maxLength={512}
                defaultValue={defaultOrigin}
                className="block w-full rounded-m3e-sm border border-m3e-outline-variant bg-m3e-surface p-2"
              />
            </label>
          ) : null}
          {pluginId === 'ai-assistant' ? (
            <label className="block text-xs">
              AI 协议
              <select
                name="provider"
                value={provider}
                onChange={event => {
                  const value = event.target.value;
                  if (value === 'openai' || value === 'claude' || value === 'gemini')
                    setProvider(value);
                }}
                className="block w-full rounded-m3e-sm border border-m3e-outline-variant bg-m3e-surface p-2"
              >
                <option value="openai">OpenAI 兼容</option>
                <option value="claude">Claude</option>
                <option value="gemini">Gemini</option>
              </select>
            </label>
          ) : null}
          {ai ? (
            <label className="block text-xs">
              模型
              <input
                name="model"
                required
                maxLength={128}
                defaultValue={config?.model}
                className="block w-full rounded-m3e-sm border border-m3e-outline-variant bg-m3e-surface p-2"
              />
            </label>
          ) : null}
          {(webhook && webhookMode === 'json') ||
          (ai && (provider === 'openai' || pluginId === 'ai-assistant-ollama')) ? (
            <label className="block text-xs">
              请求路径
              <input
                name="path"
                placeholder={ai ? '/v1/chat/completions' : '/'}
                defaultValue={config?.path}
                maxLength={1024}
                className="block w-full rounded-m3e-sm border border-m3e-outline-variant bg-m3e-surface p-2"
              />
            </label>
          ) : null}
          {pluginId === 'highlight-push-anki' ? (
            <label className="block text-xs">
              牌组
              <input
                name="deck"
                defaultValue={config?.deck ?? 'Default'}
                maxLength={128}
                className="block w-full rounded-m3e-sm border border-m3e-outline-variant bg-m3e-surface p-2"
              />
            </label>
          ) : null}
          <button type="submit" className={button} disabled={pending || saving}>
            保存服务配置
          </button>
        </form>
      ) : null}
      {slot && origin ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs">
            {status === 'session-only'
              ? '本次运行有效'
              : status === 'stored'
                ? '已保存'
                : status === 'locked'
                  ? '凭证已锁定'
                  : '未录入凭证'}
          </span>
          <button
            type="button"
            className={button}
            disabled={!grant?.enabled || !snapshot.networkEnabled || saving || pending}
            onClick={() => void changeSecret(false)}
          >
            {slot === 'webhook-url' ? '录入私密 Webhook URL' : '录入凭证'}
          </button>
          {status && status !== 'missing' ? (
            <button
              type="button"
              className={button}
              disabled={saving || pending}
              onClick={() => void changeSecret(true)}
            >
              删除凭证
            </button>
          ) : null}
        </div>
      ) : null}
      {error ? <p role="alert">{error}</p> : null}
    </>
  );
}
