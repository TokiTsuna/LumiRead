import { Fragment, lazy, Suspense, useState } from 'react';
import { READER_SHORTCUTS } from '@/constants/shortcuts';
import { SettingsCard } from '@/components/settings/SettingsCard';
import { shortcutTarget } from '@/components/settings/settingsCatalog';
import { cn, m3eButton, M3E_UPDATE_TONES } from '@/components/ui/m3e';
import { useUpdateSelector } from '@/hooks/useUpdate';
import { codename, version } from '../../../package.json';
import { usePluginSlot } from '@/plugins/registry';

const PluginUpdateChecker = lazy(() =>
  import('@/plugins/plugin-update-checker').then(module => ({
    default: module.PluginUpdateChecker,
  })),
);

interface SettingsShortcutsTabProps {
  searchTarget?: { target: string };
  onOpenUpdates?: () => void;
}

const GROUPS = [
  { id: 'navigation', label: '翻页与浏览' },
  { id: 'view', label: '视图与沉浸' },
  { id: 'search', label: '搜索与标注' },
  { id: 'productivity', label: '朗读与效率' },
].map(({ id, label }) => ({
  label,
  shortcuts: READER_SHORTCUTS.filter(shortcut => shortcut.category === id),
}));

const ABOUT_TECHNOLOGIES = ['Electron', 'React 19', 'KaTeX', 'Mermaid 11.4', 'EPUB 2/3'];
const KBD_CLASS =
  'rounded-m3e-xs border border-b-2 border-m3e-outline-variant bg-m3e-container-high px-1.5 py-0.5 font-mono text-[11px] tabular-nums';

export function SettingsShortcutsTab({ searchTarget, onOpenUpdates }: SettingsShortcutsTabProps) {
  const build = useUpdateSelector(state => state.buildInfo);
  const aboutActions = usePluginSlot('aboutActions');
  const [filter, setFilter] = useState<{ target: typeof searchTarget; group: string }>({
    target: searchTarget,
    group: '',
  });
  const selected = filter.target === searchTarget ? filter.group : '';
  const groups = selected ? GROUPS.filter(group => selected === group.label) : GROUPS;
  return (
    <div className="space-y-5">
      <div role="group" aria-label="快捷键分类" className="flex flex-wrap gap-1.5">
        {[{ label: '', shortcuts: READER_SHORTCUTS }, ...GROUPS].map(group => (
          <button
            key={group.label}
            type="button"
            aria-pressed={selected === group.label}
            className={m3eButton({
              variant: selected === group.label ? 'tonal' : 'outlined',
              size: 'sm',
              className: 'tabular-nums',
            })}
            onClick={() => setFilter({ target: searchTarget, group: group.label })}
          >
            {group.label || '全部'} ({group.shortcuts.length})
          </button>
        ))}
      </div>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,19rem),1fr))] items-start gap-4">
        {groups.map(group => (
          <SettingsCard title={group.label} key={group.label}>
            <dl className="divide-y divide-m3e-outline-variant/45">
              {group.shortcuts.map(({ keys, label }) => {
                return (
                  <div
                    key={label}
                    data-setting={shortcutTarget(label)}
                    className="flex flex-wrap items-start justify-between gap-1.5 py-2 first:pt-0 last:pb-0"
                  >
                    <dt className="text-xs font-medium">{label}</dt>
                    <dd className="flex flex-wrap items-center gap-1 text-xs">
                      {keys.map((keyspec, index) => (
                        <Fragment key={keyspec}>
                          {index > 0 ? (
                            <span aria-hidden="true" className="text-m3e-on-surface-variant">
                              /
                            </span>
                          ) : null}
                          <span
                            className="inline-flex flex-wrap items-center gap-1"
                            aria-label={keyspec}
                          >
                            {keyspec.split(' + ').map((key, keyIndex) => (
                              <Fragment key={key}>
                                {keyIndex > 0 ? (
                                  <span aria-hidden="true" className="text-m3e-on-surface-variant">
                                    +
                                  </span>
                                ) : null}
                                <kbd className={KBD_CLASS}>{key}</kbd>
                              </Fragment>
                            ))}
                          </span>
                        </Fragment>
                      ))}
                    </dd>
                  </div>
                );
              })}
            </dl>
          </SettingsCard>
        ))}
      </div>
      <SettingsCard title="关于 LumiRead" target="about">
        <div className="flex items-start gap-3">
          <div
            aria-hidden="true"
            className="grid size-12 shrink-0 place-items-center rounded-m3e-md bg-m3e-primary text-m3e-on-primary font-mono font-bold"
          >
            LM
          </div>
          <div className="min-w-0 space-y-2">
            <p className="font-semibold">
              LumiRead {version} “{codename}”
            </p>
            {onOpenUpdates && build ? (
              <p
                className={cn(
                  'inline-flex rounded-full px-2 py-1 text-xs font-medium',
                  M3E_UPDATE_TONES[
                    build.branch === 'EXP'
                      ? 'warning'
                      : build.branch === 'main'
                        ? 'stable'
                        : 'active'
                  ],
                )}
              >
                v{build.appVersion} · {build.branch} @ {build.shortSha.slice(0, 7)}
              </p>
            ) : null}
            {onOpenUpdates ? (
              <div>
                <button
                  type="button"
                  onClick={onOpenUpdates}
                  className={m3eButton({ variant: 'outlined', size: 'sm' })}
                >
                  软件更新与版本通道 →
                </button>
              </div>
            ) : null}
            <ul className="flex flex-wrap gap-1.5">
              {ABOUT_TECHNOLOGIES.map(technology => (
                <li
                  key={technology}
                  className="rounded-full bg-m3e-secondary-container px-2 py-0.5 text-[11px] text-m3e-on-secondary-container"
                >
                  {technology}
                </li>
              ))}
            </ul>
            <p className="text-xs leading-relaxed text-m3e-on-surface-variant">
              基于 Electron + React 19 + TypeScript + Tailwind CSS 构建，集成了 KaTeX、Mermaid 11.4
              与 EPUB 2/3 解析引擎的轻量级现代化桌面阅读器。
            </p>
            {aboutActions.map(({ item, generation }) => (
              <Suspense key={`${item.id}:${generation}`} fallback={null}>
                <PluginUpdateChecker action={item} />
              </Suspense>
            ))}
          </div>
        </div>
      </SettingsCard>
    </div>
  );
}
