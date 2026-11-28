'use strict'
/* global api, I18N */

// ---------- tiny helpers ----------
const $ = (s, el = document) => el.querySelector(s)
const $$ = (s, el = document) => [...el.querySelectorAll(s)]
const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
const t = (key, vars) => I18N.t(key, vars)

// ---------- settings: language, locale-aware formatting, theme ----------
const settings = { theme: 'system', language: 'en', ...(api.initialSettings || {}) }
const systemLocale = settings.locale || navigator.language || 'en'
let nf, dShort, dTime, dFull, dMonth, dDay
function setFormats() {
  I18N.setLanguage(settings.language, systemLocale)
  const loc = I18N.getLocale()
  nf = new Intl.NumberFormat(loc)
  dShort = new Intl.DateTimeFormat(loc, { year: 'numeric', month: 'short', day: 'numeric' })
  dTime = new Intl.DateTimeFormat(loc, { hour: 'numeric', minute: '2-digit' })
  dFull = new Intl.DateTimeFormat(loc, { dateStyle: 'full', timeStyle: 'short' })
  dMonth = new Intl.DateTimeFormat(loc, { month: 'short', timeZone: 'UTC' })
  dDay = new Intl.DateTimeFormat(loc, { weekday: 'short', timeZone: 'UTC' })
  document.documentElement.lang = I18N.getLanguage()
}
const fmtN = (n) => nf.format(n || 0)
const monthName = (m) => dMonth.format(new Date(Date.UTC(2021, m - 1, 1)))
// 2023-01-01 was a Sunday, so day 0 is Sunday like SQLite's strftime('%w').
const dayName = (d) => dDay.format(new Date(Date.UTC(2023, 0, 1 + d)))
const UNITS = ['B', 'KB', 'MB', 'GB', 'TB']
function fmtBytes(b) {
  if (!b) return `0 ${t('unit.B')}`
  let i = 0
  while (b >= 1024 && i < UNITS.length - 1) {
    b /= 1024
    i++
  }
  const num = b < 10 && i ? new Intl.NumberFormat(I18N.getLocale(), { maximumFractionDigits: 1, minimumFractionDigits: 1 }).format(b) : nf.format(Math.round(b))
  return `${num} ${t(`unit.${UNITS[i]}`)}`
}
// Whole-number sizes for range labels ("1 MB", not "1.0 MB").
function fmtBytesShort(b) {
  let i = 0
  while (b >= 1024 && i < UNITS.length - 1) {
    b /= 1024
    i++
  }
  return `${nf.format(Math.round(b * 10) / 10)} ${t(`unit.${UNITS[i]}`)}`
}
function fmtDur(s) {
  if (s == null || !isFinite(s)) return '–'
  s = Math.round(s)
  if (s < 60) return t('dur.s', { s })
  const m = Math.floor(s / 60)
  if (m < 60) return t('dur.ms', { m, s: s % 60 })
  return t('dur.hm', { h: Math.floor(m / 60), m: m % 60 })
}
function fmtListDate(ms) {
  if (!ms) return ''
  const d = new Date(ms)
  const now = new Date()
  if (d.toDateString() === now.toDateString()) return dTime.format(d)
  return dShort.format(d)
}

const darkQuery = matchMedia('(prefers-color-scheme: dark)')
function effectiveTheme() {
  return settings.theme === 'system' ? (darkQuery.matches ? 'dark' : 'light') : settings.theme
}
function applyTheme() {
  const root = document.documentElement
  if (settings.theme === 'system') delete root.dataset.theme
  else root.dataset.theme = settings.theme
}

// Fill static text marked in index.html.
function applyI18n(root = document) {
  for (const el of $$('[data-i18n]', root)) el.textContent = t(el.dataset.i18n)
  for (const el of $$('[data-i18n-placeholder]', root)) el.placeholder = t(el.dataset.i18nPlaceholder)
  for (const el of $$('[data-i18n-title]', root)) el.title = t(el.dataset.i18nTitle)
  for (const el of $$('[data-i18n-aria]', root)) el.setAttribute('aria-label', t(el.dataset.i18nAria))
}

setFormats()
applyTheme()
applyI18n()

async function call(fn, ...args) {
  const r = await fn(...args)
  if (!r.ok) throw new Error(r.error)
  return r.value
}
let toastTimer
function toast(msg, isErr) {
  const el = $('#toast')
  el.textContent = msg
  el.classList.toggle('err', !!isErr)
  el.classList.remove('hidden')
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => el.classList.add('hidden'), isErr ? 6000 : 3000)
}
async function guard(fn) {
  try {
    return await fn()
  } catch (e) {
    toast(e.message, true)
  }
}
function show(id) {
  for (const s of $$('.screen')) s.classList.toggle('hidden', s.id !== id)
}
function debounce(fn, ms) {
  let tm
  return (...a) => {
    clearTimeout(tm)
    tm = setTimeout(() => fn(...a), ms)
  }
}

// ---------- tooltip ----------
const tip = $('#tooltip')
function showTip(html, ev) {
  tip.innerHTML = html
  tip.classList.remove('hidden')
  const r = tip.getBoundingClientRect()
  let x = ev.clientX + 14
  let y = ev.clientY + 14
  if (x + r.width > innerWidth - 8) x = ev.clientX - r.width - 14
  if (y + r.height > innerHeight - 8) y = ev.clientY - r.height - 14
  tip.style.left = `${x}px`
  tip.style.top = `${y}px`
}
const hideTip = () => tip.classList.add('hidden')

// ---------- welcome ----------
async function loadRecent() {
  const list = await call(api.recent)
  $('#recentWrap').classList.toggle('hidden', !list.length)
  $('#recentList').innerHTML = list
    .map(
      (r) => `<li data-path="${esc(r.path)}"><div class="r-main"><div class="r-name">${esc(r.name || r.path)}</div>
        <div class="r-path">${esc(r.path)}</div></div><button class="r-x" title="${esc(t('welcome.forget'))}" aria-label="${esc(
        t('welcome.forget')
      )}" data-forget="${esc(r.path)}">×</button></li>`
    )
    .join('')
}
$('#recentList').addEventListener('click', (e) => {
  const f = e.target.closest('[data-forget]')
  if (f) {
    e.stopPropagation()
    guard(async () => {
      await call(api.forgetRecent, f.dataset.forget)
      loadRecent()
    })
    return
  }
  const li = e.target.closest('li')
  if (li) openDatabase(li.dataset.path)
})
$('#btnImport').onclick = () => beginImport()
$('#btnOpenDb').onclick = () =>
  guard(async () => {
    const p = await call(api.pickDbOpen)
    if (p) openDatabase(p)
  })

// ---------- import ----------
const imp = { pst: null, db: null, running: false, last: null, stopping: false }
async function beginImport() {
  await guard(async () => {
    const pst = await call(api.pickPst)
    if (!pst) return
    imp.pst = pst
    imp.db = { path: pst.defaultDb, free: pst.free }
    renderImportSetup()
    $('#importSetup').classList.remove('hidden')
    $('#importRun').classList.add('hidden')
    show('importer')
  })
}
function renderImportSetup() {
  if (!imp.pst) return
  $('#pstBox').textContent = `${imp.pst.path}  (${fmtBytes(imp.pst.size)})`
  $('#dbBox').textContent = imp.db.path
  updateSpaceNote()
}
function updateSpaceNote() {
  const n = $('#spaceNote')
  const store = $('#optStore').checked
  const need = imp.pst.size * (store ? 1.3 : 0.4)
  if (imp.db.free != null && imp.db.free < need) {
    n.className = 'note warn'
    n.textContent = t('import.lowSpace', { free: fmtBytes(imp.db.free), need: fmtBytes(need) })
  } else {
    n.className = 'note'
    n.textContent =
      imp.db.free != null ? t('import.expectedFree', { need: fmtBytes(need), free: fmtBytes(imp.db.free) }) : t('import.expected', { need: fmtBytes(need) })
  }
}
$('#optStore').onchange = updateSpaceNote
$('#btnChangeDb').onclick = () =>
  guard(async () => {
    const r = await call(api.pickDbSave, imp.db.path)
    if (r) {
      imp.db = r
      $('#dbBox').textContent = r.path
      updateSpaceNote()
    }
  })
