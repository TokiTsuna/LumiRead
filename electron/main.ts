import { app, BrowserWindow, ipcMain, dialog, shell, session } from 'electron';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import iconv from 'iconv-lite';
import jschardet from 'jschardet';
import { buildBinaryPayload, buildTextPayload } from './filePayload';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const ALLOWED_EXTENSIONS: readonly string[] = ['.md', '.markdown', '.epub', '.txt'];

function getErrorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
const MAX_EPUB_SIZE_BYTES = 500 * 1024 * 1024; // 500 MB
const MAX_TEXT_SIZE_BYTES = 50 * 1024 * 1024; // 50 MB

// Suppress security warnings only in development
if (process.env.NODE_ENV === 'development' || Boolean(process.env.VITE_DEV_SERVER_URL)) {
  process.env['ELECTRON_DISABLE_SECURITY_WARNINGS'] = 'true';
}

let mainWindow: BrowserWindow | null = null;
const pendingFilesToOpen: string[] = [];

// Parse file argument from command line argv
function extractFilePathFromArgv(argv: string[]): string | null {
  for (let i = 1; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith('--') && !arg.startsWith('-') && fs.existsSync(arg)) {
      try {
        if (fs.statSync(arg).isFile()) {
          const ext = path.extname(arg).toLowerCase();
          if (ALLOWED_EXTENSIONS.includes(ext)) {
            return arg;
          }
        }
      } catch {
        // Ignore stat errors
      }
    }
  }
  return null;
}

// Convert a file on disk into payload for renderer
async function readFilePayload(filePath: string) {
  const ext = path.extname(filePath).toLowerCase();
  const isBinary = ext === '.epub';

  // Check file size before reading to prevent OOM
  const stat = await fs.promises.stat(filePath);
  if (isBinary) {
    if (stat.size > MAX_EPUB_SIZE_BYTES) {
      const sizeMb = (stat.size / (1024 * 1024)).toFixed(1);
      throw new Error(`文件过大（${sizeMb} MB），超过 EPUB 支持的 500MB 上限`);
    }
    const buffer = await fs.promises.readFile(filePath);
    return buildBinaryPayload(filePath, buffer);
  } else {
    if (stat.size > MAX_TEXT_SIZE_BYTES) {
      const sizeMb = (stat.size / (1024 * 1024)).toFixed(1);
      throw new Error(`文件过大（${sizeMb} MB），超过文本文件支持的 50MB 上限`);
    }

    const buffer = await fs.promises.readFile(filePath);
    let content: string;

    // Detect BOM
    if (buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) {
      content = buffer.subarray(3).toString('utf-8');
    } else if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) {
      content = iconv.decode(buffer.subarray(2), 'utf16le');
    } else if (buffer.length >= 2 && buffer[0] === 0xfe && buffer[1] === 0xff) {
      content = iconv.decode(buffer.subarray(2), 'utf16be');
    } else {
      // No BOM: detect encoding using jschardet
      const detected = jschardet.detect(buffer);
      if (
        detected &&
        detected.confidence > 0.8 &&
        detected.encoding &&
        iconv.encodingExists(detected.encoding)
      ) {
        content = iconv.decode(buffer, detected.encoding);
      } else {
        content = buffer.toString('utf-8');
      }
    }

    return buildTextPayload(filePath, content);
  }
}

