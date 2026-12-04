const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  scan: () => ipcRenderer.invoke('scan'),
  launch: game => ipcRenderer.invoke('launch', game),
  stopGame: game => ipcRenderer.invoke('stopGame', game),
  fav: id => ipcRenderer.invoke('fav', id),
  pin: id => ipcRenderer.invoke('pin', id),
  hide: (id, on) => ipcRenderer.invoke('hide', id, on),
  updateGame: (id, patch) => ipcRenderer.invoke('updateGame', id, patch),
  pickCover: () => ipcRenderer.invoke('pickCover'),
  saveSettings: settings => ipcRenderer.invoke('saveSettings', settings),
  setFullscreen: flag => ipcRenderer.invoke('setFullscreen', flag),
  addManual: () => ipcRenderer.invoke('addManual'),
  addFolder: () => ipcRenderer.invoke('addFolder'),
  cloneGame: game => ipcRenderer.invoke('cloneGame', game),
  remove: id => ipcRenderer.invoke('remove', id),
  openFolder: game => ipcRenderer.invoke('openFolder', game),
  exportMeta: () => ipcRenderer.invoke('exportMeta'),
  importMeta: () => ipcRenderer.invoke('importMeta'),
  autoBackup: reason => ipcRenderer.invoke('autoBackup', reason),
  onGameState: cb => ipcRenderer.on('gameState', (_, data) => cb(data)),
  onPlayUpdated: cb => ipcRenderer.on('playUpdated', (_, data) => cb(data))
});