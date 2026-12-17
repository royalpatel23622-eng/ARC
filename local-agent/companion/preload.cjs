const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('arcCompanion', {
  dismiss: () => ipcRenderer.send('arc:dismiss'),
  sleep: () => ipcRenderer.send('arc:sleep'),
  toggleExpand: (expanded) => ipcRenderer.send('arc:toggle-expand', expanded),
  emergencyStop: () => ipcRenderer.send('arc:emergency-stop'),
  setMonitor: (index) => ipcRenderer.send('arc:set-monitor', index),
  setPosition: (position) => ipcRenderer.send('arc:set-position', position),
  submitCommand: (command) => ipcRenderer.invoke('arc:submit-command', command),
  getDiagnostics: () => ipcRenderer.invoke('arc:get-diagnostics'),
  onOverlayState: (handler) => {
    const wrapped = (_event, payload) => handler(payload);
    ipcRenderer.on('arc:overlay-state', wrapped);
    return () => ipcRenderer.removeListener('arc:overlay-state', wrapped);
  },
});
