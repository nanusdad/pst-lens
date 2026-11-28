'use strict'
const test = require('node:test')
const assert = require('node:assert')
const fs = require('fs')
const path = require('path')
const I18N = require('../src/renderer/i18n.js')

const { en, fr, es } = I18N.dict
const forms = (v) => (typeof v === 'object' ? Object.values(v) : [v])
const placeholders = (v) => new Set(forms(v).flatMap((s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1])))

for (const [name, d] of Object.entries({ fr, es })) {
  test(`${name} has exactly the same keys as en`, () => {
    assert.deepStrictEqual(Object.keys(d).sort(), Object.keys(en).sort())
  })
  test(`${name} has no empty values and keeps every placeholder`, () => {
    for (const [k, v] of Object.entries(en)) {
      for (const s of forms(d[k])) assert.ok(typeof s === 'string' && s.trim(), `${name}.${k} is empty`)
      if (typeof v === 'object') assert.strictEqual(typeof d[k], 'object', `${name}.${k} should have plural forms`)
      const want = placeholders(v)
      const got = placeholders(d[k])
      for (const p of want) assert.ok(got.has(p), `${name}.${k} is missing {${p}}`)
    }
  })
}

test('en values are not empty', () => {
  for (const [k, v] of Object.entries(en)) for (const s of forms(v)) assert.ok(s.trim(), `en.${k} is empty`)
})

test('every key used in the code exists in en', () => {
  const root = path.join(__dirname, '..', 'src')
  const files = ['renderer/app.js', 'renderer/index.html', 'main/main.js', 'main/store.js']
  const used = new Set()
  for (const f of files) {
    const src = fs.readFileSync(path.join(root, f), 'utf8')
    for (const m of src.matchAll(/\bt\(\s*'([\w.]+)'/g)) used.add(m[1])
    for (const m of src.matchAll(/data-i18n(?:-placeholder|-title|-aria)?="([\w.]+)"/g)) used.add(m[1])
    // card('cX', 'ins.month', …) builds `${prefix}.title` and `${prefix}.sub`
    for (const m of src.matchAll(/card\('\w+', '([\w.]+)'/g)) used.add(`${m[1]}.title`).add(`${m[1]}.sub`)
  }
  for (const u of ['B', 'KB', 'MB', 'GB', 'TB']) used.add(`unit.${u}`)
  const missing = [...used].filter((k) => !(k in en))
  assert.deepStrictEqual(missing, [])
})

test('t() fills placeholders, formats numbers and picks plural forms', () => {
  I18N.setLanguage('en')
  assert.strictEqual(I18N.t('count.items', { n: 1 }), '1 item')
  assert.strictEqual(I18N.t('count.items', { n: 1234 }), '1,234 items')
  I18N.setLanguage('fr')
  assert.strictEqual(I18N.t('count.attachments', { n: 1 }), '1 pièce jointe')
  assert.match(I18N.t('count.attachments', { n: 2 }), /^2 pièces jointes$/)
  I18N.setLanguage('es')
  assert.strictEqual(I18N.t('count.attachments', { n: 3 }), '3 archivos adjuntos')
  I18N.setLanguage('xx')
  assert.strictEqual(I18N.getLanguage(), 'en')
  assert.strictEqual(I18N.t('no.such.key'), 'no.such.key')
})
