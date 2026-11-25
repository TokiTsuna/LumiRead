import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  safeStorage,
  session,
  shell,
  type WebContents,
  type WebFrameMain,
} from 'electron';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  LOCAL_BOOK_CACHE_LIMIT_BYTES,
  type ElectronFilePayload,
  type IpcPushEvents,
  type PersistentFilePayload,
  type SessionFilePayload,
} from '../shared/ipcContract';
import { createSourceFileToken, verifySourceFileToken, loadSourceFileKey } from './sourceFiles';
import { readFilePayload } from './filePayload';
import { extractFilePathFromArgv } from './fileArguments';
import { createPendingOpenFileQueue } from './openFileDispatcher';
import {
  applySessionSecurityPolicy,
  createIpcHandlers,
  getErrorMessage,
  isAllowedSourcePath,
  isAllowedExternalUrl,
  isAllowedNavigationUrl,
  isMainWindowSender,
} from './policy';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const devServerUrl = app.isPackaged ? undefined : process.env.VITE_DEV_SERVER_URL;
const navigationPolicy = { devServerUrl, appIndexPath: path.join(__dirname, '../dist/index.html') };
if (devServerUrl) process.env.ELECTRON_DISABLE_SECURITY_WARNINGS = 'true';

let mainWindow: BrowserWindow | null = null;
let canCreateWindow = false;
let readyFrame: WebFrameMain | null = null;
let sourceFileKey: Buffer | undefined;
let reportedKeyFailure = false;

function getSourceFileKey(): Buffer | undefined {
  if (sourceFileKey) return sourceFileKey;
  try {
    const canEncrypt =
      safeStorage.isEncryptionAvailable() &&
      (process.platform !== 'linux' || safeStorage.getSelectedStorageBackend() !== 'basic_text');
    // Windows 不支持用 0600 保护明文密钥。
    if (process.platform === 'win32' && !canEncrypt) throw new Error('系统加密存储暂不可用');
    const { key, wasReset } = loadSourceFileKey(app.getPath('userData'), {
      isEncryptionAvailable: () => canEncrypt,
      encryptString: value => safeStorage.encryptString(value),
      decryptString: value => safeStorage.decryptString(value),
    });
    if (wasReset) console.warn('本地来源凭证密钥已重置，旧凭证需重新定位文件');
    sourceFileKey = key;
    reportedKeyFailure = false;
  } catch (error) {
    if (!reportedKeyFailure) console.warn('本地来源凭证密钥暂不可用，仅打开当前会话', error);
    reportedKeyFailure = true;
  }
  return sourceFileKey;
}

/** 只有 OS 文件关联或原生对话框选中的文件可以签发新凭证。 */
async function readNativeFilePayload(filePath: string): Promise<ElectronFilePayload> {
  const payload = await readFilePayload(filePath);
  const key = getSourceFileKey();
  return key
    ? { ...payload, persistence: 'source', sourceToken: createSourceFileToken(payload.path, key) }
    : { ...payload, persistence: 'session' };
}

async function readSourcePayload(
  filePath: string,
  token: string,
): Promise<PersistentFilePayload | null> {
  const key = getSourceFileKey();
  if (!key || !verifySourceFileToken(filePath, token, key)) return null;
  const payload = await readFilePayload(filePath, {
    authorizePath: realPath => verifySourceFileToken(realPath, token, key),
  });
  return { ...payload, persistence: 'source', sourceToken: token };
}

async function readDroppedPayload(filePath: string): Promise<SessionFilePayload> {
  const payload = await readFilePayload(filePath, {
    minimumSize: LOCAL_BOOK_CACHE_LIMIT_BYTES + 1,
  });
  return { ...payload, persistence: 'session' };
}

function sendPush<K extends keyof IpcPushEvents>(
  target: Pick<WebContents, 'send'>,
  channel: K,
  ...args: IpcPushEvents[K]
): void {
  target.send(channel, ...args);
}

const openFiles = createPendingOpenFileQueue({
  readFilePayload: readNativeFilePayload,
  onError: error => {
    console.error('打开系统传入的文件失败:', error);
    dialog.showErrorBox('打开文件失败', getErrorMessage(error));
  },
});

function isMainWindowContents(contents: unknown): boolean {
  return (
    mainWindow !== null &&
    !mainWindow.isDestroyed() &&
    contents === mainWindow.webContents &&
    !mainWindow.webContents.isDestroyed()
  );
}

function markRendererReady(window: BrowserWindow): void {
  const contents = window.webContents;
  const frame = contents.mainFrame;
  if (readyFrame === frame) return;
  readyFrame = frame;
  void openFiles.setRendererReady({
    isAvailable: () =>
      isMainWindowSender({ sender: contents, senderFrame: frame }, mainWindow) &&
      !frame.isDestroyed() &&
      !frame.detached,
    send: payload => sendPush(frame, 'app:openFile', payload),
  });
}

function clearRendererReady(window: BrowserWindow): void {
  if (mainWindow !== window) return;
  readyFrame = null;
  openFiles.clearRendererReady();
}

