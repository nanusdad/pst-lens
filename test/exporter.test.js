'use strict'
const test = require('node:test')
const assert = require('node:assert')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { exportAttachments } = require('../src/main/exporter')

const blobs = { 1: Buffer.from('report v1'), 2: Buffer.from('report v1'), 3: Buffer.from('logo'), 4: Buffer.from('other') }
const rows = [
  { id: 1, filename: 'report.pdf', size: 9, date: Date.UTC(2021, 2, 5, 12), sender_email: 'alice@x.com' },
  { id: 2, filename: 'report.pdf', size: 9, date: Date.UTC(2021, 5, 1, 12), sender_email: 'bob@x.com' },
  { id: 3, filename: 'image001.png', size: 4, date: Date.UTC(2021, 5, 1, 12), sender_email: 'bob@x.com', content_id: 'img1', mime_type: 'image/png' },
  { id: 4, filename: 'report.pdf', size: 5, date: Date.UTC(2021, 2, 5, 12), sender_email: 'alice@x.com' }
]
const run = (dir) => exportAttachments({ rows, dir, layout: 'date+sender', getData: (id) => blobs[id] })

test('identical files are written once and linked into each sender folder', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'exp-'))
  const r = await run(dir)
  assert.strictEqual(r.files, 2) // report v1 + other
  assert.strictEqual(r.duplicates, 1)
  assert.strictEqual(r.inline, 1)
  const a = fs.statSync(path.join(dir, 'By date/2021/03-Mar/2021-03-05 report.pdf'))
  const b = fs.statSync(path.join(dir, 'By sender/bob@x.com/2021-06-01 report.pdf'))
  assert.strictEqual(a.ino, b.ino, 'bob gets a hard link to the same file')
  assert.ok(!fs.existsSync(path.join(dir, 'By date/2021/06-Jun')), 'the repeat is not stored again under its own month')
  assert.ok(fs.readFileSync(path.join(dir, 'attachments-index.csv'), 'utf8').includes('bob@x.com'))
})

test('exporting again into the same folder adds nothing', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'exp-'))
  await run(dir)
  const r = await run(dir)
  assert.strictEqual(r.files, 0)
  assert.strictEqual(r.links, 0)
})
