'use strict'
/* global api */

// ---------- tiny helpers ----------
const $ = (s, el = document) => el.querySelector(s)
const $$ = (s, el = document) => [...el.querySelectorAll(s)]
const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
const nf = new Intl.NumberFormat()
const fmtN = (n) => nf.format(n || 0)
function fmtBytes(b) {
  if (!b) return '0 B'
  const u = ['B', 'KB', 'MB', 'GB', 'TB']
  let i = 0
  while (b >= 1024 && i < u.length - 1) {
    b /= 1024
    i++
  }
  return `${b < 10 && i ? b.toFixed(1) : Math.round(b)} ${u[i]}`
}
function fmtDur(s) {
  if (s == null || !isFinite(s)) return '–'
  s = Math.round(s)
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m ${s % 60}s`
  return `${Math.floor(m / 60)}h ${m % 60}m`
}
const dShort = new Intl.DateTimeFormat(undefined, { year: 'numeric', month: 'short', day: 'numeric' })
const dTime = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' })
const dFull = new Intl.DateTimeFormat(undefined, { dateStyle: 'full', timeStyle: 'short' })
function fmtListDate(ms) {
  if (!ms) return ''
  const d = new Date(ms)
  const now = new Date()
  if (d.toDateString() === now.toDateString()) return dTime.format(d)
  return dShort.format(d)
}
async function call(fn, ...args) {
  const r = await fn(...args)
  if (!r.ok) throw new Error(r.error)
  return r.value
}
let toastTimer
function toast(msg, isErr) {
  const t = $('#toast')
  t.textContent = msg
  t.classList.toggle('err', !!isErr)
  t.classList.remove('hidden')
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => t.classList.add('hidden'), isErr ? 6000 : 3000)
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
  let t
  return (...a) => {
    clearTimeout(t)
    t = setTimeout(() => fn(...a), ms)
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
        <div class="r-path">${esc(r.path)}</div></div><button class="r-x" title="Remove from list" data-forget="${esc(r.path)}">×</button></li>`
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
const imp = { pst: null, db: null, running: false }
async function beginImport() {
  await guard(async () => {
    const pst = await call(api.pickPst)
    if (!pst) return
    imp.pst = pst
    imp.db = { path: pst.defaultDb, free: pst.free }
    $('#pstBox').textContent = `${pst.path}  (${fmtBytes(pst.size)})`
    $('#dbBox').textContent = imp.db.path
    $('#importSetup').classList.remove('hidden')
    $('#importRun').classList.add('hidden')
    updateSpaceNote()
    show('importer')
  })
}
function updateSpaceNote() {
  const n = $('#spaceNote')
  const store = $('#optStore').checked
  const need = imp.pst.size * (store ? 1.3 : 0.4)
  if (imp.db.free != null && imp.db.free < need) {
    n.className = 'note warn'
    n.textContent = `Only ${fmtBytes(imp.db.free)} free where the database will be saved; about ${fmtBytes(need)} may be needed.`
  } else {
    n.className = 'note'
    n.textContent = `Expected database size: about ${fmtBytes(need)}${imp.db.free != null ? ` (${fmtBytes(imp.db.free)} free)` : ''}.`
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
$('#btnImportGo').onclick = () =>
  guard(async () => {
    $('#importSetup').classList.add('hidden')
    $('#importRun').classList.remove('hidden')
    $('#impResult').classList.add('hidden')
    $('#btnImportOpen').classList.add('hidden')
    $('#btnImportCancel').classList.remove('hidden')
    $('#btnImportCancel').disabled = false
    $('#btnImportCancel').textContent = 'Stop import'
    $('.progress').classList.add('indeterminate')
    $('#impPhase').textContent = 'Starting…'
    $('#impPct').textContent = ''
    for (const id of ['impItems', 'impAtts', 'impRate', 'impEta']) $(`#${id}`).textContent = '–'
    imp.running = true
    await call(api.startImport, { pstPath: imp.pst.path, dbPath: imp.db.path, storeAttachments: $('#optStore').checked })
  })
$('#btnImportCancel').onclick = () => {
  $('#btnImportCancel').disabled = true
  $('#btnImportCancel').textContent = 'Stopping…'
  api.cancelImport()
}
$('#btnImportOpen').onclick = () => openDatabase(imp.db.path)

api.onImportProgress((p) => {
  const bar = $('#impBar')
  const prog = $('.progress')
  if (p.phase === 'opening' || p.phase === 'scanning') {
    $('#impPhase').textContent = p.message
    prog.classList.add('indeterminate')
  } else if (p.phase === 'importing') {
    prog.classList.remove('indeterminate')
    const pct = p.total ? Math.min(100, (p.done / p.total) * 100) : 0
    bar.style.width = `${pct}%`
    $('#impPhase').textContent = 'Importing messages'
    $('#impPct').textContent = `${pct.toFixed(1)}%`
    $('#impItems').textContent = `${fmtN(p.done)} / ${fmtN(p.total)}`
    $('#impAtts').textContent = fmtN(p.attachments)
    $('#impRate').textContent = `${fmtN(Math.round(p.rate))}/s`
    $('#impEta').textContent = fmtDur(p.eta)
    $('#impFolder').textContent = p.folder ? `In folder: ${p.folder}${p.errors ? `  ·  ${fmtN(p.errors)} items skipped` : ''}` : ''
  } else if (p.phase === 'indexing') {
    $('#impPhase').textContent = p.message
    prog.classList.add('indeterminate')
    $('#btnImportCancel').disabled = true
  } else if (p.phase === 'done') {
    imp.running = false
    prog.classList.remove('indeterminate')
    bar.style.width = '100%'
    $('#impPhase').textContent = p.cancelled ? 'Import stopped' : 'Import complete'
    $('#impPct').textContent = ''
    $('#impItems').textContent = fmtN(p.messages)
    $('#impAtts').textContent = fmtN(p.attachments)
    $('#impEta').textContent = '–'
    $('#impFolder').textContent = ''
    const r = $('#impResult')
    r.className = p.errors ? 'note warn' : 'note'
    r.innerHTML =
      `${p.cancelled ? 'Stopped early: what was imported so far is saved and searchable. ' : ''}` +
      `Imported ${fmtN(p.messages)} items and ${fmtN(p.attachments)} attachments (${fmtBytes(p.attachmentBytes)}) in ${fmtDur(p.seconds)}.` +
      (p.errors ? `<br>${fmtN(p.errors)} damaged items could not be read and were skipped.` : '')
    $('#btnImportCancel').classList.add('hidden')
    $('#btnImportOpen').classList.remove('hidden')
  } else if (p.phase === 'error' || (p.phase === 'exited' && imp.running)) {
    imp.running = false
    prog.classList.remove('indeterminate')
    $('#impPhase').textContent = 'Import failed'
    const r = $('#impResult')
    r.className = 'note warn'
    r.textContent = p.error || `The import process stopped unexpectedly (code ${p.code}).`
    $('#btnImportCancel').classList.add('hidden')
    $('#btnImportOpen').classList.add('hidden')
    const back = document.createElement('button')
    back.className = 'btn'
    back.textContent = 'Back'
    back.onclick = () => {
      back.remove()
      show('welcome')
      loadRecent()
    }
    $('#importRun .actions').prepend(back)
  }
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
  gen: 0
}

async function openDatabase(p) {
  await guard(async () => {
    const meta = await call(api.openDb, p)
    state.meta = meta
    $('#dbName').textContent = meta.pst_name || 'Mailbox'
    $('#dbSub').textContent = `${fmtN(+meta.message_count)} items · ${fmtBytes(+meta.db_size)}${meta.status === 'partial' ? ' · partial import' : ''}`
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
    renderTree()
    show('app')
    setView('mail')
    refreshList()
    exts = null
    insightsLoaded = false
  })
}
$('#btnClose').onclick = async () => {
  await call(api.closeDb)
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
    `<div class="tnode ${state.folderId === null ? 'active' : ''}" data-id=""><span class="tw"></span><span class="tn">All mail</span><span class="tc">${fmtN(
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
    innerEl.style.height = '0px'
    innerEl.innerHTML = `<div class="list-empty">That search couldn't be understood.<br><span class="small">${esc(e.message)}</span></div>`
    $('#listCount').textContent = ''
    return
  }
  if (gen !== state.gen) return
  state.total = total
  const f = state.folderMap.get(params.folderId)
  $('#listTitle').textContent = state.query ? `Results${f ? ` in ${f.name}` : ''}` : f ? f.name : 'All mail'
  $('#listCount').textContent = `${fmtN(total)} ${total === 1 ? 'item' : 'items'}`
  innerEl.style.height = `${total * ROW}px`
  innerEl.innerHTML = total ? '' : `<div class="list-empty">${state.query ? 'No messages match this search.' : 'This folder is empty.'}</div>`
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
      html.push(`<div class="mrow placeholder" style="top:${y}px"><div class="r1"><span class="from">Loading…</span></div></div>`)
      continue
    }
    const sel = state.selected === m.id
    const unread = m.is_read === 0
    html.push(`<div class="mrow ${sel ? 'sel' : ''} ${unread ? 'unread' : ''}" data-i="${i}" data-id="${m.id}" style="top:${y}px">
      <div class="r1"><span class="from">${esc(m.sender_name || m.sender_email || '(no sender)')}</span>
      ${m.has_attachments ? `<span class="clip" title="${m.attachment_count} attachment(s)">📎 ${m.attachment_count}</span>` : ''}
      <span class="date">${fmtListDate(m.date)}</span></div>
      <div class="subj">${esc(m.subject || '(no subject)')}</div>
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
  if (state.query && state.sort === 'date_desc' && !state.userSorted) {
    /* keep newest-first by default; users can pick Best match */
  }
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
  const to = recipientLine(m, 1, m.display_to)
  const cc = recipientLine(m, 2, m.display_cc)
  const bcc = recipientLine(m, 3, m.display_bcc)
  const visibleAtts = m.attachments.filter((a) => !a.inline)
  const hasRemote = m.body_html && /<img[^>]+src=["']?https?:/i.test(m.body_html)
  $('#reader').innerHTML = `
    <div class="rhead">
      <h2 class="rsubj">${esc(m.subject || '(no subject)')}</h2>
      <div class="rmeta">
        <span class="k">From</span><span class="v">${quoteName(m.sender_name, m.sender_email)}</span>
        ${to ? `<span class="k">To</span><span class="v clamp" data-clamp>${to}</span>` : ''}
        ${cc ? `<span class="k">Cc</span><span class="v clamp" data-clamp>${cc}</span>` : ''}
        ${bcc ? `<span class="k">Bcc</span><span class="v clamp" data-clamp>${bcc}</span>` : ''}
        <span class="k">Date</span><span class="v">${m.date ? esc(dFull.format(new Date(m.date))) : '—'}</span>
        <span class="k">Folder</span><span class="v muted">${esc(m.folder_path)}</span>
      </div>
      <div class="ractions">
        <button class="btn small" id="rEml">Save as .eml</button>
        ${m.headers ? '<button class="btn small" id="rHdr">Headers</button>' : ''}
        ${m.sender_email ? `<button class="btn small" id="rFrom">More from this sender</button>` : ''}
        ${m.conversation_topic ? `<button class="btn small" id="rThread">Same conversation</button>` : ''}
      </div>
    </div>
    <pre class="headers hidden" id="rHeaders">${esc(m.headers || '')}</pre>
    ${
      visibleAtts.length
        ? `<div class="chips">${visibleAtts
            .map(
              (a) => `<div class="chip" title="${esc(a.filename)}"><span class="cn" data-open="${a.id}">${esc(a.filename)}</span>
              <span class="cs">${fmtBytes(a.size)}</span><button data-save="${a.id}" title="Save to disk">Save</button></div>`
            )
            .join('')}${visibleAtts.length > 1 ? `<button class="btn small" id="rSaveAll">Save all ${visibleAtts.length}</button>` : ''}</div>`
        : ''
    }
    ${hasRemote && !m.remote ? `<div class="banner">Remote images are blocked to protect your privacy. <button class="link" id="rRemote">Load images</button></div>` : ''}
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
      el.title = 'Click to show all'
      el.onclick = () => el.classList.toggle('open')
    }
  }
}
function bodyDoc(m) {
  const imgSrc = m.remote ? 'data: https: http:' : 'data:'
  const csp = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${imgSrc}; style-src 'unsafe-inline'; font-src data:">`
  const base = '<base target="_blank">'
  const dark = matchMedia('(prefers-color-scheme: dark)').matches
  if (m.body_html) {
    let html = m.body_html
    // Strip any scripts/forms defensively; the sandbox already blocks them.
    html = html.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<meta[^>]+http-equiv[^>]*>/gi, '')
    const head = `${csp}${base}<style>body{margin:16px 20px;font:14px/1.5 -apple-system,Segoe UI,Roboto,Arial,sans-serif;color:#222;background:#fff;word-wrap:break-word}img{max-width:100%;height:auto}</style>`
    if (/<head[^>]*>/i.test(html)) return html.replace(/<head[^>]*>/i, (h) => `${h}${head}`)
    return `<!doctype html><html><head>${head}</head><body>${html}</body></html>`
  }
  const text = esc(m.body_text || '(no content)').replace(/(https?:\/\/[^\s<>"']+)/g, '<a href="$1">$1</a>')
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
const att = { offset: 0, total: 0, rows: [], selected: new Set(), gen: 0 }
const ATT_PAGE = 200
async function initAttachments() {
  if (!exts) {
    exts = await call(api.extensions)
    $('#aext').innerHTML =
      '<option value="">All types</option>' + exts.map((e) => `<option value="${esc(e.ext)}">.${esc(e.ext)}  (${fmtN(e.n)})</option>`).join('')
  }
  loadAttachments(true)
}
function attFilter() {
  return { query: $('#aq').value.trim(), ext: $('#aext').value, sort: $('#asort').value }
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
      $('#attCount').textContent = `${fmtN(c.n)} attachments · ${fmtBytes(c.bytes)}`
      $('#attBody').innerHTML = ''
    }
    const rows = await call(api.listAttachments, { ...attFilter(), offset: att.offset, limit: ATT_PAGE })
    if (gen !== att.gen) return
    att.rows.push(...rows)
    att.offset += rows.length
    $('#attBody').insertAdjacentHTML(
      'beforeend',
      rows
        .map(
          (a) => `<tr data-id="${a.id}">
          <td class="c-chk"><input type="checkbox" data-chk="${a.id}"></td>
          <td title="${esc(a.filename)}"><span class="ext">${esc(a.extension || '?')}</span>${esc(a.filename)}</td>
          <td class="c-size">${fmtBytes(a.size)}</td>
          <td title="${esc(a.sender_email || '')}">${esc(a.sender_name || a.sender_email || '')}</td>
          <td><span class="msglink" data-msg="${a.message_id}" title="${esc(a.subject || '')}">${esc(a.subject || '(no subject)')}</span></td>
          <td class="c-date">${a.date ? dShort.format(new Date(a.date)) : ''}</td>
          <td class="c-act"><button class="btn small" data-open="${a.id}">Open</button> <button class="btn small" data-save="${a.id}">Save</button></td></tr>`
        )
        .join('')
    )
    $('#btnAttMore').classList.toggle('hidden', att.offset >= att.total)
    $('#btnAttMore').textContent = `Load more (${fmtN(att.total - att.offset)} left)`
    $('#attAll').checked = false
    updateSel()
  })
}
function updateSel() {
  $('#btnSaveSel').disabled = !att.selected.size
  $('#btnSaveSel').textContent = att.selected.size ? `Save ${fmtN(att.selected.size)} selected` : 'Save selected'
}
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
async function exportAttachments(filter) {
  const note = $('#exportNote')
  if (unsubExport) unsubExport()
  unsubExport = api.onExportProgress((p) => {
    note.className = 'note'
    note.innerHTML = `Saving attachments… ${fmtN(p.done)} of ${fmtN(p.total)}${p.failed ? ` (${fmtN(p.failed)} failed)` : ''} <button class="link" id="expStop">Stop</button>`
    const stop = $('#expStop')
    if (stop) stop.onclick = () => api.exportAttachments({ cancel: true })
    if (state.view !== 'attachments') toast(`Saving attachments… ${p.done}/${p.total}`)
  })
  await guard(async () => {
    const r = await call(api.exportAttachments, { ...filter, layout: $('#alayout').value, dedupe: $('#adedupe').checked, skipInline: $('#askipinline').checked })
    if (!r) return
    note.className = r.failed || r.unlinked ? 'note warn' : 'note'
    const parts = [`${r.cancelled ? 'Stopped. ' : ''}Saved ${fmtN(r.files)} files (${fmtBytes(r.bytes)}) to ${r.dir}.`]
    if (r.duplicates) parts.push(`${fmtN(r.duplicates)} identical files were not saved again (${fmtBytes(r.savedBytes)} saved).`)
    if (r.links + r.symlinks) parts.push(`${fmtN(r.links + r.symlinks)} links point to existing copies and use no extra space.`)
    if (r.already) parts.push(`${fmtN(r.already)} were already there from an earlier export.`)
    if (r.inline) parts.push(`${fmtN(r.inline)} inline images skipped.`)
    if (r.unlinked) parts.push(`This drive can't hold links, so ${fmtN(r.unlinked)} extra entries were left out; attachments-index.csv lists every attachment.`)
    if (r.failed) parts.push(`${fmtN(r.failed)} could not be saved: ${r.errors.join('; ')}`)
    note.textContent = parts.join(' ')
    if (state.view !== 'attachments') toast(`Saved ${r.files} files to ${r.dir}`)
  })
}

// ---------- insights ----------
let insightsLoaded = false
async function loadInsights() {
  if (insightsLoaded) return
  const root = $('#insights')
  root.innerHTML = '<div class="card span-12 muted">Crunching numbers…</div>'
  await guard(async () => {
    const s = await call(api.stats)
    insightsLoaded = true
    renderInsights(s)
  })
}
function tile(v, l, span = 'span-3', go = '') {
  const attrs = go ? ` clickable" data-go="${go}" tabindex="0" role="button` : ''
  const hint = go ? '<span class="go-hint">View →</span>' : ''
  return `<div class="card tile ${span}${attrs}">${hint}<div class="v">${v}</div><div class="l">${l}</div></div>`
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
  for (const t of $$('.tile[data-go]', root)) {
    t.addEventListener('click', () => tileAction(t.dataset.go))
    t.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return
      e.preventDefault()
      tileAction(t.dataset.go)
    })
  }
}
function renderInsights(s) {
  const t = s.totals
  const range = t.first && t.last ? `${dShort.format(new Date(t.first))} – ${dShort.format(new Date(t.last))}` : '—'
  const root = $('#insights')
  root.innerHTML = [
    tile(fmtN(t.messages), 'items'),
    tile(fmtN(s.attachments.n), `attachments · ${fmtBytes(s.attachments.bytes)}`, 'span-3', 'att-list'),
    tile(fmtN(t.senders), 'distinct senders'),
    tile(`<span style="font-size:16px">${range}</span>`, 'date range'),
    `<div class="card span-12 chart" id="cMonth"><button class="link table-toggle" data-table="month">Show table</button><h3>Messages per month</h3><div class="sub">Click a bar to see that month's mail</div><div class="plot"></div></div>`,
    `<div class="card span-6" id="cSenders"><button class="link table-toggle" data-table="senders">Show table</button><h3>Top senders</h3><div class="sub">Click a name to see their messages</div><div class="plot"></div></div>`,
    `<div class="card span-6" id="cRcpts"><button class="link table-toggle" data-table="rcpts">Show table</button><h3>Top recipients</h3><div class="sub">Click a name to see mail sent to them</div><div class="plot"></div></div>`,
    `<div class="card span-6" id="cHeat"><h3>When mail arrives</h3><div class="sub">Messages by weekday and hour (local time)</div><div class="plot"></div></div>`,
    `<div class="card span-6" id="cTypes"><button class="link table-toggle" data-table="types">Show table</button><h3>Attachment types</h3><div class="sub">By count. Click a type to list those files</div><div class="plot"></div></div>`,
    `<div class="card span-12" id="cFolders"><h3>Largest folders</h3><div class="sub">Click to open</div><div class="plot"></div></div>`,
    attachmentInsightsHtml(s.att, s.attachments)
  ].join('')
  wireTiles(root)

  monthChart($('#cMonth .plot'), s.perMonth)
  hbars(
    $('#cSenders .plot'),
    s.topSenders.map((r) => ({ label: r.name && r.name !== r.email ? r.name : r.email, title: r.email, n: r.n, q: `from:"${r.email}"` }))
  )
  hbars(
    $('#cRcpts .plot'),
    s.topRecipients.map((r) => ({ label: r.name && r.name !== r.email ? r.name : r.email, title: r.email, n: r.n, q: `to:"${r.email}"` }))
  )
  heatmap($('#cHeat .plot'), s.heat)
  hbars(
    $('#cTypes .plot'),
    s.types.map((r) => ({ label: `.${r.ext}`, title: `${fmtN(r.n)} files · ${fmtBytes(r.bytes)}`, n: r.n, ext: r.ext })),
    (d) => {
      setView('attachments')
      $('#aext').value = d.ext
      loadAttachments(true)
    }
  )
  hbars(
    $('#cFolders .plot'),
    s.folders.map((f) => ({ label: f.name, title: f.path, n: f.n, folder: f.id })),
    (d) => {
      $('#q').value = ''
      state.query = ''
      selectFolder(d.folder)
    }
  )
  renderAttachmentInsights(s.att)
  const tables = {
    attYear: [['Year', 'Attachments', 'Size'], s.att.byYear.map((r) => [r.year, fmtN(r.n), fmtBytes(r.bytes)])],
    attSize: [['Size range', 'Attachments', 'Total size'], s.att.sizeBuckets.map((r) => [r.label, fmtN(r.n), fmtBytes(r.bytes)])],
    attTypes: [['Type', 'Files', 'Total size'], s.att.typesBySize.map((r) => [`.${r.ext}`, fmtN(r.n), fmtBytes(r.bytes)])],
    attSenders: [['Sender', 'Files', 'Total size'], s.att.sendersBySize.map((r) => [r.email, fmtN(r.n), fmtBytes(r.bytes)])],
    month: [['Month', 'Messages'], s.perMonth.map((r) => [r.month, fmtN(r.n)])],
    senders: [['Sender', 'Messages'], s.topSenders.map((r) => [r.email, fmtN(r.n)])],
    rcpts: [['Recipient', 'Messages'], s.topRecipients.map((r) => [r.email, fmtN(r.n)])],
    types: [['Type', 'Files'], s.types.map((r) => [`.${r.ext} (${fmtBytes(r.bytes)})`, fmtN(r.n)])]
  }
  for (const b of $$('[data-table]', root)) {
    b.onclick = () => {
      const card = b.closest('.card')
      const plot = $('.plot', card)
      let tbl = $('.datatable-wrap', card)
      if (tbl) {
        tbl.remove()
        plot.classList.remove('hidden')
        b.textContent = 'Show table'
        return
      }
      const [head, rows] = tables[b.dataset.table]
      plot.classList.add('hidden')
      card.insertAdjacentHTML(
        'beforeend',
        `<div class="datatable-wrap"><table class="data"><tr>${head.map((h) => `<th>${h}</th>`).join('')}</tr>${rows
          .map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`)
          .join('')}</table></div>`
      )
      b.textContent = 'Show chart'
    }
  }
}

function monthChart(el, data) {
  if (!data.length) {
    el.innerHTML = '<div class="muted">No dated messages.</div>'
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
  const parts = [`<svg viewBox="0 0 ${W} ${H}" height="${H}" role="img" aria-label="Messages per month">`]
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
      parts.push(`<text x="${x + bw / 2}" y="${H - 8}" text-anchor="middle">${lab}</text>`)
    }
  })
  parts.push('</svg>')
  el.innerHTML = parts.join('')
  for (const r of $$('.hit', el)) {
    const d = months[+r.dataset.i]
    r.addEventListener('mousemove', (e) => {
      const [yr, mo] = d.month.split('-')
      showTip(`<b>${monthName(+mo)} ${yr}</b><br>${fmtN(d.n)} messages`, e)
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
const monthName = (m) => ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][m - 1]
function niceStep(max) {
  const raw = max / 4
  const p = Math.pow(10, Math.floor(Math.log10(raw)))
  const n = raw / p
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p
}

function hbars(el, rows, onClick) {
  if (!rows.length) {
    el.innerHTML = '<div class="muted">Nothing to show.</div>'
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
      n.addEventListener('mousemove', (e) => showTip(`<b>${esc(d.title || d.label)}</b><br>${d.tip ?? fmtN(d.n)}`, e))
      n.addEventListener('mouseleave', hideTip)
    }
  }
}

// ---------- attachment insights ----------
function attachmentInsightsHtml(a, totals) {
  const avg = totals.n ? totals.bytes / totals.n : 0
  const dupTile = a.hashed
    ? tile(fmtBytes(a.duplicates.dup_bytes), `in ${fmtN(a.duplicates.dup_files)} repeated copies of the same files`, 'span-3', a.topDuplicates.length ? 'dups' : '')
    : tile('<span style="font-size:16px">Not checked</span>', '<button class="link" id="btnHashes">Find duplicate attachments</button>')
  return [
    `<h2 class="span-12 section-title">Attachments</h2>`,
    tile(fmtBytes(totals.bytes), `in ${fmtN(totals.n)} attachments`, 'span-3', 'att-list'),
    tile(fmtBytes(avg), 'average attachment size', 'span-3', 'att-size'),
    dupTile,
    tile(fmtBytes(a.inline.bytes), `in ${fmtN(a.inline.n)} inline images (logos, signatures)`),
    `<div class="card span-12 chart" id="cAttYear"><button class="link table-toggle" data-table="attYear">Show table</button><h3>Attachment storage by year</h3><div class="sub">Total size of attachments received each year</div><div class="plot"></div></div>`,
    `<div class="card span-6" id="cAttSize"><button class="link table-toggle" data-table="attSize">Show table</button><h3>Attachments by size</h3><div class="sub">How many files fall in each size range. Hover for their total size</div><div class="plot"></div></div>`,
    `<div class="card span-6" id="cAttTypes"><button class="link table-toggle" data-table="attTypes">Show table</button><h3>Types by total size</h3><div class="sub">Click a type to list those files</div><div class="plot"></div></div>`,
    `<div class="card span-12" id="cAttSenders"><button class="link table-toggle" data-table="attSenders">Show table</button><h3>Who sends the most attachment data</h3><div class="sub">Total attachment size per sender. Click to see their mail with attachments</div><div class="plot"></div></div>`,
    `<div class="card span-6" id="cLargest"><h3>Largest attachments</h3><div class="sub">Click a subject to open the email</div><div class="plot"></div></div>`,
    `<div class="card span-6" id="cOldest"><h3>Oldest attachments</h3><div class="sub">Earliest files in the mailbox (inline images left out)</div><div class="plot"></div></div>`,
    a.topDuplicates.length
      ? `<div class="card span-12" id="cDups"><h3>Most repeated files</h3><div class="sub">The same file received more than once. Space shown is what the extra copies take</div><div class="plot"></div></div>`
      : ''
  ].join('')
}

function renderAttachmentInsights(a) {
  vbars(
    $('#cAttYear .plot'),
    a.byYear.map((r) => ({ label: r.year, value: r.bytes, tip: `<b>${r.year}</b><br>${fmtBytes(r.bytes)} in ${fmtN(r.n)} files` })),
    fmtBytes
  )
  hbars(
    $('#cAttSize .plot'),
    a.sizeBuckets.map((b) => ({ label: b.label, n: b.n, tip: `${fmtN(b.n)} files · ${fmtBytes(b.bytes)} total` })),
    false
  )
  hbars(
    $('#cAttTypes .plot'),
    a.typesBySize.map((r) => ({ label: `.${r.ext}`, n: r.bytes, vt: fmtBytes(r.bytes), tip: `${fmtBytes(r.bytes)} in ${fmtN(r.n)} files`, ext: r.ext })),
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
        tip: `${fmtBytes(r.bytes)} in ${fmtN(r.n)} files`,
        q: `from:"${email || r.name}" has:attachment`
      }
    })
  )
  fileList($('#cLargest .plot'), a.largest)
  fileList($('#cOldest .plot'), a.oldest)
  if ($('#cDups'))
    $('#cDups .plot').innerHTML = `<table class="data files"><tr><th>File</th><th>Copies</th><th>Size each</th><th>Extra space</th></tr>${a.topDuplicates
      .map((d) => `<tr><td title="${esc(d.filename)}">${esc(d.filename)}</td><td>${fmtN(d.copies)}</td><td>${fmtBytes(d.size)}</td><td>${fmtBytes(d.wasted)}</td></tr>`)
      .join('')}</table>`
  const hb = $('#btnHashes')
  if (hb)
    hb.onclick = () =>
      guard(async () => {
        hb.disabled = true
        hb.textContent = 'Checking… this reads every attachment once'
        await call(api.computeHashes)
        insightsLoaded = false
        loadInsights()
      })
}

function fileList(el, rows) {
  if (!rows.length) {
    el.innerHTML = '<div class="muted">No attachments.</div>'
    return
  }
  el.innerHTML = `<table class="data files"><tr><th>File</th><th>Size</th><th>Date</th><th></th></tr>${rows
    .map(
      (r) => `<tr><td title="${esc(r.filename)}"><span class="fname">${esc(r.filename)}</span>
        <span class="msglink small" data-msg="${r.message_id}" title="${esc(r.subject || '')}">${esc(r.sender_name || r.sender_email || '')} · ${esc(r.subject || '(no subject)')}</span></td>
        <td>${fmtBytes(r.size)}</td><td>${r.date ? dShort.format(new Date(r.date)) : ''}</td>
        <td class="acts"><button class="btn small" data-open="${r.id}">Open</button> <button class="btn small" data-save="${r.id}">Save</button></td></tr>`
    )
    .join('')}</table>`
  el.addEventListener('click', (e) => {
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
  })
}

function vbars(el, items, fmt) {
  if (!items.length) {
    el.innerHTML = '<div class="muted">No dated attachments.</div>'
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
  const parts = [`<svg viewBox="0 0 ${W} ${H}" height="${H}" role="img">`, '<g class="grid">']
  for (let v = 0; v <= top; v += step) {
    const y = pad.t + ih - (v / top) * ih
    parts.push(`<line x1="${pad.l}" x2="${W - pad.r}" y1="${y}" y2="${y}"/><text x="${pad.l - 6}" y="${y + 4}" text-anchor="end">${fmt(v)}</text>`)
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
  const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
  const order = [1, 2, 3, 4, 5, 6, 0]
  const out = ['<div class="heat"><div></div>']
  for (let h = 0; h < 24; h++) out.push(`<div class="hh">${h % 3 === 0 ? h : ''}</div>`)
  for (const d of order) {
    out.push(`<div class="dl">${days[d]}</div>`)
    for (let h = 0; h < 24; h++) {
      const n = grid[d][h]
      out.push(`<div class="cell" data-d="${d}" data-h="${h}" style="background:var(${steps[bucket(n)]})"></div>`)
    }
  }
  out.push('</div>')
  out.push(
    `<div class="legend-seq">Fewer ${steps.map((s) => `<span class="sw" style="background:var(${s})"></span>`).join('')} More <span class="grow"></span> busiest hour: ${fmtN(max)} messages</div>`
  )
  el.innerHTML = out.join('')
  for (const c of $$('.cell', el)) {
    const d = +c.dataset.d
    const h = +c.dataset.h
    c.addEventListener('mousemove', (e) => showTip(`<b>${days[d]} ${String(h).padStart(2, '0')}:00–${String(h).padStart(2, '0')}:59</b><br>${fmtN(grid[d][h])} messages`, e))
    c.addEventListener('mouseleave', hideTip)
  }
}

// ---------- menu ----------
if (window.api && api.onMenu) api.onMenu((cmd) => (cmd === 'import' ? beginImport() : $('#btnOpenDb').click()))

loadRecent()
