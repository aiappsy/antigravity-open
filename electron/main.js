const { app, BrowserWindow, dialog, ipcMain, shell, safeStorage } = require('electron');
const path = require('path');
const net = require('net');

const BROWSER_PARTITION = 'persist:opengravity-browser';

let mainWindow = null;
let serverInstance = null;

function isAllowedHttpUrl(raw) {
  try {
    const parsed = new URL(String(raw || ''));
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function openStandaloneWindow(url) {
  if (!isAllowedHttpUrl(url)) return false;
  const child = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 720,
    minHeight: 520,
    backgroundColor: '#ffffff',
    autoHideMenuBar: true,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      partition: BROWSER_PARTITION,
    },
  });

  child.webContents.setWindowOpenHandler(({ url: nextUrl }) => {
    if (isAllowedHttpUrl(nextUrl)) {
      openStandaloneWindow(nextUrl);
    }
    return { action: 'deny' };
  });

  child.loadURL(url).catch((err) => {
    console.warn('[electron/main.js] Failed to load standalone window URL:', err?.message || err);
  });
  return true;
}

function findFreePort(startPort = 3457) {
  return new Promise((resolve) => {
    const tester = net.createServer();
    tester.once('error', () => resolve(findFreePort(startPort + 1)));
    tester.once('listening', () => {
      tester.close(() => resolve(startPort));
    });
    tester.listen(startPort, '127.0.0.1');
  });
}

async function createWindow() {
  const { configureSecretBackend } = require(path.join(__dirname, '..', 'server', 'lib', 'secrets.js'));
  if (safeStorage && typeof safeStorage.isEncryptionAvailable === 'function') {
    configureSecretBackend({
      isAvailable: () => safeStorage.isEncryptionAvailable(),
      encrypt: (text) => safeStorage.encryptString(text),
      decrypt: (buf) => safeStorage.decryptString(buf),
    });
  }
  const { startServer } = require(path.join(__dirname, '..', 'server', 'index.js'));
  const port = await findFreePort(3457);
  serverInstance = await startServer(port);

  mainWindow = new BrowserWindow({
    width: 1380,
    height: 880,
    minWidth: 960,
    minHeight: 640,
    title: 'Open Gravity',
    backgroundColor: '#ffffff',
    autoHideMenuBar: true,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      webviewTag: true,
      preload: path.join(__dirname, 'preload.js'),
    },
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isAllowedHttpUrl(url)) {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  await mainWindow.loadURL(`http://localhost:${port}`);

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

// Harden embedded <webview> tags and route target="_blank" popups to standalone windows
app.on('web-contents-created', (_event, contents) => {
  contents.on('will-attach-webview', (event, webPreferences, params) => {
    delete webPreferences.preload;
    webPreferences.nodeIntegration = false;
    webPreferences.contextIsolation = true;
    webPreferences.sandbox = true;
    if (!isAllowedHttpUrl(params.src)) {
      event.preventDefault();
    }
  });

  if (contents.getType() === 'webview') {
    contents.setWindowOpenHandler(({ url }) => {
      if (isAllowedHttpUrl(url)) {
        openStandaloneWindow(url);
      }
      return { action: 'deny' };
    });
  }
});

ipcMain.handle('open-gravity:open-new-window', (_event, url) => {
  return openStandaloneWindow(url);
});

ipcMain.handle('open-gravity:open-external', async (_event, url) => {
  if (!isAllowedHttpUrl(url)) return false;
  await shell.openExternal(url);
  return true;
});

ipcMain.handle('open-gravity:pick-folder', async () => {
  const result = await dialog.showOpenDialog(mainWindow || undefined, {
    title: 'Select Project or Workspace Folder',
    properties: ['openDirectory', 'createDirectory'],
  });
  if (result.canceled || !result.filePaths?.length) return null;
  const chosenPath = result.filePaths[0];
  return {
    path: chosenPath,
    name: path.basename(chosenPath) || chosenPath,
  };
});

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
  app.whenReady().then(createWindow);
}

app.on('window-all-closed', () => {
  if (serverInstance) {
    try {
      serverInstance.close();
    } catch {
      /* ignore close error */
    }
  }
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('activate', () => {
  if (mainWindow === null) createWindow();
});
