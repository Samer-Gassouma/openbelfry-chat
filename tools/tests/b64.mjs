// The Authorization header's base64 (src/core/b64.ts): any file name survives (Xavier, 18 Dec: "A4 poster — Save
// the date.pdf" never started uploading: btoa() takes Latin-1 only). The belfry and Blossom read it as
// base64 → UTF-8 → JSON.   node tools/tests/b64.mjs
import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const out = path.join(root, 'tools/tests/.b64.mjs')
await build({ entryPoints: [path.join(root, 'src/core/b64.ts')], bundle: true, format: 'esm', outfile: out, logLevel: 'silent' })
const { b64json } = await import(out + '?' + Date.now())
let bad = 0
const check = (name, ok, got) => { if (!ok) bad++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (ok || got === undefined ? '' : ' ' + JSON.stringify(got).slice(0, 200))) }
const names = ['A4 poster — Save the date.pdf', 'Résumé d’été.pdf', '“Plan” – final.docx', 'party 🎉🎈.png', '会议记录.pdf', 'שלום.txt', 'plain.pdf', 'x'.repeat(5000) + ' — é 🎉.pdf', '\u0000\u001f"\\\n.bin']
for (const n of names) {
  const ev = { kind: 24242, content: 'Upload ' + n, tags: [['t', 'upload'], ['alt', n]] }
  let h = '', threw = ''
  try { h = b64json(ev) } catch (e) { threw = String(e.message) }
  const back = h ? JSON.parse(Buffer.from(h, 'base64').toString('utf8')) : null
  check(`${JSON.stringify(n.length > 40 ? n.slice(0, 20) + '…(' + n.length + ')' : n)}: encodes, header-safe, reads back the same`, !threw && /^[A-Za-z0-9+/]+=*$/.test(h) && back?.content === ev.content && back?.tags[1][1] === n, threw || undefined)
}
let old = ''; try { btoa(JSON.stringify({ content: names[0] })) } catch (e) { old = e.name }
check('(the old way throws on the first name: InvalidCharacterError)', old === 'InvalidCharacterError', old)
console.log(bad ? `b64: ${bad} FAIL` : 'b64: all ok')
process.exit(bad ? 1 : 0)
