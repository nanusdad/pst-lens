'use strict'

// Read-side access to an imported pst2db SQLite database.
const fs = require('fs')
const path = require('path')
const Database = require('better-sqlite3')
const P = require('./pst')
const { t } = require('../renderer/i18n.js')

/**
 * Turn the search box text into an FTS5 query plus SQL filters.
 * Supports: words (prefix-matched), "exact phrases", -exclude, OR,
 * from: to: subject: body: attachment: (column filters),
 * has:attachment, after:YYYY-MM-DD, before:YYYY-MM-DD, ext:pdf
 */
function parseQuery(input) {
  const res = { fts: '', where: [], params: {} }
  if (!input || !input.trim()) return res
  const tokens = []
  const re = /(-?)(?:(\w+):)?(?:"([^"]*)"|(\S+))/g
  let m
  while ((m = re.exec(input))) {
    tokens.push({ neg: m[1] === '-', key: m[2] ? m[2].toLowerCase() : null, value: m[3] !== undefined ? m[3] : m[4], phrase: m[3] !== undefined })
  }
  const columns = { from: 'sender', to: 'recipients', subject: 'subject', body: 'body', attachment: 'attachments', file: 'attachments' }
  const pos = []
  const neg = []
  let n = 0
  for (const t of tokens) {
    if (!t.key && !t.phrase && t.value === 'OR') {
      if (pos.length) pos.push('OR')
      continue
    }
    if (t.key === 'has' && /^attach/i.test(t.value)) {
      res.where.push(t.neg ? 'm.has_attachments = 0' : 'm.has_attachments = 1')
      continue
    }
    if (t.key === 'after' || t.key === 'before' || t.key === 'on') {
      const d = Date.parse(t.value)
      if (!Number.isNaN(d)) {
        const k = `d${n++}`
        if (t.key === 'after') res.where.push(`m.date >= @${k}`)
        else if (t.key === 'before') res.where.push(`m.date < @${k}`)
        else {
          const k2 = `d${n++}`
          res.where.push(`m.date >= @${k} AND m.date < @${k2}`)
          res.params[k2] = d + 86400000
        }
        res.params[k] = d
      }
      continue
    }
    if (t.key === 'ext' || t.key === 'type') {
      const k = `e${n++}`
      res.where.push(`${t.neg ? 'NOT ' : ''}EXISTS (SELECT 1 FROM attachments a WHERE a.message_id = m.id AND a.extension = @${k})`)
      res.params[k] = t.value.replace(/^\./, '').toLowerCase()
      continue
    }
    const words = t.phrase ? [t.value] : t.value.split(/[^\p{L}\p{N}_@.'-]+/u).filter(Boolean)
    for (const w of words) {
      const clean = w.replace(/"/g, '""').replace(/^[.'-]+|[.'-]+$/g, '')
      if (!clean) continue
      let term = t.phrase ? `"${clean}"` : `"${clean}"*`
      const col = t.key && columns[t.key]
      if (col) term = `${col} : ${term}`
      else if (t.key) term = `"${(t.key + ':' + clean).replace(/"/g, '""')}"`
      ;(t.neg ? neg : pos).push(term)
    }
  }
  while (pos.length && pos[pos.length - 1] === 'OR') pos.pop()
  let fts = pos.join(' ').replace(/\s+OR\s+/g, ' OR ')
  if (fts && neg.length) fts = `(${fts}) NOT (${neg.join(' OR ')})`
  else if (!fts && neg.length) {
    // FTS5 needs a positive term; fall back to SQL exclusion
    const k = `n${n++}`
    res.where.push(`m.id NOT IN (SELECT rowid FROM messages_fts WHERE messages_fts MATCH @${k})`)
    res.params[k] = neg.join(' OR ')
  }
  res.fts = fts
  return res
}

class Store {
  constructor(dbPath) {
    this.dbPath = dbPath
    this.db = new Database(dbPath, { fileMustExist: true })
    this.db.pragma('journal_mode = WAL')
    // Read-side tuning: 64 MB page cache, memory-mapped reads, temp tables (sorts) in memory.
    this.db.pragma('cache_size = -65536')
    this.db.pragma('mmap_size = 268435456')
    this.db.pragma('temp_store = MEMORY')
    this.pst = null
    this._stmts = new Map()
    const ok = this.db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='messages'").get()
    if (!ok) {
      this.db.close()
      throw new Error(t('err.notDb'))
    }
    // Databases from older versions lack the sha256 column.
    const cols = this.db.prepare('PRAGMA table_info(attachments)').all().map((c) => c.name)
    if (!cols.includes('sha256')) {
      this.db.exec('ALTER TABLE attachments ADD COLUMN sha256 TEXT; CREATE INDEX IF NOT EXISTS idx_attachments_sha ON attachments(sha256);')
    }
  }

  /** Prepared statements are cached per SQL text. */
  _st(sql) {
    let st = this._stmts.get(sql)
    if (!st) {
      if (this._stmts.size > 300) this._stmts.clear()
      st = this.db.prepare(sql)
      this._stmts.set(sql, st)
    }
    return st
  }

  close() {
    try {
      // Lets SQLite refresh query-planner statistics it found useful during this session.
      this.db.pragma('optimize')
    } catch {}
    try {
      this.db.close()
    } catch {}
    if (this.pst) P.safe(() => fs.closeSync(this.pst.pstFD))
    this.pst = null
  }

  meta() {
    const rows = this.db.prepare('SELECT key, value FROM meta').all()
    const m = Object.fromEntries(rows.map((r) => [r.key, r.value]))
    m.db_path = this.dbPath
    m.db_size = P.safe(() => fs.statSync(this.dbPath).size, 0)
    return m
  }

  folders() {
    return this.db
      .prepare(
        `SELECT f.id, f.parent_id, f.name, f.path, f.depth, f.container_class,
                (SELECT count(*) FROM messages m WHERE m.folder_id = f.id) AS count
         FROM folders f ORDER BY f.id`
      )
      .all()
  }

  _filter({ folderId, query, folderTree }) {
    const q = parseQuery(query)
    const where = [...q.where]
    const params = { ...q.params }
    let from = 'messages m'
    if (q.fts) {
      from = 'messages_fts JOIN messages m ON m.id = messages_fts.rowid'
      where.push('messages_fts MATCH @fts')
      params.fts = q.fts
    }
    if (folderId) {
      if (folderTree) {
        where.push(`m.folder_id IN (WITH RECURSIVE t(id) AS (SELECT @folderId UNION ALL SELECT f.id FROM folders f JOIN t ON f.parent_id = t.id) SELECT id FROM t)`)
      } else where.push('m.folder_id = @folderId')
      params.folderId = folderId
    }
    return { from, where: where.length ? `WHERE ${where.join(' AND ')}` : '', params, fts: !!q.fts }
  }

  countMessages(opts) {
    const f = this._filter(opts)
    return this._st(`SELECT count(*) AS n FROM ${f.from} ${f.where}`).get(f.params).n
  }

  listMessages(opts) {
    const { offset = 0, limit = 100, sort = 'date_desc' } = opts
    const f = this._filter(opts)
    const orders = {
      date_desc: 'm.date DESC, m.id DESC',
      date_asc: 'm.date ASC, m.id ASC',
      sender: 'm.sender_name COLLATE NOCASE, m.date DESC',
      subject: 'm.subject COLLATE NOCASE, m.date DESC',
      size: 'm.size DESC',
      relevance: f.fts ? 'bm25(messages_fts, 10.0, 5.0, 3.0, 1.0, 2.0)' : 'm.date DESC'
    }
    // Two steps: find this page's ids first, then load the rows (and, for searches, the
    // highlighted snippets) for just those ids. snippet() is costly, and computing it inside
    // the sorted query made SQLite build one for every match, not only the 100 shown.
    const ids = this._st(`SELECT m.id FROM ${f.from} ${f.where} ORDER BY ${orders[sort] || orders.date_desc} LIMIT @limit OFFSET @offset`)
      .pluck()
      .all({ ...f.params, limit, offset })
    if (!ids.length) return []
    const idsJson = JSON.stringify(ids)
    const rows = this._st(
      `SELECT m.id, m.folder_id, m.subject, m.sender_name, m.sender_email, m.display_to, m.date,
              m.has_attachments, m.attachment_count, m.importance, m.is_read, m.message_class, m.snippet
       FROM messages m WHERE m.id IN (SELECT value FROM json_each(@ids))`
    ).all({ ids: idsJson })
    const byId = new Map(rows.map((r) => [r.id, r]))
    if (f.fts) {
      // "+rowid" keeps this to one pass over the matches; a plain "rowid IN" made SQLite run
      // the full-text match again for every id on the page.
      const snips = this._st(
        `SELECT rowid AS id, snippet(messages_fts, 3, '\u0001', '\u0002', '…', 18) AS snippet
         FROM messages_fts WHERE messages_fts MATCH @fts AND +rowid IN (SELECT value FROM json_each(@ids))`
      ).all({ fts: f.params.fts, ids: idsJson })
      for (const sn of snips) {
        const r = byId.get(sn.id)
        if (r) r.snippet = sn.snippet
      }
    }
    return ids.map((id) => byId.get(id)).filter(Boolean)
  }

  getMessage(id) {
    const m = this.db.prepare('SELECT m.*, f.path AS folder_path FROM messages m JOIN folders f ON f.id = m.folder_id WHERE m.id = ?').get(id)
    if (!m) return null
    const b = this.db.prepare('SELECT body_text, body_html, headers FROM message_bodies WHERE message_id = ?').get(id) || {}
    m.recipients = this.db.prepare('SELECT type, name, email FROM recipients WHERE message_id = ?').all(id)
    m.attachments = this.db
      .prepare('SELECT id, att_index, filename, extension, mime_type, size, content_id, is_embedded_message, stored FROM attachments WHERE message_id = ? ORDER BY att_index')
      .all(id)
    m.body_text = b.body_text
    m.headers = b.headers
    let html = b.body_html
    if (html) {
      // Inline images referenced as cid: are swapped for data: URLs.
      for (const a of m.attachments) {
        if (!a.content_id || !html.includes(a.content_id)) continue
        if (a.size > 8 * 1024 * 1024) continue
        const data = P.safe(() => this.attachmentData(a.id))
        if (!data) continue
        const mime = a.mime_type && a.mime_type.startsWith('image/') ? a.mime_type : guessMime(a.extension)
        const url = `data:${mime};base64,${data.toString('base64')}`
        html = html.split(`cid:${a.content_id}`).join(url)
        a.inline = true
      }
    }
    m.body_html = html
    return m
  }

  _pst() {
    if (this.pst) return this.pst
    const p = this.meta().pst_path
    if (!p || !fs.existsSync(p)) throw new Error(t('err.pstMissing', { path: p }))
    this.pst = P.openPst(p)
    return this.pst
  }

  attachmentInfo(id) {
    return this.db
      .prepare(
        `SELECT a.*, m.descriptor_id, m.subject, m.date FROM attachments a JOIN messages m ON m.id = a.message_id WHERE a.id = ?`
      )
      .get(id)
  }

  attachmentData(id) {
    const row = this.db.prepare('SELECT data FROM attachment_data WHERE attachment_id = ?').get(id)
    if (row && row.data) return row.data
    const a = this.attachmentInfo(id)
    if (!a) throw new Error(t('err.attNotFound'))
    const msg = P.loadMessage(this._pst(), a.descriptor_id)
    const att = msg.getAttachment(a.att_index)
    const rec = P.attachmentRecord(att, a.att_index, true)
    if (!rec.data) throw new Error(t('err.pstRead'))
    return rec.data
  }

  _attFilter({ query, ext, messageQuery, folderId }) {
    const where = []
    const params = {}
    if (query) {
      where.push('a.filename LIKE @q')
      params.q = `%${query}%`
    }
    if (ext) {
      where.push('a.extension = @ext')
      params.ext = ext
    }
    if (messageQuery || folderId) {
      const f = this._filter({ query: messageQuery, folderId, folderTree: true })
      where.push(`a.message_id IN (SELECT m.id FROM ${f.from} ${f.where})`)
      Object.assign(params, f.params)
    }
    return { where: where.length ? `WHERE ${where.join(' AND ')}` : '', params }
  }

  countAttachments(opts) {
    const f = this._attFilter(opts)
    const r = this.db.prepare(`SELECT count(*) AS n, coalesce(sum(a.size),0) AS bytes FROM attachments a ${f.where}`).get(f.params)
    return r
  }

  listAttachments(opts) {
    const { offset = 0, limit = 200, sort = 'date_desc' } = opts
    const f = this._attFilter(opts)
    const orders = {
      date_desc: 'm.date DESC',
      date_asc: 'm.date ASC',
      size_desc: 'a.size DESC',
      name: 'a.filename COLLATE NOCASE'
    }
    return this.db
      .prepare(
        `SELECT a.id, a.message_id, a.filename, a.extension, a.mime_type, a.size, a.is_embedded_message, a.content_id,
                m.subject, m.sender_name, m.sender_email, m.date
         FROM attachments a JOIN messages m ON m.id = a.message_id ${f.where}
         ORDER BY ${orders[sort] || orders.date_desc} LIMIT @limit OFFSET @offset`
      )
      .all({ ...f.params, limit, offset })
  }

  attachmentIds(opts) {
    const f = this._attFilter(opts)
    return this.db
      .prepare(`SELECT ${EXPORT_COLS} FROM attachments a JOIN messages m ON m.id = a.message_id ${f.where} ORDER BY m.date, a.id`)
      .all(f.params)
  }

  attachmentsByIds(ids) {
    const st = this.db.prepare(`SELECT ${EXPORT_COLS} FROM attachments a JOIN messages m ON m.id = a.message_id WHERE a.id = ?`)
    return ids.map((id) => st.get(id)).filter(Boolean).sort((a, b) => (a.date || 0) - (b.date || 0))
  }

  /** Fingerprint every attachment that has none yet (older imports, or attachments left in the PST). */
  async computeHashes(onProgress = () => {}) {
    const crypto = require('crypto')
    const ids = this.db.prepare('SELECT id FROM attachments WHERE sha256 IS NULL').all().map((r) => r.id)
    const upd = this.db.prepare('UPDATE attachments SET sha256 = ? WHERE id = ?')
    let done = 0
    for (const id of ids) {
      try {
        upd.run(crypto.createHash('sha256').update(this.attachmentData(id)).digest('hex'), id)
      } catch {}
      if (++done % 50 === 0) {
        onProgress({ done, total: ids.length })
        await new Promise((r) => setImmediate(r))
      }
    }
    if (done) this.clearStatsCache()
    return { done, total: ids.length }
  }

  rememberHash(id, sha) {
    this.db.prepare('UPDATE attachments SET sha256 = ? WHERE id = ?').run(sha, id)
  }

  duplicateStats() {
    return this.db
      .prepare(
        `SELECT count(*) AS dup_files, coalesce(sum(size),0) AS dup_bytes FROM (
           SELECT size, row_number() OVER (PARTITION BY sha256 ORDER BY id) AS rn FROM attachments WHERE sha256 IS NOT NULL
         ) WHERE rn > 1`
      )
      .get()
  }

  extensions() {
    return this.db
      .prepare(`SELECT extension AS ext, count(*) AS n, sum(size) AS bytes FROM attachments WHERE extension <> '' GROUP BY extension ORDER BY n DESC`)
      .all()
  }

  /**
   * Insights numbers take a while on big mailboxes, so they are kept in the meta table and
   * reused on the next open. The key changes whenever the data they depend on changes:
   * the import, message and attachment counts, how many attachments have fingerprints, and
   * the time zone (months, weekdays and hours are counted in local time).
   */
  _dataVersion() {
    const g = (sql) => this._st(sql).pluck().get()
    const tz = (() => {
      try {
        return Intl.DateTimeFormat().resolvedOptions().timeZone
      } catch {
        return ''
      }
    })()
    return [
      STATS_CACHE_VERSION,
      g("SELECT value FROM meta WHERE key = 'import_finished'") || '',
      g('SELECT count(*) FROM messages'),
      g('SELECT coalesce(max(id), 0) FROM messages'),
      g('SELECT count(*) FROM attachments'),
      g('SELECT count(*) FROM attachments WHERE sha256 IS NOT NULL'),
      tz,
      new Date().getTimezoneOffset()
    ].join('|')
  }
  _cached(name, compute) {
    const key = `cache:${name}`
    const version = this._dataVersion()
    try {
      const row = this._st('SELECT value FROM meta WHERE key = ?').pluck().get(key)
      if (row) {
        const c = JSON.parse(row)
        if (c.version === version) return c.value
      }
    } catch {}
    const value = compute()
    try {
      this._st('INSERT OR REPLACE INTO meta(key, value) VALUES (?, ?)').run(key, JSON.stringify({ version, value }))
    } catch {} // a read-only database just isn't cached
    return value
  }
  clearStatsCache() {
    try {
      this.db.prepare("DELETE FROM meta WHERE key LIKE 'cache:%'").run()
    } catch {}
  }

  stats() {
    return this._cached('stats', () => this._computeStats())
  }

  attachmentStats() {
    return this._cached('attachmentStats', () => this._computeAttachmentStats())
  }

  _computeStats() {
    const db = this.db
    const totals = db
      .prepare(
        `SELECT count(*) AS messages, min(date) AS first, max(date) AS last,
                sum(has_attachments) AS with_attachments,
                count(DISTINCT lower(sender_email)) AS senders
         FROM messages`
      )
      .get()
    const att = db.prepare('SELECT count(*) AS n, coalesce(sum(size),0) AS bytes FROM attachments').get()
    // Use the 1st–99th percentile of dates so a few bogus timestamps (1601, 2099…) don't stretch the chart.
    const n = totals.messages
    let lo = totals.first
    let hi = totals.last
    if (n > 50) {
      lo = db.prepare('SELECT date FROM messages WHERE date IS NOT NULL ORDER BY date LIMIT 1 OFFSET ?').get(Math.floor(n * 0.005))?.date ?? lo
      hi = db.prepare('SELECT date FROM messages WHERE date IS NOT NULL ORDER BY date DESC LIMIT 1 OFFSET ?').get(Math.floor(n * 0.005))?.date ?? hi
    }
    const perMonth = db
      .prepare(
        `SELECT strftime('%Y-%m', date/1000, 'unixepoch', 'localtime') AS month, count(*) AS n
         FROM messages WHERE date BETWEEN @lo AND @hi GROUP BY month ORDER BY month`
      )
      .all({ lo: lo ?? 0, hi: hi ?? 0 })
    const topSenders = db
      .prepare(
        `SELECT coalesce(nullif(sender_email,''), sender_name) AS email, max(sender_name) AS name, count(*) AS n
         FROM messages WHERE coalesce(sender_email, sender_name) IS NOT NULL
         GROUP BY lower(coalesce(nullif(sender_email,''), sender_name)) ORDER BY n DESC LIMIT 15`
      )
      .all()
    const topRecipients = db
      .prepare(
        `SELECT coalesce(nullif(email,''), name) AS email, max(name) AS name, count(*) AS n
         FROM recipients WHERE coalesce(email, name) IS NOT NULL
         GROUP BY lower(coalesce(nullif(email,''), name)) ORDER BY n DESC LIMIT 15`
      )
      .all()
    const heat = db
      .prepare(
        `SELECT cast(strftime('%w', date/1000, 'unixepoch', 'localtime') AS int) AS dow,
                cast(strftime('%H', date/1000, 'unixepoch', 'localtime') AS int) AS hour, count(*) AS n
         FROM messages WHERE date IS NOT NULL GROUP BY dow, hour`
      )
      .all()
    const folders = db
      .prepare(
        `SELECT f.id, f.path, f.name, count(m.id) AS n FROM folders f JOIN messages m ON m.folder_id = f.id
         GROUP BY f.id ORDER BY n DESC LIMIT 12`
      )
      .all()
    const types = db
      .prepare(`SELECT extension AS ext, count(*) AS n, sum(size) AS bytes FROM attachments WHERE extension <> '' GROUP BY extension ORDER BY n DESC LIMIT 12`)
      .all()
    return { totals, attachments: att, perMonth, topSenders, topRecipients, heat, folders, types, att: this._computeAttachmentStats() }
  }

  _computeAttachmentStats() {
    const db = this.db
    // Skip inline images (logos, signatures) where noted, they swamp counts but not sizes.
    const byYear = db
      .prepare(
        `SELECT strftime('%Y', m.date/1000, 'unixepoch', 'localtime') AS year, count(*) AS n, coalesce(sum(a.size),0) AS bytes
         FROM attachments a JOIN messages m ON m.id = a.message_id WHERE m.date IS NOT NULL
         GROUP BY year ORDER BY year`
      )
      .all()
    const buckets = [
      ['Under 10 KB', 0, 10 * 1024],
      ['10–100 KB', 10 * 1024, 100 * 1024],
      ['100 KB–1 MB', 100 * 1024, 1024 * 1024],
      ['1–10 MB', 1024 * 1024, 10 * 1024 * 1024],
      ['10–25 MB', 10 * 1024 * 1024, 25 * 1024 * 1024],
      ['Over 25 MB', 25 * 1024 * 1024, Number.MAX_SAFE_INTEGER]
    ]
    const bq = db.prepare('SELECT count(*) AS n, coalesce(sum(size),0) AS bytes FROM attachments WHERE size >= ? AND size < ?')
    const sizeBuckets = buckets.map(([label, lo, hi]) => ({ label, lo, hi, ...bq.get(lo, hi) }))
    const typesBySize = db
      .prepare(
        `SELECT coalesce(nullif(extension,''),'(none)') AS ext, count(*) AS n, coalesce(sum(size),0) AS bytes
         FROM attachments GROUP BY ext ORDER BY bytes DESC LIMIT 12`
      )
      .all()
    const sendersBySize = db
      .prepare(
        `SELECT coalesce(nullif(m.sender_email,''), m.sender_name) AS email, max(m.sender_name) AS name,
                count(*) AS n, coalesce(sum(a.size),0) AS bytes
         FROM attachments a JOIN messages m ON m.id = a.message_id
         WHERE coalesce(m.sender_email, m.sender_name) IS NOT NULL
         GROUP BY lower(coalesce(nullif(m.sender_email,''), m.sender_name)) ORDER BY bytes DESC LIMIT 12`
      )
      .all()
    const cols = `a.id, a.message_id, a.filename, a.extension, a.size, m.date, m.subject, m.sender_name, m.sender_email`
    const largest = db
      .prepare(`SELECT ${cols} FROM attachments a JOIN messages m ON m.id = a.message_id ORDER BY a.size DESC LIMIT 15`)
      .all()
    const oldest = db
      .prepare(
        `SELECT ${cols} FROM attachments a JOIN messages m ON m.id = a.message_id
         WHERE m.date IS NOT NULL AND m.date > 315532800000  -- ignore bogus pre-1980 dates
         AND NOT (a.content_id IS NOT NULL AND a.mime_type LIKE 'image/%')
         ORDER BY m.date ASC LIMIT 15`
      )
      .all()
    const hashed = db.prepare('SELECT count(*) AS n FROM attachments WHERE sha256 IS NOT NULL').get().n
    const dup = hashed ? this.duplicateStats() : null
    const topDuplicates = hashed
      ? db
          .prepare(
            `SELECT max(filename) AS filename, count(*) AS copies, max(size) AS size, (count(*) - 1) * max(size) AS wasted
             FROM attachments WHERE sha256 IS NOT NULL GROUP BY sha256 HAVING count(*) > 1 ORDER BY wasted DESC LIMIT 10`
          )
          .all()
      : []
    const inline = db
      .prepare(`SELECT count(*) AS n, coalesce(sum(size),0) AS bytes FROM attachments WHERE content_id IS NOT NULL AND mime_type LIKE 'image/%'`)
      .get()
    return { byYear, sizeBuckets, typesBySize, sendersBySize, largest, oldest, duplicates: dup, hashed, topDuplicates, inline }
  }
}

// Bump when the shape of stats() or attachmentStats() changes, so old cached copies are ignored.
const STATS_CACHE_VERSION = 1

const EXPORT_COLS = 'a.id, a.filename, a.extension, a.mime_type, a.size, a.content_id, a.sha256, m.date, m.sender_email, m.sender_name, m.subject'

const MIME = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  bmp: 'image/bmp',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  pdf: 'application/pdf',
  txt: 'text/plain'
}
function guessMime(ext) {
  return MIME[(ext || '').toLowerCase()] || 'application/octet-stream'
}

/** Pick a non-clashing file name inside dir. */
function uniquePath(dir, name) {
  const base = path.basename(name, path.extname(name))
  const ext = path.extname(name)
  let p = path.join(dir, name)
  let i = 1
  while (fs.existsSync(p)) p = path.join(dir, `${base} (${i++})${ext}`)
  return p
}

module.exports = { Store, parseQuery, uniquePath, guessMime }
