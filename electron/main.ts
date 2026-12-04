import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain,
  Menu,
  nativeImage,
  protocol,
  safeStorage,
  screen,
  session,
  shell,
  type WebContents,
  type WebFrameMain,
} from 'electron';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  BOOK_ASSET_SCHEME,
  PLUGIN_IPC_CHANNELS,
  type ElectronFilePayload,
  type FileContentPayload,
  type IpcPushEvents,
  type PersistentFilePayload,
  type SessionFilePayload,
} from '../shared/ipcContract';
import {
  createSourceFileToken,
  verifySourceFileToken,
  loadSourceFileKey,
  createVaultToken,
  verifyVaultToken,
} from './sourceFiles';
import { extractFilePathFromArgv } from './fileArguments';
import { createPendingOpenFileQueue } from './openFileDispatcher';
import { createBookSessions } from './bookSessions';
import { createVaultSessions } from './vaultSessions';
import { createDesktopLogger } from './logger';
import { getInjectedBuildMetadata, resolveBuildInfo } from './buildInfo';
import { getPortableLauncher, getPortableRoot, resolvePortableUserDataDir } from './portableMode';
import type { createUpdateRuntime } from './updateRuntime';
import type { createPluginRuntime } from './network/runtime';
import {
  loadWindowState,
  saveWindowState,
  WINDOW_MIN_WIDTH,
  WINDOW_MIN_HEIGHT,
} from './windowState';
import {
  applySessionSecurityPolicy,
  createIpcHandlers,
  desktopContentSecurityPolicy,
  getErrorMessage,
  isAllowedDesktopRequest,
  isAllowedSourcePath,
  isAllowedExternalUrl,
  isAllowedNavigationUrl,
  isMainWindowSender,
  isReadyPluginSender,
  type UpdaterAdapter,
} from './policy';

app.commandLine.appendSwitch('disable-background-networking');
app.commandLine.appendSwitch('disable-component-update');
app.on('session-created', created => {
  // Electron can initialize Hunspell independently of BrowserWindow's spellcheck setting.
  created.setSpellCheckerDictionaryDownloadURL?.('file:///lumiread-disabled-dictionaries/');
  created.setSpellCheckerEnabled?.(false);
  created.setSpellCheckerLanguages?.([]);
});

protocol.registerSchemesAsPrivileged([
  {
    scheme: BOOK_ASSET_SCHEME,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
      corsEnabled: true,
    },
  },
]);

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const devServerUrl = app.isPackaged ? undefined : process.env.VITE_DEV_SERVER_URL;
const navigationPolicy = { devServerUrl, appIndexPath: path.join(__dirname, '../dist/index.html') };

function probeWritableDirectory(directory: string): boolean {
  const probe = path.join(directory, `.write-test-${randomUUID()}`);
  try {
    const fd = fs.openSync(probe, 'wx', 0o600);
    try {
      fs.writeSync(fd, 'LumiRead');
    } finally {
      fs.closeSync(fd);
      fs.unlinkSync(probe);
    }
    return true;
  } catch {
    return false;
  }
}

const executablePath = app.getPath('exe');
const portableLaunch = { env: process.env, execDir: path.dirname(executablePath) };
const portableRoot = getPortableRoot(portableLaunch);
const portableDir = resolvePortableUserDataDir({
  ...portableLaunch,
  probeWritable(dataDir) {
    fs.mkdirSync(dataDir, { recursive: true });
    return probeWritableDirectory(dataDir);
  },
});
const isPortableLaunch = portableDir !== null || portableRoot !== null;
if (portableDir) {
  app.setPath('userData', portableDir);
  app.setPath('sessionData', portableDir);
}

let mainWindow: BrowserWindow | null = null;
let canCreateWindow = false;
let readyFrame: WebFrameMain | null = null;
let rendererGeneration = 0;
let sourceFileKey: Buffer | undefined;
let reportedKeyFailure = false;
let logDesktop: ReturnType<typeof createDesktopLogger> = console.error;
let setBackground: ((color: string) => void) | undefined;
let updateRendererGone: (() => void) | undefined;

