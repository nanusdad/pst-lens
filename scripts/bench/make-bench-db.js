#!/usr/bin/env node
'use strict'
// Build a synthetic PST Lens database for benchmarking: made-up mail, real schema, same
// finalize steps as the importer (indexes, FTS optimize, ANALYZE).
//
//   node scripts/bench/make-bench-db.js [out.sqlite] [--messages 100000] [--seed 1]
//
// Default output: <system temp>/pstlens-bench.sqlite. Nothing here reads a real PST.
const fs = require('fs')
const os = require('os')
const path = require('path')
const crypto = require('crypto')
const Database = require('better-sqlite3')
const { CREATE_SQL, INDEX_SQL, SCHEMA_VERSION } = require('../../src/main/schema')

const argv = process.argv.slice(2)
const opt = (name, def) => {
  const i = argv.indexOf(`--${name}`)
  return i >= 0 ? argv[i + 1] : def
}
const out = argv[0] && !argv[0].startsWith('--') ? argv[0] : path.join(os.tmpdir(), 'pstlens-bench.sqlite')
const N = +opt('messages', 100000)
let seed = +opt('seed', 1)

// Small, fast, deterministic PRNG (mulberry32), so every run builds the same database.
function rand() {
  seed |= 0
  seed = (seed + 0x6d2b79f5) | 0
  let x = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x
  return ((x ^ (x >>> 14)) >>> 0) / 4294967296
}
const int = (lo, hi) => lo + Math.floor(rand() * (hi - lo + 1))
const pick = (arr) => arr[Math.floor(rand() * arr.length)]
// Zipf-like sampler over n ranks: rank 0 is the most common.
function zipf(n, s = 1.07) {
  const cum = new Float64Array(n)
  let tot = 0
  for (let r = 0; r < n; r++) cum[r] = tot += 1 / Math.pow(r + 1, s)
  return () => {
    const u = rand() * tot
    let lo = 0
    let hi = n - 1
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (cum[mid] < u) lo = mid + 1
      else hi = mid
    }
    return lo
  }
}

// ---- vocabulary: ~20k words; a few real business words at the top so queries are meaningful ----
const COMMON = (
  'the to and of a in for is on that with this be you it at are from as have we will your by or not can our an please ' +
  'project meeting report budget team update review schedule client contract invoice payment proposal deadline office ' +
  'thanks regards attached draft final plan quarter sales market customer service product design data analysis ' +
  'travel hotel flight call conference agenda minutes notes approval request support issue problem solution'
).split(' ')
const SYL = 'ba be bi bo bu ca ce ci co cu da de di do du fa fe fi fo ga ge gi go ha he hi ho ka ke ki ko la le li lo lu ma me mi mo mu na ne ni no nu pa pe pi po pu ra re ri ro ru sa se si so su ta te ti to tu va ve vi vo za ze zi zo'.split(' ')
const vocab = [...COMMON]
const seen = new Set(vocab)
while (vocab.length < 20000) {
  let w = ''
  const k = int(2, 4)
  for (let i = 0; i < k; i++) w += pick(SYL)
  if (rand() < 0.3) w += pick(['n', 'r', 's', 't', 'l'])
  if (!seen.has(w)) {
    seen.add(w)
    vocab.push(w)
  }
}
const wordRank = zipf(vocab.length)
const words = (n) => {
  const a = new Array(n)
  for (let i = 0; i < n; i++) a[i] = vocab[wordRank()]
  return a
}
// A rare marker word, placed in a handful of messages so "rare word" searches have real hits.
const RARE = 'quetzalcoatlite'

// ---- people and folders ----
const FIRST = 'alex sam jordan taylor morgan casey jamie riley avery quinn drew blake cameron dana elliot frankie harper jesse kai logan'.split(' ')
const LAST = 'smith jones brown lee garcia martin clark lewis walker hall young king wright scott green baker adams nelson hill moore'.split(' ')
const DOMAINS = ['example.com', 'example.org', 'example.net', 'acme.example', 'globex.example', 'initech.example']
const person = (i) => {
  const f = FIRST[i % FIRST.length]
  const l = LAST[Math.floor(i / FIRST.length) % LAST.length]
  const name = `${f[0].toUpperCase()}${f.slice(1)} ${l[0].toUpperCase()}${l.slice(1)}`
  return { name, email: `${f}.${l}${i}@${DOMAINS[i % DOMAINS.length]}` }
}
const senders = Array.from({ length: 2000 }, (_, i) => person(i))
const recipientsPool = Array.from({ length: 3000 }, (_, i) => person(i + 5000))
const senderRank = zipf(senders.length, 1.0)
const rcptRank = zipf(recipientsPool.length, 0.9)

