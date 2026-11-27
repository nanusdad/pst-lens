'use strict'

// Saves attachments to disk, organised by date and/or sender, storing each
// distinct file only once. Extra places a file appears are hard links
// (no extra disk space), falling back to symlinks, then to a copy.
const fs = require('fs')
const path = require('path')
const crypto = require('crypto')

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

function clean(s, max = 80) {
  return (
    String(s || '')
      .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
      .replace(/^\.+/, '_')
      .trim()
      .slice(0, max) || 'unknown'
  )
}

function dateFolder(ms) {
  if (!ms) return 'Undated'
  const d = new Date(ms)
  const m = d.getMonth()
  return path.join(String(d.getFullYear()), `${String(m + 1).padStart(2, '0')}-${MONTHS[m]}`)
}

function senderFolder(row) {
  const email = (row.sender_email || '').trim()
  if (/^[^\s@/]+@[^\s@]+$/.test(email)) return clean(email.toLowerCase())
  return clean(row.sender_name || email || 'Unknown sender')
}

function uniquePath(dir, name) {
  const ext = path.extname(name)
  const base = path.basename(name, ext)
  let p = path.join(dir, name)
  let i = 1
  while (fs.existsSync(p)) p = path.join(dir, `${base} (${i++})${ext}`)
  return p
}

function csvCell(v) {
  const s = v === null || v === undefined ? '' : String(v)
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

/**
 * @param {object} o
 * @param {Array}  o.rows       attachment rows (id, filename, size, date, sender_email, sender_name, subject, content_id, mime_type, sha256)
 * @param {(id:number)=>Buffer} o.getData
 * @param {string} o.dir        destination folder
 * @param {'flat'|'date'|'sender'|'date+sender'} [o.layout]
 * @param {boolean} [o.dedupe=true]      identical files are kept once
 * @param {boolean} [o.skipInline=true]  skip images embedded in the email body (logos, signatures)
 * @param {boolean} [o.datePrefix=true]  name files "YYYY-MM-DD original name" so they sort by date
 * @param {(id:number, sha:string)=>void} [o.rememberHash]
 */
async function exportAttachments(o) {
  const { rows, getData, dir, layout = 'flat', dedupe = true, skipInline = true, datePrefix = true, onProgress = () => {}, isCancelled = () => false, rememberHash = () => {} } = o
  const byDate = layout === 'date' || layout === 'date+sender'
  const bySender = layout === 'sender' || layout === 'date+sender'
  const both = byDate && bySender
  const dateRoot = both ? path.join(dir, 'By date') : dir
  const senderRoot = both ? path.join(dir, 'By sender') : dir

  const seen = new Map() // sha -> first saved path
  const placed = new Set() // folder + sha already holding this file
  const index = []
  const st = { total: rows.length, done: 0, files: 0, bytes: 0, links: 0, symlinks: 0, unlinked: 0, already: 0, duplicates: 0, inline: 0, savedBytes: 0, failed: 0, errors: [] }

  const link = (src, dest) => {
    try {
      fs.linkSync(src, dest)
      st.links++
      return 'hardlink'
    } catch {}
    try {
      fs.symlinkSync(path.relative(path.dirname(dest), src), dest)
      st.symlinks++
      return 'symlink'
    } catch {}
    // Drives that support neither (e.g. FAT/exFAT USB sticks): never copy; index.csv still lists it.
    st.unlinked++
    return null
  }

  // Re-exporting into the same folder: reuse a file that is already there with identical content.
  const existingSame = (folder, name, data, sha) => {
    const ext = path.extname(name)
    const base = path.basename(name, ext)
    for (let i = 0; ; i++) {
      const p = path.join(folder, i ? `${base} (${i})${ext}` : name)
      let stt
      try {
        stt = fs.statSync(p)
      } catch {
        return null // reached the first free name: not exported before
      }
      if (stt.size === data.length && crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex') === sha) return p
    }
  }

  for (const row of rows) {
    if (isCancelled()) break
    try {
      const isInlineImage = row.content_id && (/^image\//i.test(row.mime_type || '') || /^(png|jpe?g|gif|bmp|webp)$/i.test(row.extension || ''))
      if (skipInline && isInlineImage) {
        st.inline++
      } else {
        const folders = []
        if (byDate) folders.push({ dir: path.join(dateRoot, dateFolder(row.date)), kind: 'date' })
        if (bySender) folders.push({ dir: path.join(senderRoot, senderFolder(row)), kind: 'sender' })
        if (!folders.length) folders.push({ dir, kind: 'flat' })

        const data = getData(row.id)
        const sha = row.sha256 || crypto.createHash('sha256').update(data).digest('hex')
        if (!row.sha256) rememberHash(row.id, sha)
        let name = clean(row.filename || `attachment-${row.id}`, 180)
        if (datePrefix && row.date) {
          const d = new Date(row.date)
          name = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${name}`
        }
        const first = dedupe ? seen.get(sha) : null
        const paths = []
        let primary = first
        for (const { dir: folder, kind } of folders) {
          const key = `${folder}\u0000${sha}`
          // A repeated file is kept only where it was first seen in the date/flat view,
          // but every sender who sent it gets a link in their folder.
          if (dedupe && (placed.has(key) || (first && kind !== 'sender'))) continue
          fs.mkdirSync(folder, { recursive: true })
          const prior = existingSame(folder, name, data, sha)
          if (prior) {
            if (!primary) primary = prior
            st.already++
            placed.add(key)
            paths.push(prior)
            continue
          }
          const dest = uniquePath(folder, name)
          if (!primary) {
            fs.writeFileSync(dest, data)
            if (row.date) {
              const t = new Date(row.date)
              try {
                fs.utimesSync(dest, t, t)
              } catch {}
            }
            primary = dest
            st.files++
            st.bytes += data.length
          } else if (!link(primary, dest)) {
            continue
          }
          placed.add(key)
          paths.push(dest)
        }
        if (first) {
          st.duplicates++
          st.savedBytes += data.length
        } else if (dedupe) seen.set(sha, primary)
        index.push({
          row,
          sha,
          paths,
          duplicateOf: first && first !== paths[0] ? first : ''
        })
      }
    } catch (e) {
      st.failed++
      if (st.errors.length < 10) st.errors.push(`${row.filename}: ${e.message}`)
    }
    st.done++
    if (st.done % 10 === 0 || st.done === rows.length) {
      onProgress({ done: st.done, total: st.total, failed: st.failed })
      await new Promise((r) => setImmediate(r))
    }
  }

  // index.csv: one line per attachment, so nothing is lost by de-duplicating.
  const rel = (p) => (p ? path.relative(dir, p) : '')
  const lines = [['saved_as', 'also_at', 'same_file_as', 'file_name', 'size', 'date', 'sender_email', 'sender_name', 'subject', 'sha256'].join(',')]
  for (const e of index) {
    const r = e.row
    lines.push(
      [
        rel(e.paths[0]),
        e.paths.slice(1).map(rel).join(' | '),
        rel(e.duplicateOf),
        r.filename,
        r.size,
        r.date ? new Date(r.date).toISOString() : '',
        r.sender_email,
        r.sender_name,
        r.subject,
        e.sha
      ]
        .map(csvCell)
        .join(',')
    )
  }
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'attachments-index.csv'), '﻿' + lines.join('\r\n'))
  st.cancelled = isCancelled()
  st.dir = dir
  return st
}

module.exports = { exportAttachments, dateFolder, senderFolder }