$('#btnImportBack').onclick = () => {
  show('welcome')
  loadRecent()
}
function setCancelLabel() {
  $('#btnImportCancel').textContent = imp.stopping ? t('import.stopping') : t('import.stop')
}
$('#btnImportGo').onclick = () =>
  guard(async () => {
    $('#importSetup').classList.add('hidden')
    $('#importRun').classList.remove('hidden')
    $('#impResult').classList.add('hidden')
    $('#btnImportOpen').classList.add('hidden')
    $('#btnImportFailBack').classList.add('hidden')
    $('#btnImportCancel').classList.remove('hidden')
    $('#btnImportCancel').disabled = false
    imp.stopping = false
    setCancelLabel()
    $('.progress').classList.add('indeterminate')
    $('#impBar').style.width = '0%'
    imp.last = { phase: 'starting' }
    $('#impPhase').textContent = t('import.starting')
    $('#impPct').textContent = ''
    $('#impFolder').textContent = ''
    for (const id of ['impItems', 'impAtts', 'impRate', 'impEta']) $(`#${id}`).textContent = '–'
    imp.running = true
    await call(api.startImport, { pstPath: imp.pst.path, dbPath: imp.db.path, storeAttachments: $('#optStore').checked })
  })
$('#btnImportCancel').onclick = () => {
  $('#btnImportCancel').disabled = true
  imp.stopping = true
  setCancelLabel()
  api.cancelImport()
}
$('#btnImportOpen').onclick = () => openDatabase(imp.db.path)
$('#btnImportFailBack').onclick = () => {
  show('welcome')
  loadRecent()
}