// ---- build ----
for (const s of ['', '-wal', '-shm']) if (fs.existsSync(out + s)) fs.unlinkSync(out + s)
const t0 = Date.now()
const db = new Database(out)
db.pragma('journal_mode = WAL')
db.pragma('synchronous = OFF')
db.pragma('temp_store = MEMORY')
db.pragma('cache_size = -65536')
db.exec(CREATE_SQL)

const insFolder = db.prepare('INSERT INTO folders(id, parent_id, name, path, depth, container_class, item_count) VALUES (?,?,?,?,?,?,0)')
const folders = []
db.transaction(() => {
  insFolder.run(1, null, 'Top of Personal Folders', '/', 0, null)
  const top = ['Inbox', 'Sent Items', 'Archive', 'Projects', 'Clients', 'Deleted Items']
  let id = 2
  const tops = top.map((name) => {
    insFolder.run(id, 1, name, `/${name}`, 1, 'IPF.Note')
    folders.push({ id, path: `/${name}` })
    return { id: id++, name }
  })
  while (folders.length < 200) {
    const parent = rand() < 0.7 ? pick(tops) : pick(folders)
    const name = `${pick(COMMON.slice(25))} ${int(1, 999)}`
    const p = `${(folders.find((f) => f.id === parent.id) || { path: `/${parent.name}` }).path}/${name}`
    insFolder.run(id, parent.id, name, p, p.split('/').length - 1, 'IPF.Note')
    folders.push({ id: id++, path: p })
  }
})()
const folderRank = zipf(folders.length, 0.8)

