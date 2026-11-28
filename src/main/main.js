'use strict'

const { app, BrowserWindow, ipcMain, dialog, shell, utilityProcess, Menu, nativeTheme } = require('electron')
const path = require('path')
const fs = require('fs')
const os = require('os')
const { Store } = require('./store')
const { exportAttachments } = require('./exporter')
const I18N = require('../renderer/i18n.js')
const t = I18N.t

let win = null
let store = null
let importProc = null

// ---------- recent databases ----------
const recentFile = () => path.join(app.getPath('userData'), 'recent.json')
function readRecent() {
  try {
    return JSON.parse(fs.readFileSync(recentFile(), 'utf8')).filter((r) => fs.existsSync(r.path))
  } catch {
    return []
  }
}
function addRecent(entry) {
  const list = readRecent().filter((r) => r.path !== entry.path)
  list.unshift({ ...entry, openedAt: Date.now() })
  fs.mkdirSync(path.dirname(recentFile()), { recursive: true })
  fs.writeFileSync(recentFile(), JSON.stringify(list.slice(0, 12), null, 2))
}

// ---------- settings ----------
const THEMES = ['system', 'light', 'dark']
const settingsFile = () => path.join(app.getPath('userData'), 'settings.json')
let settings = null
function defaultSettings() {
  const loc = (app.getLocale() || 'en').toLowerCase()
  return { theme: 'system', language: loc.startsWith('fr') ? 'fr' : loc.startsWith('es') ? 'es' : 'en' }
}
function cleanSettings(s) {
  const d = defaultSettings()
  return {
    theme: THEMES.includes(s && s.theme) ? s.theme : d.theme,
    language: I18N.LANGS.includes(s && s.language) ? s.language : d.language
  }
}
function loadSettings() {
  let raw = null
  try {
    raw = JSON.parse(fs.readFileSync(settingsFile(), 'utf8'))
  } catch {}
  settings = cleanSettings(raw)
  applySettings()
}
function applySettings() {
  nativeTheme.themeSource = settings.theme
  I18N.setLanguage(settings.language, app.getLocale())
}
function saveSettings(patch) {
  const next = cleanSettings({ ...settings, ...(patch || {}) })
  const langChanged = next.language !== settings.language
  settings = next
  fs.mkdirSync(path.dirname(settingsFile()), { recursive: true })
  fs.writeFileSync(settingsFile(), JSON.stringify(settings, null, 2))
  applySettings()
  if (langChanged) buildMenu()
  if (win) win.setBackgroundColor(nativeTheme.shouldUseDarkColors ? '#141414' : '#f6f7f9')
  return settings
}

// ---------- window ----------
function createWindow() {
  win = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 960,
    minHeight: 600,
    title: 'PST Lens',
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#141414' : '#f6f7f9',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })
  win.once('ready-to-show', () => win.show())
  win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'))

  // Links in emails open in the default browser, never inside the app.
  const openExternal = (url) => {
    if (/^(https?|mailto):/i.test(url)) shell.openExternal(url)
  }
  win.webContents.setWindowOpenHandler(({ url }) => {
    openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith('file://')) {
      e.preventDefault()
      openExternal(url)
    }
  })
  win.webContents.on('will-frame-navigate', (e) => {
    if (e.isMainFrame) return
    if (!/^(about:|data:)/.test(e.url)) {
      e.preventDefault()
      openExternal(e.url)
    }
  })
}

