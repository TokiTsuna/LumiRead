import { useDeferredValue, useMemo, useState, type ReactElement } from 'react';
import {
  ChevronDown,
  ChevronRight,
  FileText,
  Folder,
  FolderOpen,
  FolderX,
  RefreshCw,
  SearchX,
} from 'lucide-react';
import { cn, m3eButton } from '@/components/ui/m3e';
import { VirtualSidebarList } from './VirtualSidebarList';
import { vaultController } from '@/controllers/vaultController';
import { useStoreSelector } from '@/state/createStore';
import { showToast } from '@/utils/toastBus';
import { vaultAncestorsExpanded } from '@/utils/vaultPaths';
import type { SessionFilePayload, VaultEntry } from '../../../shared/ipcContract';
import { SidebarTabPane } from './primitives/SidebarTabPane';
import { SidebarSearchField } from './primitives/SidebarSearchField';
import { SidebarMetaStrip } from './primitives/SidebarMetaStrip';
import { SidebarNotice } from './primitives/SidebarNotice';
import { SidebarEmptyState } from './primitives/SidebarEmptyState';
import { SidebarLoadingState } from './primitives/SidebarLoadingState';
import { SidebarListItem } from './primitives/SidebarListItem';
import { SidebarRowAction } from './primitives/SidebarRowActions';

interface VaultTabProps {
  onOpenFile(payload: SessionFilePayload): Promise<void>;
  controller?: typeof vaultController;
  activeSourcePath?: string;
}