function phaseText(p) {
  switch (p.step) {
    case 'opening':
      return t('import.phase.opening')
    case 'structure':
      return t('import.phase.structure')
    case 'found':
      return t('import.phase.found', { folders: p.folders || 0, items: p.total || 0 })
    case 'indexes':
      return t('import.phase.indexes')
    case 'optimize':
      return t('import.phase.optimize')
    default:
      return p.message || ''
  }
}
function renderProgress(p) {
  const bar = $('#impBar')
  const prog = $('.progress')
  if (p.phase === 'starting') {
    $('#impPhase').textContent = t('import.starting')
  } else if (p.phase === 'opening' || p.phase === 'scanning') {
    $('#impPhase').textContent = phaseText(p)
    prog.classList.add('indeterminate')
  } else if (p.phase === 'importing') {
    prog.classList.remove('indeterminate')
    const pct = p.total ? Math.min(100, (p.done / p.total) * 100) : 0
    bar.style.width = `${pct}%`
    $('#impPhase').textContent = t('import.phase.importing')
    $('#impPct').textContent = new Intl.NumberFormat(I18N.getLocale(), { style: 'percent', minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(pct / 100)
    $('#impItems').textContent = `${fmtN(p.done)} / ${fmtN(p.total)}`
    $('#impAtts').textContent = fmtN(p.attachments)
    $('#impRate').textContent = t('import.rate', { n: Math.round(p.rate) })
    $('#impEta').textContent = fmtDur(p.eta)
    $('#impFolder').textContent = p.folder
      ? `${t('import.inFolder', { folder: p.folder })}${p.errors ? `  ·  ${t('import.skipped', { n: p.errors })}` : ''}`
      : ''
  } else if (p.phase === 'indexing') {
    $('#impPhase').textContent = phaseText(p)
    prog.classList.add('indeterminate')
    $('#btnImportCancel').disabled = true
  } else if (p.phase === 'done') {
    prog.classList.remove('indeterminate')
    bar.style.width = '100%'
    $('#impPhase').textContent = p.cancelled ? t('import.stopped') : t('import.complete')
    $('#impPct').textContent = ''
    $('#impItems').textContent = fmtN(p.messages)
    $('#impAtts').textContent = fmtN(p.attachments)
    $('#impEta').textContent = '–'
    $('#impFolder').textContent = ''
    const r = $('#impResult')
    r.className = p.errors ? 'note warn' : 'note'
    r.innerHTML =
      `${p.cancelled ? `${esc(t('import.stoppedEarly'))} ` : ''}` +
      esc(t('import.summary', { items: p.messages || 0, atts: p.attachments || 0, size: fmtBytes(p.attachmentBytes), time: fmtDur(p.seconds) })) +
      (p.errors ? `<br>${esc(t('import.damaged', { n: p.errors }))}` : '')
    $('#btnImportCancel').classList.add('hidden')
    $('#btnImportOpen').classList.remove('hidden')
  } else if (p.phase === 'error' || p.phase === 'exited') {
    prog.classList.remove('indeterminate')
    $('#impPhase').textContent = t('import.failed')
    const r = $('#impResult')
    r.className = 'note warn'
    r.textContent = p.error || t('import.crashed', { code: p.code })
    $('#btnImportCancel').classList.add('hidden')
    $('#btnImportOpen').classList.add('hidden')
    $('#btnImportFailBack').classList.remove('hidden')
  }
}
api.onImportProgress((p) => {
  if (p.phase === 'exited' && !imp.running) return
  if (p.phase === 'done' || p.phase === 'error' || p.phase === 'exited') imp.running = false
  imp.last = p
  renderProgress(p)
})

// ---------- open database ----------
const state = {
  meta: null,
  folders: [],
  folderMap: new Map(),
  folderId: null,
  expanded: new Set(),
  view: 'mail',
  query: '',
  sort: 'date_desc',
  scopeFolder: false,
  total: 0,
  pages: new Map(),
  selected: null,
  selIndex: -1,
  gen: 0,
  listError: null
}

function renderDbHeader() {
  const meta = state.meta
  if (!meta) return
  $('#dbName').textContent = meta.pst_name || t('side.mailbox')
  $('#dbSub').textContent = `${t('count.items', { n: +meta.message_count || 0 })} · ${fmtBytes(+meta.db_size)}${
    meta.status === 'partial' ? ` · ${t('side.partial')}` : ''
  }`
}
async function openDatabase(p) {
  await guard(async () => {
    const meta = await call(api.openDb, p)
    state.meta = meta
    renderDbHeader()
    state.folders = await call(api.folders)
    state.folderMap = new Map(state.folders.map((f) => [f.id, f]))
    state.expanded = new Set(state.folders.filter((f) => f.depth <= 4).map((f) => f.id))
    // Roll counts up so parents show their subtree size.
    for (const f of state.folders) f.total = f.count
    for (const f of [...state.folders].reverse()) {
      if (f.parent_id && state.folderMap.has(f.parent_id)) state.folderMap.get(f.parent_id).total += f.total
    }
    state.folderId = null
    state.query = ''
    $('#q').value = ''
    current = null
    $('#reader').innerHTML = `<div class="empty" data-i18n="reader.empty">${esc(t('reader.empty'))}</div>`
    renderTree()
    show('app')
    setView('mail')
    refreshList()
    exts = null
    insightsLoaded = false
    lastStats = null
    lastExport = null
    $('#exportNote').classList.add('hidden')
  })
}
$('#btnClose').onclick = async () => {
  await call(api.closeDb)
  state.meta = null
  show('welcome')
  loadRecent()
}
$('#btnReveal').onclick = () => guard(() => call(api.revealDb))

// ---------- folder tree ----------
function childrenOf(id) {
  return state.folders.filter((f) => f.parent_id === id)
}
function renderTree() {
  const out = []
  out.push(
    `<div class="tnode ${state.folderId === null ? 'active' : ''}" data-id=""><span class="tw"></span><span class="tn">${esc(t('tree.allMail'))}</span><span class="tc">${fmtN(
      state.folders.reduce((a, f) => a + f.count, 0)
    )}</span></div>`
  )
  const WRAPPER = /^(root - mailbox|root - public|ipm_subtree|top of (personal folders|information store|outlook data file)|personal folders|mailbox)$/i
  const walk = (f, depth) => {
    // Skip empty folders, and flatten wrapper folders Outlook adds around the real ones.
    if (!f.total) return
    const kids = childrenOf(f.id)
    if (f.count === 0 && (WRAPPER.test(f.name) || !f.parent_id)) {
      for (const k of kids) walk(k, depth)
      return
    }
    const visibleKids = kids.filter((k) => k.total)
    const open = state.expanded.has(f.id)
    out.push(
      `<div class="tnode ${state.folderId === f.id ? 'active' : ''}" data-id="${f.id}" style="padding-left:${depth * 14}px" title="${esc(f.path)}">
        <span class="tw" data-tog="${visibleKids.length ? f.id : ''}">${visibleKids.length ? (open ? '▾' : '▸') : ''}</span>
        <span class="tn">${esc(f.name)}</span><span class="tc">${fmtN(f.total)}</span></div>`
    )
    if (open) for (const k of visibleKids) walk(k, depth + 1)
  }
  for (const r of state.folders.filter((f) => !f.parent_id)) walk(r, 0)
  $('#tree').innerHTML = out.join('')
}
$('#tree').addEventListener('click', (e) => {
  const tog = e.target.closest('[data-tog]')
  if (tog && tog.dataset.tog) {
    const id = +tog.dataset.tog
    state.expanded.has(id) ? state.expanded.delete(id) : state.expanded.add(id)
    renderTree()
    return
  }
  const n = e.target.closest('.tnode')
  if (!n) return
  selectFolder(n.dataset.id ? +n.dataset.id : null)
})
$('#tree').addEventListener('dblclick', (e) => {
  const n = e.target.closest('.tnode')
  if (!n || !n.dataset.id) return
  const id = +n.dataset.id
  state.expanded.has(id) ? state.expanded.delete(id) : state.expanded.add(id)
  renderTree()
})
function selectFolder(id) {
  state.folderId = id
  // Picking a folder while searching narrows the search to it.
  if (state.query) $('#scopeFolder').checked = id !== null
  renderTree()
  if (state.view !== 'mail') setView('mail')
  refreshList()
}

// ---------- views ----------
function setView(v) {
  state.view = v
  for (const b of $$('.nav button')) b.classList.toggle('active', b.dataset.view === v)
  for (const s of $$('.view')) s.classList.toggle('hidden', s.id !== `view-${v}`)
  if (v === 'attachments') initAttachments()
  if (v === 'insights') loadInsights()
}
for (const b of $$('.nav button')) b.onclick = () => setView(b.dataset.view)

// ---------- message list (virtualized) ----------
const ROW = 76
const PAGE = 100
const listEl = $('#list')
const innerEl = $('#listInner')

function listParams() {
  const searching = !!state.query
  return {
    query: state.query,
    folderId: searching ? ($('#scopeFolder').checked ? state.folderId : null) : state.folderId,
    folderTree: searching || false,
    sort: state.sort
  }
}

function renderListHead() {
  const params = listParams()
  const f = state.folderMap.get(params.folderId)
  $('#listTitle').textContent = state.query ? (f ? t('list.resultsIn', { folder: f.name }) : t('list.results')) : f ? f.name : t('tree.allMail')
  $('#listCount').textContent = state.listError ? '' : t('count.items', { n: state.total })
}
function renderListEmpty() {
  if (state.listError) {
    innerEl.innerHTML = `<div class="list-empty">${esc(t('list.badSearch'))}<br><span class="small">${esc(state.listError)}</span></div>`
  } else if (!state.total) {
    innerEl.innerHTML = `<div class="list-empty">${esc(state.query ? t('list.noMatch') : t('list.emptyFolder'))}</div>`
  }
}
async function refreshList() {
  const gen = ++state.gen
  state.pages = new Map()
  state.selIndex = -1
  const params = listParams()
  let total
  try {
    total = await call(api.countMessages, params)
  } catch (e) {
    if (gen !== state.gen) return
    state.listError = e.message
    state.total = 0
    innerEl.style.height = '0px'
    renderListHead()
    renderListEmpty()
    return
  }
  if (gen !== state.gen) return
  state.listError = null
  state.total = total
  renderListHead()
  innerEl.style.height = `${total * ROW}px`
  innerEl.innerHTML = ''
  renderListEmpty()
  listEl.scrollTop = 0
  renderRows()
}

async function ensurePage(p) {
  if (state.pages.has(p)) return state.pages.get(p)
  const gen = state.gen
  const promise = call(api.listMessages, { ...listParams(), offset: p * PAGE, limit: PAGE }).then((rows) => {
    if (gen !== state.gen) return null
    state.pages.set(p, rows)
    renderRows()
    return rows
  })
  state.pages.set(p, promise)
  return promise
}
function rowAt(i) {
  const p = state.pages.get(Math.floor(i / PAGE))
  return Array.isArray(p) ? p[i % PAGE] : null
}
function hl(s) {
  return esc(s).replace(/\u0001/g, '<mark>').replace(/\u0002/g, '</mark>')
}
function renderRows() {
  if (!state.total) return
  const top = listEl.scrollTop
  const h = listEl.clientHeight
  const first = Math.max(0, Math.floor(top / ROW) - 5)
  const last = Math.min(state.total - 1, Math.ceil((top + h) / ROW) + 5)
  for (let p = Math.floor(first / PAGE); p <= Math.floor(last / PAGE); p++) if (!state.pages.has(p)) ensurePage(p)
  const html = []
  for (let i = first; i <= last; i++) {
    const m = rowAt(i)
    const y = i * ROW
    if (!m) {
      html.push(`<div class="mrow placeholder" style="top:${y}px"><div class="r1"><span class="from">${esc(t('list.loading'))}</span></div></div>`)
      continue
    }
    const sel = state.selected === m.id
    const unread = m.is_read === 0
    html.push(`<div class="mrow ${sel ? 'sel' : ''} ${unread ? 'unread' : ''}" data-i="${i}" data-id="${m.id}" style="top:${y}px">
      <div class="r1"><span class="from">${esc(m.sender_name || m.sender_email || t('msg.noSender'))}</span>
      ${m.has_attachments ? `<span class="clip" title="${esc(t('count.attachments', { n: m.attachment_count }))}">📎 ${fmtN(m.attachment_count)}</span>` : ''}
      <span class="date">${fmtListDate(m.date)}</span></div>
      <div class="subj">${esc(m.subject || t('msg.noSubject'))}</div>
      <div class="snip">${hl(m.snippet || '')}</div></div>`)
  }
  innerEl.innerHTML = html.join('')
}
listEl.addEventListener('scroll', () => requestAnimationFrame(renderRows))
window.addEventListener('resize', debounce(renderRows, 50))
listEl.addEventListener('click', (e) => {
  const r = e.target.closest('.mrow[data-id]')
  if (!r) return
  selectRow(+r.dataset.i)
})
listEl.addEventListener('keydown', (e) => {
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
  e.preventDefault()
  const i = Math.max(0, Math.min(state.total - 1, state.selIndex + (e.key === 'ArrowDown' ? 1 : -1)))
  const y = i * ROW
  if (y < listEl.scrollTop) listEl.scrollTop = y
  else if (y + ROW > listEl.scrollTop + listEl.clientHeight) listEl.scrollTop = y + ROW - listEl.clientHeight
  const go = () => {
    const m = rowAt(i)
    if (m) selectRow(i)
    else ensurePage(Math.floor(i / PAGE)).then(() => rowAt(i) && selectRow(i))
  }
  go()
})
function selectRow(i) {
  const m = rowAt(i)
  if (!m) return
  state.selIndex = i
  state.selected = m.id
  renderRows()
  openMessage(m.id)
}

// search box
const runSearch = debounce(() => {
  state.query = $('#q').value.trim()
  refreshList()
}, 250)
$('#q').addEventListener('input', runSearch)
$('#q').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    state.query = $('#q').value.trim()
    refreshList()
  }
  if (e.key === 'Escape') {
    $('#q').value = ''
    state.query = ''
    refreshList()
  }
})
$('#sort').onchange = () => {
  state.sort = $('#sort').value
  state.userSorted = true
  refreshList()
}
$('#scopeFolder').onchange = () => refreshList()
$('#btnHelp').onclick = (e) => {
  e.stopPropagation()
  $('#helpPop').classList.toggle('hidden')
}
document.addEventListener('click', (e) => {
  if (!e.target.closest('#helpPop')) $('#helpPop').classList.add('hidden')
})
window.addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'f' && !$('#app').classList.contains('hidden')) {
    e.preventDefault()
    setView('mail')
    $('#q').focus()
    $('#q').select()
  }
})
function searchFor(q) {
  setView('mail')
  $('#q').value = q
  state.query = q
  state.folderId = null
  $('#scopeFolder').checked = false
  renderTree()
  refreshList()
}

