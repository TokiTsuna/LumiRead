import { app, BrowserWindow, ipcMain, dialog, shell, session } from 'electron';
import path from 'node:path';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { createSourceFileToken, verifySourceFileToken, loadSourceFileKey } from './sourceFiles';
import { fileURLToPath } from 'node:url';
import { decodeTextBuffer } from '../shared/textEncoding';
import { buildBinaryPayload, buildTextPayload } from './filePayload';
import { extractFilePathFromArgv } from './fileArguments';
import {
  applySessionSecurityPolicy,
  checkFileSizeLimit,
  createIpcHandlers,
  getErrorMessage,
  isAllowedExtension,
  isAllowedSourcePath,
  isAllowedExternalUrl,
  isAllowedNavigationUrl,
  type IpcSenderEvent,
} from './policy';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// IPC 纵深防御（第五轮审计 S-2）：仅接受来自主窗口 webContents 的消息。
// 当前为单窗口应用，但 shell:openExternal / dialog:openFile 一旦被未来新增
// 窗口（或被注入的 iframe webContents）调用，即可打开任意 URL 或文件对话框。
// 策略与六个通道的收拢见 electron/policy.ts（可导入、零 electron 依赖）。
function isMainWindowSender(event: IpcSenderEvent): boolean {
  return (
    mainWindow !== null && !mainWindow.isDestroyed() && event.sender === mainWindow.webContents
  );
}

// Suppress security warnings only in development
if (process.env.NODE_ENV === 'development' || Boolean(process.env.VITE_DEV_SERVER_URL)) {
  process.env['ELECTRON_DISABLE_SECURITY_WARNINGS'] = 'true';
}

let mainWindow: BrowserWindow | null = null;
const pendingFilesToOpen: string[] = [];

// Convert a file on disk into payload for renderer
let sourceFileKey: Buffer | undefined;
function getSourceFileKey(): Buffer {
  sourceFileKey ??= loadSourceFileKey(app.getPath('userData'));
  return sourceFileKey;
}

async function readFilePayload(filePath: string, expectedToken?: string) {
  if (!isAllowedSourcePath(filePath)) throw new Error('不允许读取此文件路径');
  filePath = await fs.promises.realpath(filePath);
  if (
    !isAllowedSourcePath(filePath) ||
    (expectedToken && !verifySourceFileToken(filePath, expectedToken, getSourceFileKey()))
  )
    throw new Error('本地文件凭证不匹配，请重新定位文件');
  const ext = path.extname(filePath).toLowerCase();
  const isBinary = ext === '.epub';

  // Check file size before reading to prevent OOM
  const stat = await fs.promises.stat(filePath);
  checkFileSizeLimit(stat.size, isBinary);
  const buffer = await fs.promises.readFile(filePath);

  const source = {
    sourceToken: createSourceFileToken(filePath, getSourceFileKey()),
    fileSize: buffer.byteLength,
  };
  if (isBinary) {
    return {
      ...buildBinaryPayload(filePath, buffer),
      ...source,
      contentFingerprint: createHash('sha256').update(buffer).digest('hex'),
    };
  }

  // Decode with the same strict-validation pipeline as the renderer
  // (shared/textEncoding): BOM → strict UTF-8 → jschardet (64KB sample) →
  // CJK fallbacks → non-fatal gb18030. Keeps the Electron open path (dialog,
  // argv, open-file) behaviorally identical to the web drag-and-drop path
  // and avoids feeding the full buffer to charset detection.
  const { text: content } = decodeTextBuffer(buffer);

  return { ...buildTextPayload(filePath, content), ...source };
}

// Ensure single application instance
const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
  app.quit();
} else {
  app.on('second-instance', async (_event, commandLine, workingDirectory) => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();

      const newFilePath = extractFilePathFromArgv(commandLine, workingDirectory);
      if (newFilePath) {
        try {
          const payload = await readFilePayload(newFilePath);
          mainWindow.webContents.send('app:openFile', payload);
        } catch (err: unknown) {
          console.error('Failed to open file from second-instance:', err);
          dialog.showErrorBox('打开文件失败', getErrorMessage(err));
        }
      }
    }
  });
}

// Handle macOS open-file event
app.on('open-file', async (event, filePath) => {
  event.preventDefault();
  if (!isAllowedExtension(filePath)) {
    return;
  }
  if (app.isReady() && mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
    try {
      const payload = await readFilePayload(filePath);
      mainWindow.webContents.send('app:openFile', payload);
    } catch (err: unknown) {
      console.error('Failed to open file via open-file event:', err);
      dialog.showErrorBox('打开文件失败', getErrorMessage(err));
    }
  } else {
    pendingFilesToOpen.push(filePath);
  }
});