const bookSessions = createBookSessions({
  devOrigin: devServerUrl ? new URL(devServerUrl).origin : undefined,
  onError: error => logDesktop('本地会话错误', error),
  onChanged(id) {
    if (readyFrame && !readyFrame.isDestroyed()) sendPush(readyFrame, 'source:changed', id);
  },
  onBudgetExceeded(id, error) {
    if (readyFrame && !readyFrame.isDestroyed()) {
      sendPush(readyFrame, 'book:epubBudgetExceeded', id, {
        scope: error.scope,
        entryLabel: error.entryLabel,
        bytes: error.bytes,
        limitBytes: error.limitBytes,
        trigger: error.trigger,
      });
    }
  },
});

const vaultSessions = createVaultSessions({
  books: bookSessions,
  onError: error => logDesktop('Vault 目录监听错误', error),
  onChanged(id) {
    if (readyFrame && !readyFrame.isDestroyed()) sendPush(readyFrame, 'vault:changed', id);
  },
});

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

function signNativePayload(payload: FileContentPayload): ElectronFilePayload {
  const key = getSourceFileKey();
  return key
    ? { ...payload, persistence: 'source', sourceToken: createSourceFileToken(payload.path, key) }
    : { ...payload, persistence: 'session' };
}

/** 系统传入、原生对话框和已授权的相对 Markdown 跳转可签发路径凭证。 */
async function readNativeFilePayload(filePath: string): Promise<ElectronFilePayload> {
  return signNativePayload(await bookSessions.open(filePath, { cacheSmallEpub: true }));
}

async function readSourcePayload(
  filePath: string,
  token: string,
): Promise<PersistentFilePayload | null> {
  const key = getSourceFileKey();
  if (!key || !verifySourceFileToken(filePath, token, key)) return null;
  const payload = await bookSessions.open(filePath, {
    authorizePath: realPath => verifySourceFileToken(realPath, token, key),
  });
  return { ...payload, persistence: 'source', sourceToken: token };
}

async function readDroppedPayload(filePath: string): Promise<SessionFilePayload> {
  const payload = await bookSessions.open(filePath, { cacheSmallEpub: true });
  return { ...payload, persistence: 'session' };
}

function sendPush<K extends keyof IpcPushEvents>(
  target: Pick<WebContents, 'send'>,
  channel: K,
  ...args: IpcPushEvents[K]
): void {
  target.send(channel, ...args);
}

function recordRecentDocument(filePath: string): void {
  if (isPortableLaunch || (process.platform !== 'win32' && process.platform !== 'darwin')) return;
  try {
    app.addRecentDocument(filePath);
  } catch (error) {
    logDesktop('无法添加系统最近文件', error);
  }
}

const openFiles = createPendingOpenFileQueue({
  readFilePayload: readNativeFilePayload,
  releasePayload: async payload => {
    if (payload.sessionId) await bookSessions.release(payload.sessionId);
  },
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

function markRendererReady(window: BrowserWindow): boolean {
  const contents = window.webContents;
  const frame = contents.mainFrame;
  if (readyFrame === frame) return false;
  readyFrame = frame;
  void openFiles.setRendererReady({
    isAvailable: () =>
      isMainWindowSender({ sender: contents, senderFrame: frame }, mainWindow) &&
      !frame.isDestroyed() &&
      !frame.detached,
    send: payload => {
      sendPush(frame, 'app:openFile', payload);
      recordRecentDocument(payload.path);
    },
  });
  return true;
}

function clearRendererReady(window: BrowserWindow): void {
  if (mainWindow !== window) return;
  readyFrame = null;
  updateRendererGone?.();
  abortPluginRequests?.();
  rendererGeneration++;
  openFiles.clearRendererReady();
  vaultSessions.clear();
  void bookSessions.clear().catch(error => logDesktop('关闭本地会话失败', error));
}

let abortPluginRequests: (() => void) | undefined;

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
    logDesktop('渲染进程已退出', details);
    if (window.isDestroyed() || details.reason === 'clean-exit') return;
    void dialog
      .showMessageBox(window, {
        type: 'error',
        title: 'LumiRead 阅读窗口已退出',
        message: '阅读窗口意外退出，是否重新加载？',
        buttons: ['重新加载', '关闭窗口'],
        defaultId: 0,
        cancelId: 1,
      })
      .then(({ response }) => {
        if (window.isDestroyed()) return;
        if (response === 0) contents.reload();
        else window.close();
      })
      .catch(error => logDesktop('无法显示恢复对话框', error));
  });
  window.on('unresponsive', () => logDesktop('阅读窗口无响应'));
  contents.on('did-fail-load', (_event, errorCode, errorDescription, url, isMainFrame) => {
    if (errorCode !== -3)
      logDesktop('页面资源加载失败', { errorCode, errorDescription, url, isMainFrame });
  });
  window.on('closed', () => {
    clearRendererReady(window);
    if (mainWindow === window) {
      mainWindow = null;
      setBackground = undefined;
    }
  });
}

