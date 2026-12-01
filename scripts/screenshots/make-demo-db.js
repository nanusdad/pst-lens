#!/usr/bin/env node
'use strict'
// Build a small demo PST Lens database of made-up but realistic-looking mail, for README
// screenshots. Every person, company and message here is fictional (example.* domains).
//
//   node scripts/screenshots/make-demo-db.js [out.sqlite]
//
// Default output: <system temp>/pstlens-demo.sqlite. Nothing here reads a real PST.
const fs = require('fs')
const os = require('os')
const path = require('path')
const crypto = require('crypto')
const Database = require('better-sqlite3')
const { CREATE_SQL, INDEX_SQL, SCHEMA_VERSION } = require('../../src/main/schema')

const out = process.argv[2] || path.join(os.tmpdir(), 'pstlens-demo.sqlite')
const N = 6000

let seed = 7
function rand() {
  seed |= 0
  seed = (seed + 0x6d2b79f5) | 0
  let x = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x
  return ((x ^ (x >>> 14)) >>> 0) / 4294967296
}
const int = (lo, hi) => lo + Math.floor(rand() * (hi - lo + 1))
const pick = (arr) => arr[Math.floor(rand() * arr.length)]
const weighted = (n, s = 1.1) => {
  const w = Array.from({ length: n }, (_, r) => 1 / Math.pow(r + 1, s))
  const tot = w.reduce((a, b) => a + b, 0)
  return () => {
    let u = rand() * tot
    for (let i = 0; i < n; i++) if ((u -= w[i]) < 0) return i
    return n - 1
  }
}

// ---- people ----
const ME = { name: 'Sam Rivera', email: 'sam.rivera@lakeside.example' }
const PEOPLE = [
  ['Priya Nair', 'lakeside.example'], ['Daniel Okafor', 'lakeside.example'], ['Mei Chen', 'lakeside.example'],
  ['Tom Becker', 'lakeside.example'], ['Laura Gomez', 'lakeside.example'], ['Ahmed Hassan', 'lakeside.example'],
  ['Grace Kim', 'lakeside.example'], ['Jonas Weber', 'lakeside.example'], ['Olivia Brown', 'lakeside.example'],
  ['Ravi Menon', 'globex.example'], ['Hannah Lee', 'globex.example'], ['Carlos Ruiz', 'initech.example'],
  ['Sofia Rossi', 'initech.example'], ['Ben Carter', 'acme.example'], ['Nora Fischer', 'acme.example'],
  ['Facilities Team', 'lakeside.example'], ['IT Service Desk', 'lakeside.example'], ['HR Department', 'lakeside.example'],
  ['Elena Petrova', 'harbor.example'], ['Kwame Mensah', 'harbor.example'], ['Lucy Turner', 'example.org'],
  ['Mark Davies', 'example.org'], ['Aisha Bello', 'example.net'], ['Peter Novak', 'example.net'],
  ['Travel Desk', 'lakeside.example'], ['Finance', 'lakeside.example'], ['Conference Office', 'example.org']
].map(([name, dom]) => ({ name, email: `${name.toLowerCase().replace(/[^a-z]+/g, '.')}@${dom}` }))
const personRank = weighted(PEOPLE.length, 0.9)

// ---- message templates ----
const PROJECTS = ['Clinic Expansion', 'Website Redesign', 'Data Platform', 'Annual Report', 'Field Survey']
const CLIENTS = ['Globex', 'Initech', 'Acme', 'Harbor Health']
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const SUBJECTS = [
  () => `${pick(PROJECTS)}: weekly status update`,
  () => `Budget review for Q${int(1, 4)}`,
  () => `Invoice ${int(1000, 9999)} from ${pick(CLIENTS)}`,
  () => `Meeting notes – ${pick(PROJECTS)} steering group`,
  () => `Draft proposal for ${pick(CLIENTS)}`,
  () => `Contract renewal: ${pick(CLIENTS)}`,
  () => `Travel booking confirmation`,
  () => `Agenda for ${pick(MONTHS)} board meeting`,
  () => `Quick question about the ${pick(PROJECTS).toLowerCase()} timeline`,
  () => `Updated slides for ${pick(CLIENTS)} presentation`,
  () => `Server maintenance this weekend`,
  () => `Lunch on Friday?`,
  () => `Holiday schedule and office closure`,
  () => `Survey results – first look`,
  () => `Annual leave request`,
  () => `Photos from the team offsite`,
  () => `Reminder: timesheets due Friday`,
  () => `Final report for review`,
  () => `Welcome to the team!`,
  () => `Conference registration confirmed`
]
const SENTENCES = [
  'Please find the latest version attached.',
  'Thanks for pulling this together so quickly.',
  'Could you take a look before Thursday and let me know if anything is missing?',
  'We agreed to move the review to next week so the numbers can be finalized.',
  'The client asked for a short summary of the main changes since the last draft.',
  'I have added comments in the document where we still need input from finance.',
  'Let me know if you would like to go through it on a call.',
  'The budget is still within the approved range, with a small overrun on travel.',
  'I will circulate the minutes once everyone has had a chance to review them.',
  'Facilities have confirmed the room is booked for the whole afternoon.',
  'We are still waiting for the signed contract from their legal team.',
  'The survey closed with a response rate of just over sixty percent.',
  'Happy to help with the slides if you send me the outline.',
  'Can we keep this to thirty minutes? I have a hard stop at four.',
  'The invoice has been approved and should be paid within the usual thirty days.',
  'I have booked the flights and the hotel is two blocks from the venue.',
  'Good catch on the totals in the second table; I have fixed it in this version.',
  'We should plan the next phase once the pilot results are in.'
]
const GREET = ['Hi', 'Hello', 'Dear', 'Hi all,', 'Morning']
const SIGN = ['Thanks,', 'Best regards,', 'Cheers,', 'Kind regards,', 'Thanks again,']