const insMsg = db.prepare(
  `INSERT INTO messages(id, folder_id, descriptor_id, message_class, subject, sender_name, sender_email, display_to, display_cc,
     date, sent_at, received_at, importance, is_read, size, has_attachments, attachment_count, conversation_topic, snippet)
   VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
)
const insBody = db.prepare('INSERT INTO message_bodies(message_id, body_text, body_html, headers) VALUES (?,?,?,?)')
const insRcpt = db.prepare('INSERT INTO recipients(message_id, type, name, email) VALUES (?,?,?,?)')
const insAtt = db.prepare(
  `INSERT INTO attachments(id, message_id, att_index, filename, extension, mime_type, size, content_id, method, is_embedded_message, stored, sha256)
   VALUES (?,?,?,?,?,?,?,?,1,0,0,?)`
)
const insFts = db.prepare('INSERT INTO messages_fts(rowid, subject, sender, recipients, body, attachments) VALUES (?,?,?,?,?,?)')

const EXTS = [
  ['pdf', 'application/pdf', 30],
  ['docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 15],
  ['xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 12],
  ['jpg', 'image/jpeg', 14],
  ['png', 'image/png', 12],
  ['pptx', 'application/vnd.openxmlformats-officedocument.presentationml.presentation', 6],
  ['zip', 'application/zip', 4],
  ['txt', 'text/plain', 4],
  ['msg', 'application/vnd.ms-outlook', 3]
]
const extTotal = EXTS.reduce((a, e) => a + e[2], 0)
const pickExt = () => {
  let u = rand() * extTotal
  for (const e of EXTS) if ((u -= e[2]) < 0) return e
  return EXTS[0]
}
// A pool of repeated files (logos, the same contract sent around) for duplicate hashes.
const dupPool = Array.from({ length: 400 }, (_, i) => {
  const [ext, mime] = pickExt()
  return { filename: `${pick(COMMON.slice(25))}-${i}.${ext}`, ext, mime, size: Math.round(Math.exp(9 + rand() * 5)), sha: crypto.createHash('sha256').update(`dup${i}`).digest('hex') }
})
const logNormalSize = () => Math.round(Math.exp(8 + rand() * 8)) // ~3 KB to ~9 MB, a few larger

const START = Date.UTC(2010, 0, 1)
const SPAN = 15 * 365.25 * 86400000
let attId = 1
let attCount = 0
let rareLeft = 6
const BATCH = 2000
const tx = db.transaction((from, to) => {
  for (let id = from; id < to; id++) {
    const s = senders[senderRank()]
    const folder = folders[folderRank()]
    const date = Math.round(START + rand() * SPAN)
    const subjectWords = words(int(3, 9))
    if (rand() < 0.25) subjectWords.unshift(pick(['Re:', 'Fwd:', 'RE:']))
    const subject = subjectWords.join(' ')
    // Body length: log-uniform 50–2000 words.
    const nWords = Math.round(Math.exp(Math.log(50) + rand() * (Math.log(2000) - Math.log(50))))
    const bodyWords = words(nWords)
    if (rareLeft > 0 && id % 15000 === 7) {
      bodyWords.splice(int(0, bodyWords.length - 1), 0, RARE)
      rareLeft--
    }
    const body = bodyWords.join(' ')
    const nR = int(1, 5)
    const rcpts = []
    for (let i = 0; i < nR; i++) rcpts.push({ type: i === 0 || rand() < 0.7 ? 1 : 2, ...recipientsPool[rcptRank()] })
    const atts = []
    if (rand() < 0.3) {
      const k = int(1, 3)
      for (let i = 0; i < k; i++) {
        let a
        if (rand() < 0.2) a = { ...pick(dupPool) }
        else {
          const [ext, mime] = pickExt()
          a = { filename: `${words(int(1, 3)).join('_')}.${ext}`, ext, mime, size: logNormalSize(), sha: crypto.createHash('sha256').update(`a${attId}`).digest('hex') }
        }
        a.cid = (a.ext === 'png' || a.ext === 'jpg') && rand() < 0.4 ? `image${attId}@example` : null
        atts.push(a)
      }
    }
    const to = rcpts.filter((r) => r.type === 1).map((r) => r.name).join('; ')
    const cc = rcpts.filter((r) => r.type === 2).map((r) => r.name).join('; ')
    insMsg.run(
      id, folder.id, String(id * 32 + 4), 'IPM.Note', subject, s.name, s.email, to, cc || null,
      date, date - 60000, date, 1, rand() < 0.85 ? 1 : 0, body.length + 2000 + atts.reduce((x, a) => x + a.size, 0),
      atts.length ? 1 : 0, atts.length, subject.replace(/^(Re|Fwd|RE):\s*/, ''), body.slice(0, 200)
    )
    insBody.run(id, body, null, `From: ${s.name} <${s.email}>\r\nSubject: ${subject}\r\n`)
    for (const r of rcpts) insRcpt.run(id, r.type, r.name, r.email)
    atts.forEach((a, i) => {
      insAtt.run(attId++, id, i, a.filename, a.ext, a.mime, a.size, a.cid, a.sha)
      attCount++
    })
    insFts.run(id, subject, `${s.name} ${s.email}`, rcpts.map((r) => `${r.name} ${r.email}`).join(' '), body, atts.map((a) => a.filename).join(' '))
  }
})
for (let i = 1; i <= N; i += BATCH) {
  tx(i, Math.min(N + 1, i + BATCH))
  if ((i - 1) % 20000 === 0) process.stdout.write(`\r${i - 1}/${N} messages`)
}
process.stdout.write(`\r${N}/${N} messages\n`)
db.prepare('UPDATE folders SET item_count = (SELECT count(*) FROM messages m WHERE m.folder_id = folders.id)').run()

// Same finalize steps as the importer.
db.exec(INDEX_SQL)
db.exec("INSERT INTO messages_fts(messages_fts) VALUES('optimize')")
db.exec('ANALYZE')
const meta = {
  schema_version: SCHEMA_VERSION,
  pst_path: '/nonexistent/bench.pst',
  pst_name: 'bench.pst',
  store_attachments: 0,
  import_started: t0,
  import_finished: Date.now(),
  status: 'complete',
  message_count: N,
  attachment_count: attCount,
  error_count: 0
}
const setMeta = db.prepare('INSERT OR REPLACE INTO meta(key, value) VALUES (?, ?)')
db.transaction(() => {
  for (const [k, v] of Object.entries(meta)) setMeta.run(k, String(v))
})()
db.pragma('wal_checkpoint(TRUNCATE)')
db.pragma('journal_mode = DELETE')
db.close()
const size = fs.statSync(out).size
console.log(`wrote ${out}: ${N} messages, ${attCount} attachments, ${(size / 1048576).toFixed(1)} MB in ${((Date.now() - t0) / 1000).toFixed(1)} s`)
