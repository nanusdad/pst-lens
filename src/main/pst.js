'use strict'

// Helpers that turn pst-extractor objects into plain records.
const { PSTFile } = require('pst-extractor')
const { PSTUtil } = require('pst-extractor/dist/PSTUtil.class')
const Long = require('long')
const iconv = require('iconv-lite')
const { deEncapsulateSync } = require('rtf-stream-parser')

// MAPI property tags not exposed as getters by pst-extractor.
const PR_SENDER_SMTP_ADDRESS = 0x5d01
const PR_SENT_REPRESENTING_SMTP_ADDRESS = 0x5d02
const PR_ATTACH_MIME_TAG = 0x370e

const ATTACH_EMBEDDED_MSG = 5

function safe(fn, fallback = null) {
  try {
    const v = fn()
    return v === undefined ? fallback : v
  } catch {
    return fallback
  }
}

function str(v) {
  if (v === null || v === undefined) return ''
  return String(v).replace(/\u0000/g, '').trim()
}

function ms(d) {
  if (!d || !(d instanceof Date)) return null
  const t = d.getTime()
  return Number.isFinite(t) ? t : null
}

function looksLikeSmtp(s) {
  return /^[^\s@/]+@[^\s@]+\.[^\s@]+$/.test(s)
}

function senderEmail(msg) {
  const candidates = [
    safe(() => msg.getStringItem(PR_SENDER_SMTP_ADDRESS)),
    safe(() => msg.getStringItem(PR_SENT_REPRESENTING_SMTP_ADDRESS)),
    safe(() => msg.senderEmailAddress),
    safe(() => msg.sentRepresentingEmailAddress)
  ].map(str)
  return candidates.find(looksLikeSmtp) || candidates.find((c) => c) || ''
}

function rtfToBody(rtf) {
  if (!rtf) return null
  try {
    const res = deEncapsulateSync(rtf, { decode: iconv.decode, mode: 'either', warn: () => {} })
    const text = Buffer.isBuffer(res.text) ? res.text.toString('utf8') : res.text
    return { mode: res.mode, text }
  } catch {
    return null
  }
}

function htmlToText(html) {
  if (!html) return ''
  return html
    .replace(/<(style|script|head)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|tr|li|h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n\s*\n+/g, '\n\n')
    .trim()
}

/** Plain text and HTML bodies for a message, using RTF when that is all there is. */
function bodies(msg) {
  let text = str(safe(() => msg.body, ''))
  let html = str(safe(() => msg.bodyHTML, ''))
  if (!text && !html) {
    const rtf = safe(() => msg.bodyRTF, '')
    const res = rtfToBody(rtf)
    if (res && res.text) {
      if (res.mode === 'html') html = res.text
      else text = res.text
    }
  }
  if (!text && html) text = htmlToText(html)
  return { text, html }
}

function recipients(msg) {
  const out = []
  const n = safe(() => msg.numberOfRecipients, 0) || 0
  for (let i = 0; i < n; i++) {
    const r = safe(() => msg.getRecipient(i))
    if (!r) continue
    const smtp = str(safe(() => r.smtpAddress))
    const addr = str(safe(() => r.emailAddress))
    out.push({
      type: safe(() => r.recipientType, 1),
      name: str(safe(() => r.displayName)),
      email: looksLikeSmtp(smtp) ? smtp : looksLikeSmtp(addr) ? addr : smtp || addr
    })
  }
  return out
}

function extOf(name) {
  const m = /\.([A-Za-z0-9]{1,10})$/.exec(name || '')
  return m ? m[1].toLowerCase() : ''
}

/** Read an attachment's bytes fully into a Buffer. */
function readAttachmentStream(att) {
  const stream = safe(() => att.fileInputStream)
  if (!stream) return null
  const chunks = []
  const bufferSize = 64 * 1024
  let total = 0
  for (;;) {
    const buf = Buffer.alloc(bufferSize)
    const n = stream.read(buf)
    if (!n || n <= 0) break
    chunks.push(n === bufferSize ? buf : buf.subarray(0, n))
    total += n
    if (n < bufferSize) break
  }
  return Buffer.concat(chunks, total)
}

