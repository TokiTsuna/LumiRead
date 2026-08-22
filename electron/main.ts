import { app, BrowserWindow, ipcMain, dialog, shell } from 'electron';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Suppress security warnings in development
process.env['ELECTRON_DISABLE_SECURITY_WARNINGS'] = 'true';

let mainWindow: BrowserWindow | null = null;
let pendingFileToOpen: string | null = null;

// Parse file argument from command line argv
function extractFilePathFromArgv(argv: string[]): string | null {
  for (let i = 1; i < argv.length; i++) {
    const arg = argv[i];
    if (
      !arg.startsWith('--') &&
      !arg.startsWith('-') &&
      fs.existsSync(arg)
    ) {
      try {
        if (fs.statSync(arg).isFile()) {
          const ext = path.extname(arg).toLowerCase();
          if (['.md', '.markdown', '.epub', '.txt'].includes(ext)) {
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
  const name = path.basename(filePath);

  if (isBinary) {
    const buffer = await fs.promises.readFile(filePath);
    const arrayBuffer = buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);
    return {
      name,
      path: filePath,
      data: arrayBuffer,
      dataBase64: buffer.toString('base64'),
      isBinary: true,
    };
  } else {
    const content = await fs.promises.readFile(filePath, 'utf-8');
    return {
      name,
      path: filePath,
      content,
      isBinary: false,
    };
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
        } catch (err) {
          console.error('Failed to open file from second-instance:', err);
        }
      }
    }
  });
}

// Handle macOS open-file event
app.on('open-file', async (event, filePath) => {
  event.preventDefault();
  const ext = path.extname(filePath).toLowerCase();
  if (!['.md', '.markdown', '.epub', '.txt'].includes(ext)) {
    return;
  }
  if (app.isReady() && mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
    try {
      const payload = await readFilePayload(filePath);
      mainWindow.webContents.send('app:openFile', payload);
    } catch (err) {
      console.error('Failed to open file via open-file event:', err);
    }
  } else {
    pendingFileToOpen = filePath;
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

  // Send pending file once window DOM is ready
  mainWindow.webContents.on('did-finish-load', async () => {
    if (pendingFileToOpen) {
      try {
        const payload = await readFilePayload(pendingFileToOpen);
        mainWindow?.webContents.send('app:openFile', payload);
        pendingFileToOpen = null;
      } catch (err) {
        console.error('Failed to open initial pending file:', err);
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
  mainWindow.webContents.on('will-navigate', (event, url) => {
    const isDev = Boolean(process.env.VITE_DEV_SERVER_URL);
    const isAllowed = isDev
      ? url.startsWith(new URL(process.env.VITE_DEV_SERVER_URL!).origin)
      : url.startsWith(pathToFileURL(path.join(__dirname, '../dist/index.html')).href) || (mainWindow && url === mainWindow.webContents.getURL());

    if (!isAllowed) {
      event.preventDefault();
      if (url.startsWith('http://') || url.startsWith('https://')) {
        shell.openExternal(url).catch(() => {});
      }
    }
  });

  // Block new window creation; open external links in default browser
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http://') || url.startsWith('https://')) {
      shell.openExternal(url).catch(() => {});
    }
    return { action: 'deny' };
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

// Register IPC Handlers
ipcMain.on('window:minimize', (event) => {
  const targetWin = BrowserWindow.fromWebContents(event.sender) || mainWindow;
  if (targetWin && !targetWin.isDestroyed()) {
    targetWin.minimize();
  }
});

ipcMain.on('window:maximize', (event) => {
  const targetWin = BrowserWindow.fromWebContents(event.sender) || mainWindow;
  if (targetWin && !targetWin.isDestroyed()) {
    if (targetWin.isMaximized()) {
      targetWin.unmaximize();
    } else {
      targetWin.maximize();
    }
  }
});

ipcMain.on('window:close', (event) => {
  const targetWin = BrowserWindow.fromWebContents(event.sender) || mainWindow;
  if (targetWin && !targetWin.isDestroyed()) {
    targetWin.close();
  }
});

ipcMain.handle('window:isMaximized', (event) => {
  const targetWin = BrowserWindow.fromWebContents(event.sender) || mainWindow;
  return targetWin ? targetWin.isMaximized() : false;
});

ipcMain.handle('shell:openExternal', async (_, url: string) => {
  // Only allow http/https URLs for security via strict URL parsing
  if (typeof url === 'string') {
    try {
      const parsed = new URL(url);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        await shell.openExternal(url);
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
  try {
    return await readFilePayload(selectedPath);
  } catch (err) {
    console.error('Failed to read file from dialog:', err);
    return null;
  }
});

// App Lifecycle
app.whenReady().then(() => {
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
