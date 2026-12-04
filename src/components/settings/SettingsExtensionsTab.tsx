import { lazy, Suspense, useEffect, useId, useRef, useState, type ReactElement } from 'react';
import { ModalShell } from '@/components/ModalShell';
import { SettingsCard } from '@/components/settings/SettingsCard';
import { M3ESwitch } from '@/components/ui/M3ESwitch';
import { m3eButton } from '@/components/ui/m3e';
import { applyPluginPolicy, finishPluginCleanup } from '@/plugins/plugin-runtime';
import { PluginConnectionSettings } from '@/plugins/plugin-connection-settings';
import {
  BUILT_IN_PLUGIN_MANIFESTS,
  type DataEgressKind,
  type PluginError,
  type PluginPermissionManifest,
  type PluginResult,
  type PrivacyTier,
} from '../../../shared/pluginManifest';
import type {
  PluginAuditEntry,
  PluginImportPreview,
  PluginPolicySnapshot,
} from '../../../shared/pluginPolicyContract';
import './plugin-settings.css';

interface SettingsExtensionsTabProps {
  readonly onOpenBackup: () => void;
}

const NetworkDisclaimerModal = lazy(() =>
  import('@/components/settings/NetworkDisclaimerModal').then(module => ({
    default: module.NetworkDisclaimerModal,
  })),
);

const privacyLabels: Record<PrivacyTier, string> = {
  'local-only': '纯本地',
  'local-loopback': '本机回环',
  'fixed-remote': '固定远程服务',
  'user-configured-remote': '自定义远程服务',
};
const egressLabels: Record<DataEgressKind, string> = {
  selectionText: '选中文字',
  selectionContext: '选区前后正文',
  chapterText: '当前章节正文',
  ttsSegment: '朗读片段',
  highlightText: '高亮内容',
  annotationNote: '批注',
  bookTitle: '书名',
  author: '作者',
  pageUrl: '网页地址',
  sourceQuery: '查询内容',
  sourceItemId: '书源条目',
  languageTag: '语言',
};
const errorLabels: Record<PluginError, string> = {
  denied: '操作未获授权。请检查联网开关和免责声明后重试。',
  'stale-policy': '联网设置已更新，请确认当前状态后重试。',
  'credential-required': '请先录入服务凭证。',
  'invalid-input': '设置内容无效，请重新检查。',
  'blocked-destination': '服务地址未获授权。',
  'budget-exceeded': '本次请求超过限制。',
  'invalid-response': '服务返回了无法识别的数据。',
  'storage-error': '无法保存或读取联网设置。请检查数据目录后重试。',
  unavailable: '此功能暂不可用。',
  aborted: '操作已取消。',
};

type Confirmation =
  { kind: 'revoke' } | { kind: 'disable' | 'clear'; pluginId: string; label: string };
const SUBTLE_BUTTON = m3eButton({ variant: 'tonal', size: 'sm' });
const LOCAL_PLUGINS = BUILT_IN_PLUGIN_MANIFESTS.filter(
  item => item.networkScope.tier === 'local-only',
);
const NETWORK_PLUGINS = BUILT_IN_PLUGIN_MANIFESTS.filter(
  item => item.networkScope.tier !== 'local-only',
);

