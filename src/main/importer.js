'use strict'

// Streams a PST file into a SQLite database, one message at a time.
const fs = require('fs')
const crypto = require('crypto')
const Database = require('better-sqlite3')
const { CREATE_SQL, INDEX_SQL, SCHEMA_VERSION } = require('./schema')
const P = require('./pst')

const BATCH = 250

function tick() {
  return new Promise((resolve) => setImmediate(resolve))
}

/**
 * @param {object} opts
 * @param {string} opts.pstPath
 * @param {string} opts.dbPath
 * @param {boolean} [opts.storeAttachments=true]  copy attachment bytes into the database
 * @param {(p:object)=>void} [opts.onProgress]
 * @param {()=>boolean} [opts.isCancelled]
 */
async function importPst(opts) {
  const { pstPath, dbPath, storeAttachments = true, onProgress = () => {}, isCancelled = () => false } = opts
  const started = Date.now()
  const pstSize = fs.statSync(pstPath).size

  onProgress({ phase: 'opening', step: 'opening', message: 'Opening PST file…' })
  await tick()
  const pst = P.openPst(pstPath)

  for (const suffix of ['', '-wal', '-shm']) {
    if (fs.existsSync(dbPath + suffix)) fs.unlinkSync(dbPath + suffix)
  }
  const db = new Database(dbPath)
  db.pragma('journal_mode = WAL')
  db.pragma('synchronous = OFF')
  db.pragma('temp_store = MEMORY')
  db.pragma('cache_size = -65536')
  db.exec(CREATE_SQL)

  const setMeta = db.prepare('INSERT OR REPLACE INTO meta(key, value) VALUES (?, ?)')
  const metaTx = db.transaction((obj) => {
    for (const [k, v] of Object.entries(obj)) setMeta.run(k, v === null || v === undefined ? null : String(v))
  })
  metaTx({
    schema_version: SCHEMA_VERSION,
    pst_path: pstPath,
    pst_size: pstSize,
    pst_name: require('path').basename(pstPath),
    store_attachments: storeAttachments ? 1 : 0,
    import_started: started,
    status: 'importing'
  })

  // ---- pass 1: folder tree and item counts (cheap) ----
  onProgress({ phase: 'scanning', step: 'structure', message: 'Reading folder structure…' })
  await tick()
  const insFolder = db.prepare(
    'INSERT INTO folders(id, parent_id, name, path, depth, container_class, item_count, unread_count) VALUES (?,?,?,?,?,?,?,?)'
  )
  const folders = []
  let nextFolderId = 1
  let totalItems = 0
  const root = pst.getRootFolder()
  function walk(folder, parentId, path, depth) {
    const id = nextFolderId++
    const name = depth === 0 ? P.str(P.safe(() => pst.getMessageStore().displayName)) || 'Mailbox' : P.str(P.safe(() => folder.displayName)) || '(unnamed)'
    const fullPath = depth === 0 ? name : `${path}/${name}`
    const count = P.safe(() => folder.contentCount, 0) || 0
    totalItems += count
    folders.push({ id, folder, count })
    insFolder.run(id, parentId, name, fullPath, depth, P.str(P.safe(() => folder.containerClass)) || null, count, P.safe(() => folder.unreadCount, 0) || 0)
    if (P.safe(() => folder.hasSubfolders, false)) {
      const subs = P.safe(() => folder.getSubFolders(), []) || []
      for (const sub of subs) walk(sub, id, fullPath, depth + 1)
    }
  }
  db.transaction(() => walk(root, null, '', 0))()
  onProgress({ phase: 'scanning', step: 'found', message: `Found ${folders.length} folders and ${totalItems.toLocaleString()} items`, total: totalItems, folders: folders.length })

  // ---- pass 2: messages ----
  const insMsg = db.prepare(`INSERT INTO messages(
    id, folder_id, descriptor_id, message_class, subject, sender_name, sender_email, display_to, display_cc, display_bcc,
    date, sent_at, received_at, importance, is_read, size, has_attachments, attachment_count,
    internet_message_id, in_reply_to, conversation_topic, snippet)
    VALUES (@id,@folder_id,@descriptor_id,@message_class,@subject,@sender_name,@sender_email,@display_to,@display_cc,@display_bcc,
    @date,@sent_at,@received_at,@importance,@is_read,@size,@has_attachments,@attachment_count,
    @internet_message_id,@in_reply_to,@conversation_topic,@snippet)`)
  const insBody = db.prepare('INSERT INTO message_bodies(message_id, body_text, body_html, headers) VALUES (?,?,?,?)')
  const insRcpt = db.prepare('INSERT INTO recipients(message_id, type, name, email) VALUES (?,?,?,?)')
  const insAtt = db.prepare(`INSERT INTO attachments(id, message_id, att_index, filename, extension, mime_type, size, content_id, method, is_embedded_message, stored, sha256)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`)
  const insAttData = db.prepare('INSERT INTO attachment_data(attachment_id, data) VALUES (?,?)')
  const insFts = db.prepare('INSERT INTO messages_fts(rowid, subject, sender, recipients, body, attachments) VALUES (?,?,?,?,?,?)')

  let msgId = 0
  let attId = 0
  let done = 0
  let errors = 0
  let attachmentsCount = 0
  let attachmentsBytes = 0
  const errorSamples = []
  let pending = []

  const flush = db.transaction((rows) => {
    for (const r of rows) {
      insMsg.run(r.msg)
      insBody.run(r.msg.id, r.body.text || null, r.body.html || null, r.headers || null)
      for (const rc of r.recipients) insRcpt.run(r.msg.id, rc.type, rc.name || null, rc.email || null)
      for (const a of r.attachments) {
        const id = ++attId
        const stored = storeAttachments && a.data ? 1 : 0
        const sha = a.data ? crypto.createHash('sha256').update(a.data).digest('hex') : null
        insAtt.run(id, r.msg.id, a.index, a.filename, a.extension, a.mime_type, a.size, a.content_id, a.method, a.is_embedded_message, stored, sha)
        if (stored) insAttData.run(id, a.data)
      }
      insFts.run(r.msg.id, r.msg.subject, r.ftsSender, r.ftsRecipients, r.body.text || '', r.ftsAttachments)
    }
  })

  function extract(item, folderId) {
    const id = ++msgId
    const body = P.bodies(item)
    const rcpts = P.recipients(item)
    const deliver = P.ms(P.safe(() => item.messageDeliveryTime))
    const submit = P.ms(P.safe(() => item.clientSubmitTime))
    const created = P.ms(P.safe(() => item.creationTime))
    const nAtt = P.safe(() => item.numberOfAttachments, 0) || 0
    const atts = []
    const attTexts = []
    for (let i = 0; i < nAtt; i++) {
      const att = P.safe(() => item.getAttachment(i))
      if (!att) continue
      const rec = P.safe(() => P.attachmentRecord(att, i, storeAttachments))
      if (!rec) continue
      attTexts.push(rec.filename)
      if (rec.embeddedMsg) {
        // make the text of attached emails searchable too
        const eb = P.safe(() => P.bodies(rec.embeddedMsg), { text: '' })
        attTexts.push(P.str(P.safe(() => rec.embeddedMsg.subject)), (eb.text || '').slice(0, 200000))
      }
      rec.embeddedMsg = null
      atts.push(rec)
      attachmentsCount++
      attachmentsBytes += rec.size || 0
    }
    const senderName = P.str(P.safe(() => item.senderName)) || P.str(P.safe(() => item.sentRepresentingName))
    const senderEmail = P.senderEmail(item)
    const msg = {
      id,
      folder_id: folderId,
      descriptor_id: String(P.safe(() => item.descriptorNodeId.toString(), '')),
      message_class: P.str(P.safe(() => item.messageClass)) || null,
      subject: P.str(P.safe(() => item.subject)),
      sender_name: senderName || null,
      sender_email: senderEmail || null,
      display_to: P.str(P.safe(() => item.displayTo)) || null,
      display_cc: P.str(P.safe(() => item.displayCC)) || null,
      display_bcc: P.str(P.safe(() => item.displayBCC)) || null,
      date: deliver || submit || created,
      sent_at: submit,
      received_at: deliver,
      importance: P.safe(() => item.importance, null),
      is_read: P.safe(() => (item.isRead ? 1 : 0), null),
      size: Number(P.safe(() => item.messageSize.toString(), 0)) || null,
      has_attachments: atts.length > 0 ? 1 : 0,
      attachment_count: atts.length,
      internet_message_id: P.str(P.safe(() => item.internetMessageId)) || null,
      in_reply_to: P.str(P.safe(() => item.inReplyToId)) || null,
      conversation_topic: P.str(P.safe(() => item.conversationTopic)) || null,
      snippet: (body.text || '').replace(/\s+/g, ' ').trim().slice(0, 240)
    }
    return {
      msg,
      body,
      headers: P.str(P.safe(() => item.transportMessageHeaders)),
      recipients: rcpts,
      attachments: atts,
      ftsSender: `${senderName} ${senderEmail}`,
      ftsRecipients: [msg.display_to, msg.display_cc, msg.display_bcc, ...rcpts.map((r) => `${r.name} ${r.email}`)].filter(Boolean).join(' '),
      ftsAttachments: attTexts.join(' ')
    }
  }

  let cancelled = false
  let lastReport = 0
  let pendingBytes = 0
  const report = (folderName, force) => {
    const now = Date.now()
    if (!force && now - lastReport < 250) return
    lastReport = now
    const elapsed = (now - started) / 1000
    const rate = done / Math.max(elapsed, 0.001)
    onProgress({
      phase: 'importing',
      done,
      total: totalItems,
      errors,
      attachments: attachmentsCount,
      folder: folderName,
      elapsed,
      rate,
      eta: rate > 0 && totalItems > done ? (totalItems - done) / rate : null
    })
  }

  outer: for (const f of folders) {
    if (f.count === 0) continue
    const folderName = P.str(P.safe(() => f.folder.displayName)) || ''
    let seen = 0
    for (;;) {
      let item
      try {
        item = f.folder.getNextChild()
      } catch (e) {
        errors++
        if (errorSamples.length < 20) errorSamples.push(`${folderName}: ${e.message}`)
        // Can't advance this folder's cursor any further reliably.
        seen++
        if (seen > f.count + 5) break
        try {
          f.folder.moveChildCursorTo(seen)
        } catch {
          break
        }
        continue
      }
      if (!item) break
      seen++
      try {
        const row = extract(item, f.id)
        pending.push(row)
        for (const a of row.attachments) pendingBytes += a.data ? a.data.length : 0
      } catch (e) {
        errors++
        if (errorSamples.length < 20) errorSamples.push(`${folderName}: ${e.message}`)
      }
      done++
      if (pending.length >= BATCH || pendingBytes > 64 * 1024 * 1024) {
        flush(pending)
        pending = []
        pendingBytes = 0
      }
      if (done % 25 === 0) {
        report(folderName)
        await tick()
        if (isCancelled()) {
          cancelled = true
          break outer
        }
      }
    }
    report(folderName, true)
  }
  if (pending.length) flush(pending)
  pending = []

  // ---- finalize ----
  onProgress({ phase: 'indexing', step: 'indexes', message: 'Building indexes…', done, total: totalItems })
  await tick()
  db.exec(INDEX_SQL)
  onProgress({ phase: 'indexing', step: 'optimize', message: 'Optimizing search index…', done, total: totalItems })
  await tick()
  db.exec("INSERT INTO messages_fts(messages_fts) VALUES('optimize')")
  db.exec('ANALYZE')

  const finished = Date.now()
  metaTx({
    status: cancelled ? 'partial' : 'complete',
    import_finished: finished,
    import_seconds: ((finished - started) / 1000).toFixed(1),
    message_count: msgId,
    attachment_count: attachmentsCount,
    attachment_bytes: attachmentsBytes,
    error_count: errors,
    error_samples: JSON.stringify(errorSamples)
  })
  db.pragma('wal_checkpoint(TRUNCATE)')
  db.pragma('journal_mode = DELETE')
  db.close()
  P.safe(() => require('fs').closeSync(pst.pstFD))

  const summary = {
    phase: 'done',
    cancelled,
    done,
    total: totalItems,
    messages: msgId,
    attachments: attachmentsCount,
    attachmentBytes: attachmentsBytes,
    errors,
    errorSamples,
    seconds: (finished - started) / 1000,
    dbPath
  }
  onProgress(summary)
  return summary
}

module.exports = { importPst }
