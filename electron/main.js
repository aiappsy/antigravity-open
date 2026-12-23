const { app, BrowserWindow, shell, safeStorage } = require('electron');
const path = require('path');
const net = require('net');

let mainWindow = null;
let serverInstance = null;

function findFreePort(startPort = 3457) {
  return new Promise((resolve) => {
    const tester = net.createServer();
    tester.once('error', () => resolve(findFreePort(startPort + 1)));
    tester.once('listening', () => {
      tester.close(() => resolve(startPort));
    });
    tester.listen(startPort);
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
    },
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });

  await mainWindow.loadURL(`http://localhost:${port}`);

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

app.whenReady().then(createWindow);

app.on('window-all-closed', () => {
  if (serverInstance) {
    try {
      serverInstance.close();
    } catch {}
  }
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('activate', () => {
  if (mainWindow === null) createWindow();
});
