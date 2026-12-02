import { lazy, Suspense, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { SettingsCard } from '@/components/settings/SettingsCard';
import { canShowUpdateSettings } from '@/components/settings/settingsCatalog';
import {
  cn,
  m3eButton,
  m3eConnectedGroup,
  m3eConnectedSegment,
  M3E_UPDATE_TONES,
} from '@/components/ui/m3e';
import { useOptionalUpdateActions, useUpdateSelector } from '@/hooks/useUpdate';
import type { UpdateMachineState, UpdateMachineStatus } from '@/types/updater';
import { openExternalHref } from '@/utils/linkNavigation';
import type {
  MirrorMode,
  UpdateBranchTier,
  UpdaterConfig,
  UpdateInstallMode,
} from '../../../shared/updateContract';
import { isValidMirrorBaseUrl } from '../../../shared/updateValidators';

const UpdateBranchSafetyModal = lazy(() =>
  import('@/components/UpdateBranchSafetyModal').then(module => ({
    default: module.UpdateBranchSafetyModal,
  })),
);

const STATUS: Record<UpdateMachineStatus, string> = {
  unsupported: '此构建不支持应用内更新',
  idle: '等待检查',
  checking: '正在检查更新…',
  'up-to-date': '已是最新版本',
  available: '有可用更新',
  'branch-switch': '可切换版本通道',
  downloading: '正在下载更新…',
  verifying: '正在校验安装包…',
  extracting: '正在解压更新…',
  ready: '安装包已就绪',
  installing: '正在安装更新…',
  'channel-deleted': '当前通道已删除或尚未发布',
  error: '更新操作失败',
};

const TIERS: Record<UpdateBranchTier, string> = {
  stable: '稳定',
  dev: '开发',
  experimental: '实验',
  other: '预览',
};
const PACKAGES = {
  nsis: 'NSIS',
  portable: 'Portable',
  'mac-dmg': 'macOS DMG',
  'mac-zip': 'macOS ZIP',
  dev: '开发构建',
};
const MODES: ReadonlyArray<{ value: MirrorMode; label: string }> = [
  { value: 'direct', label: '直连 GitHub' },
  { value: 'hybrid-assets-only', label: '混合模式 · 仅安装包走镜像' },
  { value: 'full-mirror', label: '全量镜像 · 强制 Ed25519 验签' },
];
const INSTALL_LABEL: Record<UpdateInstallMode, string> = {
  'restart-now': '立即重启安装',
  'open-installer': '打开安装程序',
  'manual-dmg': '打开安装程序',
  'manual-reveal': '在文件夹中显示',
};
const INPUT =
  'w-full rounded-m3e-sm border border-m3e-outline-variant bg-m3e-container-lowest px-3 py-2 text-m3e-on-surface focus-visible:outline-2 focus-visible:outline-m3e-primary';
const BADGE = 'inline-flex items-center rounded-full px-2.5 py-1 text-xs font-semibold';

function relativeTime(timestamp: string): string {
  const minutes = Math.round((Date.parse(timestamp) - Date.now()) / 60_000);
  if (!Number.isFinite(minutes)) return '时间未知';
  if (minutes === 0) return '刚刚';
  const relative = new Intl.RelativeTimeFormat('zh-CN', { numeric: 'auto' });
  if (Math.abs(minutes) < 60) return relative.format(minutes, 'minute');
  if (Math.abs(minutes) < 1440) return relative.format(Math.round(minutes / 60), 'hour');
  return relative.format(Math.round(minutes / 1440), 'day');
}

function badgeTone(tier: UpdateBranchTier): string {
  return M3E_UPDATE_TONES[
    tier === 'stable' ? 'stable' : tier === 'experimental' ? 'warning' : 'active'
  ];
}

function isTransferring(status: UpdateMachineStatus): boolean {
  return (
    status === 'downloading' ||
    status === 'verifying' ||
    status === 'extracting' ||
    status === 'installing'
  );
}

function ExternalUpdateLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a
      href={href}
      onClick={event => {
        event.preventDefault();
        openExternalHref(href);
      }}
      className={m3eButton({ variant: 'outlined', size: 'sm' })}
    >
      {children}
    </a>
  );
}

