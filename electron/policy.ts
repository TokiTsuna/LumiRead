/**
 * Electron main-process security policy.
 *
 * Everything in this module is pure or dependency-injected: it never imports
 * `electron` and never imports `electron/main.ts`, so the allowlists, size
 * limits, sender guard wiring and navigation policy can be behavior-tested
 * without an Electron runtime or main-process side effects.
 *
 * `electron/main.ts` owns the lifecycle side effects and only wires the real
 * Electron APIs into `createIpcHandlers`.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FilePayloadResult } from './filePayload';

/** File extensions the reader is allowed to open (dialog, argv, macOS open-file). */
export const ALLOWED_EXTENSIONS: readonly string[] = ['.md', '.markdown', '.epub', '.txt'];

/** Binary (EPUB) payloads may be larger than decoded text payloads. */
export const MAX_EPUB_SIZE_BYTES = 500 * 1024 * 1024; // 500 MB
export const MAX_TEXT_SIZE_BYTES = 50 * 1024 * 1024; // 50 MB

const ALLOWED_EXTERNAL_PROTOCOLS: readonly string[] = ['http:', 'https:', 'mailto:', 'tel:'];

const ALLOWED_PERMISSIONS: readonly string[] = ['clipboard-sanitized-write'];

/**
 * Least-privilege permission allowlist: only the trusted main window may
 * perform user-gesture sanitized clipboard writes (`clipboard-sanitized-write`).
 * Everything else (including `clipboard-read`, geolocation, media,
 * notifications, fullscreen) or any non-main/destroyed webContents fails closed.
 */
export function isAllowedPermission(permission: string, isTrustedWebContents: boolean): boolean {
  return isTrustedWebContents === true && ALLOWED_PERMISSIONS.includes(permission);
}

/** The reader never needs permission prompts to grant additional browser capabilities. */
export function handlePermissionRequest(
  _webContents: unknown,
  _permission: string,
  callback: (granted: boolean) => void,
): void {
  callback(false);
}

export interface SessionSecurityPolicyTarget {
  setPermissionRequestHandler(handler: typeof handlePermissionRequest): void;
  setPermissionCheckHandler(handler: (webContents: unknown, permission: string) => boolean): void;
}

/** Keep permission prompts denied while allowing existing user-gesture clipboard writes. */
export function applySessionSecurityPolicy(
  targetSession: SessionSecurityPolicyTarget,
  isTrustedWebContents: (webContents: unknown) => boolean = () => false,
): void {
  targetSession.setPermissionRequestHandler(handlePermissionRequest);
  targetSession.setPermissionCheckHandler((webContents, permission) =>
    isAllowedPermission(permission, Boolean(webContents) && isTrustedWebContents(webContents)),
  );
}

export function getErrorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * Accepts either an extension (`.md`) or a full path (`/books/Novel.MD`).
 * Comparison is case-insensitive; the allowlist is the single source of truth.
 */
export function isAllowedExtension(extensionOrPath: string): boolean {
  const extension = path.extname(extensionOrPath).toLowerCase();
  const candidate = extension === '' ? extensionOrPath.toLowerCase() : extension;
  return ALLOWED_EXTENSIONS.includes(candidate);
}

/** Source IPC accepts absolute supported files, never URL schemes, shares or traversal segments. */
export function isAllowedSourcePath(filePath: string): boolean {
  if (!filePath || filePath.length > 32767 || filePath.includes('\0') || !path.isAbsolute(filePath))
    return false;
  if (/^[\\/]{2}/.test(filePath) || filePath.slice(2).includes(':')) return false;
  let decoded = filePath;
  for (let pass = 0; pass < 3; pass++) {
    if (decoded.split(/[\\/]/).includes('..')) return false;
    try {
      const next = decodeURIComponent(decoded);
      if (next === decoded) break;
      decoded = next;
    } catch {
      break;
    }
  }
  if (decoded.split(/[\\/]/).includes('..')) return false;
  return (
    !/^[a-z][\w+.-]*:/i.test(filePath.replace(/^[a-z]:[\\/]/i, '')) && isAllowedExtension(filePath)
  );
}

