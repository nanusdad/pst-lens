'use strict'
// Checks for the read-side speed-ups: page-then-snippet listing and the cached Insights numbers.
const test = require('node:test')
const assert = require('node:assert')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { execFileSync } = require('child_process')
const { Store } = require('../src/main/store')

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pstlens-perf-test-'))
const dbPath = path.join(dir, 'small.sqlite')
execFileSync(process.execPath, [path.join(__dirname, '..', 'scripts', 'bench', 'make-bench-db.js'), dbPath, '--messages', '600'], { stdio: 'ignore' })
test.after(() => fs.rmSync(dir, { recursive: true, force: true }))

test('search pages keep their order and carry highlighted snippets', () => {
  const s = new Store(dbPath)
  try {
    const all = s.listMessages({ query: 'project', sort: 'date_desc', offset: 0, limit: 1000 })
    assert.ok(all.length > 20)
    const page = s.listMessages({ query: 'project', sort: 'date_desc', offset: 10, limit: 10 })
    assert.deepStrictEqual(page.map((r) => r.id), all.slice(10, 20).map((r) => r.id))
    for (const r of page) assert.match(r.snippet, /\u0001project\u0002/i)
    for (let i = 1; i < all.length; i++) assert.ok(all[i - 1].date >= all[i].date)
    assert.deepStrictEqual(s.listMessages({ query: 'nosuchwordanywhere', offset: 0, limit: 10 }), [])
    const plain = s.listMessages({ offset: 0, limit: 5 })
    assert.strictEqual(plain.length, 5)
    assert.ok(plain.every((r) => typeof r.snippet === 'string'))
  } finally {
    s.close()
  }
})

test('stats are cached across opens and refreshed when fingerprints change', () => {
  let s = new Store(dbPath)
  const first = s.stats()
  s.close()
  s = new Store(dbPath)
  try {
    const cachedRow = s.db.prepare("SELECT value FROM meta WHERE key = 'cache:stats'").get()
    assert.ok(cachedRow, 'stats were saved in meta')
    assert.deepStrictEqual(s.stats(), first)
    // Removing one fingerprint changes the data version, so the numbers are computed again.
    const before = s.attachmentStats().hashed
    s.db.prepare('UPDATE attachments SET sha256 = NULL WHERE id = (SELECT min(id) FROM attachments)').run()
    assert.strictEqual(s.attachmentStats().hashed, before - 1)
    assert.strictEqual(s.stats().att.hashed, before - 1)
  } finally {
    s.close()
  }
})
