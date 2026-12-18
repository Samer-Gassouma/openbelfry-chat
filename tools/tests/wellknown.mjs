// SRV-129: the two well-known files at the root, else at belfry.<domain> (src/core/wellknown.ts).
//   node tools/tests/wellknown.mjs          (a fake network)
//   node tools/tests/wellknown.mjs --live valleyofthecommons.com   (also: that real belfry, whose root is elsewhere)
import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const out = path.join(root, 'tools/tests/.wellknown.mjs')
await build({ entryPoints: [path.join(root, 'src/core/wellknown.ts')], bundle: true, format: 'esm', outfile: out, logLevel: 'silent' })
const store = new Map()
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) }
const { wellKnown, forgetWellKnown } = await import(out + '?' + Date.now())
let bad = 0
const check = (name, ok, got) => { if (!ok) bad++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (ok || got === undefined ? '' : ' ' + JSON.stringify(got).slice(0, 300))) }
const realFetch = globalThis.fetch
let calls = [], net = {}
const fake = async (url, init) => {
  calls.push(String(url))
  const a = net[new URL(url).host]
  if (!a || a === 'down') throw new TypeError('Failed to fetch')
  if (a === 'hang') return new Promise((_, rej) => init.signal.addEventListener('abort', () => rej(new DOMException('aborted', 'AbortError'))))
  return new Response(a.body, { status: a.status ?? 200 })
}
const cold = () => { forgetWellKnown(); calls = [] }
const J = (o) => ({ body: JSON.stringify(o) })
const run = async (file = 'belfry.json', q = '') => { try { const r = await wellKnown('ex.org', file, q); return { status: r.status, ok: r.ok, j: await r.json() } } catch (e) { return { threw: String(e.message ?? e) } } }
globalThis.fetch = fake
const good = { relays: { community: 'wss://relay.ex.org' }, name: 'B' }

net = { 'ex.org': J({ ...good, name: 'ROOT' }), 'belfry.ex.org': J(good) }; cold()
let r = await run()
check('the root answers: it wins, belfry.<domain> is never asked', r.j?.name === 'ROOT' && calls.length === 1 && calls[0] === 'https://ex.org/.well-known/belfry.json', [r, calls])

for (const [what, rootAnswer] of [['a network error (CORS, DNS)', 'down'], ['403 HTML', { status: 403, body: '<html>no</html>' }], ['200 HTML (not JSON)', { body: '<html>hello</html>' }], ['JSON without relays', J({ name: 'old site' })], ['500', { status: 500, body: '{}' }]]) {
  net = { 'ex.org': rootAnswer, 'belfry.ex.org': J(good) }; cold(); store.clear()
  r = await run()
  check(`root: ${what} → the same path at belfry.<domain>`, r.ok && r.j?.name === 'B' && calls.join() === 'https://ex.org/.well-known/belfry.json,https://belfry.ex.org/.well-known/belfry.json', [r, calls])
}
calls = []; r = await run()
check('the rest of this page: belfry.<domain> first, one request', r.j?.name === 'B' && calls.length === 1 && /belfry\.ex\.org/.test(calls[0]), calls)
check('remembered per domain', store.get('belfry-wk:ex.org') === 'belfry', [...store])
cold(); net = { 'ex.org': J({ ...good, name: 'ROOT' }), 'belfry.ex.org': J(good) }; r = await run()
check('a cold start asks the root again, and the root wins when it is back', r.j?.name === 'ROOT' && /^https:\/\/ex\.org\//.test(calls[0]) && calls.length === 1 && store.get('belfry-wk:ex.org') === 'root', [r, calls])

net = { 'ex.org': 'hang', 'belfry.ex.org': J(good) }; cold(); store.set('belfry-wk:ex.org', 'belfry')
let t = Date.now(); r = await run(); let ms = Date.now() - t
check('a root that hangs, known not to answer last time: 3 s, then belfry.<domain>', r.j?.name === 'B' && ms >= 2800 && ms < 5000, [r, ms])

net = { 'ex.org': { status: 404, body: '{"error":"not_found"}' }, 'belfry.ex.org': { status: 404, body: '{"error":"not_found"}' } }; cold(); store.clear()
r = await run('nostr.json', '?name=zed')
check('nostr.json: both say 404 → the 404 (the callers know it), the query kept on both', r.status === 404 && calls.join() === 'https://ex.org/.well-known/nostr.json?name=zed,https://belfry.ex.org/.well-known/nostr.json?name=zed', [r, calls])
net = { 'ex.org': 'down', 'belfry.ex.org': J({ names: { ana: 'a'.repeat(64) } }) }; cold()
r = await run('nostr.json', '?name=ana')
check('nostr.json: root down → the name from belfry.<domain> (no relays needed there)', r.ok && r.j?.names?.ana === 'a'.repeat(64), r)
net = { 'ex.org': 'down', 'belfry.ex.org': 'down' }; cold()
r = await run()
check('neither answers: it rejects (the callers keep what they had)', !!r.threw, r)
net = { 'belfry.ex.org': J(good) }; cold(); calls = []
try { await wellKnown('belfry.ex.org', 'belfry.json') } catch { /* */ }
check('a domain that already starts with belfry.: no belfry.belfry.', calls.length === 1, calls)

const live = process.argv.indexOf('--live')
if (live > 0) {
  const d = process.argv[live + 1]
  globalThis.fetch = (u, i) => { calls.push(String(u)); return realFetch(u, i) }
  cold(); store.clear()
  const a = await wellKnown(d, 'belfry.json'); const j = await a.json()
  check(`LIVE ${d}: belfry.json read (${calls.length} request${calls.length > 1 ? 's' : ''}; from ${store.get('belfry-wk:' + d)}), domain ${j?.domain}, relays ${Object.keys(j?.relays ?? {})}`, a.ok && j?.domain === d && !!j?.relays?.community, [a.status, calls])
  calls = []
  const n = await wellKnown(d, 'nostr.json', '?name=_smtp'); const nj = await n.json()
  check(`LIVE ${d}: nostr.json?name=_smtp gives a key (${calls.length} request)`, n.ok && /^[0-9a-f]{64}$/.test(nj?.names?._smtp ?? ''), [n.status, calls])
}
console.log(bad ? `wellknown: ${bad} FAIL` : 'wellknown: all ok')
process.exit(bad ? 1 : 0)