function showStartupFailure(error: unknown): void {
  logDesktop('启动失败', error);
  dialog.showErrorBox('启动失败', getErrorMessage(error));
  app.quit();
}

function createWindow(): void {
  const displays = screen.getAllDisplays().map(display => display.workArea);
  const stateFile = path.join(app.getPath('userData'), 'window-state.json');
  const restored = loadWindowState(stateFile, screen.getPrimaryDisplay().workArea, displays);
  const iconPath = path.join(
    app.getAppPath(),
    'build',
    process.platform === 'win32' ? 'icon.ico' : 'icon.png',
  );
  const isMac = process.platform === 'darwin';
  const window = new BrowserWindow({
    ...restored.bounds,
    minWidth: Math.min(WINDOW_MIN_WIDTH, restored.bounds.width),
    minHeight: Math.min(WINDOW_MIN_HEIGHT, restored.bounds.height),
    show: false,
    frame: isMac,
    titleBarStyle: 'hidden',
    ...(isMac ? { trafficLightPosition: { x: 14, y: 16 } } : {}),
    backgroundColor: restored.backgroundColor,
    ...(fs.existsSync(iconPath) ? { icon: iconPath } : {}),
    webPreferences: {
      spellcheck: false,
      preload: path.join(__dirname, 'preload.cjs'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
    },
  });
  mainWindow = window;
  let readyToShow = false;
  let themeReady = false;
  let shown = false;
  let fallback: ReturnType<typeof setTimeout> | undefined;
  const show = () => {
    if (!readyToShow || !themeReady || shown || window.isDestroyed()) return;
    shown = true;
    clearTimeout(fallback);
    if (restored.maximized) window.maximize();
    window.show();
  };
  const markThemeReady = () => {
    themeReady = true;
    show();
  };
  persistWindow(window, stateFile, restored.backgroundColor, markThemeReady);
  registerWindowEvents(window);
  window.once('ready-to-show', () => {
    readyToShow = true;
    if (!themeReady) fallback = setTimeout(markThemeReady, 2_000);
    show();
  });
  window.once('closed', () => clearTimeout(fallback));
  const load = devServerUrl
    ? window.loadURL(devServerUrl)
    : window.loadFile(navigationPolicy.appIndexPath);
  void load.catch(error => {
    if (!window.isDestroyed()) showStartupFailure(error);
  });
}

function persistWindow(
  window: BrowserWindow,
  file: string,
  initialColor: string,
  onThemeReady: () => void,
): void {
  let backgroundColor = initialColor;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const save = () => {
    clearTimeout(timer);
    try {
      saveWindowState(file, {
        bounds: window.getNormalBounds(),
        maximized: window.isMaximized(),
        backgroundColor,
      });
    } catch (error) {
      logDesktop('无法保存窗口状态', error);
    }
  };
  const schedule = () => {
    clearTimeout(timer);
    timer = setTimeout(save, 300);
  };
  setBackground = color => {
    if (color !== backgroundColor) {
      backgroundColor = color;
      window.setBackgroundColor(color);
      schedule();
    }
    onThemeReady();
  };
  window.on('move', schedule);
  window.on('resize', schedule);
  window.on('maximize', schedule);
  window.on('unmaximize', schedule);
  window.on('close', save);
  window.on('closed', () => clearTimeout(timer));
}

function configureProductionMenu(): void {
  if (devServerUrl) return;
  const menu =
    process.platform === 'darwin'
      ? Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }, { role: 'windowMenu' }])
      : null;
  Menu.setApplicationMenu(menu);
}

