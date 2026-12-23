// NIP-51 mute list: mutecore.ts (the list's pure rules) and mute.ts (my newest list, mute/unmute).
//   node tools/tests/mute.mjs
import { build } from 'esbuild'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { getPublicKey, nip44 } from 'nostr-tools'
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const out = mkdtempSync(path.join(tmpdir(), 'belfry-mute-'))
let bad = 0
const check = (name, ok, got) => { if (!ok) bad++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (ok || got === undefined ? '' : ' ' + JSON.stringify(got).slice(0, 400))) }

// ---- the pure part ---------------------------------------------------------------------------
await build({ entryPoints: [path.join(root, 'src/core/mutecore.ts')], bundle: true, format: 'esm', outfile: path.join(out, 'mutecore.mjs'), logLevel: 'silent' })
const C = await import(path.join(out, 'mutecore.mjs') + '?' + Date.now())
const B = 'b'.repeat(64), D = 'd'.repeat(64), E = 'e'.repeat(64)
check('a p tag is a mute, once, in order', JSON.stringify(C.mutedKeys([['p', B], ['t', 'x'], ['p', D], ['p', B]])) === JSON.stringify([B, D]), C.mutedKeys([['p', B], ['t', 'x'], ['p', D], ['p', B]]))
check('no key, a short key, another tag: no mute', C.mutedKeys([['p'], ['p', 'abc'], ['e', B], []]).length === 0)
check('public and private tags add mutes', JSON.stringify(C.mutedKeys([['p', B]], [['p', D]])) === JSON.stringify([B, D]))
check('mute adds one p tag to a list, other tags kept', JSON.stringify(C.withMuted([['t', 'x'], ['e', 'id']], B, true)) === JSON.stringify([['t', 'x'], ['e', 'id'], ['p', B]]))
check('mute keeps a p tag already there (its relay hint too)', JSON.stringify(C.withMuted([['p', B, 'wss://r']], B, true)) === JSON.stringify([['p', B, 'wss://r']]))
check('unmute removes every p tag of that one, no other', JSON.stringify(C.withMuted([['p', B, 'wss://r'], ['p', D], ['p', B], ['t', 'x']], B, false)) === JSON.stringify([['p', D], ['t', 'x']]))
check('a key that is not 64 hex changes nothing', C.withMuted([['p', B]], 'nope', true).length === 1)
check('private list: an array of string arrays only', JSON.stringify(C.privateTags([['p', B], ['t', 'x'], 'no', ['p', 5], []])) === JSON.stringify([['p', B], ['t', 'x']]))
for (const v of [undefined, null, 'x', {}, { p: B }, [1, 2]]) check(`private list ${JSON.stringify(v)}: none`, C.privateTags(v).length === 0)

// ---- my list, over a stand-in log and outbox ---------------------------------------------------
const sk = Uint8Array.from(Buffer.from('11'.repeat(32), 'hex'))
const A = getPublicKey(sk)
const conv = nip44.v2.utils.getConversationKey(sk, A)
const encryptSelf = (text) => nip44.v2.encrypt(text, conv)
const decryptSelf = (payload) => nip44.v2.decrypt(payload, conv)
const g = { MUTE: { me: A, events: [], sent: [], outbox: [], dropped: [], now: 1000, touches: 0, enc: encryptSelf, dec: decryptSelf } }
globalThis.__MUTE = g.MUTE
writeFileSync(path.join(out, 'store.mjs'), `
const g = globalThis.__MUTE
const addr = (e) => e.kind + ':' + e.pubkey + ':' + (e.tags.find((t) => t[0] === 'd')?.[1] ?? '')
export const all = () => g.events
export const current = (list) => { const best = new Map(); for (const e of list) { const a = addr(e), b = best.get(a); if (!b || e.created_at > b.created_at || (e.created_at === b.created_at && e.id < b.id)) best.set(a, e) } return list.filter((e) => best.get(addr(e)) === e) }
export const outboxItems = () => g.outbox
export const dropOutbox = async (id) => { g.dropped.push(id); g.outbox = g.outbox.filter((o) => o.localId !== id) }
export const nowS = () => g.now
export const touch = () => { g.touches++ }
`)
writeFileSync(path.join(out, 'sync.mjs'), `
const g = globalThis.__MUTE
export const me = () => g.me
export const enqueue = async (target, t) => {
  const content = t.content ?? ''
  g.sent.push({ target, ...t, content })
  g.events = [...g.events, { id: 'sent' + g.sent.length, pubkey: g.me, sig: '', content, created_at: t.created_at, kind: t.kind, tags: t.tags }]
}
export const currentSigner = () => ({
  pubkey: g.me,
  sign: async () => { throw new Error('not in this test') },
  encrypt: async (peer, text) => { if (peer !== g.me) throw new Error('not to self'); return g.enc(text) },
  decrypt: async (peer, payload) => { if (peer !== g.me) throw new Error('not to self'); return g.dec(payload) },
})
`)
await build({
  entryPoints: [path.join(root, 'src/core/mute.ts')], bundle: true, format: 'esm', outfile: path.join(out, 'mute.mjs'), logLevel: 'silent',
  plugins: [{ name: 'stubs', setup(b) { b.onResolve({ filter: /^\.\/store$/ }, () => ({ path: path.join(out, 'store.mjs') })); b.onResolve({ filter: /^\.\/sync$/ }, () => ({ path: path.join(out, 'sync.mjs') })) } }],
})
const M = await import(path.join(out, 'mute.mjs') + '?' + Date.now())
const list = (id, at, tags, content = '') => ({ id, pubkey: A, kind: 10000, created_at: at, tags, content, sig: '' })
const priv = (tags) => encryptSelf(JSON.stringify(tags))
const decTags = (content) => JSON.parse(decryptSelf(content))
const until = async (fn, ms = 500) => { const end = Date.now() + ms; while (!fn()) { if (Date.now() > end) return false; await new Promise((r) => setTimeout(r, 0)) } return true }