function rfc2047(s) {
  // eslint-disable-next-line no-control-regex
  return /^[\x00-\x7f]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s, 'utf8').toString('base64')}?=`
}

function wrap76(b64) {
  return b64.replace(/.{1,76}/g, '$&\r\n')
}

/** Build a simple .eml for an embedded (attached) Outlook message. */
function messageToEml(msg, depth = 0) {
  const b = bodies(msg)
  const from = str(safe(() => msg.senderName))
  const fromEmail = senderEmail(msg)
  const date = ms(safe(() => msg.clientSubmitTime)) || ms(safe(() => msg.messageDeliveryTime))
  const boundary = `pst2db_${Date.now().toString(36)}_${depth}`
  const lines = []
  lines.push(`From: ${rfc2047(from)}${fromEmail ? ` <${fromEmail}>` : ''}`)
  const to = str(safe(() => msg.displayTo))
  const cc = str(safe(() => msg.displayCC))
  if (to) lines.push(`To: ${rfc2047(to)}`)
  if (cc) lines.push(`Cc: ${rfc2047(cc)}`)
  lines.push(`Subject: ${rfc2047(str(safe(() => msg.subject)))}`)
  if (date) lines.push(`Date: ${new Date(date).toUTCString()}`)
  lines.push('MIME-Version: 1.0')
  lines.push(`Content-Type: multipart/mixed; boundary="${boundary}"`)
  lines.push('')
  const alt = `${boundary}_alt`
  lines.push(`--${boundary}`)
  lines.push(`Content-Type: multipart/alternative; boundary="${alt}"`)
  lines.push('')
  lines.push(`--${alt}`)
  lines.push('Content-Type: text/plain; charset=utf-8')
  lines.push('Content-Transfer-Encoding: base64')
  lines.push('')
  lines.push(wrap76(Buffer.from(b.text || '', 'utf8').toString('base64')))
  if (b.html) {
    lines.push(`--${alt}`)
    lines.push('Content-Type: text/html; charset=utf-8')
    lines.push('Content-Transfer-Encoding: base64')
    lines.push('')
    lines.push(wrap76(Buffer.from(b.html, 'utf8').toString('base64')))
  }
  lines.push(`--${alt}--`)
  const n = safe(() => msg.numberOfAttachments, 0) || 0
  for (let i = 0; i < n; i++) {
    const att = safe(() => msg.getAttachment(i))
    if (!att) continue
    let name = attachmentName(att, i)
    let data
    let mime = str(safe(() => att.mimeTag)) || 'application/octet-stream'
    if (safe(() => att.attachMethod) === ATTACH_EMBEDDED_MSG && depth < 3) {
      const inner = safe(() => att.embeddedPSTMessage)
      if (!inner) continue
      data = Buffer.from(messageToEml(inner, depth + 1), 'utf8')
      mime = 'message/rfc822'
      if (!/\.eml$/i.test(name)) name += '.eml'
    } else {
      data = safe(() => readAttachmentStream(att))
    }
    if (!data) continue
    lines.push(`--${boundary}`)
    lines.push(`Content-Type: ${mime}; name="${rfc2047(name)}"`)
    lines.push(`Content-Disposition: attachment; filename="${rfc2047(name)}"`)
    lines.push('Content-Transfer-Encoding: base64')
    lines.push('')
    lines.push(wrap76(data.toString('base64')))
  }
  lines.push(`--${boundary}--`)
  lines.push('')
  return lines.join('\r\n')
}

function attachmentName(att, i) {
  const n =
    str(safe(() => att.longFilename)) ||
    str(safe(() => att.filename)) ||
    str(safe(() => att.displayName))
  return (n || `attachment-${i + 1}`).replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
}

/**
 * Describe one attachment. When withData is true the bytes are read too
 * (embedded messages are converted to .eml).
 */
function attachmentRecord(att, index, withData) {
  const method = safe(() => att.attachMethod, 0)
  let name = attachmentName(att, index)
  const embedded = method === ATTACH_EMBEDDED_MSG
  let mime = str(safe(() => att.mimeTag)) || str(safe(() => att.getStringItem(PR_ATTACH_MIME_TAG)))
  let data = null
  let embeddedMsg = null
  if (embedded) {
    embeddedMsg = safe(() => att.embeddedPSTMessage)
    if (!name || /^attachment-\d+$/.test(name)) {
      const subj = embeddedMsg ? str(safe(() => embeddedMsg.subject)) : ''
      if (subj) name = subj.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').slice(0, 120)
    }
    if (!/\.(eml|msg)$/i.test(name)) name += '.eml'
    name = name.replace(/\.msg$/i, '.eml')
    mime = 'message/rfc822'
    if (withData && embeddedMsg) data = Buffer.from(messageToEml(embeddedMsg), 'utf8')
  } else if (withData) {
    data = safe(() => readAttachmentStream(att))
  }
  const size = data ? data.length : safe(() => att.filesize, 0) || safe(() => att.size, 0) || 0
  return {
    index,
    filename: name,
    extension: extOf(name),
    mime_type: mime || null,
    size,
    content_id: str(safe(() => att.contentId)).replace(/^<|>$/g, '') || null,
    method,
    is_embedded_message: embedded ? 1 : 0,
    data,
    embeddedMsg
  }
}

function openPst(path) {
  return new PSTFile(path)
}

/** Re-load a message from the PST by its descriptor id. */
function loadMessage(pst, descriptorId) {
  return PSTUtil.detectAndLoadPSTObject(pst, Long.fromString(String(descriptorId)))
}

module.exports = {
  safe,
  str,
  ms,
  senderEmail,
  bodies,
  recipients,
  attachmentRecord,
  htmlToText,
  openPst,
  loadMessage,
  ATTACH_EMBEDDED_MSG
}
