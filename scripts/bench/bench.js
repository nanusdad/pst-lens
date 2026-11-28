#!/usr/bin/env node
'use strict'
// Time the Store's read queries against a benchmark database (see make-bench-db.js).
//
//   node scripts/bench/bench.js [db.sqlite] [--runs 5] [--json out.json] [--compare before.json] [--store path/to/store.js]
//
// "warm" = median of N runs on one open Store. "cold" = a fresh Store (new connection, empty
// SQLite page cache) running the query once; the operating system's file cache stays warm.
const fs = require('fs')
const os = require('os')
const path = require('path')

const argv = process.argv.slice(2)
const opt = (name, def) => {
  const i = argv.indexOf(`--${name}`)
  return i >= 0 ? argv[i + 1] : def
}
const dbPath = argv[0] && !argv[0].startsWith('--') ? argv[0] : path.join(os.tmpdir(), 'pstlens-bench.sqlite')
const RUNS = +opt('runs', 5)
const jsonOut = opt('json')
const compare = opt('compare') ? JSON.parse(fs.readFileSync(opt('compare'), 'utf8')) : null
// --store lets you time another copy of store.js (for example the previous version) on the same database.
const { Store } = require(path.resolve(opt('store', path.join(__dirname, '../../src/main/store.js'))))

const now = () => Number(process.hrtime.bigint()) / 1e6
const median = (a) => {
  const s = [...a].sort((x, y) => x - y)
  return s[Math.floor(s.length / 2)]
}
// Clear any cached Insights numbers so "stats" measures the real computation.
const clearCache = (s) => {
  try {
    s.db.prepare("DELETE FROM meta WHERE key LIKE 'cache:%'").run()
  } catch {}
  if (s._statsCache) s._statsCache = null
}

const searches = [
  ['common word', 'project'],
  ['rare word', 'quetzalcoatlite'],
  ['prefix "pr"', 'pr'],
  ['prefix "pro"', 'pro'],
  ['prefix "proj"', 'proj'],
  ['phrase', '"project meeting"'],
  ['from:', 'from:alex'],
  ['has:attachment ext:pdf', 'has:attachment ext:pdf']
]
const cases = [
  ['listMessages page 1, no query', (s) => s.listMessages({ offset: 0, limit: 100 })],
  ['listMessages offset 50,000', (s) => s.listMessages({ offset: 50000, limit: 100 })],
  ['countMessages, no query', (s) => s.countMessages({})]
]
for (const [label, q] of searches) {
  cases.push([`search ${label}: relevance`, (s) => s.listMessages({ query: q, sort: 'relevance', offset: 0, limit: 100 })])
  cases.push([`search ${label}: date`, (s) => s.listMessages({ query: q, sort: 'date_desc', offset: 0, limit: 100 })])
  cases.push([`search ${label}: count`, (s) => s.countMessages({ query: q })])
}
cases.push(
  ['listAttachments page 1', (s) => s.listAttachments({ offset: 0, limit: 200 })],
  ['listAttachments offset 30,000', (s) => s.listAttachments({ offset: 30000, limit: 200 })],
  ['listAttachments filter "report", page 1', (s) => s.listAttachments({ query: 'report', offset: 0, limit: 200 })],
  ['listAttachments filter "report", offset 1,000', (s) => s.listAttachments({ query: 'report', offset: 1000, limit: 200 })],
  ['countAttachments filter "report"', (s) => s.countAttachments({ query: 'report' })],
  ['attachmentStats()', (s) => (clearCache(s), s.attachmentStats())],
  ['stats() (first time)', (s) => (clearCache(s), s.stats())],
  ['folders()', (s) => s.folders()]
)

const results = {}
const sizes = {}
for (const [label, fn] of cases) {
  // cold: fresh connection
  let s = new Store(dbPath)
  let t = now()
  const r = fn(s)
  const cold = now() - t
  s.close()
  // warm: N runs on one connection (after one untimed run)
  s = new Store(dbPath)
  fn(s)
  const times = []
  for (let i = 0; i < RUNS; i++) {
    t = now()
    fn(s)
    times.push(now() - t)
  }
  s.close()
  results[label] = { warm: median(times), cold }
  sizes[label] = Array.isArray(r) ? r.length : typeof r === 'number' ? r : r && r.n != null ? r.n : ''
}
// stats() on a repeat open, the way the app calls it the second time a database is opened.
{
  let s = new Store(dbPath)
  s.stats()
  s.close()
  s = new Store(dbPath)
  const t = now()
  s.stats()
  const cold = now() - t
  const times = []
  for (let i = 0; i < RUNS; i++) {
    const t2 = now()
    s.stats()
    times.push(now() - t2)
  }
  s.close()
  results['stats() (repeat open)'] = { warm: median(times), cold }
  sizes['stats() (repeat open)'] = ''
}

const f = (x) => (x == null ? '' : x < 10 ? x.toFixed(2) : x < 100 ? x.toFixed(1) : Math.round(x).toString())
const rows = Object.entries(results).map(([k, v]) => {
  const b = compare && compare.results[k]
  return [k, String(sizes[k]), f(v.warm), f(v.cold), ...(compare ? [b ? f(b.warm) : '', b ? f(b.cold) : '', b ? `${(b.warm / v.warm).toFixed(1)}×` : ''] : [])]
})
const head = ['query', 'rows', 'warm ms', 'cold ms', ...(compare ? ['before warm', 'before cold', 'warm speed-up'] : [])]
const widths = head.map((h, i) => Math.max(h.length, ...rows.map((r) => r[i].length)))
const line = (r) => r.map((c, i) => (i === 0 ? c.padEnd(widths[i]) : c.padStart(widths[i]))).join('  ')
console.log(`${dbPath}  (${(fs.statSync(dbPath).size / 1048576).toFixed(1)} MB, median of ${RUNS} warm runs)`)
console.log(line(head))
console.log(widths.map((w) => '-'.repeat(w)).join('  '))
for (const r of rows) console.log(line(r))
if (jsonOut) fs.writeFileSync(jsonOut, JSON.stringify({ db: dbPath, size: fs.statSync(dbPath).size, results, sizes }, null, 2))
