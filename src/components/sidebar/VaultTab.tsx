import { useDeferredValue, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, FileText, Folder } from 'lucide-react';
import { cn, m3eButton } from '@/components/ui/m3e';
import { VirtualSidebarList } from './VirtualSidebarList';
import { vaultController } from '@/controllers/vaultController';
import { useStoreSelector } from '@/state/createStore';
import { showToast } from '@/utils/toastBus';
import { vaultAncestorsExpanded } from '@/utils/vaultPaths';
import type { SessionFilePayload, VaultEntry } from '../../../shared/ipcContract';

interface VaultTabProps {
  onOpenFile(payload: SessionFilePayload): Promise<void>;
  controller?: typeof vaultController;
}

const INDENT = [
  'pl-0',
  'pl-3',
  'pl-6',
  'pl-9',
  'pl-12',
  'pl-[60px]',
  'pl-[72px]',
  'pl-[84px]',
  'pl-24',
];

function visibleRows(entries: VaultEntry[], expanded: ReadonlySet<string>, query: string) {
  return entries.flatMap(entry => {
    const segments = entry.path.split('/');
    const name = segments.pop() ?? entry.path;
    const visible = query
      ? entry.path.toLowerCase().includes(query)
      : vaultAncestorsExpanded(entry.path, expanded);
    return visible ? [{ ...entry, id: entry.path, name, depth: segments.length }] : [];
  });
}

export function VaultTab({ onOpenFile, controller = vaultController }: VaultTabProps) {
  const { vault, tree, expanded, choosing, error } = useStoreSelector(
    controller.store,
    state => state,
  );
  const [query, setQuery] = useState('');
  const deferredQuery = useDeferredValue(query).trim().toLowerCase();
  const rows = useMemo(
    () => visibleRows(tree.entries, expanded, deferredQuery),
    [tree.entries, expanded, deferredQuery],
  );

  async function openFile(path: string): Promise<void> {
    try {
      const payload = await controller.openFile(path);
      if (payload) await onOpenFile(payload);
      else showToast('无法打开 Vault 文件');
    } catch (error) {
      console.warn('无法打开 Vault 文件', error);
      showToast('无法打开 Vault 文件');
    }
  }

  return (
    <>
      <div className="mb-2.5 flex flex-wrap gap-1.5 text-xs">
        <button
          type="button"
          className={m3eButton({ variant: 'tonal', size: 'sm', className: 'px-3 py-1 text-xs' })}
          disabled={choosing}
          onClick={() => void controller.choose()}
        >
          打开文件夹
        </button>
        {vault ? (
          <>
            <button
              type="button"
              className={m3eButton({
                variant: 'outlined',
                size: 'sm',
                className: 'px-3 py-1 text-xs',
              })}
              onClick={() => void controller.refresh()}
            >
              刷新
            </button>
            <button
              type="button"
              className={m3eButton({
                variant: 'outlined',
                size: 'sm',
                className: 'px-3 py-1 text-xs',
              })}
              disabled={choosing}
              onClick={() => void controller.close()}
            >
              关闭文件夹
            </button>
          </>
        ) : null}
      </div>
      {error ? (
        <p
          role="status"
          className="mb-2 rounded-m3e-md bg-m3e-error-container px-2.5 py-1.5 text-xs text-m3e-on-error-container"
        >
          {error}
        </p>
      ) : null}
      {vault ? (
        <>
          <p
            className="mb-2 truncate text-sm font-semibold text-m3e-on-surface"
            title={vault.realPath}
          >
            {vault.name}
          </p>
          <input
            type="search"
            value={query}
            onChange={event => setQuery(event.target.value)}
            aria-label="筛选文件"
            placeholder="筛选文件"
            className="mb-2 w-full rounded-full border border-m3e-outline-variant/75 bg-m3e-container-default px-3 py-1.5 text-xs text-m3e-on-surface outline-none focus:border-m3e-primary focus:bg-m3e-surface placeholder:text-m3e-on-surface-variant"
          />
          {tree.truncated ? (
            <p className="mb-2 text-xs text-m3e-on-surface-variant">已达到目录扫描上限</p>
          ) : null}
          {tree.expandedWatchOnly ? (
            <p className="mb-2 text-xs text-m3e-on-surface-variant">
              自动监听已展开的目录，可手动刷新全部
            </p>
          ) : null}
          {deferredQuery && rows.length === 0 ? (
            <p className="text-xs text-m3e-on-surface-variant">没有匹配的文件</p>
          ) : null}
          <VirtualSidebarList
            items={rows}
            rowHeight={30}
            label="Vault 文件"
            renderRow={row => {
              const isDirectory = row.kind === 'directory';
              const isExpanded = expanded.has(row.path);
              const Icon = isDirectory ? Folder : FileText;
              const Chevron = isExpanded ? ChevronDown : ChevronRight;
              return (
                <button
                  type="button"
                  title={row.path}
                  aria-expanded={isDirectory ? isExpanded : undefined}
                  className={cn(
                    'flex h-full w-full items-center gap-1.5 rounded-m3e-sm px-1.5 text-left text-xs text-m3e-on-surface hover:bg-m3e-state-hover cursor-pointer',
                    deferredQuery ? '' : INDENT[row.depth],
                  )}
                  onClick={() =>
                    isDirectory ? controller.toggle(row.path) : void openFile(row.path)
                  }
                >
                  {isDirectory ? <Chevron size={12} aria-hidden="true" /> : null}
                  <Icon
                    size={14}
                    aria-hidden="true"
                    className="shrink-0 text-m3e-on-surface-variant"
                  />
                  <span className="truncate">{deferredQuery ? row.path : row.name}</span>
                </button>
              );
            }}
          />
        </>
      ) : null}
    </>
  );
}
