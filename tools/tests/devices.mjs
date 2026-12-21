// Devices UI (me/devices): each row shows sign-in date/time and last active, with a short stable
// suffix of the device/session id when two devices share a title. Pure display helpers tested in Node.
//   node tools/tests/devices.mjs
import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const out = path.join(root, 'tools/tests/.devices.mjs')
await build({
  entryPoints: [path.join(root, 'src/ui/DeviceRow.tsx')],
  bundle: true, platform: 'node', format: 'esm', outfile: out, logLevel: 'silent',
  define: { 'import.meta.env': '{}' }, jsx: 'automatic',
})
const D = await import(out + '?' + Date.now())
let bad = 0
const check = (name, ok, got) => { if (!ok) bad++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (ok || got === undefined ? '' : ' ' + JSON.stringify(got).slice(0, 300))) }

const now = new Date(2026, 11, 20, 13, 0, 0).getTime()
const created = new Date(2026, 11, 20, 12, 31, 0).getTime() / 1000
const row = { client_pubkey: 'f'.repeat(60) + 'a1b2', device: 'Chrome on Linux', created_at: created, last_activity: (now - 27 * 60_000) / 1000 }
const line = D.deviceLine(row, false, now)
check('sign-in date/time with last active', line.text === 'Signed in 20 Dec, 12:31 · Active 27 minutes ago', line.text)
const hereLine = D.deviceLine(row, true, now)
check('this device: sign-in date/time with Active now', hereLine.text === 'Signed in 20 Dec, 12:31 · Active now', hereLine.text)
const noCreated = D.deviceLine({ ...row, created_at: null }, false, now)
check('without sign-in time: only last active', noCreated.text === 'Active 27 minutes ago' && !noCreated.text.includes('Signed in'), noCreated.text)
const noActive = D.deviceLine({ ...row, last_activity: null }, false, now)
check('without last active: sign-in time plus existing Never used copy', noActive.text === 'Signed in 20 Dec, 12:31 · Never used', noActive.text)

check('duplicate titles detected only when repeated', JSON.stringify([...D.duplicateTitles(['Chrome on Linux', 'Safari on Mac', 'Chrome on Linux'])]) === JSON.stringify(['Chrome on Linux']))
check('short stable id suffix', D.deviceSuffix(row.client_pubkey) === '#a1b2' && D.deviceSuffix('') === '', D.deviceSuffix(row.client_pubkey))
const html = renderToStaticMarkup(React.createElement(D.DeviceRow, { row, here: true, id: row.client_pubkey, suffix: true }))
check('rendered row keeps This device before the id suffix', html.includes('This device') && html.includes('#a1b2') && html.indexOf('This device') < html.indexOf('#a1b2'), html)
check('rendered row shows sign-in and last active', html.includes('Signed in 20 Dec, 12:31 · Active now'), html)
const other = renderToStaticMarkup(React.createElement(D.DeviceRow, { row, here: false, id: row.client_pubkey, suffix: true, onRemove: () => {} }))
check('rendered other device keeps remove behaviour and copy', other.includes('#a1b2') && other.includes('Signed in 20 Dec, 12:31 · Active ') && other.includes('aria-label="Remove Chrome on Linux"') && other.includes('who-trash'), other)
const plain = renderToStaticMarkup(React.createElement(D.DeviceRow, { row, here: false, id: row.client_pubkey, suffix: false, onRemove: () => {} }))
check('no id suffix when title is unique', !plain.includes('#a1b2'), plain)
console.log(bad ? `devices: ${bad} FAIL` : 'devices: all ok')
process.exit(bad ? 1 : 0)