function restoreOrCreateWindow(): void {
  if (!canCreateWindow) return;
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow();
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.focus();
}

function enqueueOrDispatchOpenFile(filePath: string): void {
  if (!isAllowedSourcePath(filePath)) return;
  void openFiles.enqueueOrDispatchOpenFile(filePath);
  restoreOrCreateWindow();
}

function openExternalFromNavigation(url: string): void {
  if (isAllowedExternalUrl(url)) {
    void shell
      .openExternal(new URL(url).href)
      .catch(error => console.error('打开外部链接失败:', error));
  }
}

function registerNavigationPolicy(): void {
  app.on('web-contents-created', (_event, contents) => {
    contents.on('will-attach-webview', event => event.preventDefault());
    contents.on('will-redirect', event => {
      if (isAllowedNavigationUrl(event.url, navigationPolicy)) return;
      event.preventDefault();
    });
    contents.on('will-navigate', event => {
      if (isAllowedNavigationUrl(event.url, navigationPolicy)) return;
      event.preventDefault();
      if (isMainWindowContents(contents)) openExternalFromNavigation(event.url);
    });
    contents.setWindowOpenHandler(({ url }) => {
      if (isMainWindowContents(contents)) openExternalFromNavigation(url);
      return { action: 'deny' };
    });
  });
}

function registerWindowEvents(window: BrowserWindow): void {
  const contents = window.webContents;
  const reportWindowState = (isMaximized: boolean) => {
    if (isMainWindowContents(contents)) sendPush(contents, 'window:stateChange', isMaximized);
  };
  window.on('maximize', () => reportWindowState(true));
  window.on('unmaximize', () => reportWindowState(false));
  contents.on('did-navigate', () => {
    // 主帧提交新文档才撤销握手，避免被阻止的导航使旧页面永久失去就绪状态。
    clearRendererReady(window);
  });
  contents.on('render-process-gone', (_event, details) => {
    clearRendererReady(window);
    console.error(`[LumiRead] 渲染进程已退出：${details.reason} (exitCode=${details.exitCode})`);
  });
  window.on('closed', () => {
    clearRendererReady(window);
    if (mainWindow === window) mainWindow = null;
  });
}

function showStartupFailure(error: unknown): void {
  console.error('启动失败:', error);
  dialog.showErrorBox('启动失败', getErrorMessage(error));
  app.quit();
}

function createWindow(): void {
  const iconPath = path.join(__dirname, '../build/icon.ico');
  const window = new BrowserWindow({
    width: 1260,
    height: 860,
    minWidth: 840,
    minHeight: 580,
    frame: false,
    titleBarStyle: 'hidden',
    backgroundColor: '#09090b',
    ...(fs.existsSync(iconPath) ? { icon: iconPath } : {}),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
    },
  });
  mainWindow = window;
  registerWindowEvents(window);
  const load = devServerUrl
    ? window.loadURL(devServerUrl)
    : window.loadFile(navigationPolicy.appIndexPath);
  void load.catch(error => {
    if (!window.isDestroyed()) showStartupFailure(error);
  });
}

function configureProductionMenu(): void {
  if (devServerUrl) return;
  const menu =
    process.platform === 'darwin'
      ? Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }, { role: 'windowMenu' }])
      : null;
  Menu.setApplicationMenu(menu);
}

function startPrimaryInstance(): void {
  registerNavigationPolicy();
  createIpcHandlers({
    isTrustedSender: event => isMainWindowSender(event, mainWindow),
    getWindow: () => mainWindow,
    readNativeFilePayload,
    readDroppedPayload,
    readSourcePayload,
    rendererReady: markRendererReady,
    showErrorBox: (title, content) => dialog.showErrorBox(title, content),
    showOpenDialog: (window, options) => dialog.showOpenDialog(window, options),
    openExternal: url => shell.openExternal(url),
    logError: (message, error) => console.error(message, error),
  }).register(ipcMain);

  app.on('second-instance', (_event, commandLine, workingDirectory) => {
    const filePath = extractFilePathFromArgv(commandLine, workingDirectory);
    if (!filePath) {
      restoreOrCreateWindow();
      return;
    }
    if (!isAllowedSourcePath(filePath)) {
      restoreOrCreateWindow();
      dialog.showErrorBox('打开文件失败', '不允许读取此文件路径');
      return;
    }
    enqueueOrDispatchOpenFile(filePath);
  });
  app.on('open-file', (event, filePath) => {
    event.preventDefault();
    enqueueOrDispatchOpenFile(filePath);
  });
  app.on('activate', restoreOrCreateWindow);
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });

  const initialFile = extractFilePathFromArgv(process.argv);
  if (initialFile) enqueueOrDispatchOpenFile(initialFile);

  void app
    .whenReady()
    .then(() => {
      applySessionSecurityPolicy(session.defaultSession, isMainWindowContents);
      configureProductionMenu();
      canCreateWindow = true;
      restoreOrCreateWindow();
    })
    .catch(showStartupFailure);
}

if (app.requestSingleInstanceLock()) startPrimaryInstance();
else app.quit();