function createWindow() {
  const iconPath = path.join(__dirname, '../build/icon.ico');

  mainWindow = new BrowserWindow({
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

  // Track window maximize / unmaximize state
  mainWindow.on('maximize', () => {
    mainWindow?.webContents.send('window:stateChange', true);
  });

  mainWindow.on('unmaximize', () => {
    mainWindow?.webContents.send('window:stateChange', false);
  });

  // Send pending files once window DOM is ready
  mainWindow.webContents.on('did-finish-load', async () => {
    while (pendingFilesToOpen.length > 0) {
      const fileToOpen = pendingFilesToOpen.shift();
      if (!fileToOpen) continue;
      try {
        const payload = await readFilePayload(fileToOpen);
        mainWindow?.webContents.send('app:openFile', payload);
      } catch (err: unknown) {
        console.error('Failed to open initial pending file:', err);
        dialog.showErrorBox('打开文件失败', getErrorMessage(err));
      }
    }
  });

  // Load URL in dev or dist file in production. A failed load (missing dist,
  // unreachable dev server) would otherwise be an unhandled rejection that can
  // crash the main process and leave the user with a blank frameless window.
  const loadPromise = process.env.VITE_DEV_SERVER_URL
    ? mainWindow.loadURL(process.env.VITE_DEV_SERVER_URL)
    : mainWindow.loadFile(path.join(__dirname, '../dist/index.html'));
  loadPromise.catch((err: unknown) => {
    console.error('Failed to load application window:', err);
    dialog.showErrorBox('启动失败', String(err));
    app.quit();
  });

  // Renderer crashes are worth a log line even though recovery is out of scope.
  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    console.error(
      `[LumiRead] Renderer process gone: ${details.reason} (exitCode=${details.exitCode})`,
    );
  });

  // Navigation security: strictly block in-app navigation away from application UI
  mainWindow.webContents.on('will-navigate', (event, navigationUrl) => {
    const isAllowed = isAllowedNavigationUrl(navigationUrl, {
      devServerUrl: process.env.VITE_DEV_SERVER_URL,
      appIndexPath: path.join(__dirname, '../dist/index.html'),
    });

    if (!isAllowed) {
      event.preventDefault();
      // Allowed external schemes open in the OS browser; everything else stays blocked.
      if (isAllowedExternalUrl(navigationUrl)) {
        shell.openExternal(new URL(navigationUrl).href).catch(() => {});
      }
    }
  });

  // Block new window creation; open external links in default browser
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isAllowedExternalUrl(url)) {
      shell.openExternal(new URL(url).href).catch(() => {});
    }
    return { action: 'deny' };
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

// Register IPC Handlers. The six channels and the security policy around them
// live in electron/policy.ts (zero electron/main side effects, behavior-tested);
// this is only the Electron adapter wiring.
const ipcHandlers = createIpcHandlers({
  isTrustedSender: isMainWindowSender,
  getWindow: () => mainWindow,
  readFilePayload,
  readSourcePayload: async (filePath, token) => {
    if (!verifySourceFileToken(filePath, token, getSourceFileKey())) return null;
    return readFilePayload(filePath, token);
  },
  showErrorBox: (title, content) => dialog.showErrorBox(title, content),
  showOpenDialog: (window, options) =>
    dialog.showOpenDialog(window as BrowserWindow, options as Electron.OpenDialogOptions),
  openExternal: url => shell.openExternal(url),
  logError: (message, error) => console.error(message, error),
});

ipcHandlers.register({
  on: (channel, listener) => {
    ipcMain.on(
      channel,
      listener as unknown as (event: Electron.IpcMainEvent, ...args: unknown[]) => void,
    );
  },
  handle: (channel, listener) => {
    ipcMain.handle(
      channel,
      listener as unknown as (event: Electron.IpcMainInvokeEvent, ...args: unknown[]) => unknown,
    );
  },
});

// App Lifecycle
app.whenReady().then(() => {
  applySessionSecurityPolicy(session.defaultSession, webContents =>
    isMainWindowSender({ sender: webContents }),
  );

  // Windows / Linux cold start: double-clicking an associated file passes the
  // path via process.argv. Queue it so did-finish-load sends it to the renderer
  // and the reader opens directly instead of landing on the bookshelf.
  const initialFile = extractFilePathFromArgv(process.argv);
  if (initialFile) {
    pendingFilesToOpen.push(initialFile);
  }

  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
