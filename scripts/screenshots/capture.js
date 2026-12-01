'use strict'
// Take the README screenshots: runs the real app against the demo database in a throwaway
// profile (your own settings and recent list are not touched) and saves PNGs.
//
//   node scripts/screenshots/make-demo-db.js /tmp/demo.sqlite
//   npx electron scripts/screenshots/capture.js /tmp/demo.sqlite docs/screenshots
const { app, BrowserWindow } = require('electron')
const fs = require('fs')
const os = require('os')
const path = require('path')

const [dbPath, outDir = 'docs/screenshots'] = process.argv.slice(2).filter((a) => !a.startsWith('-') && !a.endsWith('capture.js'))
if (!dbPath) {
  console.error('usage: electron scripts/screenshots/capture.js <demo.sqlite> [outDir]')
  process.exit(1)
}
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'pstlens-shots-'))
app.setPath('userData', profile)
fs.writeFileSync(path.join(profile, 'settings.json'), JSON.stringify({ theme: 'light', language: 'en' }))
fs.mkdirSync(outDir, { recursive: true })

require('../../src/main/main.js')

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
async function main() {
  await app.whenReady()
  let win
  while (!(win = BrowserWindow.getAllWindows()[0]) || !win.isVisible()) await sleep(100)
  win.setContentSize(1440, 900)
  win.center()
  const js = (code) => win.webContents.executeJavaScript(`(async () => { ${code} })()`)
  const shot = async (name) => {
    await sleep(1200)
    const img = await win.webContents.capturePage()
    const file = path.join(outDir, `${name}.png`)
    fs.writeFileSync(file, img.resize({ width: 1440, quality: 'best' }).toPNG())
    console.log('saved', file)
  }
  // Open the first row in the list that has attachments.
  const openRowWithAttachment = `
    for (let i = 0; i < 40; i++) {
      const m = rowAt(i)
      if (m && m.has_attachments) { selectRow(i); return i }
    }
    selectRow(0)`

  await js(`await openDatabase(${JSON.stringify(path.resolve(dbPath))})`)
  await sleep(800)
  await js(`selectFolder(2)`)
  await sleep(800)
  await js(openRowWithAttachment)
  await shot('mail')

  await js(`searchFor('budget has:attachment after:2022-01-01')`)
  await sleep(800)
  await js(openRowWithAttachment)
  await shot('search')

  await js(`setView('attachments')`)
  await shot('attachments')

  await js(`setView('insights')`)
  await sleep(1500)
  await shot('insights')

  // Dark theme, scrolled to the activity heatmap and the attachment charts.
  await js(`await saveSetting({ theme: 'dark' })`)
  await js(`document.querySelector('#cHeat').scrollIntoView({ block: 'start' })`)
  await shot('insights-dark')

  app.exit(0)
}
main().catch((e) => {
  console.error(e)
  app.exit(1)
})