/** Only these schemes may be handed to the OS default browser / mail client. */
export function isAllowedExternalUrl(url: string): boolean {
  try {
    return ALLOWED_EXTERNAL_PROTOCOLS.includes(new URL(url).protocol);
  } catch {
    return false;
  }
}

/**
 * Throws when a file exceeds the payload budget for its kind. The exact-equal
 * boundary is allowed; only `+1` byte is rejected.
 */
export function checkFileSizeLimit(sizeBytes: number, isBinary: boolean): void {
  const maxBytes = isBinary ? MAX_EPUB_SIZE_BYTES : MAX_TEXT_SIZE_BYTES;
  if (sizeBytes > maxBytes) {
    const sizeMb = (sizeBytes / (1024 * 1024)).toFixed(1);
    const limitLabel = isBinary ? 'EPUB 支持的 500MB' : '文本文件支持的 50MB';
    throw new Error(`文件过大（${sizeMb} MB），超过 ${limitLabel} 上限`);
  }
}

export interface NavigationPolicyOptions {
  /** Set while running the Vite dev server; undefined in production. */
  devServerUrl: string | undefined;
  /** Absolute path of the production `dist/index.html` entry. */
  appIndexPath: string;
}

/**
 * In production only the packaged `dist/index.html` may be navigated to;
 * in dev only the dev server origin is allowed. Anything else is blocked and
 * (when it is an allowed external scheme) handed to the OS browser.
 */
