'use strict'

const { contextBridge, ipcRenderer } = require('electron')

const invoke = (channel) => (...args) => ipcRenderer.invoke(channel, ...args)

contextBridge.exposeInMainWorld('api', {
  pickPst: invoke('pick-pst'),
  pickDbSave: invoke('pick-db-save'),
  pickDbOpen: invoke('pick-db-open'),
  recent: invoke('recent'),
  forgetRecent: invoke('forget-recent'),
  startImport: invoke('import-start'),
  cancelImport: invoke('import-cancel'),
  onImportProgress: (cb) => {
    const h = (_e, p) => cb(p)
    ipcRenderer.on('import-progress', h)
    return () => ipcRenderer.removeListener('import-progress', h)
  },
  openDb: invoke('db-open'),
  closeDb: invoke('db-close'),
  meta: invoke('db-meta'),
  folders: invoke('db-folders'),
  countMessages: invoke('db-count-messages'),
  listMessages: invoke('db-list-messages'),
  getMessage: invoke('db-get-message'),
  stats: invoke('db-stats'),
  computeHashes: invoke('db-compute-hashes'),
  extensions: invoke('db-extensions'),
  countAttachments: invoke('db-count-attachments'),
  listAttachments: invoke('db-list-attachments'),
  saveAttachment: invoke('att-save'),
  openAttachment: invoke('att-open'),
  exportAttachments: invoke('att-export'),
  onExportProgress: (cb) => {
    const h = (_e, p) => cb(p)
    ipcRenderer.on('export-progress', h)
    return () => ipcRenderer.removeListener('export-progress', h)
  },
  exportMessage: invoke('msg-export'),
  revealDb: invoke('reveal-db'),
  onMenu: (cb) => ipcRenderer.on('menu', (_e, cmd) => cb(cmd)),
  getSettings: invoke('settings-get'),
  setSettings: invoke('settings-set'),
  // Settings at startup, read synchronously so the first paint uses the saved theme and language.
  initialSettings: ipcRenderer.sendSync('settings-get-sync'),
  platform: process.platform
})