function buildMenu() {
  const isMac = process.platform === 'darwin'
  const send = (cmd) => () => win && win.webContents.send('menu', cmd)
  const settingsItem = { label: t('menu.settings'), accelerator: 'CmdOrCtrl+,', click: send('settings') }
  const template = [
    ...(isMac
      ? [
          {
            role: 'appMenu',
            submenu: [
              { role: 'about' },
              { type: 'separator' },
              settingsItem,
              { type: 'separator' },
              { role: 'services' },
              { type: 'separator' },
              { role: 'hide' },
              { role: 'hideOthers' },
              { role: 'unhide' },
              { type: 'separator' },
              { role: 'quit' }
            ]
          }
        ]
      : []),
    {
      label: t('menu.file'),
      submenu: [
        { label: t('menu.import'), accelerator: 'CmdOrCtrl+I', click: send('import') },
        { label: t('menu.open'), accelerator: 'CmdOrCtrl+O', click: send('open') },
        ...(isMac ? [] : [{ type: 'separator' }, settingsItem]),
        { type: 'separator' },
        isMac ? { role: 'close' } : { role: 'quit' }
      ]
    },
    { role: 'editMenu' },
    { role: 'viewMenu' },
    { role: 'windowMenu' }
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

app.whenReady().then(() => {
  loadSettings()
  buildMenu()
  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})
app.on('window-all-closed', () => {
  if (store) store.close()
  if (process.platform !== 'darwin') app.quit()
})

// ---------- helpers ----------
function handle(channel, fn) {
  ipcMain.handle(channel, async (_e, ...args) => {
    try {
      return { ok: true, value: await fn(...args) }
    } catch (err) {
      return { ok: false, error: err && err.message ? err.message : String(err) }
    }
  })
}
function needStore() {
  if (!store) throw new Error(t('err.noDb'))
  return store
}
const DANGEROUS = new Set(
  'exe com bat cmd msi msp scr pif vbs vbe js jse wsf wsh ps1 psm1 jar app command sh reg lnk hta cpl dll scf inf'.split(' ')
)

// ---------- dialogs ----------
handle('pick-pst', async () => {
  const r = await dialog.showOpenDialog(win, {
    title: t('dlg.pickPst'),
    properties: ['openFile'],
    filters: [
      { name: t('dlg.pstFilter'), extensions: ['pst', 'ost', 'PST', 'OST'] },
      { name: t('dlg.allFiles'), extensions: ['*'] }
    ]
  })
  if (r.canceled || !r.filePaths[0]) return null
  const p = r.filePaths[0]
  const st = fs.statSync(p)
  const defaultDb = path.join(path.dirname(p), `${path.basename(p, path.extname(p))}.pst2db.sqlite`)
  let free = null
  try {
    const s = fs.statfsSync(path.dirname(p))
    free = s.bavail * s.bsize
  } catch {}
  return { path: p, size: st.size, defaultDb, free }
})

handle('pick-db-save', async (defaultPath) => {
  const r = await dialog.showSaveDialog(win, {
    title: t('dlg.saveDb'),
    defaultPath,
    filters: [{ name: t('dlg.sqlite'), extensions: ['sqlite'] }]
  })
  if (r.canceled || !r.filePath) return null
  let free = null
  try {
    const s = fs.statfsSync(path.dirname(r.filePath))
    free = s.bavail * s.bsize
  } catch {}
  return { path: r.filePath, free }
})

handle('pick-db-open', async () => {
  const r = await dialog.showOpenDialog(win, {
    title: t('dlg.openDb'),
    properties: ['openFile'],
    filters: [{ name: t('dlg.sqlite'), extensions: ['sqlite', 'db', 'sqlite3'] }]
  })
  return r.canceled ? null : r.filePaths[0]
})

handle('recent', () => readRecent())
handle('settings-get', () => settings)
handle('settings-set', (patch) => saveSettings(patch))
// Read synchronously by the preload script so the first paint already has the right theme and language.
ipcMain.on('settings-get-sync', (e) => {
  e.returnValue = { ...settings, locale: app.getLocale() }
})
handle('forget-recent', (p) => {
  const list = readRecent().filter((r) => r.path !== p)
  fs.writeFileSync(recentFile(), JSON.stringify(list, null, 2))
  return list
})

// ---------- import ----------
handle('import-start', async (options) => {
  if (importProc) throw new Error(t('err.importRunning'))
  if (store && store.dbPath === options.dbPath) {
    store.close()
    store = null
  }
  importProc = utilityProcess.fork(path.join(__dirname, 'import-process.js'), [], {
    serviceName: 'pst-import',
    stdio: 'inherit'
  })
  importProc.on('message', (m) => {
    if (!win) return
    if (m.type === 'progress') {
      win.webContents.send('import-progress', m.progress)
      if (m.progress.phase === 'done') {
        addRecent({ path: options.dbPath, pst: options.pstPath, name: path.basename(options.pstPath) })
      }
    } else if (m.type === 'error') win.webContents.send('import-progress', { phase: 'error', error: m.error })
  })
  importProc.on('exit', (code) => {
    importProc = null
    if (code !== 0 && win) win.webContents.send('import-progress', { phase: 'exited', code })
  })
  importProc.postMessage({ type: 'start', options })
  return true
})

handle('import-cancel', () => {
  if (importProc) importProc.postMessage({ type: 'cancel' })
  return true
})

// ---------- database ----------
handle('db-open', (p) => {
  if (store) store.close()
  store = null
  store = new Store(p)
  const meta = store.meta()
  addRecent({ path: p, pst: meta.pst_path, name: meta.pst_name || path.basename(p) })
  if (win) win.setTitle(`PST Lens — ${meta.pst_name || path.basename(p)}`)
  return meta
})
handle('db-close', () => {
  if (store) store.close()
  store = null
  if (win) win.setTitle('PST Lens')
  return true
})
handle('db-meta', () => needStore().meta())
handle('db-folders', () => needStore().folders())
handle('db-count-messages', (o) => needStore().countMessages(o))
handle('db-list-messages', (o) => needStore().listMessages(o))
handle('db-get-message', (id) => needStore().getMessage(id))
handle('db-stats', () => needStore().stats())
handle('db-compute-hashes', () => needStore().computeHashes())
handle('db-extensions', () => needStore().extensions())
handle('db-count-attachments', (o) => needStore().countAttachments(o))
handle('db-list-attachments', (o) => needStore().listAttachments(o))
handle('reveal-db', () => {
  shell.showItemInFolder(needStore().dbPath)
  return true
})

// ---------- attachments ----------
handle('att-save', async (id) => {
  const s = needStore()
  const info = s.attachmentInfo(id)
  if (!info) throw new Error(t('err.attNotFound'))
  const r = await dialog.showSaveDialog(win, { defaultPath: path.join(app.getPath('downloads'), info.filename) })
  if (r.canceled || !r.filePath) return null
  fs.writeFileSync(r.filePath, s.attachmentData(id))
  shell.showItemInFolder(r.filePath)
  return r.filePath
})

handle('att-open', async (id) => {
  const s = needStore()
  const info = s.attachmentInfo(id)
  if (!info) throw new Error(t('err.attNotFound'))
  if (DANGEROUS.has((info.extension || '').toLowerCase())) {
    throw new Error(t('err.unsafe', { ext: info.extension }))
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pstlens-'))
  const p = path.join(dir, info.filename)
  fs.writeFileSync(p, s.attachmentData(id))
  const err = await shell.openPath(p)
  if (err) throw new Error(err)
  return p
})

let exportCancel = false
handle('att-export', async (filter) => {
  const s = needStore()
  if (filter && filter.cancel) {
    exportCancel = true
    return true
  }
  const r = await dialog.showOpenDialog(win, {
    title: t('dlg.exportDir'),
    properties: ['openDirectory', 'createDirectory']
  })
  if (r.canceled || !r.filePaths[0]) return null
  const dir = r.filePaths[0]
  const rows = filter.ids ? s.attachmentsByIds(filter.ids) : s.attachmentIds(filter)
  exportCancel = false
  const res = await exportAttachments({
    rows,
    dir,
    layout: filter.layout || 'flat',
    dedupe: filter.dedupe !== false,
    skipInline: filter.skipInline !== false,
    datePrefix: filter.datePrefix !== false,
    getData: (id) => s.attachmentData(id),
    rememberHash: (id, sha) => s.rememberHash(id, sha),
    onProgress: (p) => win && win.webContents.send('export-progress', p),
    isCancelled: () => exportCancel
  })
  shell.openPath(dir)
  return res
})

// ---------- message export (.eml) ----------
function emlFromRecord(m) {
  const enc = (s) => (/^[\x20-\x7e]*$/.test(s || '') ? s || '' : `=?UTF-8?B?${Buffer.from(s, 'utf8').toString('base64')}?=`)
  const b64 = (buf) => buf.toString('base64').replace(/.{1,76}/g, '$&\r\n')
  const boundary = `pst2db_${m.id}_${Date.now().toString(36)}`
  const L = []
  L.push(`From: ${enc(m.sender_name || '')}${m.sender_email ? ` <${m.sender_email}>` : ''}`)
  const byType = (t) => m.recipients.filter((r) => r.type === t).map((r) => `${enc(r.name || '')}${r.email ? ` <${r.email}>` : ''}`)
  const to = byType(1)
  const cc = byType(2)
  if (to.length) L.push(`To: ${to.join(', ')}`)
  else if (m.display_to) L.push(`To: ${enc(m.display_to)}`)
  if (cc.length) L.push(`Cc: ${cc.join(', ')}`)
  L.push(`Subject: ${enc(m.subject || '')}`)
  if (m.date) L.push(`Date: ${new Date(m.date).toUTCString()}`)
  if (m.internet_message_id) L.push(`Message-ID: ${m.internet_message_id}`)
  L.push('MIME-Version: 1.0', `Content-Type: multipart/mixed; boundary="${boundary}"`, '')
  L.push(`--${boundary}`, `Content-Type: multipart/alternative; boundary="${boundary}a"`, '')
  L.push(`--${boundary}a`, 'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: base64', '', b64(Buffer.from(m.body_text || '', 'utf8')))
  if (m.body_html_raw) {
    L.push(`--${boundary}a`, 'Content-Type: text/html; charset=utf-8', 'Content-Transfer-Encoding: base64', '', b64(Buffer.from(m.body_html_raw, 'utf8')))
  }
  L.push(`--${boundary}a--`)
  for (const a of m.attachments) {
    let data
    try {
      data = store.attachmentData(a.id)
    } catch {
      continue
    }
    L.push(`--${boundary}`, `Content-Type: ${a.mime_type || 'application/octet-stream'}; name="${enc(a.filename)}"`)
    L.push(`Content-Disposition: ${a.content_id ? 'inline' : 'attachment'}; filename="${enc(a.filename)}"`)
    if (a.content_id) L.push(`Content-ID: <${a.content_id}>`)
    L.push('Content-Transfer-Encoding: base64', '', b64(data))
  }
  L.push(`--${boundary}--`, '')
  return L.join('\r\n')
}

handle('msg-export', async (id) => {
  const s = needStore()
  const m = s.getMessage(id)
  if (!m) throw new Error(t('err.msgNotFound'))
  m.body_html_raw = s.db.prepare('SELECT body_html FROM message_bodies WHERE message_id = ?').get(id)?.body_html
  const name = `${(m.subject || 'message').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').slice(0, 100)}.eml`
  const r = await dialog.showSaveDialog(win, { defaultPath: path.join(app.getPath('downloads'), name) })
  if (r.canceled || !r.filePath) return null
  fs.writeFileSync(r.filePath, emlFromRecord(m))
  shell.showItemInFolder(r.filePath)
  return r.filePath
})