g.MUTE.events = []
check('no list: nobody muted', M.mutedPeople().length === 0 && !M.muted(B))
g.MUTE.events = [list('1', 100, [['p', B], ['p', 'short'], ['t', 'x']])]
check('the list mutes its public p tags only', M.muted(B) && !M.muted('short') && JSON.stringify(M.mutedPeople()) === JSON.stringify([B]))
check('I am never muted', !M.muted(A))

g.MUTE.events = [list('p1', 300, [['t', 'x']], priv([['p', D]]))]
check('private p tags are decrypted and muted', (await until(() => M.muted(D))) && !M.muted(B) && JSON.stringify(M.mutedPeople()) === JSON.stringify([D]))
g.MUTE.events = [list('both', 400, [['p', B], ['t', 'x']], priv([['p', D], ['p', B]]))]
check('public and private p tags are both honored, once, in order', (await until(() => M.muted(D))) && M.muted(B) && JSON.stringify(M.mutedPeople()) === JSON.stringify([B, D]))
g.MUTE.events = [list('old', 100, [['p', B]]), list('new', 200, [['t', 'x']], priv([['p', D]]))]
check('the newest list wins', (await until(() => M.muted(D))) && !M.muted(B))

g.MUTE.sent = []; g.MUTE.dropped = []; g.MUTE.outbox = []
g.MUTE.events = [list('cur', 500, [['t', 'x'], ['p', B]], priv([['p', D]]))]
await until(() => M.muted(D))
await M.setMuted(E, true)
let s = g.MUTE.sent[0]
check('mute: kind 10000 to the community relay, after the last, public tags unchanged', g.MUTE.sent.length === 1 && s.target === 'main' && s.kind === 10000 && JSON.stringify(s.tags) === JSON.stringify([['t', 'x'], ['p', B]]) && s.created_at >= 501, s)
check('mute: the muted key is never in a public tag', !s.tags.some((t) => t[0] === 'p' && t[1] === E), s.tags)
check('mute: content is NIP-44 to self with the private tags JSON', s.content !== JSON.stringify([['p', D], ['p', E]]) && JSON.stringify(decTags(s.content)) === JSON.stringify([['p', D], ['p', E]]), s.content)
check('mute: the new list is muted at once (its private tags are known)', M.muted(E) && M.muted(D), M.mutedPeople())
await M.setMuted(D, false)
s = g.MUTE.sent[1]
check('unmute private: its private p tag gone, public tags and the rest kept', g.MUTE.sent.length === 2 && JSON.stringify(s.tags) === JSON.stringify([['t', 'x'], ['p', B]]) && JSON.stringify(decTags(s.content)) === JSON.stringify([['p', E]]), s)
check('unmute private: D is no longer muted at once', !M.muted(D) && M.muted(E), M.mutedPeople())
await M.setMuted(D, false)
check('already unmuted: nothing written', g.MUTE.sent.length === 2)
await M.setMuted(E, true)
check('already muted: nothing written', g.MUTE.sent.length === 2)
await M.setMuted('not-a-key', true); await M.setMuted(A, true)
check('not a key / me: nothing written', g.MUTE.sent.length === 2)
await M.setMuted(B, false)
s = g.MUTE.sent[2]
check('unmute a legacy public p tag: removed from public tags, private kept', g.MUTE.sent.length === 3 && JSON.stringify(s.tags) === JSON.stringify([['t', 'x']]) && JSON.stringify(decTags(s.content)) === JSON.stringify([['p', E]]), s)
g.MUTE.outbox = [{ localId: 'o1', kind: 10000, status: 'queued', tries: 0 }, { localId: 'o2', kind: 10000, status: 'sent', tries: 1 }]
await M.setMuted(B, true)
s = g.MUTE.sent[3]
check('an older list still queued is dropped, a tried one kept', JSON.stringify(g.MUTE.dropped) === JSON.stringify(['o1']) && g.MUTE.outbox.length === 1, g.MUTE)
check('mute after unmute: still private, public tags not given the key', g.MUTE.sent.length === 4 && JSON.stringify(s.tags) === JSON.stringify([['t', 'x']]) && JSON.stringify(decTags(s.content)) === JSON.stringify([['p', E], ['p', B]]), s)
console.log(bad ? `mute: ${bad} FAIL` : 'mute: all ok')
process.exit(bad ? 1 : 0)
