const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('api', {
  pickVideos: () => ipcRenderer.invoke('pick-videos'),
  pickMusic: () => ipcRenderer.invoke('pick-music'),
  probe: (file) => ipcRenderer.invoke('probe', file),
  saveProject: (project, file) => ipcRenderer.invoke('save-project', project, file),
  openProject: () => ipcRenderer.invoke('open-project'),
  exportVideo: (project) => ipcRenderer.invoke('export', project),
  cancelExport: () => ipcRenderer.invoke('cancel-export'),
  showFile: (file) => ipcRenderer.invoke('show-file', file),
  confirm: (msg) => ipcRenderer.invoke('confirm', msg),
  pathForFile: (file) => webUtils.getPathForFile(file),
  sfxLibrary: () => ipcRenderer.invoke('sfx-library'),
  sfxImport: (paths) => ipcRenderer.invoke('sfx-import', paths),
  sfxOpenFolder: () => ipcRenderer.invoke('sfx-open-folder'),
  updateCheck: () => ipcRenderer.invoke('update-check'),
  updateInstall: () => ipcRenderer.invoke('update-install'),
  appVersion: () => ipcRenderer.invoke('app-version'),
  onUpdateProgress: (cb) => ipcRenderer.on('update-progress', (_e, p) => cb(p)),
  onExportProgress: (cb) => ipcRenderer.on('export-progress', (_e, p) => cb(p)),
});