// ---- attachments ----
const FILES = [
  ['Q{q} budget forecast.xlsx', 'xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 80e3, 900e3],
  ['{p} status report.pdf', 'pdf', 'application/pdf', 200e3, 3e6],
  ['Board minutes {m}.pdf', 'pdf', 'application/pdf', 100e3, 600e3],
  ['Proposal - {c}.docx', 'docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 60e3, 1.5e6],
  ['{c} presentation.pptx', 'pptx', 'application/vnd.openxmlformats-officedocument.presentationml.presentation', 400e3, 6e6],
  ['Invoice {n}.pdf', 'pdf', 'application/pdf', 40e3, 200e3],
  ['IMG_{n}.jpg', 'jpg', 'image/jpeg', 300e3, 3e6],
  ['Survey data.csv', 'csv', 'text/csv', 50e3, 1e6],
  ['Itinerary.pdf', 'pdf', 'application/pdf', 50e3, 150e3],
  ['Invoice {n}.pdf', 'pdf', 'application/pdf', 40e3, 200e3],
  ['Site photos.zip', 'zip', 'application/zip', 4e6, 20e6],
  ['Itinerary.pdf', 'pdf', 'application/pdf', 50e3, 150e3]
]
// Files that get sent around repeatedly (same bytes), so duplicate detection has something to find.
const SHARED = [
  { filename: 'Signed contract - Globex.pdf', ext: 'pdf', mime: 'application/pdf', size: 2_340_112 },
  { filename: 'Brand guidelines 2021.pdf', ext: 'pdf', mime: 'application/pdf', size: 8_912_404 },
  { filename: 'Staff handbook.pdf', ext: 'pdf', mime: 'application/pdf', size: 3_107_998 },
  { filename: 'Org chart.pptx', ext: 'pptx', mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', size: 1_204_551 }
].map((f) => ({ ...f, sha: crypto.createHash('sha256').update(f.filename).digest('hex') }))
const LOGO = { filename: 'image001.png', ext: 'png', mime: 'image/png', size: 14_208, sha: crypto.createHash('sha256').update('logo').digest('hex'), cid: 'image001.png@01D0' }

function makeFile(date) {
  const [tpl, ext, mime, lo, hi] = pick(FILES)
  const d = new Date(date)
  const filename = tpl
    .replace('{q}', String(Math.floor(d.getMonth() / 3) + 1))
    .replace('{p}', pick(PROJECTS))
    .replace('{c}', pick(CLIENTS))
    .replace('{m}', `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`)
    .replace('{n}', String(int(1000, 9999)))
  const size = Math.round(Math.exp(Math.log(lo) + rand() * (Math.log(hi) - Math.log(lo))))
  return { filename, ext, mime, size, sha: crypto.createHash('sha256').update(`${filename}${size}${rand()}`).digest('hex') }
}

// ---- dates: weekday business hours, more mail in recent years ----
const START = new Date(2017, 0, 1).getTime()
const END = new Date(2024, 5, 30).getTime()
function makeDate() {
  for (;;) {
    const u = Math.pow(rand(), 0.75)
    const d = new Date(START + u * (END - START))
    const wd = d.getDay()
    if ((wd === 0 || wd === 6) && rand() < 0.88) continue
    let hour = rand() < 0.9 ? int(8, 18) : int(0, 23)
    if (hour === 13 && rand() < 0.5) hour = int(9, 11) // lunch dip
    d.setHours(hour, int(0, 59), int(0, 59))
    return d.getTime()
  }
}

// ---- build ----
for (const s of ['', '-wal', '-shm']) if (fs.existsSync(out + s)) fs.unlinkSync(out + s)
const db = new Database(out)
db.pragma('journal_mode = WAL')
db.exec(CREATE_SQL)

const FOLDERS = [
  [1, null, 'Top of Outlook data file', '/', 0],
  [2, 1, 'Inbox', '/Inbox', 1],
  [3, 1, 'Sent Items', '/Sent Items', 1],
  [4, 1, 'Archive', '/Archive', 1],
  [5, 4, '2017–2019', '/Archive/2017–2019', 2],
  [6, 4, '2020–2021', '/Archive/2020–2021', 2],
  [7, 1, 'Projects', '/Projects', 1],
  ...PROJECTS.map((p, i) => [8 + i, 7, p, `/Projects/${p}`, 2]),
  [13, 1, 'Clients', '/Clients', 1],
  ...CLIENTS.map((c, i) => [14 + i, 13, c, `/Clients/${c}`, 2]),
  [18, 1, 'Newsletters', '/Newsletters', 1],
  [19, 1, 'Deleted Items', '/Deleted Items', 1]
]
const insFolder = db.prepare('INSERT INTO folders(id, parent_id, name, path, depth, container_class, item_count) VALUES (?,?,?,?,?,?,0)')
db.transaction(() => FOLDERS.forEach((f) => insFolder.run(...f, f[0] === 1 ? null : 'IPF.Note')))()

function folderFor(date, subject, sent) {
  if (sent) return 3
  const proj = PROJECTS.findIndex((p) => subject.includes(p))
  const client = CLIENTS.findIndex((c) => subject.includes(c))
  if (rand() < 0.03) return 19
  if (proj >= 0 && rand() < 0.6) return 8 + proj
  if (client >= 0 && rand() < 0.6) return 14 + client
  const y = new Date(date).getFullYear()
  if (y <= 2019) return 5
  if (y <= 2021) return 6
  return 2
}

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

let attId = 1
db.transaction(() => {
  for (let id = 1; id <= N; id++) {
    const date = makeDate()
    const sent = rand() < 0.22
    const other = PEOPLE[personRank()]
    const from = sent ? ME : other
    let subject = pick(SUBJECTS)()
    if (rand() < 0.3) subject = `${pick(['Re: ', 'RE: ', 'Fwd: '])}${subject}`
    const to = sent ? [other] : [ME]
    if (rand() < 0.35) to.push(PEOPLE[personRank()])
    const cc = rand() < 0.25 ? [PEOPLE[personRank()]] : []
    const firstName = to[0].name.split(' ')[0]
    const paras = Array.from({ length: int(1, 3) }, () => Array.from({ length: int(2, 4) }, () => pick(SENTENCES)).join(' '))
    const body = `${pick(GREET)} ${firstName},\n\n${paras.join('\n\n')}\n\n${pick(SIGN)}\n${from.name.split(' ')[0]}`
    const atts = []
    if (rand() < 0.15 && from.email.endsWith('lakeside.example')) atts.push({ ...LOGO })
    if (rand() < 0.32) {
      const k = rand() < 0.7 ? 1 : int(2, 3)
      for (let i = 0; i < k; i++) atts.push(rand() < 0.15 ? { ...pick(SHARED) } : makeFile(date))
    }
    const realAtts = atts.filter((a) => !a.cid)
    const folderId = folderFor(date, subject, sent)
    insMsg.run(
      id, folderId, String(id * 32 + 4), 'IPM.Note', subject, from.name, from.email,
      to.map((p) => p.name).join('; '), cc.map((p) => p.name).join('; ') || null,
      date, date - 30000, date, rand() < 0.04 ? 2 : 1, date < END - 20 * 86400000 || rand() < 0.5 ? 1 : 0,
      body.length + 3000 + atts.reduce((x, a) => x + a.size, 0), realAtts.length ? 1 : 0, atts.length,
      subject.replace(/^(Re|RE|Fwd): /, ''), body.replace(/\s+/g, ' ').slice(0, 200)
    )
    insBody.run(id, body, null, `From: ${from.name} <${from.email}>\r\nSubject: ${subject}\r\n`)
    for (const p of to) insRcpt.run(id, 1, p.name, p.email)
    for (const p of cc) insRcpt.run(id, 2, p.name, p.email)
    atts.forEach((a, i) => insAtt.run(attId++, id, i, a.filename, a.ext, a.mime, a.size, a.cid || null, a.sha))
    insFts.run(id, subject, `${from.name} ${from.email}`, [...to, ...cc].map((p) => `${p.name} ${p.email}`).join(' '), body, atts.map((a) => a.filename).join(' '))
  }
})()
db.prepare('UPDATE folders SET item_count = (SELECT count(*) FROM messages m WHERE m.folder_id = folders.id)').run()
db.prepare('UPDATE folders SET unread_count = (SELECT count(*) FROM messages m WHERE m.folder_id = folders.id AND is_read = 0)').run()
db.exec(INDEX_SQL)
db.exec("INSERT INTO messages_fts(messages_fts) VALUES('optimize')")
db.exec('ANALYZE')
const meta = {
  schema_version: SCHEMA_VERSION,
  pst_path: '/demo/Sam Rivera archive.pst',
  pst_name: 'Sam Rivera archive.pst',
  store_attachments: 0,
  import_started: Date.now() - 42000,
  import_finished: Date.now(),
  status: 'complete',
  message_count: N,
  attachment_count: attId - 1,
  error_count: 0
}
const setMeta = db.prepare('INSERT OR REPLACE INTO meta(key, value) VALUES (?, ?)')
db.transaction(() => Object.entries(meta).forEach(([k, v]) => setMeta.run(k, String(v))))()
db.pragma('wal_checkpoint(TRUNCATE)')
db.pragma('journal_mode = DELETE')
db.close()
console.log(`wrote ${out}: ${N} messages, ${attId - 1} attachments`)