function VersionCard({ state }: { state: UpdateMachineState }) {
  const actions = useOptionalUpdateActions();
  const { buildInfo, config, ciBuild, status, progress, candidate, error } = state;
  const buildTier =
    buildInfo?.branch === 'main' ? 'stable' : buildInfo?.branch === 'EXP' ? 'experimental' : 'dev';
  const busy = isTransferring(status);
  const percent = progress
    ? Math.round((progress.receivedBytes / Math.max(progress.totalBytes, 1)) * 100)
    : 0;
  const tone =
    status === 'error' || status === 'channel-deleted'
      ? 'warning'
      : status === 'available' || status === 'branch-switch'
        ? 'active'
        : 'stable';
  return (
    <SettingsCard title="当前版本与同步状态" target="updateStatus">
      <div className="flex flex-wrap items-center gap-2">
        {buildInfo ? (
          <>
            <strong className="text-base">v{buildInfo.appVersion}</strong>
            <span className={cn(BADGE, badgeTone(buildTier))}>{buildInfo.branch}</span>
            <code className="rounded-m3e-sm bg-m3e-container-high px-2 py-1 text-xs">
              {buildInfo.shortSha.slice(0, 7) || '—'}
            </code>
            <span className="text-xs text-m3e-on-surface-variant">
              {PACKAGES[buildInfo.distributionKind]}
            </span>
          </>
        ) : (
          <span className="text-xs text-m3e-on-surface-variant">构建信息暂不可用</span>
        )}
        <span role="status" className={cn(BADGE, M3E_UPDATE_TONES[tone])}>
          {STATUS[status]}
        </span>
      </div>
      <div className="text-xs text-m3e-on-surface-variant">
        上次检查{' '}
        {config?.lastCheckedAt ? (
          <time dateTime={config.lastCheckedAt}>{relativeTime(config.lastCheckedAt)}</time>
        ) : (
          '尚未检查'
        )}
        {candidate ? (
          <>
            {' '}
            · 目标{' '}
            <code>
              {candidate.target.branch} @ {candidate.target.shortSha.slice(0, 7)}
            </code>
          </>
        ) : null}
      </div>
      {ciBuild ? (
        <div
          className={cn(
            'flex flex-wrap items-center justify-between gap-2 rounded-m3e-sm p-3 text-xs',
            M3E_UPDATE_TONES[ciBuild.status === 'building' ? 'active' : 'warning'],
          )}
        >
          <span role="status">
            {ciBuild.status === 'building'
              ? '远端已有新提交，安装包正在构建。'
              : '最新提交构建失败，仍可使用已发布版本。'}{' '}
            <code>{ciBuild.shortHeadSha.slice(0, 7)}</code>
          </span>
          {ciBuild.runUrl ? (
            <ExternalUpdateLink href={ciBuild.runUrl}>查看构建进度 ↗</ExternalUpdateLink>
          ) : null}
        </div>
      ) : null}
      {busy ? (
        <div className="space-y-1">
          <progress
            aria-label={STATUS[status]}
            max={status === 'downloading' && progress ? progress.totalBytes : 100}
            value={status === 'downloading' ? progress?.receivedBytes : undefined}
            className="h-2 w-full accent-m3e-primary"
          />
          {status === 'downloading' && progress ? (
            <p className="text-xs tabular-nums text-m3e-on-surface-variant">
              {percent}% ·{' '}
              {(progress.bytesPerSecond / 1024).toLocaleString('zh-CN', {
                maximumFractionDigits: 1,
              })}{' '}
              KiB/s
            </p>
          ) : null}
        </div>
      ) : null}
      {error ? (
        <p
          role="alert"
          className={cn('rounded-m3e-sm px-3 py-2 text-xs', M3E_UPDATE_TONES.warning)}
        >
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className={m3eButton({ variant: 'outlined', size: 'sm' })}
          disabled={!actions || busy || status === 'checking' || status === 'unsupported'}
          onClick={() => void actions?.check()}
        >
          立即检查更新
        </button>
        {candidate && ['available', 'branch-switch', 'error'].includes(status) ? (
          <button
            type="button"
            className={m3eButton({ size: 'sm' })}
            onClick={() => actions?.requestDownload()}
          >
            下载更新
          </button>
        ) : null}
        {status === 'downloading' || status === 'verifying' || status === 'extracting' ? (
          <button
            type="button"
            className={m3eButton({ variant: 'tonal', size: 'sm' })}
            onClick={() => void actions?.cancelDownload()}
          >
            {status === 'extracting' ? '取消解压' : '取消下载'}
          </button>
        ) : null}
        {status === 'ready' && buildInfo ? (
          <button
            type="button"
            className={m3eButton({ size: 'sm' })}
            onClick={() => actions?.requestInstall()}
          >
            {INSTALL_LABEL[buildInfo.installMode]}
          </button>
        ) : null}
      </div>
    </SettingsCard>
  );
}

function BranchCard({ state }: { state: UpdateMachineState }) {
  const actions = useOptionalUpdateActions();
  const [filter, setFilter] = useState('');
  const { branches, config, buildInfo, previewBranch, branchesLoading, branchesError, status } =
    state;
  const current = config?.branch ?? buildInfo?.branch;
  const mayList = buildInfo?.canCheckAndDownload === true;
  useEffect(() => {
    if (mayList) void actions?.refreshBranches();
  }, [actions, mayList]);
  const shown = branches.filter(entry =>
    entry.branch.toLowerCase().includes(filter.trim().toLowerCase()),
  );
  return (
    <SettingsCard
      title="更新通道与分支选择"
      target="updateBranch"
      headingAside={
        <button
          type="button"
          disabled={!mayList || branchesLoading}
          className={m3eButton({ variant: 'text', size: 'sm' })}
          onClick={() => void actions?.refreshBranches()}
        >
          刷新分支
        </button>
      }
    >
      {status === 'channel-deleted' ? (
        <button
          type="button"
          className={m3eButton({ size: 'sm' })}
          onClick={() => actions?.switchBranch('main')}
        >
          切回稳定版 main
        </button>
      ) : null}
      {branchesLoading ? (
        <p role="status" className="text-xs">
          正在获取发布分支…
        </p>
      ) : null}
      {branchesError ? (
        <p role="alert" className={cn('rounded-m3e-sm p-2 text-xs', M3E_UPDATE_TONES.warning)}>
          {branchesError}
        </p>
      ) : null}
      {branches.length ? (
        <input
          type="search"
          aria-label="搜索分支"
          placeholder="搜索分支…"
          value={filter}
          onChange={event => setFilter(event.currentTarget.value)}
          className={cn(INPUT, 'text-xs')}
        />
      ) : null}
      {shown.length ? (
        <ul aria-label="发布分支" className="grid gap-2 sm:grid-cols-2">
          {shown.map(branch => {
            const selected = current === branch.branch;
            return (
              <li key={branch.branch} className="min-w-0">
                <button
                  type="button"
                  aria-pressed={selected}
                  disabled={
                    isTransferring(status) ||
                    !branch.latestCommitSha ||
                    (selected && status !== 'channel-deleted')
                  }
                  onClick={() => actions?.switchBranch(branch.branch)}
                  className={cn(
                    'flex h-full w-full flex-col items-start gap-1 rounded-m3e-md border border-m3e-outline-variant px-3 py-2 text-left focus-visible:outline-2 focus-visible:outline-m3e-primary enabled:cursor-pointer',
                    selected
                      ? M3E_UPDATE_TONES.active
                      : 'bg-m3e-container-low hover:bg-m3e-container-high',
                  )}
                >
                  <span className="flex max-w-full flex-wrap items-center gap-1.5">
                    <span className="break-all font-semibold">{branch.branch}</span>
                    <span className={cn(BADGE, badgeTone(branch.tier))}>{TIERS[branch.tier]}</span>
                  </span>
                  <span className="text-xs">
                    {branch.latestCommitSha ? (
                      <>
                        <code>{branch.latestCommitSha.slice(0, 7)}</code> ·{' '}
                        <time dateTime={branch.publishedAt}>
                          {relativeTime(branch.publishedAt)}
                        </time>
                      </>
                    ) : (
                      '等待首次发布'
                    )}
                  </span>
                  {previewBranch === branch.branch ? (
                    <span className="text-xs">正在预览</span>
                  ) : null}
                </button>
              </li>
            );
          })}
        </ul>
      ) : !branchesLoading && !branchesError ? (
        <p className="text-xs text-m3e-on-surface-variant">
          {filter ? '没有匹配的分支' : '暂无可选的发布分支'}
        </p>
      ) : null}
    </SettingsCard>
  );
}

function ChangelogCard({ state }: { state: UpdateMachineState }) {
  const { candidate, buildInfo } = state;
  return (
    <SettingsCard title="提交变更日志" target="updateChangelog">
      {candidate ? (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span>
              <code>
                {buildInfo?.shortSha.slice(0, 7) || '—'} → {candidate.target.shortSha.slice(0, 7)}
              </code>{' '}
              · {candidate.changelogSource === 'manifest-recent' ? '最近提交摘要' : '完整对比'}
            </span>
            {candidate.compareUrl ? (
              <ExternalUpdateLink href={candidate.compareUrl}>在 GitHub 对比 ↗</ExternalUpdateLink>
            ) : null}
          </div>
          {candidate.changelog.length ? (
            <ol className="divide-y divide-m3e-outline-variant/60">
              {candidate.changelog.map(commit => (
                <li key={commit.sha} className="flex flex-wrap items-center gap-2 py-2 text-xs">
                  <ExternalUpdateLink href={commit.url}>
                    <code>{commit.shortSha.slice(0, 7)}</code>
                  </ExternalUpdateLink>
                  <span className="min-w-0 break-words font-medium">{commit.subject}</span>
                  <span className="text-m3e-on-surface-variant">
                    {commit.author} ·{' '}
                    <time dateTime={commit.committedAt}>{relativeTime(commit.committedAt)}</time>
                  </span>
                </li>
              ))}
            </ol>
          ) : (
            <p className="text-xs text-m3e-on-surface-variant">暂无新增提交</p>
          )}
        </>
      ) : (
        <p className="text-xs text-m3e-on-surface-variant">检查到可用版本后显示提交记录。</p>
      )}
    </SettingsCard>
  );
}

function MirrorInput({ config }: { config: UpdaterConfig }) {
  const actions = useOptionalUpdateActions();
  const id = useId();
  const [value, setValue] = useState(config.mirrorBaseUrl ?? '');
  const edited = value.trim();
  const invalid = !!edited && !isValidMirrorBaseUrl(edited);
  return (
    <div data-setting-key="updateMirrorBaseUrl" className="space-y-1">
      <label htmlFor={id} className="text-xs font-semibold">
        HTTPS 镜像前缀
      </label>
      <input
        id={id}
        type="url"
        placeholder="https://mirror.example.com"
        value={value}
        aria-invalid={invalid}
        aria-describedby={invalid ? `${id}-error` : undefined}
        className={INPUT}
        onChange={event => setValue(event.currentTarget.value)}
        onBlur={() => {
          if (!invalid && (edited || null) !== config.mirrorBaseUrl)
            void actions?.setConfig({ mirrorBaseUrl: edited || null });
        }}
      />
      {invalid ? (
        <p
          id={`${id}-error`}
          role="alert"
          className={cn('rounded-m3e-sm p-2 text-xs', M3E_UPDATE_TONES.warning)}
        >
          请输入 HTTPS 地址前缀，地址中不能包含用户名、密码、查询参数或锚点。
        </p>
      ) : null}
    </div>
  );
}

function PolicyCard({ state }: { state: UpdateMachineState }) {
  const actions = useOptionalUpdateActions();
  const { config, configError, status } = state;
  const secret = useRef<HTMLInputElement>(null);
  const tokenId = useId();
  if (!config)
    return (
      <SettingsCard title="检查策略与网络镜像">
        <p role={configError ? 'alert' : 'status'}>{configError ?? '正在读取更新配置…'}</p>
      </SettingsCard>
    );
  return (
    <SettingsCard title="检查策略与网络镜像">
      <fieldset disabled={isTransferring(status)} className="space-y-3">
        <legend className="sr-only">检查策略与网络镜像</legend>
        <label
          data-setting-key="updateAutoCheck"
          className="flex items-start justify-between gap-3"
        >
          <span>
            <span className="block font-medium">启动时自动检查更新</span>
            <span className="text-xs text-m3e-on-surface-variant">
              关闭时不会在后台联网检查更新。
            </span>
          </span>
          <input
            type="checkbox"
            role="switch"
            checked={config.autoCheckOnLaunch}
            className="mt-1 size-4 accent-m3e-primary"
            onChange={event =>
              void actions?.setConfig({ autoCheckOnLaunch: event.currentTarget.checked })
            }
          />
        </label>
        <div
          data-setting-key="updateCheckIntervalHours"
          className="flex flex-wrap items-center gap-2"
        >
          <span className="text-xs font-semibold">自动检查频率</span>
          <div role="group" aria-label="自动检查频率" className={m3eConnectedGroup()}>
            {([6, 24, 168] as const).map(hours => (
              <button
                key={hours}
                type="button"
                aria-pressed={config.checkIntervalHours === hours}
                className={m3eConnectedSegment({
                  active: config.checkIntervalHours === hours,
                  className: 'px-3',
                })}
                onClick={() => void actions?.setConfig({ checkIntervalHours: hours })}
              >
                {hours === 168 ? '7 天' : `${hours} 小时`}
              </button>
            ))}
          </div>
        </div>
        <label className="block space-y-1 text-xs font-semibold">
          镜像模式
          <select
            className={INPUT}
            value={config.mirrorMode}
            onChange={event => {
              const mode = MODES.find(mode => mode.value === event.currentTarget.value);
              if (mode) void actions?.setConfig({ mirrorMode: mode.value });
            }}
          >
            {MODES.map(mode => (
              <option key={mode.value} value={mode.value}>
                {mode.label}
              </option>
            ))}
          </select>
        </label>
        <MirrorInput key={config.mirrorBaseUrl ?? ''} config={config} />
        <details className="rounded-m3e-md border border-m3e-outline-variant p-3">
          <summary className="cursor-pointer text-xs font-semibold focus-visible:outline-2 focus-visible:outline-m3e-primary">
            GitHub 访问令牌 (PAT) · {config.hasGitHubToken ? '已安全保存' : '未配置'}
          </summary>
          <form
            className="mt-3 flex flex-wrap items-end gap-2"
            onSubmit={event => {
              event.preventDefault();
              const input = secret.current;
              if (!input?.value.trim()) return;
              const token = input.value.trim();
              input.value = '';
              void actions?.setToken(token);
            }}
          >
            <label htmlFor={tokenId} className="min-w-44 flex-1 space-y-1 text-xs">
              新访问令牌
              <input
                id={tokenId}
                ref={secret}
                type="password"
                autoComplete="off"
                spellCheck={false}
                maxLength={512}
                className={INPUT}
              />
            </label>
            <button type="submit" className={m3eButton({ size: 'sm' })}>
              保存令牌
            </button>
            <button
              type="button"
              disabled={!config.hasGitHubToken}
              className={m3eButton({ variant: 'outlined', size: 'sm' })}
              onClick={() => void actions?.setToken(null)}
            >
              清除令牌
            </button>
          </form>
        </details>
        {configError ? (
          <p role="alert" className={cn('rounded-m3e-sm p-2 text-xs', M3E_UPDATE_TONES.warning)}>
            {configError}
          </p>
        ) : null}
      </fieldset>
    </SettingsCard>
  );
}

export function SettingsUpdatesTab(): ReactNode {
  const state = useUpdateSelector(value => value);
  if (!canShowUpdateSettings()) return null;
  return (
    <div className="space-y-5">
      <VersionCard state={state} />
      <BranchCard state={state} />
      <ChangelogCard state={state} />
      <PolicyCard state={state} />
      {state.confirmation ? (
        <Suspense fallback={<p role="status">正在加载安全确认…</p>}>
          <UpdateBranchSafetyModal
            key={`${state.candidate?.target.commitSha}:${state.confirmation}`}
          />
        </Suspense>
      ) : null}
    </div>
  );
}
