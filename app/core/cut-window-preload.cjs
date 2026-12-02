const {contextBridge, ipcRenderer} = require('electron');

if (process.isMainFrame && location.origin === 'https://cut.tangram.invalid' && location.pathname !== '/tangram-mount') {
  contextBridge.exposeInMainWorld('tangramWindow', {
    platform: process.platform,
    action: action => ipcRenderer.invoke('cut:window-action', action),
    isMaximized: () => ipcRenderer.invoke('cut:window-maximized'),
    onAppearance(listener) {
      const notify=(_event,value)=>listener(value);
      ipcRenderer.on('cut:appearance',notify);
      return ()=>ipcRenderer.removeListener('cut:appearance',notify);
    },
    onMaximized(listener) {
      const notify = (_event, maximized) => listener(maximized);
      ipcRenderer.on('cut:maximized', notify);
      return () => ipcRenderer.removeListener('cut:maximized', notify);
    },
  });
}
