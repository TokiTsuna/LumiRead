import { releaseBookSession } from '@/services/bookSource';
import { createStore } from '@/state/createStore';
import { vaultAncestorsExpanded } from '@/utils/vaultPaths';
import type {
  IElectronAPI,
  SessionFilePayload,
  VaultHandle,
  VaultTree,
} from '../../shared/ipcContract';

const VAULT_STORAGE_KEY = 'lumiread:last-vault';
const MARKDOWN_EXTENSION = /\.(?:md|markdown)$/i;
const EMPTY_TREE: VaultTree = { entries: [], truncated: false, expandedWatchOnly: false };

type VaultApi = Pick<
  IElectronAPI,
  | 'openNativeFolderDialog'
  | 'reopenVault'
  | 'listVaultTree'
  | 'openVaultFile'
  | 'closeVault'
  | 'onVaultChanged'
>;

interface VaultState {
  vault: VaultHandle | null;
  tree: VaultTree;
  expanded: ReadonlySet<string>;
  choosing: boolean;
  error?: string;
}

function saveVault(vault: VaultHandle | null): void {
  try {
    if (vault?.token) {
      window.localStorage.setItem(
        VAULT_STORAGE_KEY,
        JSON.stringify({ realPath: vault.realPath, token: vault.token }),
      );
    } else {
      window.localStorage.removeItem(VAULT_STORAGE_KEY);
    }
  } catch (error) {
    console.warn('无法保存 Vault 目录凭证', error);
  }
}

function savedVault(): { realPath: string; token: string } | null {
  try {
    const credentials = window.localStorage.getItem(VAULT_STORAGE_KEY);
    if (!credentials) return null;
    const saved: unknown = JSON.parse(credentials);
    if (
      saved &&
      typeof saved === 'object' &&
      'realPath' in saved &&
      typeof saved.realPath === 'string' &&
      'token' in saved &&
      typeof saved.token === 'string'
    ) {
      return { realPath: saved.realPath, token: saved.token };
    }
  } catch (error) {
    console.warn('无法读取 Vault 目录凭证', error);
  }
  return null;
}

export function createVaultController(
  getApi: () => VaultApi | undefined = () => window.electronAPI,
) {
  const store = createStore<VaultState>({
    vault: null,
    tree: EMPTY_TREE,
    expanded: new Set(),
    choosing: false,
  });
  let restoration: Promise<void> | undefined;
  let listing: { id: string; requested: boolean; done: Promise<void> } | undefined;
  let openSequence = 0;

  function report(error: unknown, message: string): void {
    console.warn(message, error);
    store.setState(state => ({ ...state, error: message }));
  }

  function refresh(): Promise<void> {
    const id = store.getState().vault?.id;
    const api = getApi();
    if (!id || !api?.listVaultTree) return Promise.resolve();
    if (listing?.id === id) {
      listing.requested = true;
      return listing.done;
    }
    const request = { id, requested: false, done: Promise.resolve() };
    listing = request;
    request.done = scan().finally(() => {
      if (listing === request) listing = undefined;
    });
    return request.done;

    async function scan(): Promise<void> {
      do {
        request.requested = false;
        try {
          const expanded = store.getState().expanded;
          const visible = [...expanded].filter(path => vaultAncestorsExpanded(path, expanded));
          const tree = await api?.listVaultTree?.(request.id, visible);
          if (store.getState().vault?.id !== request.id) break;
          if (!tree) throw new Error('Vault 会话已失效');
          store.setState(state => ({
            ...state,
            tree,
            expanded: new Set(
              tree.entries.flatMap(entry =>
                entry.kind === 'directory' && state.expanded.has(entry.path) ? [entry.path] : [],
              ),
            ),
            error: undefined,
          }));
        } catch (error) {
          if (store.getState().vault?.id === request.id) report(error, '无法刷新 Vault 目录');
        }
      } while (request.requested && store.getState().vault?.id === request.id);
    }
  }

  async function setVault(vault: VaultHandle): Promise<void> {
    store.setState(state => ({
      ...state,
      vault,
      tree: EMPTY_TREE,
      expanded: new Set(),
      error: undefined,
    }));
    await refresh();
  }

  function connect(): (() => void) | undefined {
    const api = getApi();
    if (!api?.reopenVault) return;
    if (!restoration) {
      restoration = (async () => {
        const saved = savedVault();
        if (!saved) return;
        try {
          const vault = await api.reopenVault?.(saved.realPath, saved.token);
          if (vault) await setVault(vault);
          else report(null, 'Vault 无法重新打开，请重新选择文件夹');
        } catch (error) {
          report(error, 'Vault 无法重新打开，请重新选择文件夹');
        }
      })();
    }
    return api.onVaultChanged?.(id => {
      if (store.getState().vault?.id === id) void refresh();
    });
  }

  async function choose(): Promise<void> {
    if (store.getState().choosing) return;
    store.setState(state => ({ ...state, choosing: true, error: undefined }));
    try {
      await restoration;
      const vault = await getApi()?.openNativeFolderDialog?.();
      if (vault) {
        saveVault(vault);
        await setVault(vault);
      }
    } catch (error) {
      report(error, '无法打开文件夹');
    } finally {
      store.setState(state => ({ ...state, choosing: false }));
    }
  }

  async function close(): Promise<void> {
    const { vault } = store.getState();
    if (!vault) return;
    store.setState(state => ({
      ...state,
      vault: null,
      tree: EMPTY_TREE,
      expanded: new Set(),
      error: undefined,
    }));
    saveVault(null);
    try {
      await getApi()?.closeVault?.(vault.id);
    } catch (error) {
      report(error, '无法关闭 Vault');
    }
  }

  function toggle(path: string): void {
    store.setState(state => {
      const expanded = new Set(state.expanded);
      if (!expanded.delete(path)) expanded.add(path);
      return { ...state, expanded };
    });
    if (store.getState().tree.expandedWatchOnly) void refresh();
  }

  async function openFile(path: string): Promise<SessionFilePayload | null> {
    const id = store.getState().vault?.id;
    if (!id) return null;
    const sequence = ++openSequence;
    const payload = await getApi()?.openVaultFile?.(id, path);
    if (store.getState().vault?.id === id && sequence === openSequence) return payload ?? null;
    releaseBookSession(payload?.sessionId);
    return null;
  }

  async function openWikiTarget(
    target: string,
    sourcePath?: string,
  ): Promise<SessionFilePayload | null> {
    await restoration;
    const name = target.replaceAll('\\', '/').replace(MARKDOWN_EXTENSION, '').toLowerCase();
    const sourceDirectory = sourcePath?.slice(0, sourcePath.lastIndexOf('/') + 1);
    const candidates = store.getState().tree.entries.filter(({ kind, path }) => {
      if (kind !== 'file' || !MARKDOWN_EXTENSION.test(path)) return false;
      const candidate = path.replace(MARKDOWN_EXTENSION, '').toLowerCase();
      return name.includes('/') ? name === candidate : name === candidate.split('/').at(-1);
    });
    const adjacent = candidates.filter(
      ({ path }) => path.slice(0, path.lastIndexOf('/') + 1) === sourceDirectory,
    );
    const best =
      adjacent.length === 1 ? adjacent[0] : candidates.length === 1 ? candidates[0] : undefined;
    return best ? openFile(best.path) : null;
  }

  return { store, connect, choose, close, refresh, toggle, openFile, openWikiTarget };
}

export const vaultController = createVaultController();