export function isAllowedNavigationUrl(
  navigationUrl: string,
  options: NavigationPolicyOptions,
): boolean {
  try {
    const parsed = new URL(navigationUrl);
    if (options.devServerUrl) {
      return parsed.origin === new URL(options.devServerUrl).origin;
    }
    if (parsed.protocol !== 'file:') {
      return false;
    }
    const targetPath = path.normalize(fileURLToPath(parsed.href));
    return targetPath === path.normalize(options.appIndexPath);
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// IPC handlers (electron/main.ts binds real Electron APIs into this factory)
// ---------------------------------------------------------------------------

/** Minimal IPC event shape: only the sender identity matters for the guard. */
export interface IpcSenderEvent {
  sender: unknown;
}

/** Window surface used by the window-control IPC channels. */
export interface IpcWindow {
  minimize(): void;
  maximize(): void;
  unmaximize(): void;
  close(): void;
  isMaximized(): boolean;
  isDestroyed(): boolean;
}

export interface IpcRegistrar {
  on(channel: string, listener: (event: IpcSenderEvent) => void): void;
  handle(channel: string, listener: (event: IpcSenderEvent, ...args: unknown[]) => unknown): void;
}

export interface OpenDialogOptionsLike {
  title: string;
  properties: readonly string[];
  filters: readonly { readonly name: string; readonly extensions: readonly string[] }[];
}

export interface OpenDialogResultLike {
  canceled: boolean;
  filePaths: readonly string[];
}

/**
 * Side-effect adapters. `isTrustedSender` + `getWindow` are the security
 * boundary; the rest exist so the handler behavior itself is unit-testable.
 */
export interface IpcHandlerDependencies {
  isTrustedSender(event: IpcSenderEvent): boolean;
  getWindow(): IpcWindow | null;
  readFilePayload(filePath: string): Promise<FilePayloadResult>;
  readSourcePayload?(filePath: string, token: string): Promise<FilePayloadResult | null>;
  showErrorBox(title: string, content: string): void;
  showOpenDialog(window: IpcWindow, options: OpenDialogOptionsLike): Promise<OpenDialogResultLike>;
  openExternal(url: string): Promise<void>;
  logError?(message: string, error: unknown): void;
}

export interface IpcHandlers {
  register(ipc: IpcRegistrar): void;
}

const OPEN_FILE_FILTERS: readonly OpenDialogOptionsLike['filters'][number][] = [
  { name: '所有支持格式 (*.md; *.epub; *.txt)', extensions: ['md', 'markdown', 'epub', 'txt'] },
  { name: 'Markdown 文档 (*.md; *.markdown)', extensions: ['md', 'markdown'] },
  { name: 'EPUB 电子书 (*.epub)', extensions: ['epub'] },
  { name: '纯文本文件 (*.txt)', extensions: ['txt'] },
  { name: '所有文件 (*.*)', extensions: ['*'] },
];

const OPEN_FILE_DIALOG_OPTIONS: OpenDialogOptionsLike = {
  title: '打开电子书或文档',
  properties: ['openFile'],
  filters: OPEN_FILE_FILTERS,
};

function withTrustedWindow(
  deps: IpcHandlerDependencies,
  event: IpcSenderEvent,
  action: (window: IpcWindow) => void,
): void {
  if (!deps.isTrustedSender(event)) return;
  const window = deps.getWindow();
  if (window === null || window.isDestroyed()) return;
  action(window);
}

function registerWindowChannels(ipc: IpcRegistrar, deps: IpcHandlerDependencies): void {
  ipc.on('window:minimize', event => {
    withTrustedWindow(deps, event, window => window.minimize());
  });

  ipc.on('window:maximize', event => {
    withTrustedWindow(deps, event, window => {
      if (window.isMaximized()) {
        window.unmaximize();
      } else {
        window.maximize();
      }
    });
  });

  ipc.on('window:close', event => {
    withTrustedWindow(deps, event, window => window.close());
  });

  ipc.handle('window:isMaximized', event => {
    if (!deps.isTrustedSender(event)) return false;
    const window = deps.getWindow();
    return window !== null && window.isMaximized();
  });
}

function registerExternalUrlChannel(ipc: IpcRegistrar, deps: IpcHandlerDependencies): void {
  ipc.handle('shell:openExternal', async (event, url) => {
    if (!deps.isTrustedSender(event)) return;
    if (typeof url !== 'string' || !isAllowedExternalUrl(url)) return;
    try {
      await deps.openExternal(new URL(url).href);
    } catch (err) {
      deps.logError?.('Failed to open external URL:', err);
    }
  });
}

function registerOpenFileDialogChannel(ipc: IpcRegistrar, deps: IpcHandlerDependencies): void {
  ipc.handle('dialog:openFile', async event => {
    if (!deps.isTrustedSender(event)) return null;
    const window = deps.getWindow();
    if (window === null) return null;

    const result = await deps.showOpenDialog(window, OPEN_FILE_DIALOG_OPTIONS);
    if (result.canceled || result.filePaths.length === 0) return null;

    const selectedPath = result.filePaths[0];
    if (selectedPath === undefined) return null;
    if (!isAllowedExtension(selectedPath)) {
      const extension = path.extname(selectedPath).toLowerCase();
      deps.showErrorBox(
        '不支持的文件格式',
        `不支持打开扩展名为 "${extension || '无扩展名'}" 的文件，仅支持 ${ALLOWED_EXTENSIONS.join(', ')} 格式`,
      );
      return null;
    }

    try {
      return await deps.readFilePayload(selectedPath);
    } catch (err) {
      deps.logError?.('Failed to read file from dialog:', err);
      deps.showErrorBox('打开文件失败', getErrorMessage(err));
      return null;
    }
  });
}

/**
 * Collects the six IPC channels into one testable factory. `main.ts` passes
 * `isTrustedSender` (only the main window's webContents) and `getWindow`
 * (the current BrowserWindow), which is the entire security model for IPC.
 */
export function createIpcHandlers(deps: IpcHandlerDependencies): IpcHandlers {
  return {
    register(ipc) {
      registerWindowChannels(ipc, deps);
      registerExternalUrlChannel(ipc, deps);
      registerOpenFileDialogChannel(ipc, deps);
      ipc.handle('file:readSource', async (event, filePath, token) => {
        if (
          !deps.isTrustedSender(event) ||
          typeof filePath !== 'string' ||
          typeof token !== 'string' ||
          !isAllowedSourcePath(filePath)
        )
          return null;
        try {
          return (await deps.readSourcePayload?.(filePath, token)) ?? null;
        } catch (error) {
          deps.logError?.('Failed to reopen local source:', error);
          return null;
        }
      });
      ipc.handle('file:openDropped', async (event, filePath) => {
        if (
          !deps.isTrustedSender(event) ||
          typeof filePath !== 'string' ||
          !isAllowedSourcePath(filePath)
        )
          return null;
        try {
          return await deps.readFilePayload(filePath);
        } catch (error) {
          deps.logError?.('Failed to open dropped source:', error);
          return null;
        }
      });
    },
  };
}
