// UI-91: the mail service of an address, by exact domain, from a fixed table (src/core/mailfrom.ts).  node tools/tests/mailfrom.mjs
import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const out = path.join(root, 'tools/tests/.mailfrom.mjs')
await build({ entryPoints: [path.join(root, 'src/core/mailfrom.ts')], bundle: true, format: 'esm', outfile: out, logLevel: 'silent', define: { 'import.meta.env': '{}' } })
const store = new Map()
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) }
globalThis.location = { search: '', hostname: 'chat.example.org', host: 'chat.example.org', origin: 'https://chat.example.org', href: 'https://chat.example.org/' }
const { mailProvider, setMailFrom, mailFrom } = await import(out + '?' + Date.now())
let bad = 0
const check = (name, ok, got) => { if (!ok) bad++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (ok || got === undefined ? '' : ' ' + JSON.stringify(got))) }
const S = 'hello@mail.example.org'
const want = {
  'Gmail|https://mail.google.com/mail/u/0/#search/from%3Ahello%40mail.example.org': ['a@gmail.com', 'A.B+c@GoogleMail.com '],
  'Outlook|https://outlook.live.com/mail/': ['a@outlook.com', 'a@hotmail.com', 'a@live.com', 'a@msn.com', 'a@hotmail.fr', 'a@outlook.fr', 'a@live.fr', 'a@hotmail.co.uk'],
  'Yahoo Mail|https://mail.yahoo.com/': ['a@yahoo.com', 'a@yahoo.fr', 'a@yahoo.co.uk', 'a@ymail.com'],
  'iCloud Mail|https://www.icloud.com/mail': ['a@icloud.com', 'a@me.com', 'a@mac.com'],
  'Proton Mail|https://mail.proton.me/': ['a@proton.me', 'a@protonmail.com', 'a@pm.me'],
  'Fastmail|https://app.fastmail.com/': ['a@fastmail.com', 'a@fastmail.fm'],
}
for (const [k, list] of Object.entries(want)) for (const a of list) { const p = mailProvider(a, S); check(`${a.trim()} → ${k.split('|')[0]}`, !!p && `${p.name}|${p.url}` === k, p) }
check('Gmail without a sender: the plain inbox', mailProvider('a@gmail.com', '')?.url === 'https://mail.google.com/')
for (const a of ['a@example.org', 'a@mail.gmail.com', 'a@gmail.com.evil.org', 'a@notgmail.com', 'a@yahoo.evil.com.org', 'a@yahooo.com', 'gmail.com', 'a@', '']) check(`${JSON.stringify(a)} → no button`, mailProvider(a, S) === null, mailProvider(a, S))
setMailFrom({ from: ' Hello@Mail.Example.org ' }); check('mail.from kept (trimmed, lower case)', mailFrom() === S && store.get('belfry-mail-from') === S, mailFrom())
for (const v of [{ from: 'Belfry <x@y.org>' }, { from: 'javascript:alert(1)' }, { from: 5 }, {}, undefined, 'x@y.org']) { setMailFrom({ from: S }); setMailFrom(v); check(`mail = ${JSON.stringify(v)} → no sender`, mailFrom() === '' && !store.has('belfry-mail-from'), mailFrom()) }
console.log(bad ? `mailfrom: ${bad} FAIL` : 'mailfrom: all ok'); process.exit(bad ? 1 : 0)
