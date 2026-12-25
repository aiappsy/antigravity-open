const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('openGravityDesktop', {
  isElectron: true,
  openNewWindow: (url) => ipcRenderer.invoke('open-gravity:open-new-window', String(url || '')),
  openExternal: (url) => ipcRenderer.invoke('open-gravity:open-external', String(url || '')),
  pickFolder: () => ipcRenderer.invoke('open-gravity:pick-folder'),
});
