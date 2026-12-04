import { configureDesktopPlugins, pluginRegistry, type PluginLoader } from '@/plugins/registry';
import { BUILT_IN_PLUGIN_MANIFESTS } from '../../shared/pluginManifest';
import type { PluginError, PluginResult } from '../../shared/pluginManifest';
import type {
  PluginDispatch,
  PluginDispatchResponse,
  PluginPolicySnapshot,
} from '../../shared/pluginPolicyContract';

const cleanups = new Map<string, Promise<PluginResult<PluginPolicySnapshot>>>();

function execute(
  intent: { revision: number; pluginId: string } & (
    | Pick<Extract<PluginDispatch, { call: unknown }>, 'call'>
    | Pick<Extract<PluginDispatch, { push: unknown }>, 'push'>
  ),
  signal: AbortSignal,
  onText?: (text: string) => void,
): Promise<PluginResult<PluginDispatchResponse>> {
  const api = window.electronAPI?.plugins;
  if (!api?.execute || signal.aborted) return Promise.resolve({ ok: false, code: 'aborted' });
  const requestId = crypto.randomUUID();
  const unsubscribe = onText
    ? api.onText((id, text) => {
        if (id === requestId && !signal.aborted) onText(text);
      })
    : undefined;
  const abort = () => {
    void api.cancel(requestId).catch(() => {});
  };
  signal.addEventListener('abort', abort, { once: true });
  return api
    .execute({ ...intent, requestId })
    .catch(() => ({ ok: false, code: 'unavailable' }) as const)
    .finally(() => {
      unsubscribe?.();
      signal.removeEventListener('abort', abort);
    });
}

configureDesktopPlugins({
  async request(pluginId, _generation, revision, call, signal, onText) {
    const result = await execute({ pluginId, revision, call }, signal, onText);
    if (!result.ok) return result;
    if (result.value.kind === 'push-results') return { ok: false, code: 'invalid-response' };
    return { ok: true, value: result.value };
  },
  push: (pluginId, revision, push, signal) => execute({ pluginId, revision, push }, signal),
});

export function applyPluginPolicy(snapshot: PluginPolicySnapshot): Promise<void> {
  const loaders = [...BUILT_IN_PLUGIN_MANIFESTS, ...(snapshot.importedManifests ?? [])].flatMap(
    (manifest): PluginLoader[] => {
      const capabilities = manifest.requiredCapabilities;
      if (manifest.status !== 'available') return [];
      return [
        {
          manifest,
          async load() {
            if (capabilities.includes('highlightPushTargets')) {
              return (await import('./plugin-highlight-push')).createHighlightPush(manifest);
            }
            if (capabilities.includes('selectionActions')) {
              return (await import('./plugin-ai-assistant')).createAiAssistant(manifest);
            }
            return (await import('./plugin-actions')).createActionPlugin(manifest);
          },
        },
      ];
    },
  );
  return pluginRegistry.sync(snapshot, loaders);
}

export async function finishPluginCleanup(
  snapshot: PluginPolicySnapshot,
  pluginId: string,
): Promise<PluginResult<PluginPolicySnapshot>> {
  const api = window.electronAPI?.plugins;
  if (!api?.finishCleanup) return { ok: false, code: 'unavailable' };
  const existing = cleanups.get(pluginId);
  if (existing) return existing;
  const job = (async () => {
    const manifest =
      snapshot.importedManifests?.find(item => item.pluginId === pluginId) ??
      BUILT_IN_PLUGIN_MANIFESTS.find(item => item.pluginId === pluginId);
    if (manifest?.requiredCapabilities.includes('highlightPushTargets')) {
      const { pluginDbExists, clearPushReceipts } = await import('./pluginDb');
      if (await pluginDbExists()) await clearPushReceipts(pluginId);
    }
    return api.finishCleanup({ revision: snapshot.revision, pluginId });
  })()
    .catch(() => ({ ok: false, code: 'storage-error' }) as const)
    .finally(() => cleanups.delete(pluginId));
  cleanups.set(pluginId, job);
  return job;
}

export async function resumePluginCleanups(initial: PluginPolicySnapshot): Promise<void> {
  let snapshot = initial;
  for (const [id, grant] of Object.entries(initial.plugins)) {
    if (!grant?.pendingCleanup || !snapshot.plugins[id]?.pendingCleanup) continue;
    const result = await finishPluginCleanup(snapshot, id);
    if (result.ok) {
      snapshot = result.value;
      await applyPluginPolicy(snapshot);
    }
  }
}

export function pluginErrorMessage(code: PluginError): string {
  switch (code) {
    case 'credential-required':
      return '请在扩展设置中录入服务凭证。';
    case 'blocked-destination':
      return '该地址未获授权或无法安全访问。';
    case 'budget-exceeded':
      return '本次操作超过体积限制。';
    case 'invalid-input':
      return '内容或服务设置无效。';
    case 'invalid-response':
      return '服务返回了无法识别的数据。';
    case 'storage-error':
      return '无法保存插件数据。';
    case 'aborted':
      return '操作已取消。';
    default:
      return '操作暂不可用，请检查扩展设置后重试。';
  }
}
