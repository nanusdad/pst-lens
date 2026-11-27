#!/usr/bin/env node
'use strict'
// Headless import: node scripts/cli-import.js <file.pst> <out.sqlite> [--no-attachments]
const { importPst } = require('../src/main/importer')
const [pstPath, dbPath] = process.argv.slice(2)
if (!pstPath || !dbPath) {
  console.error('usage: cli-import.js <file.pst> <out.sqlite> [--no-attachments]')
  process.exit(1)
}
importPst({
  pstPath,
  dbPath,
  storeAttachments: !process.argv.includes('--no-attachments'),
  onProgress: (p) => {
    if (p.phase === 'importing') process.stdout.write(`\r${p.done}/${p.total} ${p.rate.toFixed(0)} msg/s errors=${p.errors}   `)
    else if (p.phase === 'done') console.log('\n' + JSON.stringify(p, null, 2))
    else console.log(p.message || p.phase)
  }
}).catch((e) => {
  console.error(e)
  process.exit(1)
})