async function writePdfAtomically(filePath: string, data: Buffer): Promise<void> {
  const temporary = path.join(path.dirname(filePath), `.lumiread-${randomUUID()}.tmp`);
  const file = await fs.promises.open(temporary, 'wx', 0o600);
  try {
    try {
      await file.writeFile(data);
    } finally {
      await file.close();
    }
    await fs.promises.rename(temporary, filePath);
  } catch (error) {
    await fs.promises.rm(temporary, { force: true }).catch(cleanupError => {
      logDesktop('无法清理 PDF 临时文件', cleanupError);
    });
    throw error;
  }
}

function startPrimaryInstance(): void {
  app.setAppLogsPath(portableDir ? path.join(portableDir, 'logs') : undefined);
  logDesktop = createDesktopLogger(app.getPath('logs'));
  process.on('uncaughtExceptionMonitor', error => logDesktop('主进程未捕获异常', error));
  process.on('unhandledRejection', error => logDesktop('主进程未处理的 Promise 错误', error));
  app.on('child-process-gone', (_event, details) => logDesktop('Electron 子进程已退出', details));
  registerNavigationPolicy();
  const portableLauncher =
    process.platform === 'win32' ? getPortableLauncher(process.env, portableRoot) : null;
  let buildInfo: ReturnType<typeof resolveBuildInfo> | undefined;
  const getBuildInfo = () =>
    (buildInfo ??= resolveBuildInfo(getInjectedBuildMetadata(), {
      isPackaged: app.isPackaged,
      platform: process.platform,
      arch: process.arch,
      electronVersion: process.versions.electron,
      executablePath,
      portableRoot,
      portableLauncher,
      fileExists: fs.existsSync,
      isDirectoryWritable: probeWritableDirectory,
    }));
  const userData = app.getPath('userData');
  let loadingPlugins: ReturnType<typeof createPluginRuntime> | undefined;
  function loadPlugins(): ReturnType<typeof createPluginRuntime> {
    return (loadingPlugins ??= import('./network/runtime')
      .then(async ({ createPluginRuntime }) => {
        const plugins = await createPluginRuntime({
          userData,
          version: app.getVersion(),
          getSourceKey: getSourceFileKey,
          publish(state) {
            if (readyFrame && !readyFrame.isDestroyed() && !readyFrame.detached) {
              sendPush(readyFrame, 'plugins:state', state);
            }
          },
        });
        abortPluginRequests = plugins.abortAll;
        return plugins;
      })
      .catch((error: unknown) => {
        loadingPlugins = undefined;
        throw error;
      }));
  }
  for (const channel of PLUGIN_IPC_CHANNELS) {
    ipcMain.handle(channel, async (event, ...args: unknown[]) => {
      const window = mainWindow;
      const frame = event.senderFrame;
      const generation = rendererGeneration;
      const current = () =>
        generation === rendererGeneration &&
        frame !== null &&
        !frame.isDestroyed() &&
        !frame.detached &&
        isReadyPluginSender({ sender: event.sender, senderFrame: frame }, mainWindow, readyFrame) &&
        isAllowedNavigationUrl(frame.url, navigationPolicy);
      if (!window || !current()) return { ok: false, code: 'denied' };
      try {
        return await (
          await loadPlugins()
        ).handle(channel, args, window, current, (id, text) => {
          if (frame && current()) sendPush(frame, 'plugins:text', id, text);
        });
      } catch {
        logDesktop('插件策略初始化失败');
        return { ok: false, code: 'storage-error' };
      }
    });
  }
  type UpdateRuntime = ReturnType<typeof createUpdateRuntime>;
  let runtime: UpdateRuntime | undefined;
  let loadingUpdater: Promise<UpdateRuntime> | undefined;
  function loadUpdater(): Promise<UpdateRuntime> {
    loadingUpdater ??= import('./updateRuntime').then(({ createUpdateRuntime }) => {
      runtime = createUpdateRuntime({
        userData,
        executablePath,
        portableLauncher,
        getBuildInfo,
        onError: (message, error) => logDesktop(message, error),
        onState(state) {
          if (readyFrame && !readyFrame.isDestroyed())
            sendPush(readyFrame, 'update:stateChange', state);
        },
        onProgress(progress) {
          if (readyFrame && !readyFrame.isDestroyed())
            sendPush(readyFrame, 'update:downloadProgress', progress);
        },
      });
      updateRendererGone = runtime.rendererGone;
      return runtime;
    });
    return loadingUpdater;
  }
  const delegateUpdate =
    <Args extends unknown[], Result>(
      select: (engine: UpdateRuntime['engine']) => (...args: Args) => Result,
    ) =>
    async (...args: Args): Promise<Awaited<Result>> =>
      await select((await loadUpdater()).engine)(...args);
  const updater: UpdaterAdapter = {
    getBuildInfo,
    getConfig: delegateUpdate(engine => engine.getConfig),
    setConfig: delegateUpdate(engine => engine.setConfig),
    setAuthToken: delegateUpdate(engine => engine.setAuthToken),
    listBranches: delegateUpdate(engine => engine.listBranches),
    checkForUpdates: delegateUpdate(engine => engine.checkForUpdates),
    downloadUpdate: delegateUpdate(engine => engine.downloadUpdate),
    cancelDownload: delegateUpdate(engine => engine.cancelDownload),
    savePreUpdateBackup: delegateUpdate(engine => engine.savePreUpdateBackup),
    installAndRestart: delegateUpdate(engine => engine.installAndRestart),
    revealStagedAsset: delegateUpdate(engine => engine.revealStagedAsset),
    revealBackupFolder: delegateUpdate(engine => engine.revealBackupFolder),
    consumePostUpdateNotice: delegateUpdate(engine => engine.consumePostUpdateNotice),
    readPendingBackup: delegateUpdate(engine => engine.readPendingBackup),
  };
  createIpcHandlers({
    isTrustedSender: event => isMainWindowSender(event, mainWindow),
    getWindow: () => mainWindow,
    readNativeFilePayload,
    readDroppedPayload,
    readSourcePayload,
    updater,
    rendererReady(window) {
      if (!markRendererReady(window)) return;
      const frame = readyFrame;
      if (loadingPlugins || fs.existsSync(path.join(userData, 'plugins-policy.json'))) {
        void loadPlugins()
          .then(plugins => {
            if (frame && frame === readyFrame && !frame.isDestroyed() && !frame.detached) {
              sendPush(frame, 'plugins:state', plugins.getState());
            }
          })
          .catch(() => logDesktop('插件策略初始化失败'));
      }
      if (loadingUpdater || fs.existsSync(path.join(userData, 'updater-config.json'))) {
        void loadUpdater()
          .then(updates =>
            updates.rendererReady(
              () =>
                frame !== null && frame === readyFrame && !frame.isDestroyed() && !frame.detached,
            ),
          )
          .catch(error => logDesktop('无法启动更新引擎', error));
      }
    },
    showErrorBox: (title, content) => dialog.showErrorBox(title, content),
    showOpenDialog: (window, options) => dialog.showOpenDialog(window, options),
    pdfExport: {
      showSaveDialog: (window, options) => dialog.showSaveDialog(window, options),
      printToPDF: window =>
        window.webContents.printToPDF({
          pageSize: 'A4',
          printBackground: true,
          generateTaggedPDF: true,
          generateDocumentOutline: true,
        }),
      writeAtomically: writePdfAtomically,
    },
    openExternal: url => shell.openExternal(url),
    localFiles: {
      getSourceFileKey,
      getSessionPath: bookSessions.getSessionPath,
      realpath: filePath => fs.promises.realpath(filePath),
      isRegularFile: async filePath => (await fs.promises.lstat(filePath)).isFile(),
      revealFile: filePath => shell.showItemInFolder(filePath),
      openInExternalEditor: filePath => shell.openPath(filePath),
    },
    recordRecentDocument,
    logError: (message, error) => logDesktop(message, error),
    setWindowBackground: color => setBackground?.(color),
    writeClipboardPng: png => {
      const image = nativeImage.createFromBuffer(Buffer.from(png));
      if (image.isEmpty()) return false;
      clipboard.writeImage(image);
      return true;
    },
    localBooks: {
      ...bookSessions,
      async openRelativeMarkdown(id, relPath) {
        const payload = await bookSessions.openRelativeMarkdown(id, relPath);
        if (!payload) return null;
        return payload.vaultRelativePath
          ? { ...payload, persistence: 'session' }
          : signNativePayload(payload);
      },
      async reload(id) {
        const payload = await bookSessions.reload(id);
        return payload ? { ...payload, persistence: 'session' } : null;
      },
    },
    localVaults: {
      ...vaultSessions,
      async choose(window) {
        const generation = rendererGeneration;
        const { canceled, filePaths } = await dialog.showOpenDialog(window, {
          title: '打开文件夹或 Obsidian Vault',
          properties: ['openDirectory'],
        });
        if (canceled || !filePaths[0] || generation !== rendererGeneration) return null;
        const vault = await vaultSessions.open(filePaths[0]);
        const key = getSourceFileKey();
        return key ? { ...vault, token: createVaultToken(vault.realPath, key) } : vault;
      },
      async reopen(directory, token) {
        const key = getSourceFileKey();
        if (!key || !verifyVaultToken(directory, token, key)) return null;
        try {
          return {
            ...(await vaultSessions.open(directory, realPath =>
              verifyVaultToken(realPath, token, key),
            )),
            token,
          };
        } catch (error) {
          logDesktop('无法重新打开 Vault', error);
          return null;
        }
      },
    },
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
    .then(async () => {
      const desktop = session.defaultSession;
      applySessionSecurityPolicy(desktop, isMainWindowContents);
      desktop.webRequest.onBeforeRequest((details, done) =>
        done({ cancel: !isAllowedDesktopRequest(details.url, devServerUrl) }),
      );
      desktop.protocol.handle(BOOK_ASSET_SCHEME, request =>
        bookSessions.handleAsset(
          request.url,
          request.headers.get('Origin') ?? undefined,
          request.method,
        ),
      );
      desktop.webRequest.onHeadersReceived((details, done) => {
        if (
          (details.resourceType !== 'mainFrame' && details.resourceType !== 'subFrame') ||
          !isAllowedNavigationUrl(details.url, navigationPolicy)
        ) {
          done({});
          return;
        }
        const headers = { ...details.responseHeaders };
        const existing = Object.keys(headers).find(
          key => key.toLowerCase() === 'content-security-policy',
        );
        if (existing) delete headers[existing];
        done({
          responseHeaders: {
            ...headers,
            'Content-Security-Policy': [desktopContentSecurityPolicy(devServerUrl)],
          },
        });
      });
      if (fs.existsSync(path.join(userData, 'updates', 'pending-update.json'))) {
        await loadUpdater()
          .then(updates => updates.start())
          .catch(error => logDesktop('无法启动更新健康检查', error));
      }
      configureProductionMenu();
      canCreateWindow = true;
      restoreOrCreateWindow();
    })
    .catch(showStartupFailure);
}

if (app.requestSingleInstanceLock()) startPrimaryInstance();
else app.quit();