export function SettingsExtensionsTab({ onOpenBackup }: SettingsExtensionsTabProps): ReactElement {
  const api = window.electronAPI?.plugins;
  const [snapshot, setSnapshot] = useState<PluginPolicySnapshot>();
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  const [disclaimer, setDisclaimer] = useState<'enable' | 'review'>();
  const [confirmation, setConfirmation] = useState<Confirmation>();
  const [showAudit, setShowAudit] = useState(false);
  const [audit, setAudit] = useState<PluginAuditEntry[]>();
  const [auditError, setAuditError] = useState('');
  const [preview, setPreview] = useState<PluginImportPreview>();
  const switchLabel = useId();
  const confirmationTitle = useId();
  const confirmationDescription = useId();
  const cancelRef = useRef<HTMLButtonElement>(null);

  function apply(next: PluginPolicySnapshot): void {
    setSnapshot(previous => (!previous || previous.revision <= next.revision ? next : previous));
    void applyPluginPolicy(next);
  }

  useEffect(() => {
    if (!api) return;
    let current = true;
    const unsubscribe = api.onState?.(snapshot => {
      if (current) apply(snapshot);
    });
    void api
      .getState()
      .then(result => {
        if (!current) return;
        if (result.ok) apply(result.value);
        else setError(errorLabels[result.code]);
      })
      .catch(() => {
        if (current) setError(errorLabels['storage-error']);
      });
    return () => {
      current = false;
      unsubscribe?.();
    };
  }, [api]);

  async function submit(
    action: () => Promise<PluginResult<PluginPolicySnapshot>>,
    onSuccess?: () => void,
  ): Promise<void> {
    if (!api || busy.current) return;
    busy.current = true;
    setPending(true);
    setError('');
    try {
      const result = await action();
      if (result.ok) {
        apply(result.value);
        onSuccess?.();
      } else {
        setError(errorLabels[result.code]);
        const latest = await api.getState();
        if (latest.ok) apply(latest.value);
      }
    } catch {
      setError(errorLabels['storage-error']);
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  async function readAudit(): Promise<void> {
    if (!api) return;
    setAuditError('');
    try {
      const result = await api.getAuditLog();
      if (result.ok) setAudit(result.value);
      else setAuditError(errorLabels[result.code]);
    } catch {
      setAuditError(errorLabels.unavailable);
    }
  }

  function toggleNetwork(enabled: boolean): void {
    if (!api || !snapshot) return;
    if (enabled && !snapshot.disclaimerCurrent) {
      setError('');
      setDisclaimer('enable');
    } else {
      void submit(() => api.setNetworkEnabled({ revision: snapshot.revision, enabled }));
    }
  }

  function confirmChange(): void {
    if (!api || !snapshot || !confirmation) return;
    const { revision } = snapshot;
    const change = confirmation;
    const action =
      change.kind === 'revoke'
        ? () => api.revokeDisclaimer({ revision })
        : change.kind === 'clear'
          ? async () => {
              const result = await api.clearPluginData({ revision, pluginId: change.pluginId });
              if (!result.ok || !result.value.plugins[change.pluginId]?.pendingCleanup)
                return result;
              apply(result.value);
              return finishPluginCleanup(result.value, change.pluginId);
            }
          : () => api.setPluginEnabled({ revision, pluginId: change.pluginId, enabled: false });
    void submit(action, () => setConfirmation(undefined));
  }

  async function previewImport(): Promise<void> {
    if (!api || !snapshot || busy.current) return;
    busy.current = true;
    setPending(true);
    setError('');
    setPreview(undefined);
    try {
      const result = await api.previewImport({ revision: snapshot.revision });
      if (result.ok) setPreview(result.value);
      else if (result.code !== 'aborted') setError(errorLabels[result.code]);
    } catch {
      setError(errorLabels.unavailable);
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  function renderPlugin(plugin: PluginPermissionManifest): ReactElement {
    const grant = snapshot?.plugins[plugin.pluginId];
    const comingSoon = plugin.status === 'coming-soon';
    const network = plugin.networkScope.tier !== 'local-only';
    const fixedOrigin =
      plugin.networkScope.tier === 'fixed-remote'
        ? plugin.networkScope.origins[0]
        : 'origin' in plugin.networkScope
          ? plugin.networkScope.origin
          : undefined;
    return (
      <SettingsCard key={plugin.pluginId} title={plugin.displayName}>
        <div className="flex flex-wrap justify-between gap-2">
          <span>{privacyLabels[plugin.networkScope.tier]}</span>
          <span className="text-xs text-m3e-on-surface-variant">
            {grant?.pendingCleanup
              ? '待清理'
              : comingSoon
                ? '即将推出'
                : grant?.enabled
                  ? '已启用'
                  : '已停用'}
          </span>
        </div>
        {network ? (
          <dl className="space-y-1 text-xs text-m3e-on-surface-variant">
            <div>
              <dt>服务地址</dt>
              <dd>{grant?.config.origin ?? fixedOrigin ?? '待配置'}</dd>
            </div>
            <div>
              <dt>允许外发</dt>
              <dd>
                {plugin.dataEgress.map(field => egressLabels[field]).join('、') || '无阅读数据'}
              </dd>
            </div>
          </dl>
        ) : null}
        {snapshot && !comingSoon ? (
          <PluginConnectionSettings
            manifest={plugin}
            grant={grant}
            snapshot={snapshot}
            pending={pending}
            submit={action => void submit(action)}
          />
        ) : null}
        {api && snapshot && (!comingSoon || grant?.pendingCleanup) ? (
          <div className="flex flex-wrap gap-2">
            {grant?.pendingCleanup ? null : (
              <button
                type="button"
                disabled={
                  pending ||
                  (network &&
                    !grant?.enabled &&
                    (!snapshot.networkEnabled || !(grant?.config.origin ?? fixedOrigin))) ||
                  (!network && !grant?.enabled && !grant?.config.vaultPath)
                }
                className={SUBTLE_BUTTON}
                onClick={() => {
                  if (grant?.enabled)
                    setConfirmation({
                      kind: 'disable',
                      pluginId: plugin.pluginId,
                      label: plugin.displayName,
                    });
                  else
                    void submit(() =>
                      api.setPluginEnabled({
                        revision: snapshot.revision,
                        pluginId: plugin.pluginId,
                        enabled: true,
                      }),
                    );
                }}
              >
                {grant?.enabled ? '仅停用' : '启用'}
              </button>
            )}
            <button
              type="button"
              disabled={pending}
              className={SUBTLE_BUTTON}
              onClick={() => {
                setError('');
                setConfirmation({
                  kind: 'clear',
                  pluginId: plugin.pluginId,
                  label: plugin.displayName,
                });
              }}
            >
              {grant?.pendingCleanup ? '重试清理' : '停用并清理'}
            </button>
          </div>
        ) : null}
      </SettingsCard>
    );
  }

  if (!api)
    return (
      <SettingsCard title="扩展与联网" target="networkEnabled">
        <div data-setting-fallback="pluginList networkDisclaimer pluginCredentials pluginImport networkAudit">
          <p>联网插件仅在 Electron 桌面端可用。此处可继续使用本地阅读和备份。</p>
          <button type="button" className={SUBTLE_BUTTON} onClick={onOpenBackup}>
            前往数据与备份
          </button>
        </div>
      </SettingsCard>
    );

  return (
    <>
      <SettingsCard title="联网与授权" target="networkEnabled">
        <div className="flex items-center justify-between gap-3">
          <div>
            <span id={switchLabel} className="text-sm font-medium">
              启用联网扩展
            </span>
            <p className="text-xs text-m3e-on-surface-variant">开启后仍需单独授权插件和操作。</p>
          </div>
          <M3ESwitch
            checked={snapshot?.networkEnabled ?? false}
            disabled={!snapshot || pending}
            onCheckedChange={toggleNetwork}
            aria-labelledby={switchLabel}
          />
        </div>
        <div data-setting="networkDisclaimer" className="flex flex-wrap items-center gap-2">
          <span>
            {snapshot?.disclaimerCurrent
              ? `已同意 v${snapshot.currentDisclaimerVersion}`
              : snapshot?.disclaimer
                ? '声明已更新，需重新确认'
                : '尚未同意免责声明'}
          </span>
          <button
            type="button"
            className={SUBTLE_BUTTON}
            disabled={pending}
            onClick={() => {
              setError('');
              setDisclaimer('review');
            }}
          >
            查看声明
          </button>
          {snapshot?.disclaimer ? (
            <button
              type="button"
              className={SUBTLE_BUTTON}
              disabled={pending}
              onClick={() => {
                setError('');
                setConfirmation({ kind: 'revoke' });
              }}
            >
              撤销同意
            </button>
          ) : null}
        </div>
        {snapshot?.storageIssue ? (
          <p role="status">联网已暂停，请检查数据目录后重新保存设置。</p>
        ) : null}
        {error && !disclaimer && !confirmation ? <p role="alert">{error}</p> : null}
        {!snapshot ? (
          <button
            type="button"
            className={SUBTLE_BUTTON}
            disabled={pending}
            onClick={() => void submit(api.getState)}
          >
            重新读取状态
          </button>
        ) : null}
        <div data-setting="networkAudit">
          <button
            type="button"
            className={SUBTLE_BUTTON}
            aria-expanded={showAudit}
            onClick={() => {
              setShowAudit(!showAudit);
              if (!showAudit) void readAudit();
            }}
          >
            外连审计
          </button>
          <div className="workbench-disclosure" data-expanded={showAudit} inert={!showAudit}>
            <div className="min-h-0 overflow-hidden">
              <div className="space-y-2">
                <p className="text-xs text-m3e-on-surface-variant">
                  仅保留本次运行最近 256 条记录。
                </p>
                <button type="button" className={SUBTLE_BUTTON} onClick={() => void readAudit()}>
                  刷新
                </button>
                {auditError ? <p role="alert">{auditError}</p> : null}
                {audit?.length ? (
                  <ul className="plugin-audit-list">
                    {audit.map((item, index) => (
                      <li key={`${item.time}-${index}`}>
                        <time dateTime={item.time}>{new Date(item.time).toLocaleString()}</time>
                        {' · '}
                        {item.pluginId} / {item.operationId}
                        {item.origin ? ` · ${item.origin}` : ''}
                        {' · '}
                        {item.result === 'ok' ? '成功' : errorLabels[item.result]}
                        {' · '}
                        {item.durationMs} ms · 发送 {item.sentBytes} B / 接收 {item.receivedBytes} B
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p role="status">{audit ? '当前没有外连记录。' : '正在读取审计记录…'}</p>
                )}
              </div>
            </div>
          </div>
        </div>
      </SettingsCard>
      <div className="plugin-settings-columns" data-setting="pluginList">
        <div className="space-y-3">
          <h3 className="text-sm font-semibold">纯本地插件</h3>
          {LOCAL_PLUGINS.length ? (
            LOCAL_PLUGINS.map(renderPlugin)
          ) : (
            <p className="text-sm text-m3e-on-surface-variant">暂无已注册的纯本地插件。</p>
          )}
        </div>
        <div className="space-y-3" data-setting="pluginCredentials">
          <h3 className="text-sm font-semibold">联网插件</h3>
          {[...NETWORK_PLUGINS, ...(snapshot?.importedManifests ?? [])].map(renderPlugin)}
        </div>
      </div>
      <SettingsCard title="导入配置" target="pluginImport">
        <button
          type="button"
          className={SUBTLE_BUTTON}
          disabled={pending || !snapshot}
          onClick={() => void previewImport()}
        >
          选择 JSON 配置包
        </button>
        {preview && snapshot ? (
          <div className="space-y-2 rounded-m3e-md border border-m3e-primary p-3">
            <p className="font-semibold">
              {preview.manifest.displayName} · {preview.manifest.version}
            </p>
            <dl>
              <dt>目标 Origin</dt>
              <dd className="break-all font-semibold">{preview.config.origin}</dd>
              <dt>发送字段</dt>
              <dd className="font-semibold">
                {preview.manifest.dataEgress.map(field => egressLabels[field]).join('、') ||
                  '无阅读数据'}
              </dd>
              <dt>凭证槽</dt>
              <dd>{preview.manifest.credentialSlots?.join('、') ?? '无'}</dd>
              {preview.jsonFields ? (
                <>
                  <dt>JSON 请求字段</dt>
                  <dd className="font-semibold">{preview.jsonFields.join('、')}</dd>
                </>
              ) : null}
            </dl>
            <p>导入后默认停用，凭证需单独录入。</p>
            <button
              type="button"
              className={SUBTLE_BUTTON}
              disabled={pending}
              onClick={() => {
                void submit(
                  () =>
                    api.confirmImport({ revision: snapshot.revision, receipt: preview.receipt }),
                  () => setPreview(undefined),
                );
              }}
            >
              确认导入
            </button>
            <button
              type="button"
              className={SUBTLE_BUTTON}
              disabled={pending}
              onClick={() => setPreview(undefined)}
            >
              取消
            </button>
          </div>
        ) : null}
      </SettingsCard>
      {disclaimer ? (
        <Suspense fallback={<p role="status">正在加载免责声明…</p>}>
          <NetworkDisclaimerModal
            reviewOnly={disclaimer === 'review'}
            pending={pending}
            error={error}
            onClose={() => {
              if (!busy.current) {
                setDisclaimer(undefined);
                setError('');
              }
            }}
            onConfirm={() => {
              if (!snapshot) return;
              void submit(
                () =>
                  api.acceptDisclaimerAndEnable({
                    revision: snapshot.revision,
                    version: snapshot.currentDisclaimerVersion,
                    hash: snapshot.currentDisclaimerHash,
                  }),
                () => setDisclaimer(undefined),
              );
            }}
          />
        </Suspense>
      ) : null}
      {confirmation ? (
        <ModalShell
          modalId="plugin-confirmation"
          isOpen
          exitMs={0}
          confirmDialog
          titleId={confirmationTitle}
          descriptionId={confirmationDescription}
          initialFocusRef={cancelRef}
          onClose={() => {
            if (!busy.current) {
              setConfirmation(undefined);
              setError('');
            }
          }}
          panelClassName="w-full max-w-sm space-y-4 p-5 text-m3e-on-surface"
        >
          <h2 id={confirmationTitle} className="text-base font-semibold">
            {confirmation.kind === 'revoke'
              ? '撤销免责声明同意？'
              : confirmation.kind === 'disable'
                ? `停用「${confirmation.label}」？`
                : `彻底清理「${confirmation.label}」？`}
          </h2>
          <p id={confirmationDescription} className="text-sm text-m3e-on-surface-variant">
            {confirmation.kind === 'revoke'
              ? '联网总开关将关闭，正在进行的插件请求将中止。'
              : confirmation.kind === 'disable'
                ? '停止插件及其请求，保留设置、凭证和缓存。'
                : '停用插件并删除其配置、凭证和缓存。已收入书架的书籍和笔记会保留。'}
          </p>
          {error ? <p role="alert">{error}</p> : null}
          <div className="flex justify-end gap-2">
            <button
              ref={cancelRef}
              type="button"
              className={SUBTLE_BUTTON}
              disabled={pending}
              onClick={() => {
                setConfirmation(undefined);
                setError('');
              }}
            >
              取消
            </button>
            <button
              type="button"
              className={m3eButton({ tone: 'danger', size: 'sm' })}
              disabled={pending}
              onClick={confirmChange}
            >
              {confirmation.kind === 'revoke'
                ? '撤销同意'
                : confirmation.kind === 'disable'
                  ? '仅停用'
                  : '停用并清理'}
            </button>
          </div>
        </ModalShell>
      ) : null}
    </>
  );
}
