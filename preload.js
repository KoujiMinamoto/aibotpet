const { contextBridge, ipcRenderer } = require('electron');

const on = (channel) => (cb) => {
  const handler = (_e, payload) => cb(payload);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
};

contextBridge.exposeInMainWorld('api', {
  // settings
  getSettings: () => ipcRenderer.invoke('get-settings'),
  saveSettings: (s) => ipcRenderer.invoke('save-settings', s),
  onSettingsUpdated: on('settings-updated'),

  // save game
  getSave: () => ipcRenderer.invoke('get-save'),
  putSave: (save) => ipcRenderer.invoke('put-save', save),
  resetSave: () => ipcRenderer.invoke('reset-save'),
  onSaveUpdated: on('save-updated'),

  // cartridge data
  getData: () => ipcRenderer.invoke('get-data'),
  spriteUrl: (dir, file) => ipcRenderer.invoke('sprite-url', dir, file),

  // pet window
  getScreenInfo: () => ipcRenderer.invoke('get-screen-info'),
  getWindowPosition: () => ipcRenderer.invoke('get-window-position'),
  moveWindow: (x, y) => ipcRenderer.invoke('move-window', x, y),
  setIgnoreMouse: (ignore) => ipcRenderer.invoke('set-ignore-mouse', ignore),

  // navigation
  openConsole: (route) => ipcRenderer.invoke('open-console', route),
  openSettings: () => ipcRenderer.invoke('open-settings'),
  openExternal: (url) => ipcRenderer.invoke('open-external', url),
  onNavigate: on('navigate'),

  // llm
  llmChat: (payload) => ipcRenderer.invoke('llm-chat', payload),
  llmTest: (settings) => ipcRenderer.invoke('llm-test', settings),
  webSearch: (payload) => ipcRenderer.invoke('web-search', payload),
});
