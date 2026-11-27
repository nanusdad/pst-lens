'use strict'

// Runs inside an Electron utilityProcess so a long import never blocks the UI.
const { importPst } = require('./importer')

let cancelled = false
let running = false

process.parentPort.on('message', async (e) => {
  const msg = e.data
  if (msg.type === 'cancel') {
    cancelled = true
    return
  }
  if (msg.type === 'start' && !running) {
    running = true
    try {
      await importPst({
        ...msg.options,
        onProgress: (p) => process.parentPort.postMessage({ type: 'progress', progress: p }),
        isCancelled: () => cancelled
      })
    } catch (err) {
      process.parentPort.postMessage({ type: 'error', error: err && err.message ? err.message : String(err) })
    }
    running = false
    process.exit(0)
  }
})