const INDENT = [
  'ml-0',
  'ml-3',
  'ml-6',
  'ml-9',
  'ml-12',
  'ml-[60px]',
  'ml-[72px]',
  'ml-[84px]',
  'ml-24',
];
const RAIL_LEFT = [
  'left-[13px]',
  'left-[25px]',
  'left-[37px]',
  'left-[49px]',
  'left-[61px]',
  'left-[73px]',
  'left-[85px]',
  'left-[97px]',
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

function activeRelativePath(root: string, source: string | undefined): string | undefined {
  if (!source) return undefined;
  const prefix = root.replaceAll('\\', '/').replace(/\/+$/, '') + '/';
  const path = source.replaceAll('\\', '/');
  const windows = /^[a-z]:\//i.test(prefix) || prefix.startsWith('//');
  const comparable = windows ? path.toLowerCase() : path;
  const base = windows ? prefix.toLowerCase() : prefix;
  return comparable.startsWith(base) ? path.slice(prefix.length) : undefined;
}

export function VaultTab({
  onOpenFile,
  controller = vaultController,
  activeSourcePath,
}: VaultTabProps): ReactElement {
  const { vault, tree, expanded, choosing, error } = useStoreSelector(
    controller.store,
    state => state,
  );
  const [query, setQuery] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const deferredQuery = useDeferredValue(query).trim().toLowerCase();
  const rows = useMemo(
    () => visibleRows(tree.entries, expanded, deferredQuery),
    [tree.entries, expanded, deferredQuery],
  );
  const activePath = vault ? activeRelativePath(vault.realPath, activeSourcePath) : undefined;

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

  async function refresh(): Promise<void> {
    setRefreshing(true);
    try {
      await controller.refresh();
    } finally {
      setRefreshing(false);
    }
  }

  return (
    <SidebarTabPane
      headerBar={
        vault ? (
          <div className="flex h-7 shrink-0 items-center gap-1.5 border-b border-m3e-outline-variant/40 px-2.5">
            <FolderOpen aria-hidden="true" className="size-3.5 shrink-0 text-m3e-primary" />
            <span className="min-w-0 flex-1 truncate text-xs font-semibold" title={vault.realPath}>
              {vault.name}
            </span>
            <div className="flex items-center">
              <SidebarRowAction
                aria-label="刷新"
                title="刷新"
                disabled={choosing || refreshing}
                onClick={() => void refresh()}
              >
                <RefreshCw aria-hidden="true" className="size-3.5" />
              </SidebarRowAction>
              <SidebarRowAction
                aria-label="打开文件夹"
                title="打开文件夹"
                disabled={choosing}
                onClick={() => void controller.choose()}
              >
                <Folder aria-hidden="true" className="size-3.5" />
              </SidebarRowAction>
              <SidebarRowAction
                aria-label="关闭文件夹"
                title="关闭文件夹"
                disabled={choosing}
                onClick={() => void controller.close()}
              >
                <FolderX aria-hidden="true" className="size-3.5" />
              </SidebarRowAction>
            </div>
          </div>
        ) : null
      }
      toolbar={
        vault || error ? (
          <>
            {vault ? (
              <SidebarSearchField
                label="筛选文件"
                placeholder="筛选文件"
                value={query}
                onChange={setQuery}
              />
            ) : null}
            {error ? <SidebarNotice tone="error">{error}</SidebarNotice> : null}
          </>
        ) : null
      }
      metaStrip={
        vault && (tree.truncated || tree.expandedWatchOnly) ? (
          <SidebarMetaStrip className="border-0">
            {tree.truncated ? '已达到目录扫描上限' : '自动监听已展开的目录，可手动刷新全部'}
          </SidebarMetaStrip>
        ) : null
      }
    >
      {choosing || refreshing ? (
        <SidebarLoadingState label={choosing ? '正在打开文件夹…' : '正在刷新文件…'} />
      ) : null}
      {!vault ? (
        choosing ? null : (
          <SidebarEmptyState
            icon={FolderOpen}
            title="尚未打开本地文件夹"
            description="打开 Vault 后，阅读时可直接访问相对图片与 Markdown 链接。"
            action={
              <button
                type="button"
                aria-label="打开文件夹"
                onClick={() => void controller.choose()}
                className={m3eButton({
                  variant: 'tonal',
                  size: 'sm',
                  className: 'motion-reduce:active:scale-100',
                })}
              >
                打开文件夹
              </button>
            }
          />
        )
      ) : deferredQuery && !rows.length ? (
        <SidebarEmptyState icon={SearchX} title="没有匹配的文件" />
      ) : (
        <VirtualSidebarList
          items={rows}
          rowHeight={30}
          rowGapClassName=""
          label="Vault 文件"
          renderRow={row => {
            const isDirectory = row.kind === 'directory';
            const isExpanded = expanded.has(row.path);
            const isCurrent = !isDirectory && activePath === row.path;
            const depth = deferredQuery ? 0 : Math.min(row.depth, INDENT.length - 1);
            const Icon = isDirectory ? Folder : FileText;
            const Chevron = isExpanded ? ChevronDown : ChevronRight;
            return (
              <div className="relative flex h-full items-stretch">
                {RAIL_LEFT.slice(0, depth).map((left, index) => (
                  <span
                    key={left}
                    aria-hidden="true"
                    data-vault-rail={index + 1}
                    className={cn(
                      'pointer-events-none absolute inset-y-0 z-10 w-px bg-m3e-outline-variant/50',
                      left,
                    )}
                  />
                ))}
                <SidebarListItem
                  variant="row"
                  active={isCurrent}
                  className={cn('min-w-0 flex-1', INDENT[depth])}
                >
                  <button
                    type="button"
                    title={row.path}
                    aria-current={isCurrent ? 'page' : undefined}
                    aria-expanded={isDirectory ? isExpanded : undefined}
                    className={cn(
                      'flex h-full w-full min-w-0 cursor-pointer items-center gap-1.5 rounded-m3e-sm px-1.5 text-left text-xs focus-visible:outline-2 focus-visible:-outline-offset-2',
                      isCurrent
                        ? 'font-semibold text-m3e-on-primary-container focus-visible:outline-m3e-on-primary-container'
                        : 'focus-visible:outline-m3e-primary',
                    )}
                    onClick={() =>
                      isDirectory ? controller.toggle(row.path) : void openFile(row.path)
                    }
                  >
                    <span className="flex w-3.5 shrink-0 justify-center" aria-hidden="true">
                      {isDirectory ? <Chevron className="size-3" /> : null}
                    </span>
                    <Icon
                      className={cn(
                        'size-3.5 shrink-0',
                        isCurrent ? 'text-m3e-on-primary-container' : 'text-m3e-on-surface-variant',
                      )}
                      aria-hidden="true"
                    />
                    <span className="truncate">{deferredQuery ? row.path : row.name}</span>
                  </button>
                </SidebarListItem>
              </div>
            );
          }}
        />
      )}
    </SidebarTabPane>
  );
}