// Ensure single application instance
const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
  app.quit();
} else {
  app.on('second-instance', async (_, commandLine) => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();

      const newFilePath = extractFilePathFromArgv(commandLine);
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
  const ext = path.extname(filePath).toLowerCase();
  if (!ALLOWED_EXTENSIONS.includes(ext)) {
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

  // Load URL in dev or dist file in production
  if (process.env.VITE_DEV_SERVER_URL) {
    mainWindow.loadURL(process.env.VITE_DEV_SERVER_URL);
  } else {
    mainWindow.loadFile(path.join(__dirname, '../dist/index.html'));
  }

  // Navigation security: strictly block in-app navigation away from application UI
  mainWindow.webContents.on('will-navigate', (event, navigationUrl) => {
    let isAllowed = false;
    try {
      const parsedUrl = new URL(navigationUrl);
      if (process.env.VITE_DEV_SERVER_URL) {
        const devServerUrl = new URL(process.env.VITE_DEV_SERVER_URL);
        isAllowed = parsedUrl.origin === devServerUrl.origin;
      } else {
        if (parsedUrl.protocol === 'file:') {
          const targetPath = path.normalize(fileURLToPath(parsedUrl.href));
          const indexPath = path.normalize(path.join(__dirname, '../dist/index.html'));
          isAllowed = targetPath === indexPath;
        }
      }
    } catch {
      isAllowed = false;
    }

    if (!isAllowed) {
      event.preventDefault();
      try {
        const parsed = new URL(navigationUrl);
        if (
          parsed.protocol === 'http:' ||
          parsed.protocol === 'https:' ||
          parsed.protocol === 'mailto:' ||
          parsed.protocol === 'tel:'
        ) {
          shell.openExternal(parsed.href).catch(() => {});
        }
      } catch {
        // Ignore invalid URLs
      }
    }
  });

  // Block new window creation; open external links in default browser
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    try {
      const parsed = new URL(url);
      if (
        parsed.protocol === 'http:' ||
        parsed.protocol === 'https:' ||
        parsed.protocol === 'mailto:' ||
        parsed.protocol === 'tel:'
      ) {
        shell.openExternal(parsed.href).catch(() => {});
      }
    } catch {}
    return { action: 'deny' };
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

// Register IPC Handlers
ipcMain.on('window:minimize', event => {
  const targetWin = BrowserWindow.fromWebContents(event.sender) || mainWindow;
  if (targetWin && !targetWin.isDestroyed()) {
    targetWin.minimize();
  }
});

ipcMain.on('window:maximize', event => {
  const targetWin = BrowserWindow.fromWebContents(event.sender) || mainWindow;
  if (targetWin && !targetWin.isDestroyed()) {
    if (targetWin.isMaximized()) {
      targetWin.unmaximize();
    } else {
      targetWin.maximize();
    }
  }
});

ipcMain.on('window:close', event => {
  const targetWin = BrowserWindow.fromWebContents(event.sender) || mainWindow;
  if (targetWin && !targetWin.isDestroyed()) {
    targetWin.close();
  }
});

ipcMain.handle('window:isMaximized', event => {
  const targetWin = BrowserWindow.fromWebContents(event.sender) || mainWindow;
  return targetWin ? targetWin.isMaximized() : false;
});

ipcMain.handle('shell:openExternal', async (_, url: string) => {
  // Only allow http/https/mailto/tel URLs for security via strict URL parsing
  if (typeof url === 'string') {
    try {
      const parsed = new URL(url);
      if (
        parsed.protocol === 'http:' ||
        parsed.protocol === 'https:' ||
        parsed.protocol === 'mailto:' ||
        parsed.protocol === 'tel:'
      ) {
        try {
          await shell.openExternal(parsed.href);
        } catch (err) {
          console.error('Failed to open external URL:', err);
        }
      }
    } catch {
      // Ignore invalid URLs
    }
  }
});

ipcMain.handle('dialog:openFile', async () => {
  if (!mainWindow) return null;
  const result = await dialog.showOpenDialog(mainWindow, {
    title: '打开电子书或文档',
    properties: ['openFile'],
    filters: [
      { name: '所有支持格式 (*.md; *.epub; *.txt)', extensions: ['md', 'markdown', 'epub', 'txt'] },
      { name: 'Markdown 文档 (*.md; *.markdown)', extensions: ['md', 'markdown'] },
      { name: 'EPUB 电子书 (*.epub)', extensions: ['epub'] },
      { name: '纯文本文件 (*.txt)', extensions: ['txt'] },
      { name: '所有文件 (*.*)', extensions: ['*'] },
    ],
  });

  if (result.canceled || result.filePaths.length === 0) {
    return null;
  }

  const selectedPath = result.filePaths[0];
  const ext = path.extname(selectedPath).toLowerCase();
  if (!ALLOWED_EXTENSIONS.includes(ext)) {
    dialog.showErrorBox(
      '不支持的文件格式',
      `不支持打开扩展名为 "${ext || '无扩展名'}" 的文件，仅支持 ${ALLOWED_EXTENSIONS.join(', ')} 格式`,
    );
    return null;
  }

  try {
    return await readFilePayload(selectedPath);
  } catch (err: unknown) {
    console.error('Failed to read file from dialog:', err);
    dialog.showErrorBox('打开文件失败', getErrorMessage(err));
    return null;
  }
});

// App Lifecycle
app.whenReady().then(() => {
  // Security: fail-closed permission policy. The reader never needs geolocation,
  // camera, notifications or similar web permissions, so deny every request by
  // default instead of letting Electron grant them.
  session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) => {
    callback(false);
  });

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
