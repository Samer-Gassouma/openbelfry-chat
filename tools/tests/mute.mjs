// NIP-51 mute list: mutecore.ts (the list's pure rules) and mute.ts (my newest list, mute/unmute).
//   node tools/tests/mute.mjs
import { build } from 'esbuild'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const out = mkdtempSync(path.join(tmpdir(), 'belfry-mute-'))
let bad = 0
const check = (name, ok, got) => { if (!ok) bad++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (ok || got === undefined ? '' : ' ' + JSON.stringify(got).slice(0, 400))) }

// ---- the pure part ---------------------------------------------------------------------------
await build({ entryPoints: [path.join(root, 'src/core/mutecore.ts')], bundle: true, format: 'esm', outfile: path.join(out, 'mutecore.mjs'), logLevel: 'silent' })
const C = await import(path.join(out, 'mutecore.mjs') + '?' + Date.now())
const A = 'a'.repeat(64), B = 'b'.repeat(64), D = 'd'.repeat(64)
check('a p tag is a mute, once, in order', JSON.stringify(C.mutedKeys([['p', B], ['t', 'x'], ['p', A], ['p', B]])) === JSON.stringify([B, A]), C.mutedKeys([['p', B], ['t', 'x'], ['p', A], ['p', B]]))
check('no key, a short key, another tag: no mute', C.mutedKeys([['p'], ['p', 'abc'], ['e', B], []]).length === 0)
check('private tags add mutes', JSON.stringify(C.mutedKeys([['p', A]], [['p', B]])) === JSON.stringify([A, B]))
check('mute adds one plain p tag, other tags kept', JSON.stringify(C.withMuted([['t', 'x'], ['e', 'id']], B, true)) === JSON.stringify([['t', 'x'], ['e', 'id'], ['p', B]]))
check('mute keeps a p tag already there (its relay hint too)', JSON.stringify(C.withMuted([['p', B, 'wss://r']], B, true)) === JSON.stringify([['p', B, 'wss://r']]))
check('unmute removes every p tag of that one, no other', JSON.stringify(C.withMuted([['p', B, 'wss://r'], ['p', A], ['p', B], ['t', 'x']], B, false)) === JSON.stringify([['p', A], ['t', 'x']]))
check('a key that is not 64 hex changes nothing', C.withMuted([['p', B]], 'nope', true).length === 1)
check('private list: an array of string arrays only', JSON.stringify(C.privateTags([['p', A], ['t', 'x'], 'no', ['p', 5], []])) === JSON.stringify([['p', A], ['t', 'x']]))
for (const v of [undefined, null, 'x', {}, { p: A }, [1, 2]]) check(`private list ${JSON.stringify(v)}: none`, C.privateTags(v).length === 0)

// ---- my list, over a stand-in log and outbox ---------------------------------------------------
const g = { MUTE: { me: A, events: [], sent: [], outbox: [], dropped: [], now: 1000 } }
globalThis.__MUTE = g.MUTE
writeFileSync(path.join(out, 'store.mjs'), `
const g = globalThis.__MUTE
const addr = (e) => e.kind + ':' + e.pubkey + ':' + (e.tags.find((t) => t[0] === 'd')?.[1] ?? '')
export const all = () => g.events
export const current = (list) => { const best = new Map(); for (const e of list) { const a = addr(e), b = best.get(a); if (!b || e.created_at > b.created_at || (e.created_at === b.created_at && e.id < b.id)) best.set(a, e) } return list.filter((e) => best.get(addr(e)) === e) }
export const outboxItems = () => g.outbox
export const dropOutbox = async (id) => { g.dropped.push(id); g.outbox = g.outbox.filter((o) => o.localId !== id) }
export const nowS = () => g.now
`)
writeFileSync(path.join(out, 'sync.mjs'), `
const g = globalThis.__MUTE
export const me = () => g.me
export const enqueue = async (target, t) => { g.sent.push({ target, ...t }); g.events = [...g.events, { id: 'sent' + g.sent.length, pubkey: g.me, sig: '', content: t.content ?? '', created_at: t.created_at, kind: t.kind, tags: t.tags }] }
`)
await build({
  entryPoints: [path.join(root, 'src/core/mute.ts')], bundle: true, format: 'esm', outfile: path.join(out, 'mute.mjs'), logLevel: 'silent',
  plugins: [{ name: 'stubs', setup(b) { b.onResolve({ filter: /^\.\/store$/ }, () => ({ path: path.join(out, 'store.mjs') })); b.onResolve({ filter: /^\.\/sync$/ }, () => ({ path: path.join(out, 'sync.mjs') })) } }],
})
const M = await import(path.join(out, 'mute.mjs') + '?' + Date.now())
const list = (id, at, tags, content = '') => ({ id, pubkey: A, kind: 10000, created_at: at, tags, content, sig: '' })
g.MUTE.events = []
check('no list: nobody muted', M.mutedPeople().length === 0 && !M.muted(B))
g.MUTE.events = [list('1', 100, [['p', B], ['p', 'short'], ['t', 'x']])]
check('the list mutes its p tags only', M.muted(B) && !M.muted('short') && JSON.stringify(M.mutedPeople()) === JSON.stringify([B]))
check('I am never muted', !M.muted(A))
g.MUTE.events = [...g.MUTE.events, list('2', 200, [['p', D]], 'private')]
check('the newest list wins', !M.muted(B) && M.muted(D))
await M.setMuted('e'.repeat(64), true)
check('mute: kind 10000 to the community relay, D and E, content kept, after the last', g.MUTE.sent.length === 1 && g.MUTE.sent[0].target === 'main' && g.MUTE.sent[0].kind === 10000 && JSON.stringify(g.MUTE.sent[0].tags) === JSON.stringify([['p', D], ['p', 'e'.repeat(64)]]) && g.MUTE.sent[0].content === 'private' && g.MUTE.sent[0].created_at >= 201, g.MUTE.sent[0])
await M.setMuted(D, false)
check('unmute: its p tag gone, the rest kept', JSON.stringify(g.MUTE.sent[1].tags) === JSON.stringify([['p', 'e'.repeat(64)]]), g.MUTE.sent[1])
await M.setMuted(D, false)
check('already unmuted: nothing written', g.MUTE.sent.length === 2)
await M.setMuted('e'.repeat(64), true)
check('already muted: nothing written', g.MUTE.sent.length === 2)
await M.setMuted('not-a-key', true); await M.setMuted(A, true)
check('not a key / me: nothing written', g.MUTE.sent.length === 2)
g.MUTE.outbox = [{ localId: 'o1', kind: 10000, status: 'queued', tries: 0 }, { localId: 'o2', kind: 10000, status: 'sent', tries: 1 }]
await M.setMuted(B, true)
check('an older list still queued is dropped, a tried one kept', JSON.stringify(g.MUTE.dropped) === JSON.stringify(['o1']) && g.MUTE.outbox.length === 1, g.MUTE)
console.log(bad ? `mute: ${bad} FAIL` : 'mute: all ok')
process.exit(bad ? 1 : 0)
