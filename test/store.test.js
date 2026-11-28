'use strict'
const test = require('node:test')
const assert = require('node:assert')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { parseQuery, Store } = require('../src/main/store')
const { importPst } = require('../src/main/importer')

test('parseQuery: words become prefix terms', () => {
  assert.strictEqual(parseQuery('budget report').fts, '"budget"* "report"*')
})
test('parseQuery: phrase, OR, exclusion', () => {
  assert.strictEqual(parseQuery('"west texas" -november').fts, '("west texas") NOT ("november"*)')
  assert.strictEqual(parseQuery('gas OR power').fts, '"gas"* OR "power"*')
})
test('parseQuery: field filters and SQL filters', () => {
  const q = parseQuery('from:alice has:attachment after:2021-01-01 ext:pdf')
  assert.strictEqual(q.fts, 'sender : "alice"*')
  assert.strictEqual(q.where.length, 3)
  assert.strictEqual(q.params.e1 || q.params.e0 || q.params.e2, 'pdf')
})
test('parseQuery: quotes inside input cannot break FTS syntax', () => {
  assert.doesNotThrow(() => parseQuery('he said "hi'))
})

// Set PST_TEST_FILE to a .pst to run the end-to-end test.
const pst = process.env.PST_TEST_FILE
test('import a PST and query it', { skip: !pst && 'PST_TEST_FILE not set' }, async () => {
  const db = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'pstlens-test-')), 'out.sqlite')
  const r = await importPst({ pstPath: pst, dbPath: db, storeAttachments: true })
  assert.ok(r.messages > 0)
  const s = new Store(db)
  assert.strictEqual(s.countMessages({}), r.messages)
  const first = s.listMessages({ limit: 1 })[0]
  const m = s.getMessage(first.id)
  assert.ok(m.subject !== undefined)
  const atts = s.listAttachments({ limit: 5 })
  for (const a of atts) assert.strictEqual(s.attachmentData(a.id).length, a.size)
  const st = s.stats()
  assert.strictEqual(st.totals.messages, r.messages)
  s.close()
})