// ---------- reader ----------
let current = null
async function openMessage(id) {
  await guard(async () => {
    const m = await call(api.getMessage, id)
    if (state.selected !== id) return
    current = m
    current.remote = false
    renderReader()
  })
}
function quoteName(name, email) {
  // Exchange-internal X.500 addresses (/O=ORG/OU=…) mean nothing to people; show the name only.
  if (email && email.startsWith('/')) email = ''
  if (name && email && name !== email) return `${esc(name)} <span class="muted">&lt;${esc(email)}&gt;</span>`
  return esc(name || email || '')
}
function recipientLine(m, type, fallback) {
  const list = m.recipients.filter((r) => r.type === type)
  if (list.length) return list.map((r) => quoteName(r.name, r.email)).join(', ')
  return esc(fallback || '')
}
function renderReader() {
  const m = current
  if (!m) return
  const to = recipientLine(m, 1, m.display_to)
  const cc = recipientLine(m, 2, m.display_cc)
  const bcc = recipientLine(m, 3, m.display_bcc)
  const visibleAtts = m.attachments.filter((a) => !a.inline)
  const hasRemote = m.body_html && /<img[^>]+src=["']?https?:/i.test(m.body_html)
  $('#reader').innerHTML = `
    <div class="rhead">
      <h2 class="rsubj">${esc(m.subject || t('msg.noSubject'))}</h2>
      <div class="rmeta">
        <span class="k">${esc(t('reader.from'))}</span><span class="v">${quoteName(m.sender_name, m.sender_email)}</span>
        ${to ? `<span class="k">${esc(t('reader.to'))}</span><span class="v clamp" data-clamp>${to}</span>` : ''}
        ${cc ? `<span class="k">${esc(t('reader.cc'))}</span><span class="v clamp" data-clamp>${cc}</span>` : ''}
        ${bcc ? `<span class="k">${esc(t('reader.bcc'))}</span><span class="v clamp" data-clamp>${bcc}</span>` : ''}
        <span class="k">${esc(t('reader.date'))}</span><span class="v">${m.date ? esc(dFull.format(new Date(m.date))) : '—'}</span>
        <span class="k">${esc(t('reader.folder'))}</span><span class="v muted">${esc(m.folder_path)}</span>
      </div>
      <div class="ractions">
        <button class="btn small" id="rEml">${esc(t('reader.saveEml'))}</button>
        ${m.headers ? `<button class="btn small" id="rHdr">${esc(t('reader.headers'))}</button>` : ''}
        ${m.sender_email ? `<button class="btn small" id="rFrom">${esc(t('reader.moreFrom'))}</button>` : ''}
        ${m.conversation_topic ? `<button class="btn small" id="rThread">${esc(t('reader.thread'))}</button>` : ''}
      </div>
    </div>
    <pre class="headers hidden" id="rHeaders">${esc(m.headers || '')}</pre>
    ${
      visibleAtts.length
        ? `<div class="chips">${visibleAtts
            .map(
              (a) => `<div class="chip" title="${esc(a.filename)}"><span class="cn" data-open="${a.id}">${esc(a.filename)}</span>
              <span class="cs">${fmtBytes(a.size)}</span><button data-save="${a.id}" title="${esc(t('reader.saveToDisk'))}">${esc(t('common.save'))}</button></div>`
            )
            .join('')}${visibleAtts.length > 1 ? `<button class="btn small" id="rSaveAll">${esc(t('reader.saveAll', { n: visibleAtts.length }))}</button>` : ''}</div>`
        : ''
    }
    ${
      hasRemote && !m.remote
        ? `<div class="banner">${esc(t('reader.remoteBlocked'))} <button class="link" id="rRemote">${esc(t('reader.loadImages'))}</button></div>`
        : ''
    }
    <div class="rbody"><iframe id="rFrame" sandbox="allow-popups allow-popups-to-escape-sandbox allow-same-origin" referrerpolicy="no-referrer"></iframe></div>`
  const frame = $('#rFrame')
  frame.srcdoc = bodyDoc(m)
  frame.onload = () => {
    try {
      const doc = frame.contentDocument
      doc.addEventListener('click', (e) => {
        const a = e.target.closest('a[href]')
        if (a) {
          e.preventDefault()
          window.open(a.href, '_blank')
        }
      })
    } catch {}
  }
  $('#rEml').onclick = () => guard(() => call(api.exportMessage, m.id))
  if ($('#rHdr')) $('#rHdr').onclick = () => $('#rHeaders').classList.toggle('hidden')
  if ($('#rFrom')) $('#rFrom').onclick = () => searchFor(`from:"${m.sender_email}"`)
  if ($('#rThread'))
    $('#rThread').onclick = () => {
      state.sort = 'date_asc'
      $('#sort').value = 'date_asc'
      searchFor(`subject:"${m.conversation_topic.replace(/"/g, '')}"`)
    }
  if ($('#rRemote'))
    $('#rRemote').onclick = () => {
      m.remote = true
      renderReader()
    }
  if ($('#rSaveAll')) $('#rSaveAll').onclick = () => exportAttachments({ ids: visibleAtts.map((a) => a.id) })
  for (const el of $$('[data-clamp]')) {
    if (el.scrollHeight > el.clientHeight + 2) {
      el.style.cursor = 'pointer'
      el.title = t('reader.showAll')
      el.onclick = () => el.classList.toggle('open')
    }
  }
}
function bodyDoc(m) {
  const imgSrc = m.remote ? 'data: https: http:' : 'data:'
  const csp = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${imgSrc}; style-src 'unsafe-inline'; font-src data:">`
  const base = '<base target="_blank">'
  const dark = effectiveTheme() === 'dark'
  if (m.body_html) {
    let html = m.body_html
    // Strip any scripts/forms defensively; the sandbox already blocks them.
    html = html.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<meta[^>]+http-equiv[^>]*>/gi, '')
    const head = `${csp}${base}<style>body{margin:16px 20px;font:14px/1.5 -apple-system,Segoe UI,Roboto,Arial,sans-serif;color:#222;background:#fff;word-wrap:break-word}img{max-width:100%;height:auto}</style>`
    if (/<head[^>]*>/i.test(html)) return html.replace(/<head[^>]*>/i, (h) => `${h}${head}`)
    return `<!doctype html><html><head>${head}</head><body>${html}</body></html>`
  }
  const text = esc(m.body_text || t('reader.noContent')).replace(/(https?:\/\/[^\s<>"']+)/g, '<a href="$1">$1</a>')
  const bg = dark ? '#1c1c1c' : '#fff'
  const fg = dark ? '#e6e6e6' : '#222'
  return `<!doctype html><html><head>${csp}${base}<style>body{margin:16px 20px;background:${bg};color:${fg};font:14px/1.55 -apple-system,Segoe UI,Roboto,Arial,sans-serif}
  pre{white-space:pre-wrap;word-wrap:break-word;font:inherit;margin:0}a{color:#338ced}</style></head><body><pre>${text}</pre></body></html>`
}
$('#reader').addEventListener('click', (e) => {
  const o = e.target.closest('[data-open]')
  if (o) return guard(() => call(api.openAttachment, +o.dataset.open))
  const s = e.target.closest('[data-save]')
  if (s) return guard(() => call(api.saveAttachment, +s.dataset.save))
})

// ---------- attachments view ----------
let exts = null
const att = { offset: 0, total: 0, bytes: 0, rows: [], selected: new Set(), gen: 0 }
const ATT_PAGE = 200
function renderExtOptions() {
  const sel = $('#aext')
  const v = sel.value
  sel.innerHTML =
    `<option value="">${esc(t('att.allTypes'))}</option>` +
    (exts || []).map((e) => `<option value="${esc(e.ext)}">.${esc(e.ext)}  (${fmtN(e.n)})</option>`).join('')
  sel.value = v
  if (sel.value !== v) sel.value = ''
}
async function initAttachments() {
  if (!exts) {
    const v = $('#aext').value
    exts = await call(api.extensions)
    renderExtOptions()
    $('#aext').value = v
  }
  loadAttachments(true)
}
function attFilter() {
  return { query: $('#aq').value.trim(), ext: $('#aext').value, sort: $('#asort').value }
}
function attRowHtml(a) {
  return `<tr data-id="${a.id}">
          <td class="c-chk"><input type="checkbox" data-chk="${a.id}" ${att.selected.has(a.id) ? 'checked' : ''}></td>
          <td title="${esc(a.filename)}"><span class="ext">${esc(a.extension || '?')}</span>${esc(a.filename)}</td>
          <td class="c-size">${fmtBytes(a.size)}</td>
          <td title="${esc(a.sender_email || '')}">${esc(a.sender_name || a.sender_email || '')}</td>
          <td><span class="msglink" data-msg="${a.message_id}" title="${esc(a.subject || '')}">${esc(a.subject || t('msg.noSubject'))}</span></td>
          <td class="c-date">${a.date ? dShort.format(new Date(a.date)) : ''}</td>
          <td class="c-act"><button class="btn small" data-open="${a.id}">${esc(t('common.open'))}</button> <button class="btn small" data-save="${a.id}">${esc(
    t('common.save')
  )}</button></td></tr>`
}
function renderAttMeta() {
  $('#attCount').textContent = t('att.count', { atts: t('count.attachments', { n: att.total }), size: fmtBytes(att.bytes) })
  $('#btnAttMore').classList.toggle('hidden', att.offset >= att.total)
  $('#btnAttMore').textContent = t('att.loadMoreLeft', { n: att.total - att.offset })
  updateSel()
}
async function loadAttachments(reset) {
  await guard(async () => {
    const gen = reset ? ++att.gen : att.gen
    if (reset) {
      att.offset = 0
      att.rows = []
      att.selected.clear()
      const c = await call(api.countAttachments, attFilter())
      if (gen !== att.gen) return
      att.total = c.n
      att.bytes = c.bytes
      $('#attBody').innerHTML = ''
    }
    const rows = await call(api.listAttachments, { ...attFilter(), offset: att.offset, limit: ATT_PAGE })
    if (gen !== att.gen) return
    att.rows.push(...rows)
    att.offset += rows.length
    $('#attBody').insertAdjacentHTML('beforeend', rows.map(attRowHtml).join(''))
    $('#attAll').checked = false
    renderAttMeta()
  })
}
function renderAttRows() {
  $('#attBody').innerHTML = att.rows.map(attRowHtml).join('')
  renderAttMeta()
}
function updateSel() {
  $('#btnSaveSel').disabled = !att.selected.size
  $('#btnSaveSel').textContent = att.selected.size ? t('att.saveNSelected', { n: att.selected.size }) : t('att.saveSelected')
}
updateSel()
$('#aq').addEventListener('input', debounce(() => loadAttachments(true), 250))
$('#aext').onchange = () => loadAttachments(true)
$('#asort').onchange = () => loadAttachments(true)
$('#btnAttMore').onclick = () => loadAttachments(false)
$('#attBody').addEventListener('click', (e) => {
  const c = e.target.closest('[data-chk]')
  if (c) {
    c.checked ? att.selected.add(+c.dataset.chk) : att.selected.delete(+c.dataset.chk)
    updateSel()
    return
  }
  const o = e.target.closest('[data-open]')
  if (o) return guard(() => call(api.openAttachment, +o.dataset.open))
  const s = e.target.closest('[data-save]')
  if (s) return guard(() => call(api.saveAttachment, +s.dataset.save))
  const m = e.target.closest('[data-msg]')
  if (m) {
    const id = +m.dataset.msg
    setView('mail')
    state.selected = id
    openMessage(id)
  }
})
$('#attAll').onchange = () => {
  for (const c of $$('[data-chk]')) {
    c.checked = $('#attAll').checked
    c.checked ? att.selected.add(+c.dataset.chk) : att.selected.delete(+c.dataset.chk)
  }
  updateSel()
}
$('#btnSaveSel').onclick = () => exportAttachments({ ids: [...att.selected] })
$('#btnSaveAll').onclick = () => exportAttachments(attFilter())

let unsubExport = null
let lastExport = null
function renderExportResult() {
  const r = lastExport
  if (!r) return
  const note = $('#exportNote')
  note.className = r.failed || r.unlinked ? 'note warn' : 'note'
  const parts = [`${r.cancelled ? `${t('exp.stopped')} ` : ''}${t('exp.saved', { n: r.files, size: fmtBytes(r.bytes), dir: r.dir })}`]
  if (r.duplicates) parts.push(t('exp.duplicates', { n: r.duplicates, size: fmtBytes(r.savedBytes) }))
  if (r.links + r.symlinks) parts.push(t('exp.links', { n: r.links + r.symlinks }))
  if (r.already) parts.push(t('exp.already', { n: r.already }))
  if (r.inline) parts.push(t('exp.inline', { n: r.inline }))
  if (r.unlinked) parts.push(t('exp.unlinked', { n: r.unlinked }))
  if (r.failed) parts.push(t('exp.failed', { n: r.failed, errors: r.errors.join('; ') }))
  note.textContent = parts.join(' ')
}
async function exportAttachments(filter) {
  const note = $('#exportNote')
  if (unsubExport) unsubExport()
  unsubExport = api.onExportProgress((p) => {
    note.className = 'note'
    note.innerHTML = `${esc(t('exp.progress', { done: p.done, total: p.total }))}${
      p.failed ? ` ${esc(t('exp.progressFailed', { n: p.failed }))}` : ''
    } <button class="link" id="expStop">${esc(t('exp.stop'))}</button>`
    const stop = $('#expStop')
    if (stop) stop.onclick = () => api.exportAttachments({ cancel: true })
    if (state.view !== 'attachments') toast(t('exp.toastProgress', { done: p.done, total: p.total }))
  })
  await guard(async () => {
    const r = await call(api.exportAttachments, { ...filter, layout: $('#alayout').value, dedupe: $('#adedupe').checked, skipInline: $('#askipinline').checked })
    if (!r) return
    lastExport = r
    renderExportResult()
    if (state.view !== 'attachments') toast(t('exp.toastDone', { n: r.files, dir: r.dir }))
  })
}

// ---------- insights ----------
let insightsLoaded = false
let lastStats = null
async function loadInsights() {
  if (insightsLoaded) return
  const root = $('#insights')
  root.innerHTML = `<div class="card span-12 muted">${esc(t('ins.loading'))}</div>`
  await guard(async () => {
    const s = await call(api.stats)
    insightsLoaded = true
    lastStats = s
    renderInsights(s)
  })
}
function tile(v, l, span = 'span-3', go = '') {
  const attrs = go ? ` clickable" data-go="${go}" tabindex="0" role="button` : ''
  const hint = go ? `<span class="go-hint">${esc(t('ins.viewHint'))}</span>` : ''
  return `<div class="card tile ${span}${attrs}">${hint}<div class="v">${v}</div><div class="l">${l}</div></div>`
}
// A chart card: id, i18n prefix for title/sub, optional table key and span.
function card(id, prefix, table, span) {
  const btn = table ? `<button class="link table-toggle" data-table="${table}">${esc(t('ins.showTable'))}</button>` : ''
  return `<div class="card ${span}" id="${id}">${btn}<h3>${esc(t(`${prefix}.title`))}</h3><div class="sub">${esc(t(`${prefix}.sub`))}</div><div class="plot"></div></div>`
}
// Clickable Insights tiles: open the attachment list, or jump to a card.
function tileAction(go) {
  if (go === 'dups') {
    $('#cDups')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    return
  }
  $('#aq').value = ''
  $('#aext').value = ''
  $('#asort').value = go === 'att-size' ? 'size_desc' : 'date_desc'
  setView('attachments')
}
function wireTiles(root) {
  for (const el of $$('.tile[data-go]', root)) {
    el.addEventListener('click', () => tileAction(el.dataset.go))
    el.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return
      e.preventDefault()
      tileAction(el.dataset.go)
    })
  }
}
const extLabel = (ext) => (ext === '(none)' ? t('ins.extNone') : `.${ext}`)
function renderInsights(s) {
  const tt = s.totals
  const range = tt.first && tt.last ? `${dShort.format(new Date(tt.first))} – ${dShort.format(new Date(tt.last))}` : '—'
  const root = $('#insights')
  root.innerHTML = [
    tile(fmtN(tt.messages), esc(t('ins.tile.items', { n: tt.messages }))),
    tile(fmtN(s.attachments.n), esc(t('ins.tile.attachments', { n: s.attachments.n, size: fmtBytes(s.attachments.bytes) })), 'span-3', 'att-list'),
    tile(fmtN(tt.senders), esc(t('ins.tile.senders', { n: tt.senders }))),
    tile(`<span style="font-size:16px">${esc(range)}</span>`, esc(t('ins.tile.dateRange'))),
    card('cMonth', 'ins.month', 'month', 'span-12 chart'),
    card('cSenders', 'ins.senders', 'senders', 'span-6'),
    card('cRcpts', 'ins.rcpts', 'rcpts', 'span-6'),
    card('cHeat', 'ins.heat', '', 'span-6'),
    card('cTypes', 'ins.types', 'types', 'span-6'),
    card('cFolders', 'ins.folders', '', 'span-12'),
    attachmentInsightsHtml(s.att, s.attachments)
  ].join('')
  wireTiles(root)

  monthChart($('#cMonth .plot'), s.perMonth)
  hbars(
    $('#cSenders .plot'),
    s.topSenders.map((r) => ({ label: r.name && r.name !== r.email ? r.name : r.email, title: r.email, n: r.n, tip: t('tip.messages', { n: r.n }), q: `from:"${r.email}"` }))
  )
  hbars(
    $('#cRcpts .plot'),
    s.topRecipients.map((r) => ({ label: r.name && r.name !== r.email ? r.name : r.email, title: r.email, n: r.n, tip: t('tip.messages', { n: r.n }), q: `to:"${r.email}"` }))
  )
  heatmap($('#cHeat .plot'), s.heat)
  hbars(
    $('#cTypes .plot'),
    s.types.map((r) => ({ label: extLabel(r.ext), title: t('tip.filesSize', { n: r.n, size: fmtBytes(r.bytes) }), n: r.n, ext: r.ext })),
    (d) => {
      setView('attachments')
      $('#aext').value = d.ext
      loadAttachments(true)
    }
  )
  hbars(
    $('#cFolders .plot'),
    s.folders.map((f) => ({ label: f.name, title: f.path, n: f.n, tip: t('tip.messages', { n: f.n }), folder: f.id })),
    (d) => {
      $('#q').value = ''
      state.query = ''
      selectFolder(d.folder)
    }
  )
  renderAttachmentInsights(s.att)
  const tables = {
    attYear: [[t('th.year'), t('th.attachments'), t('th.size')], s.att.byYear.map((r) => [r.year, fmtN(r.n), fmtBytes(r.bytes)])],
    attSize: [[t('th.sizeRange'), t('th.attachments'), t('th.totalSize')], s.att.sizeBuckets.map((r) => [sizeLabel(r), fmtN(r.n), fmtBytes(r.bytes)])],
    attTypes: [[t('th.type'), t('th.files'), t('th.totalSize')], s.att.typesBySize.map((r) => [extLabel(r.ext), fmtN(r.n), fmtBytes(r.bytes)])],
    attSenders: [[t('th.sender'), t('th.files'), t('th.totalSize')], s.att.sendersBySize.map((r) => [r.email, fmtN(r.n), fmtBytes(r.bytes)])],
    month: [[t('th.month'), t('th.messages')], s.perMonth.map((r) => [r.month, fmtN(r.n)])],
    senders: [[t('th.sender'), t('th.messages')], s.topSenders.map((r) => [r.email, fmtN(r.n)])],
    rcpts: [[t('th.recipient'), t('th.messages')], s.topRecipients.map((r) => [r.email, fmtN(r.n)])],
    types: [[t('th.type'), t('th.files')], s.types.map((r) => [`${extLabel(r.ext)} (${fmtBytes(r.bytes)})`, fmtN(r.n)])]
  }
  for (const b of $$('[data-table]', root)) {
    b.onclick = () => {
      const c = b.closest('.card')
      const plot = $('.plot', c)
      const tbl = $('.datatable-wrap', c)
      if (tbl) {
        tbl.remove()
        plot.classList.remove('hidden')
        b.textContent = t('ins.showTable')
        return
      }
      const [head, rows] = tables[b.dataset.table]
      plot.classList.add('hidden')
      c.insertAdjacentHTML(
        'beforeend',
        `<div class="datatable-wrap"><table class="data"><tr>${head.map((h) => `<th>${esc(h)}</th>`).join('')}</tr>${rows
          .map((r) => `<tr>${r.map((x) => `<td>${esc(x)}</td>`).join('')}</tr>`)
          .join('')}</table></div>`
      )
      b.textContent = t('ins.showChart')
    }
  }
}

function monthChart(el, data) {
  if (!data.length) {
    el.innerHTML = `<div class="muted">${esc(t('ins.noDated'))}</div>`
    return
  }
  // fill missing months with zero
  const months = []
  const map = new Map(data.map((d) => [d.month, d.n]))
  let [y, m] = data[0].month.split('-').map(Number)
  const [ey, em] = data[data.length - 1].month.split('-').map(Number)
  while (y < ey || (y === ey && m <= em)) {
    const k = `${y}-${String(m).padStart(2, '0')}`
    months.push({ month: k, n: map.get(k) || 0 })
    if (++m > 12) {
      m = 1
      y++
    }
  }
  const W = Math.max(el.clientWidth || 900, 300)
  const H = 220
  const pad = { l: 44, r: 8, t: 10, b: 26 }
  const iw = W - pad.l - pad.r
  const ih = H - pad.t - pad.b
  const max = Math.max(...months.map((d) => d.n), 1)
  const step = niceStep(max)
  const top = Math.ceil(max / step) * step
  const bw = iw / months.length
  const gap = bw > 6 ? 2 : bw > 3 ? 1 : 0
  const parts = [`<svg viewBox="0 0 ${W} ${H}" height="${H}" role="img" aria-label="${esc(t('ins.month.title'))}">`]
  parts.push('<g class="grid">')
  for (let v = 0; v <= top; v += step) {
    const yy = pad.t + ih - (v / top) * ih
    parts.push(`<line x1="${pad.l}" x2="${W - pad.r}" y1="${yy}" y2="${yy}"/><text x="${pad.l - 6}" y="${yy + 4}" text-anchor="end">${fmtN(v)}</text>`)
  }
  parts.push('</g>')
  const labelEvery = Math.ceil(months.length / Math.max(1, Math.floor(iw / 60)))
  months.forEach((d, i) => {
    const x = pad.l + i * bw
    const h = (d.n / top) * ih
    const yy = pad.t + ih - h
    const w = Math.max(1, bw - gap)
    const r = Math.min(4, w / 2, h)
    // rounded top, square base
    if (h > 0)
      parts.push(
        `<path class="bar" d="M${x},${pad.t + ih} V${yy + r} Q${x},${yy} ${x + r},${yy} H${x + w - r} Q${x + w},${yy} ${x + w},${yy + r} V${pad.t + ih} Z"/>`
      )
    parts.push(`<rect class="hit" data-i="${i}" x="${x}" y="${pad.t}" width="${bw}" height="${ih}" fill="transparent" style="cursor:pointer"/>`)
    const [yr, mo] = d.month.split('-')
    if (i % labelEvery === 0) {
      const lab = labelEvery >= 12 || mo === '01' || i === 0 ? (labelEvery >= 12 ? yr : `${monthName(+mo)} ${yr}`) : monthName(+mo)
      parts.push(`<text x="${x + bw / 2}" y="${H - 8}" text-anchor="middle">${esc(lab)}</text>`)
    }
  })
  parts.push('</svg>')
  el.innerHTML = parts.join('')
  for (const r of $$('.hit', el)) {
    const d = months[+r.dataset.i]
    r.addEventListener('mousemove', (e) => {
      const [yr, mo] = d.month.split('-')
      showTip(`<b>${esc(monthName(+mo))} ${yr}</b><br>${esc(t('tip.messages', { n: d.n }))}`, e)
    })
    r.addEventListener('mouseleave', hideTip)
    r.addEventListener('click', () => {
      hideTip()
      const [yr, mo] = d.month.split('-').map(Number)
      const next = mo === 12 ? `${yr + 1}-01-01` : `${yr}-${String(mo + 1).padStart(2, '0')}-01`
      searchFor(`after:${d.month}-01 before:${next}`)
    })
  }
}
function niceStep(max) {
  const raw = max / 4
  const p = Math.pow(10, Math.floor(Math.log10(raw)))
  const n = raw / p
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p
}

function hbars(el, rows, onClick) {
  if (!rows.length) {
    el.innerHTML = `<div class="muted">${esc(t('ins.nothing'))}</div>`
    return
  }
  const max = Math.max(...rows.map((r) => r.n), 1)
  el.innerHTML = `<div class="hbars">${rows
    .map(
      (r, i) => `<div class="hl" data-i="${i}" title="${esc(r.title || r.label)}">${esc(r.label)}</div>
      <div class="ht" data-i="${i}"><div class="hb ${r.n ? '' : 'zero'}" style="width:${(r.n / max) * 100}%"></div></div>
      <div class="hv">${r.vt ?? fmtN(r.n)}</div>`
    )
    .join('')}</div>`
  const click = onClick === false ? null : onClick || ((d) => d.q && searchFor(d.q))
  if (!click) el.querySelector('.hbars').classList.add('static')
  for (const n of $$('[data-i]', el)) {
    const d = rows[+n.dataset.i]
    if (click)
      n.addEventListener('click', () => {
        hideTip()
        click(d)
      })
    if (n.classList.contains('ht')) {
      n.addEventListener('mousemove', (e) => showTip(`<b>${esc(d.title || d.label)}</b><br>${esc(d.tip ?? fmtN(d.n))}`, e))
      n.addEventListener('mouseleave', hideTip)
    }
  }
}

// ---------- attachment insights ----------
function sizeLabel(b) {
  if (!b.lo) return t('ins.sizeUnder', { size: fmtBytesShort(b.hi) })
  if (b.hi >= Number.MAX_SAFE_INTEGER) return t('ins.sizeOver', { size: fmtBytesShort(b.lo) })
  return `${fmtBytesShort(b.lo)}–${fmtBytesShort(b.hi)}`
}
function attachmentInsightsHtml(a, totals) {
  const avg = totals.n ? totals.bytes / totals.n : 0
  const dupTile = a.hashed
    ? tile(fmtBytes(a.duplicates.dup_bytes), esc(t('ins.tile.dups', { n: a.duplicates.dup_files })), 'span-3', a.topDuplicates.length ? 'dups' : '')
    : tile(`<span style="font-size:16px">${esc(t('ins.tile.notChecked'))}</span>`, `<button class="link" id="btnHashes">${esc(t('ins.findDups'))}</button>`)
  return [
    `<h2 class="span-12 section-title">${esc(t('ins.att.section'))}</h2>`,
    tile(fmtBytes(totals.bytes), esc(t('ins.tile.total', { n: totals.n })), 'span-3', 'att-list'),
    tile(fmtBytes(avg), esc(t('ins.tile.avg')), 'span-3', 'att-size'),
    dupTile,
    tile(fmtBytes(a.inline.bytes), esc(t('ins.tile.inline', { n: a.inline.n }))),
    card('cAttYear', 'ins.attYear', 'attYear', 'span-12 chart'),
    card('cAttSize', 'ins.attSize', 'attSize', 'span-6'),
    card('cAttTypes', 'ins.attTypes', 'attTypes', 'span-6'),
    card('cAttSenders', 'ins.attSenders', 'attSenders', 'span-12'),
    card('cLargest', 'ins.largest', '', 'span-6'),
    card('cOldest', 'ins.oldest', '', 'span-6'),
    a.topDuplicates.length ? card('cDups', 'ins.dups', '', 'span-12') : ''
  ].join('')
}

function renderAttachmentInsights(a) {
  vbars(
    $('#cAttYear .plot'),
    a.byYear.map((r) => ({ label: r.year, value: r.bytes, tip: `<b>${esc(r.year)}</b><br>${esc(t('tip.sizeInFiles', { n: r.n, size: fmtBytes(r.bytes) }))}` })),
    fmtBytes
  )
  hbars(
    $('#cAttSize .plot'),
    a.sizeBuckets.map((b) => ({ label: sizeLabel(b), n: b.n, tip: t('tip.filesTotal', { n: b.n, size: fmtBytes(b.bytes) }) })),
    false
  )
  hbars(
    $('#cAttTypes .plot'),
    a.typesBySize.map((r) => ({ label: extLabel(r.ext), n: r.bytes, vt: fmtBytes(r.bytes), tip: t('tip.sizeInFiles', { n: r.n, size: fmtBytes(r.bytes) }), ext: r.ext })),
    (d) => {
      setView('attachments')
      $('#aext').value = d.ext === '(none)' ? '' : d.ext
      $('#asort').value = 'size_desc'
      loadAttachments(true)
    }
  )
  hbars(
    $('#cAttSenders .plot'),
    a.sendersBySize.map((r) => {
      const email = r.email && r.email.startsWith('/') ? '' : r.email
      return {
        label: r.name && r.name !== r.email ? r.name : r.email,
        title: email || r.name,
        n: r.bytes,
        vt: fmtBytes(r.bytes),
        tip: t('tip.sizeInFiles', { n: r.n, size: fmtBytes(r.bytes) }),
        q: `from:"${email || r.name}" has:attachment`
      }
    })
  )
  fileList($('#cLargest .plot'), a.largest)
  fileList($('#cOldest .plot'), a.oldest)
  if ($('#cDups'))
    $('#cDups .plot').innerHTML = `<table class="data files"><tr><th>${esc(t('th.file'))}</th><th>${esc(t('th.copies'))}</th><th>${esc(t('th.sizeEach'))}</th><th>${esc(
      t('th.extra')
    )}</th></tr>${a.topDuplicates
      .map((d) => `<tr><td title="${esc(d.filename)}">${esc(d.filename)}</td><td>${fmtN(d.copies)}</td><td>${fmtBytes(d.size)}</td><td>${fmtBytes(d.wasted)}</td></tr>`)
      .join('')}</table>`
  const hb = $('#btnHashes')
  if (hb)
    hb.onclick = () =>
      guard(async () => {
        hb.disabled = true
        hb.textContent = t('ins.checking')
        await call(api.computeHashes)
        insightsLoaded = false
        loadInsights()
      })
}

function fileList(el, rows) {
  if (!rows.length) {
    el.innerHTML = `<div class="muted">${esc(t('ins.noAtts'))}</div>`
    return
  }
  el.innerHTML = `<table class="data files"><tr><th>${esc(t('th.file'))}</th><th>${esc(t('th.size'))}</th><th>${esc(t('th.date'))}</th><th></th></tr>${rows
    .map(
      (r) => `<tr><td title="${esc(r.filename)}"><span class="fname">${esc(r.filename)}</span>
        <span class="msglink small" data-msg="${r.message_id}" title="${esc(r.subject || '')}">${esc(r.sender_name || r.sender_email || '')} · ${esc(
        r.subject || t('msg.noSubject')
      )}</span></td>
        <td>${fmtBytes(r.size)}</td><td>${r.date ? dShort.format(new Date(r.date)) : ''}</td>
        <td class="acts"><button class="btn small" data-open="${r.id}">${esc(t('common.open'))}</button> <button class="btn small" data-save="${r.id}">${esc(
        t('common.save')
      )}</button></td></tr>`
    )
    .join('')}</table>`
  el.onclick = (e) => {
    const o = e.target.closest('[data-open]')
    if (o) return guard(() => call(api.openAttachment, +o.dataset.open))
    const sv = e.target.closest('[data-save]')
    if (sv) return guard(() => call(api.saveAttachment, +sv.dataset.save))
    const m = e.target.closest('[data-msg]')
    if (m) {
      const id = +m.dataset.msg
      setView('mail')
      state.selected = id
      openMessage(id)
    }
  }
}

function vbars(el, items, fmt) {
  if (!items.length) {
    el.innerHTML = `<div class="muted">${esc(t('ins.noDatedAtts'))}</div>`
    return
  }
  const W = Math.max(el.clientWidth || 900, 300)
  const H = 200
  const pad = { l: 64, r: 8, t: 10, b: 24 }
  const iw = W - pad.l - pad.r
  const ih = H - pad.t - pad.b
  const max = Math.max(...items.map((d) => d.value), 1)
  const step = niceStep(max)
  const top = Math.ceil(max / step) * step
  const bw = iw / items.length
  const gap = bw > 6 ? 2 : 0
  const parts = [`<svg viewBox="0 0 ${W} ${H}" height="${H}" role="img" aria-label="${esc(t('ins.attYear.title'))}">`, '<g class="grid">']
  for (let v = 0; v <= top; v += step) {
    const y = pad.t + ih - (v / top) * ih
    parts.push(`<line x1="${pad.l}" x2="${W - pad.r}" y1="${y}" y2="${y}"/><text x="${pad.l - 6}" y="${y + 4}" text-anchor="end">${esc(fmt(v))}</text>`)
  }
  parts.push('</g>')
  const barW = Math.min(bw - gap, 64)
  const labelEvery = Math.ceil(items.length / Math.max(1, Math.floor(iw / 44)))
  items.forEach((d, i) => {
    const x = pad.l + i * bw + (bw - barW) / 2
    const h = (d.value / top) * ih
    const y = pad.t + ih - h
    const r = Math.min(4, barW / 2, h)
    if (h > 0) parts.push(`<path class="bar" d="M${x},${pad.t + ih} V${y + r} Q${x},${y} ${x + r},${y} H${x + barW - r} Q${x + barW},${y} ${x + barW},${y + r} V${pad.t + ih} Z"/>`)
    parts.push(`<rect class="hit" data-i="${i}" x="${pad.l + i * bw}" y="${pad.t}" width="${bw}" height="${ih}" fill="transparent"/>`)
    if (i % labelEvery === 0) parts.push(`<text x="${pad.l + i * bw + bw / 2}" y="${H - 6}" text-anchor="middle">${esc(d.label)}</text>`)
  })
  parts.push('</svg>')
  el.innerHTML = parts.join('')
  for (const r of $$('.hit', el)) {
    const d = items[+r.dataset.i]
    r.addEventListener('mousemove', (e) => showTip(d.tip, e))
    r.addEventListener('mouseleave', hideTip)
  }
}

function heatmap(el, cells) {
  const grid = Array.from({ length: 7 }, () => new Array(24).fill(0))
  for (const c of cells) if (c.dow != null && c.hour != null) grid[c.dow][c.hour] = c.n
  const max = Math.max(1, ...grid.flat())
  const steps = ['--seq-0', '--seq-1', '--seq-2', '--seq-3', '--seq-4', '--seq-5']
  const bucket = (n) => (n === 0 ? 0 : Math.min(5, 1 + Math.floor((n / max) * 4.999)))
  const order = [1, 2, 3, 4, 5, 6, 0]
  const out = ['<div class="heat"><div></div>']
  for (let h = 0; h < 24; h++) out.push(`<div class="hh">${h % 3 === 0 ? h : ''}</div>`)
  for (const d of order) {
    out.push(`<div class="dl">${esc(dayName(d))}</div>`)
    for (let h = 0; h < 24; h++) {
      const n = grid[d][h]
      out.push(`<div class="cell" data-d="${d}" data-h="${h}" style="background:var(${steps[bucket(n)]})"></div>`)
    }
  }
  out.push('</div>')
  out.push(
    `<div class="legend-seq">${esc(t('ins.heat.fewer'))} ${steps.map((s) => `<span class="sw" style="background:var(${s})"></span>`).join('')} ${esc(
      t('ins.heat.more')
    )} <span class="grow"></span> ${esc(t('ins.heat.busiest', { n: max }))}</div>`
  )
  el.innerHTML = out.join('')
  for (const c of $$('.cell', el)) {
    const d = +c.dataset.d
    const h = +c.dataset.h
    c.addEventListener('mousemove', (e) =>
      showTip(`<b>${esc(dayName(d))} ${String(h).padStart(2, '0')}:00–${String(h).padStart(2, '0')}:59</b><br>${esc(t('tip.messages', { n: grid[d][h] }))}`, e)
    )
    c.addEventListener('mouseleave', hideTip)
  }
}

// ---------- re-render after a language change ----------
function rerenderAll() {
  setFormats()
  applyI18n()
  loadRecent()
  if (imp.pst && !$('#importSetup').classList.contains('hidden')) renderImportSetup()
  setCancelLabel()
  updateSel()
  if (imp.last) renderProgress(imp.last)
  if (state.meta) {
    renderDbHeader()
    renderTree()
    renderListHead()
    if (state.total) renderRows()
    else renderListEmpty()
    renderReader()
    if (exts) renderExtOptions()
    renderAttRows()
    renderExportResult()
    if (insightsLoaded && lastStats) renderInsights(lastStats)
    else if (state.view === 'insights') {
      insightsLoaded = false
      loadInsights()
    }
  }
  renderSettingsPanel()
}

// ---------- settings panel ----------
const modal = $('#settingsModal')
let modalOpener = null
function renderSettingsPanel() {
  for (const b of $$('[data-theme-opt]', modal)) {
    const on = b.dataset.themeOpt === settings.theme
    b.classList.toggle('on', on)
    b.setAttribute('aria-pressed', on ? 'true' : 'false')
  }
  $('#setLang').value = settings.language
}
function openSettings() {
  if (!modal.classList.contains('hidden')) return
  modalOpener = document.activeElement
  renderSettingsPanel()
  modal.classList.remove('hidden')
  const on = $('[data-theme-opt].on', modal) || $('[data-theme-opt]', modal)
  on.focus()
}
function closeSettings() {
  modal.classList.add('hidden')
  if (modalOpener && document.body.contains(modalOpener)) modalOpener.focus()
  modalOpener = null
}
async function saveSetting(patch) {
  const langChanged = patch.language && patch.language !== settings.language
  const themeChanged = patch.theme && patch.theme !== settings.theme
  Object.assign(settings, patch)
  if (themeChanged) {
    applyTheme()
    if (current) renderReader()
  }
  if (langChanged) rerenderAll()
  else renderSettingsPanel()
  await guard(async () => {
    const saved = await call(api.setSettings, patch)
    settings.theme = saved.theme
    settings.language = saved.language
  })
}
$('#btnSettings').onclick = openSettings
$('#btnSettingsWelcome').onclick = openSettings
$('#btnSettingsClose').onclick = closeSettings
modal.addEventListener('click', (e) => {
  if (e.target === modal) closeSettings()
  const b = e.target.closest('[data-theme-opt]')
  if (b) saveSetting({ theme: b.dataset.themeOpt })
})
$('#setLang').onchange = () => saveSetting({ language: $('#setLang').value })
modal.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    e.preventDefault()
    closeSettings()
    return
  }
  if (e.key !== 'Tab') return
  // Keep focus inside the panel.
  const f = $$('button, select', modal).filter((x) => !x.disabled)
  const first = f[0]
  const last = f[f.length - 1]
  if (e.shiftKey && document.activeElement === first) {
    e.preventDefault()
    last.focus()
  } else if (!e.shiftKey && document.activeElement === last) {
    e.preventDefault()
    first.focus()
  }
})
// Follow the OS when the theme is "System".
darkQuery.addEventListener('change', () => {
  if (settings.theme === 'system' && current) renderReader()
})

// ---------- menu ----------
if (window.api && api.onMenu)
  api.onMenu((cmd) => {
    if (cmd === 'import') beginImport()
    else if (cmd === 'open') $('#btnOpenDb').click()
    else if (cmd === 'settings') openSettings()
  })

loadRecent()
