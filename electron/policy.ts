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
import { isValidGitBranchName } from '../shared/channelSlug';
import type { UpdaterConfigPatch } from '../shared/updateContract';
import { isValidCheckIntervalHours, isValidCommitSha } from '../shared/updateValidators';
import { verifySourceFileToken } from './sourceFiles';
import { isAllowedMirrorBaseUrl } from './updatePolicy';
import { isValidUpdateToken, MAX_UPDATE_BACKUP_BYTES } from './updateStorage';
import { isWindowBackground } from './windowState';
import {
  CLIPBOARD_PNG_MAX_BYTES,
  CLIPBOARD_PNG_MAX_PIXELS,
  MAX_HTML_ARCHIVE_FILE_BYTES,
  type ElectronFilePayload,
  type IpcInvokeChannels,
  type IpcSendChannels,
  type LocalFileTarget,
  type PersistentFilePayload,
  type SessionFilePayload,
} from '../shared/ipcContract';

/** File extensions the reader is allowed to open (dialog, argv, macOS open-file). */
const EDITABLE_TEXT_EXTENSIONS: readonly string[] = ['.md', '.markdown', '.txt'];
export const ALLOWED_EXTENSIONS: readonly string[] = [
  ...EDITABLE_TEXT_EXTENSIONS,
  '.epub',
  '.html',
  '.htm',
  '.mhtml',
];

export function isHtmlArchivePath(filePath: string): boolean {
  return /\.(?:html?|mhtml)$/i.test(path.extname(filePath));
}

export function isEditableTextPath(filePath: string): boolean {
  return EDITABLE_TEXT_EXTENSIONS.includes(path.extname(filePath).toLowerCase());
}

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

export function isAllowedSourcePath(filePath: string, platform = process.platform): boolean {
  return isAllowedDirectoryPath(filePath, platform) && isAllowedExtension(filePath, platform);
}

