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
import { isWindowBackground } from './windowState';
import {
  CLIPBOARD_PNG_MAX_BYTES,
  CLIPBOARD_PNG_MAX_PIXELS,
  type ElectronFilePayload,
  type IpcInvokeChannels,
  type IpcSendChannels,
  type PersistentFilePayload,
  type SessionFilePayload,
} from '../shared/ipcContract';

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
export function isAllowedExtension(extensionOrPath: string, platform = process.platform): boolean {
  const pathRules = platform === 'win32' ? path.win32 : path.posix;
  const extension = pathRules.extname(extensionOrPath).toLowerCase();
  const candidate = extension === '' ? extensionOrPath.toLowerCase() : extension;
  return ALLOWED_EXTENSIONS.includes(candidate);
}

const WINDOWS_DEVICE_NAME = /^(?:con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[1-9¹²³]) *(?:\.|$)/i;

function isSafeWindowsSegment(segment: string): boolean {
  return !/^\.\.[ .]*$/.test(segment) && !WINDOWS_DEVICE_NAME.test(segment);
}

/** 仅允许各平台的本地绝对路径，拒绝设备、共享路径和穿越。 */
export function isAllowedSourcePath(filePath: string, platform = process.platform): boolean {
  if (!filePath || filePath.length > 32767 || filePath.includes('\0')) return false;
  const windows = platform === 'win32';
  const localPath = windows && filePath.startsWith('\\\\?\\') ? filePath.slice(4) : filePath;
  if (windows) {
    if (!/^[a-z]:[\\/]/i.test(localPath) || localPath.indexOf(':', 2) !== -1) return false;
    if (!localPath.slice(3).split(/[\\/]/).every(isSafeWindowsSegment)) return false;
  } else if (!localPath.startsWith('/') || localPath.startsWith('//')) {
    return false;
  }
  if (!isAllowedExtension(localPath, platform)) return false;

  const separator = windows ? /[\\/]/ : /\//;
  let decoded = localPath;
  for (let pass = 0; pass < 4; pass++) {
    if (decoded.split(separator).includes('..')) return false;
    try {
      const next = decodeURIComponent(decoded);
      if (next === decoded) break;
      decoded = next;
    } catch {
      break;
    }
  }
  return !decoded.split(separator).includes('..');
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

export function desktopContentSecurityPolicy(devServerUrl?: string): string {
  return [
    "default-src 'self'",
    devServerUrl ? "script-src 'self' 'unsafe-inline'" : "script-src 'self'",
    "worker-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: lumiread-asset:",
    "font-src 'self' data:",
    `connect-src 'self' lumiread-asset:${devServerUrl ? ' ws://127.0.0.1:*' : ''}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'none'",
    "frame-src 'none'",
    "frame-ancestors 'none'",
  ].join('; ');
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

/** IPC 只信任存活主窗口中的主帧，不信任同一 webContents 下的子帧。 */
export interface IpcSenderEvent {
  sender: unknown;
  senderFrame: unknown;
}

interface SenderWindow {
  isDestroyed(): boolean;
  webContents: { isDestroyed(): boolean; mainFrame: unknown };
}

export function isMainWindowSender(event: IpcSenderEvent, window: SenderWindow | null): boolean {
  return (
    window !== null &&
    !window.isDestroyed() &&
    event.sender === window.webContents &&
    !window.webContents.isDestroyed() &&
    event.senderFrame != null &&
    event.senderFrame === window.webContents.mainFrame
  );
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

type InvokeArgs<K extends keyof IpcInvokeChannels> = IpcInvokeChannels[K]['args'];
type InvokeResult<K extends keyof IpcInvokeChannels> = IpcInvokeChannels[K]['result'];

export interface IpcRegistrar {
  on(channel: keyof IpcSendChannels, listener: (event: IpcSenderEvent) => void): void;
  handle<K extends keyof IpcInvokeChannels>(
    channel: K,
    listener: (
      event: IpcSenderEvent,
      ...args: unknown[]
    ) => InvokeResult<K> | Promise<InvokeResult<K>>,
  ): void;
}

export interface OpenDialogOptionsLike {
  title: string;
  properties: ['openFile'];
  filters: { name: string; extensions: string[] }[];
}

export interface OpenDialogResultLike {
  canceled: boolean;
  filePaths: readonly string[];
}

/**
 * Side-effect adapters. `isTrustedSender` + `getWindow` are the security
 * boundary; the rest exist so the handler behavior itself is unit-testable.
 */
export interface IpcHandlerDependencies<W extends IpcWindow = IpcWindow> {
  isTrustedSender(event: IpcSenderEvent): boolean;
  getWindow(): W | null;
  readNativeFilePayload(filePath: string): Promise<ElectronFilePayload>;
  readSourcePayload(...args: InvokeArgs<'file:readSource'>): Promise<PersistentFilePayload | null>;
  readDroppedPayload(...args: InvokeArgs<'file:openDropped'>): Promise<SessionFilePayload>;
  rendererReady(window: W): void;
  showErrorBox(title: string, content: string): void;
  showOpenDialog(window: W, options: OpenDialogOptionsLike): Promise<OpenDialogResultLike>;
  openExternal(...args: InvokeArgs<'shell:openExternal'>): Promise<void>;
  logError?(message: string, error: unknown): void;
  localBooks?: {
    openRelativeMarkdown(
      ...args: InvokeArgs<'file:openRelativeMarkdown'>
    ): Promise<ElectronFilePayload | null>;
    reload(...args: InvokeArgs<'source:reload'>): Promise<ElectronFilePayload | null>;
    watch(id: string): void;
    activate(id: string | null): void;
    release(id: string): Promise<void>;
  };
  setWindowBackground?(color: string): void;
  writeClipboardPng?(png: ArrayBuffer): boolean;
}

export interface IpcHandlers {
  register(ipc: IpcRegistrar): void;
}

const OPEN_FILE_FILTERS: OpenDialogOptionsLike['filters'] = [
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

function withTrustedWindow<W extends IpcWindow>(
  deps: IpcHandlerDependencies<W>,
  event: IpcSenderEvent,
  action: (window: W) => void,
): void {
  if (!deps.isTrustedSender(event)) return;
  const window = deps.getWindow();
  if (window === null || window.isDestroyed()) return;
  action(window);
}

function registerWindowChannels<W extends IpcWindow>(
  ipc: IpcRegistrar,
  deps: IpcHandlerDependencies<W>,
): void {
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
    return window !== null && !window.isDestroyed() && window.isMaximized();
  });
}

function registerExternalUrlChannel(
  ipc: IpcRegistrar,
  deps: Pick<IpcHandlerDependencies, 'isTrustedSender' | 'openExternal' | 'logError'>,
): void {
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

function registerOpenFileDialogChannel<W extends IpcWindow>(
  ipc: IpcRegistrar,
  deps: IpcHandlerDependencies<W>,
): void {
  ipc.handle('dialog:openFile', async event => {
    if (!deps.isTrustedSender(event)) return null;
    const window = deps.getWindow();
    if (window === null || window.isDestroyed()) return null;

    const result = await deps.showOpenDialog(window, OPEN_FILE_DIALOG_OPTIONS);
    if (!deps.isTrustedSender(event) || result.canceled || result.filePaths.length === 0)
      return null;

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
      const payload = await deps.readNativeFilePayload(selectedPath);
      return await confirmRecipient(deps, event, payload);
    } catch (err) {
      deps.logError?.('Failed to read file from dialog:', err);
      deps.showErrorBox('打开文件失败', getErrorMessage(err));
      return null;
    }
  });
}

async function confirmRecipient<T extends ElectronFilePayload>(
  deps: Pick<IpcHandlerDependencies, 'isTrustedSender' | 'localBooks'>,
  event: IpcSenderEvent,
  payload: T | null,
): Promise<T | null> {
  if (deps.isTrustedSender(event)) return payload;
  if (payload?.sessionId) await deps.localBooks?.release(payload.sessionId);
  return null;
}

function registerBookSessionChannels(ipc: IpcRegistrar, deps: IpcHandlerDependencies): void {
  const books = deps.localBooks;
  if (!books) return;
  const validId = (id: unknown): id is string =>
    typeof id === 'string' && /^[a-f0-9]{64}$/.test(id);
  ipc.handle('book:activate', (event, id) => {
    if (deps.isTrustedSender(event) && (id === null || validId(id))) books.activate(id);
  });
  ipc.handle('book:release', async (event, id) => {
    if (deps.isTrustedSender(event) && validId(id)) await books.release(id);
  });
  ipc.handle('source:watch', (event, id) => {
    if (deps.isTrustedSender(event) && validId(id)) books.watch(id);
  });
  ipc.handle('source:reload', async (event, id) => {
    if (!deps.isTrustedSender(event) || !validId(id)) return null;
    return confirmRecipient(deps, event, await books.reload(id));
  });
  ipc.handle('file:openRelativeMarkdown', async (event, id, relPath) => {
    if (!deps.isTrustedSender(event) || !validId(id) || typeof relPath !== 'string') return null;
    return confirmRecipient(deps, event, await books.openRelativeMarkdown(id, relPath));
  });
  ipc.handle('window:setBackground', (event, color) => {
    if (deps.isTrustedSender(event) && isWindowBackground(color)) deps.setWindowBackground?.(color);
  });
}

function isClipboardPng(value: unknown): value is ArrayBuffer {
  if (
    !(value instanceof ArrayBuffer) ||
    value.byteLength < 33 ||
    value.byteLength > CLIPBOARD_PNG_MAX_BYTES
  )
    return false;
  const header = new DataView(value);
  if (
    header.getUint32(0) !== 0x89504e47 ||
    header.getUint32(4) !== 0x0d0a1a0a ||
    header.getUint32(8) !== 13 ||
    header.getUint32(12) !== 0x49484452
  )
    return false;
  const width = header.getUint32(16);
  const height = header.getUint32(20);
  return width > 0 && height > 0 && width * height <= CLIPBOARD_PNG_MAX_PIXELS;
}

/** 集中校验 IPC 发送者和运行时参数；main.ts 只绑定 Electron 适配器。 */
export function createIpcHandlers<W extends IpcWindow>(
  deps: IpcHandlerDependencies<W>,
): IpcHandlers {
  return {
    register(ipc) {
      registerWindowChannels(ipc, deps);
      registerExternalUrlChannel(ipc, deps);
      registerOpenFileDialogChannel(ipc, deps);
      registerBookSessionChannels(ipc, deps);
      ipc.handle(
        'clipboard:writePng',
        (event, png) =>
          deps.isTrustedSender(event) &&
          isClipboardPng(png) &&
          (deps.writeClipboardPng?.(png) ?? false),
      );
      ipc.on('app:rendererReady', event => withTrustedWindow(deps, event, deps.rendererReady));
      ipc.handle('file:readSource', async (event, filePath, token) => {
        if (
          !deps.isTrustedSender(event) ||
          typeof filePath !== 'string' ||
          typeof token !== 'string' ||
          !isAllowedSourcePath(filePath)
        )
          return null;
        try {
          return await confirmRecipient(deps, event, await deps.readSourcePayload(filePath, token));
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
          return await confirmRecipient(deps, event, await deps.readDroppedPayload(filePath));
        } catch (error) {
          deps.logError?.('Failed to open dropped source:', error);
          return null;
        }
      });
    },
  };
}
