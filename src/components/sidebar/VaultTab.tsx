import { useDeferredValue, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, FileText, Folder } from 'lucide-react';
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
      <div className="mb-2 flex flex-wrap gap-2 text-xs">
        <button
          type="button"
          className="border border-current/25 px-2 py-1"
          disabled={choosing}
          onClick={() => void controller.choose()}
        >
          打开文件夹
        </button>
        {vault ? (
          <>
            <button
              type="button"
              className="border border-current/25 px-2 py-1"
              onClick={() => void controller.refresh()}
            >
              刷新
            </button>
            <button
              type="button"
              className="border border-current/25 px-2 py-1"
              disabled={choosing}
              onClick={() => void controller.close()}
            >
              关闭文件夹
            </button>
          </>
        ) : null}
      </div>
      {error ? (
        <p role="status" className="mb-2 text-xs">
          {error}
        </p>
      ) : null}
      {vault ? (
        <>
          <p className="mb-2 truncate text-sm font-semibold" title={vault.realPath}>
            {vault.name}
          </p>
          <input
            type="search"
            value={query}
            onChange={event => setQuery(event.target.value)}
            aria-label="筛选文件"
            placeholder="筛选文件"
            className="mb-2 w-full border border-current/25 bg-transparent px-2 py-1 text-sm"
          />
          {tree.truncated ? <p className="mb-2 text-xs">已达到目录扫描上限</p> : null}
          {tree.expandedWatchOnly ? (
            <p className="mb-2 text-xs">自动监听已展开的目录，可手动刷新全部</p>
          ) : null}
          {deferredQuery && rows.length === 0 ? <p className="text-xs">没有匹配的文件</p> : null}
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
                  className={`flex h-full w-full items-center gap-1 text-left text-sm hover:bg-current/10 ${deferredQuery ? '' : INDENT[row.depth]}`}
                  onClick={() =>
                    isDirectory ? controller.toggle(row.path) : void openFile(row.path)
                  }
                >
                  {isDirectory ? <Chevron size={12} aria-hidden="true" /> : null}
                  <Icon size={14} aria-hidden="true" className="shrink-0" />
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