/** 仅允许各平台的本地绝对路径，拒绝设备、共享路径和穿越。 */
export function isAllowedDirectoryPath(filePath: string, platform = process.platform): boolean {
  if (!filePath || filePath.length > 32767 || filePath.includes('\0')) return false;
  const windows = platform === 'win32';
  const localPath = windows && filePath.startsWith('\\\\?\\') ? filePath.slice(4) : filePath;
  if (windows) {
    if (!/^[a-z]:[\\/]/i.test(localPath) || localPath.indexOf(':', 2) !== -1) return false;
    if (!localPath.slice(3).split(/[\\/]/).every(isSafeWindowsSegment)) return false;
  } else if (!localPath.startsWith('/') || localPath.startsWith('//')) {
    return false;
  }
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
export function checkFileSizeLimit(
  sizeBytes: number,
  isBinary: boolean,
  isHtmlArchive = false,
): void {
  const maxBytes = isHtmlArchive
    ? MAX_HTML_ARCHIVE_FILE_BYTES
    : isBinary
      ? MAX_EPUB_SIZE_BYTES
      : MAX_TEXT_SIZE_BYTES;
  if (sizeBytes > maxBytes) {
    const sizeMb = (sizeBytes / (1024 * 1024)).toFixed(1);
    const limitLabel = isHtmlArchive
      ? '网页归档支持的 400 MiB'
      : isBinary
        ? 'EPUB 支持的 500MB'
        : '文本文件支持的 50MB';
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

export function isAllowedDesktopRequest(requestUrl: string, devServerUrl?: string): boolean {
  const url = URL.parse(requestUrl);
  if (!url || url.username || url.password) return false;
  if (url.protocol === 'file:') {
    return url.hostname === '' && !/^\/(?:\/|%2f|%5c)/i.test(url.pathname);
  }
  if (url.protocol === 'data:' || url.protocol === 'lumiread-asset:') return true;
  const dev = devServerUrl ? URL.parse(devServerUrl) : null;
  if (url.protocol === 'blob:') return url.origin === 'null' || url.origin === dev?.origin;
  if (!dev) return false;
  if (url.origin === dev.origin) return true;
  return (
    (url.protocol === 'ws:' || url.protocol === 'wss:') &&
    url.protocol === (dev.protocol === 'https:' ? 'wss:' : 'ws:') &&
    url.host === dev.host
  );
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

export function isReadyPluginSender(
  event: IpcSenderEvent,
  window: SenderWindow | null,
  readyFrame: unknown,
): boolean {
  return event.senderFrame === readyFrame && isMainWindowSender(event, window);
}

/** Window surface used by the window-control IPC channels. */
export interface IpcWindow {
  minimize(): void;
  maximize(): void;
  unmaximize(): void;
  close(): void;
  isMaximized(): boolean;
  isAlwaysOnTop(): boolean;
  setAlwaysOnTop(pinned: boolean): void;
  isDestroyed(): boolean;
}

type InvokeArgs<K extends keyof IpcInvokeChannels> = IpcInvokeChannels[K]['args'];
type InvokeResult<K extends keyof IpcInvokeChannels> = IpcInvokeChannels[K]['result'];

type UpdaterCall<K extends keyof IpcInvokeChannels> = (
  ...args: InvokeArgs<K>
) => InvokeResult<K> | Promise<InvokeResult<K>>;

export interface UpdaterAdapter {
  getBuildInfo: UpdaterCall<'app:getBuildInfo'>;
  getConfig: UpdaterCall<'update:getConfig'>;
  setConfig: UpdaterCall<'update:setConfig'>;
  setAuthToken: UpdaterCall<'update:setAuthToken'>;
  listBranches: UpdaterCall<'update:listBranches'>;
  checkForUpdates: UpdaterCall<'update:check'>;
  downloadUpdate: UpdaterCall<'update:download'>;
  cancelDownload: UpdaterCall<'update:cancelDownload'>;
  savePreUpdateBackup: UpdaterCall<'update:savePreUpdateBackup'>;
  installAndRestart: UpdaterCall<'update:installAndRestart'>;
  revealStagedAsset: UpdaterCall<'update:revealStagedAsset'>;
  revealBackupFolder: UpdaterCall<'update:revealBackupFolder'>;
  consumePostUpdateNotice: UpdaterCall<'update:consumePostUpdateNotice'>;
  readPendingBackup: UpdaterCall<'update:readPendingBackup'>;
}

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

interface LocalFileActions {
  getSourceFileKey(): Buffer | undefined;
  getSessionPath(id: string): string | undefined;
  realpath(filePath: string): Promise<string>;
  isRegularFile(filePath: string): Promise<boolean>;
  revealFile(filePath: string): void;
  openInExternalEditor(filePath: string): Promise<string>;
}

interface PdfExport<W> {
  showSaveDialog(
    window: W,
    options: { title: string; defaultPath: string; filters: OpenDialogOptionsLike['filters'] },
  ): Promise<{ canceled: boolean; filePath?: string }>;
  printToPDF(window: W): Promise<Buffer>;
  writeAtomically(filePath: string, data: Buffer): Promise<void>;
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
  pdfExport?: PdfExport<W>;
  updater?: UpdaterAdapter;
  openExternal(...args: InvokeArgs<'shell:openExternal'>): Promise<void>;
  logError?(message: string, error: unknown): void;
  localFiles?: LocalFileActions;
  recordRecentDocument?(filePath: string): void;
  localBooks?: {
    openRelativeMarkdown(
      ...args: InvokeArgs<'file:openRelativeMarkdown'>
    ): Promise<ElectronFilePayload | null>;
    reload(...args: InvokeArgs<'source:reload'>): Promise<ElectronFilePayload | null>;
    watch(id: string): void;
    activate(id: string | null): void;
    release(id: string): Promise<void>;
  };
  localVaults?: {
    choose(window: W): Promise<InvokeResult<'dialog:openFolder'>>;
    reopen(...args: InvokeArgs<'vault:reopen'>): Promise<InvokeResult<'vault:reopen'>>;
    listTree(...args: InvokeArgs<'vault:listTree'>): Promise<InvokeResult<'vault:listTree'>>;
    openFile(...args: InvokeArgs<'vault:openFile'>): Promise<InvokeResult<'vault:openFile'>>;
    close(id: string): void;
  };
  setWindowBackground?(color: string): void;
  writeClipboardPng?(png: ArrayBuffer): boolean;
}

export interface IpcHandlers {
  register(ipc: IpcRegistrar): void;
}

const OPEN_FILE_FILTERS: OpenDialogOptionsLike['filters'] = [
  { name: '所有支持格式', extensions: ALLOWED_EXTENSIONS.map(extension => extension.slice(1)) },
  { name: 'Markdown 文档 (*.md; *.markdown)', extensions: ['md', 'markdown'] },
  { name: 'EPUB 电子书 (*.epub)', extensions: ['epub'] },
  { name: '纯文本文件 (*.txt)', extensions: ['txt'] },
  { name: '网页归档 (*.html; *.htm; *.mhtml)', extensions: ['html', 'htm', 'mhtml'] },
  { name: '所有文件 (*.*)', extensions: ['*'] },
];

const OPEN_FILE_DIALOG_OPTIONS: OpenDialogOptionsLike = {
  title: '打开电子书或文档',
  properties: ['openFile'],
  filters: OPEN_FILE_FILTERS,
};

function getPdfDefaultFilename(suggestion: string): string {
  const basename = suggestion.slice(-1024).split(/[\\/]/).at(-1) ?? '';
  const cleaned = basename
    .replace(/[<>:"|?*\u0000-\u001f\u007f]/gu, '-')
    .replace(/\.{2,}/g, '-')
    .trim()
    .replace(/\.pdf$/i, '')
    .replace(/^[. ]+|[. ]+$/g, '');
  const stem = Array.from(cleaned)
    .slice(0, 60)
    .join('')
    .replace(/[. ]+$/, '');
  return `${stem && !WINDOWS_DEVICE_NAME.test(stem) ? stem : 'LumiRead'}.pdf`;
}

function registerPdfExport<W extends IpcWindow>(
  ipc: IpcRegistrar,
  deps: IpcHandlerDependencies<W>,
): void {
  const pdf = deps.pdfExport;
  let exporting = false;
  ipc.handle('document:exportPdf', async (event, suggestion) => {
    if (!pdf || exporting || typeof suggestion !== 'string' || !deps.isTrustedSender(event)) {
      return null;
    }
    const window = deps.getWindow();
    if (!window || window.isDestroyed()) return null;
    const stillTrusted = () =>
      deps.isTrustedSender(event) && deps.getWindow() === window && !window.isDestroyed();

    exporting = true;
    try {
      const { canceled, filePath } = await pdf.showSaveDialog(window, {
        title: '导出 PDF',
        defaultPath: getPdfDefaultFilename(suggestion),
        filters: [{ name: 'PDF 文档', extensions: ['pdf'] }],
      });
      if (!stillTrusted() || canceled || !filePath) return null;
      const data = await pdf.printToPDF(window);
      if (!stillTrusted()) return null;
      await pdf.writeAtomically(filePath, data);
      return path.basename(filePath);
    } catch (error) {
      deps.logError?.('PDF 导出失败', error);
      throw new Error('PDF 导出失败');
    } finally {
      exporting = false;
    }
  });
}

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

  ipc.handle('window:isAlwaysOnTop', event => {
    let pinned = false;
    withTrustedWindow(deps, event, window => {
      pinned = window.isAlwaysOnTop();
    });
    return pinned;
  });

  ipc.handle('window:setAlwaysOnTop', (event, pinned) => {
    if (typeof pinned !== 'boolean') return false;
    let actual = false;
    withTrustedWindow(deps, event, window => {
      window.setAlwaysOnTop(pinned);
      actual = window.isAlwaysOnTop();
    });
    return actual;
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

function isSessionId(id: unknown): id is string {
  return typeof id === 'string' && /^[a-f0-9]{64}$/.test(id);
}

function isLocalFileTarget(target: unknown): target is LocalFileTarget {
  if (typeof target !== 'object' || target === null || !('kind' in target)) return false;
  if (target.kind === 'session') return 'sessionId' in target && isSessionId(target.sessionId);
  return (
    target.kind === 'source' &&
    'path' in target &&
    'token' in target &&
    typeof target.path === 'string' &&
    isAllowedSourcePath(target.path) &&
    typeof target.token === 'string' &&
    /^[a-f0-9]{64}$/.test(target.token)
  );
}

function getAuthorizedFilePath(
  files: LocalFileActions,
  target: LocalFileTarget,
): string | undefined {
  if (target.kind === 'session') return files.getSessionPath(target.sessionId);
  const key = files.getSourceFileKey();
  if (key && verifySourceFileToken(target.path, target.token, key)) return target.path;
}

function registerLocalFileChannels(ipc: IpcRegistrar, deps: IpcHandlerDependencies): void {
  async function act(event: IpcSenderEvent, target: unknown, edit: boolean): Promise<boolean> {
    const files = deps.localFiles;
    if (!files || !deps.isTrustedSender(event) || !isLocalFileTarget(target)) return false;
    try {
      const filePath = getAuthorizedFilePath(files, target);
      if (!filePath || (edit && !isEditableTextPath(filePath))) return false;
      // Both capabilities name a canonical path. Never follow a replacement link to another file.
      if ((await files.realpath(filePath)) !== filePath || !(await files.isRegularFile(filePath)))
        return false;
      if ((await files.realpath(filePath)) !== filePath || !deps.isTrustedSender(event))
        return false;
      if (target.kind === 'session' && files.getSessionPath(target.sessionId) !== filePath)
        return false;
      if (edit) {
        const error = await files.openInExternalEditor(filePath);
        if (error) deps.logError?.('无法在外部编辑器中打开文件', error);
        return error === '';
      }
      files.revealFile(filePath);
      return true;
    } catch (error) {
      deps.logError?.('无法打开本地文件位置或编辑器', error);
      return false;
    }
  }

  ipc.handle('shell:revealFile', (event, target) => act(event, target, false));
  ipc.handle('shell:openInExternalEditor', (event, target) => act(event, target, true));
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
      return await confirmOpenedFile(deps, event, payload);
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

async function confirmOpenedFile<T extends ElectronFilePayload>(
  deps: Pick<IpcHandlerDependencies, 'isTrustedSender' | 'localBooks' | 'recordRecentDocument'>,
  event: IpcSenderEvent,
  payload: T | null,
): Promise<T | null> {
  const opened = await confirmRecipient(deps, event, payload);
  if (opened) deps.recordRecentDocument?.(opened.path);
  return opened;
}

function registerBookSessionChannels(ipc: IpcRegistrar, deps: IpcHandlerDependencies): void {
  const books = deps.localBooks;
  if (!books) return;
  ipc.handle('book:activate', (event, id) => {
    if (deps.isTrustedSender(event) && (id === null || isSessionId(id))) books.activate(id);
  });
  ipc.handle('book:release', async (event, id) => {
    if (deps.isTrustedSender(event) && isSessionId(id)) await books.release(id);
  });
  ipc.handle('source:watch', (event, id) => {
    if (deps.isTrustedSender(event) && isSessionId(id)) books.watch(id);
  });
  ipc.handle('source:reload', async (event, id) => {
    if (!deps.isTrustedSender(event) || !isSessionId(id)) return null;
    return confirmRecipient(deps, event, await books.reload(id));
  });
  ipc.handle('file:openRelativeMarkdown', async (event, id, relPath) => {
    if (!deps.isTrustedSender(event) || !isSessionId(id) || typeof relPath !== 'string')
      return null;
    return confirmOpenedFile(deps, event, await books.openRelativeMarkdown(id, relPath));
  });
  ipc.handle('window:setBackground', (event, color) => {
    if (deps.isTrustedSender(event) && isWindowBackground(color)) deps.setWindowBackground?.(color);
  });
}

function registerVaultChannels<W extends IpcWindow>(
  ipc: IpcRegistrar,
  deps: IpcHandlerDependencies<W>,
): void {
  const vaults = deps.localVaults;
  if (!vaults) return;
  const trusted = deps.isTrustedSender;
  async function confirmVault(
    event: IpcSenderEvent,
    open: () => Promise<InvokeResult<'dialog:openFolder'>>,
  ) {
    const vault = await open();
    if (trusted(event)) return vault;
    if (vault) vaults?.close(vault.id);
    return null;
  }

  ipc.handle('dialog:openFolder', event => {
    const window = deps.getWindow();
    return trusted(event) && window && !window.isDestroyed()
      ? confirmVault(event, () => vaults.choose(window))
      : null;
  });
  ipc.handle('vault:reopen', (event, directory, token) =>
    trusted(event) &&
    typeof directory === 'string' &&
    isAllowedDirectoryPath(directory) &&
    typeof token === 'string' &&
    /^[a-f0-9]{64}$/.test(token)
      ? confirmVault(event, () => vaults.reopen(directory, token))
      : null,
  );
  ipc.handle('vault:listTree', async (event, id, expanded) => {
    if (
      !trusted(event) ||
      !isSessionId(id) ||
      !Array.isArray(expanded) ||
      expanded.length > 1000 ||
      !expanded.every(item => typeof item === 'string' && item.length <= 32_767)
    )
      return null;
    const tree = await vaults.listTree(id, expanded);
    return trusted(event) ? tree : null;
  });
  ipc.handle('vault:openFile', async (event, id, relative) => {
    if (!trusted(event) || !isSessionId(id) || typeof relative !== 'string') return null;
    return confirmOpenedFile(deps, event, await vaults.openFile(id, relative));
  });
  ipc.handle('vault:close', (event, id) => {
    if (trusted(event) && isSessionId(id)) vaults.close(id);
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

function isPlainIpcObject(value: unknown): value is Record<string, unknown> {
  return (
    value !== null && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype
  );
}

function isUpdateConfigPatch(value: unknown): value is UpdaterConfigPatch {
  if (!isPlainIpcObject(value)) return false;
  return Object.entries(value).every(([key, field]) => {
    switch (key) {
      case 'branch':
        return field === null || isValidGitBranchName(field);
      case 'autoCheckOnLaunch':
        return typeof field === 'boolean';
      case 'checkIntervalHours':
        return isValidCheckIntervalHours(field);
      case 'mirrorBaseUrl':
        return field === null || isAllowedMirrorBaseUrl(field);
      case 'mirrorMode':
        return field === 'direct' || field === 'hybrid-assets-only' || field === 'full-mirror';
      case 'skippedCommitSha':
        return field === null || isValidCommitSha(field);
      default:
        return false;
    }
  });
}

function optionalUpdateOptions(args: unknown[], kind: 'check' | 'install'): boolean {
  if (args.length > 1) return false;
  const [value] = args;
  if (value === undefined) return true;
  if (!isPlainIpcObject(value)) return false;
  return Object.entries(value).every(([key, field]) => {
    if (key === 'localDbVersion')
      return typeof field === 'number' && Number.isSafeInteger(field) && field >= 1;
    if (kind === 'check' && key === 'branch') return isValidGitBranchName(field);
    const flags = kind === 'check' ? ['forceRefresh', 'background'] : ['rollback', 'skipBackup'];
    return flags.includes(key) && (field === undefined || typeof field === 'boolean');
  });
}

function registerUpdaterChannels(
  ipc: IpcRegistrar,
  { updater, isTrustedSender }: IpcHandlerDependencies,
): void {
  if (!updater) return;
  function register<K extends keyof IpcInvokeChannels>(
    channel: K,
    valid: (args: unknown[]) => args is InvokeArgs<K>,
    call: UpdaterCall<K>,
  ): void {
    ipc.handle(channel, (event, ...args) => {
      if (!isTrustedSender(event)) throw new Error('Untrusted updater request');
      if (!valid(args)) throw new Error('Invalid updater request arguments');
      return call(...args);
    });
  }
  const none = (args: unknown[]): args is [] => args.length === 0;
  register('app:getBuildInfo', none, updater.getBuildInfo);
  register('update:getConfig', none, updater.getConfig);
  register(
    'update:setConfig',
    (args): args is InvokeArgs<'update:setConfig'> =>
      args.length === 1 && isUpdateConfigPatch(args[0]),
    updater.setConfig,
  );
  register(
    'update:setAuthToken',
    (args): args is InvokeArgs<'update:setAuthToken'> =>
      args.length === 1 && (args[0] === null || isValidUpdateToken(args[0])),
    updater.setAuthToken,
  );
  register('update:listBranches', none, updater.listBranches);
  register(
    'update:check',
    (args): args is InvokeArgs<'update:check'> => optionalUpdateOptions(args, 'check'),
    updater.checkForUpdates,
  );
  register('update:download', none, updater.downloadUpdate);
  register('update:cancelDownload', none, updater.cancelDownload);
  register(
    'update:savePreUpdateBackup',
    (args): args is InvokeArgs<'update:savePreUpdateBackup'> =>
      args.length === 1 &&
      typeof args[0] === 'string' &&
      args[0].length > 0 &&
      Buffer.byteLength(args[0]) <= MAX_UPDATE_BACKUP_BYTES,
    updater.savePreUpdateBackup,
  );
  register(
    'update:installAndRestart',
    (args): args is InvokeArgs<'update:installAndRestart'> =>
      optionalUpdateOptions(args, 'install'),
    updater.installAndRestart,
  );
  register('update:revealStagedAsset', none, updater.revealStagedAsset);
  register('update:revealBackupFolder', none, updater.revealBackupFolder);
  register('update:consumePostUpdateNotice', none, updater.consumePostUpdateNotice);
  register('update:readPendingBackup', none, updater.readPendingBackup);
}

/** 集中校验 IPC 发送者和运行时参数；main.ts 只绑定 Electron 适配器。 */
export function createIpcHandlers<W extends IpcWindow>(
  deps: IpcHandlerDependencies<W>,
): IpcHandlers {
  return {
    register(ipc) {
      registerWindowChannels(ipc, deps);
      registerExternalUrlChannel(ipc, deps);
      registerLocalFileChannels(ipc, deps);
      registerOpenFileDialogChannel(ipc, deps);
      registerPdfExport(ipc, deps);
      registerBookSessionChannels(ipc, deps);
      registerVaultChannels(ipc, deps);
      registerUpdaterChannels(ipc, deps);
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
          return await confirmOpenedFile(
            deps,
            event,
            await deps.readSourcePayload(filePath, token),
          );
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
          return await confirmOpenedFile(deps, event, await deps.readDroppedPayload(filePath));
        } catch (error) {
          deps.logError?.('Failed to open dropped source:', error);
          return null;
        }
      });
    },
  };
}
