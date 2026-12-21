// The event log's newest-wins rule (store.ts): replaceable kinds (0, 3, 10000–19999) by kind and
// author, every addressable 3xxxx by kind, author and d, the sealed anchor left alone.
//   node tools/tests/store.mjs
import { build } from 'esbuild'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const out = mkdtempSync(path.join(tmpdir(), 'belfry-store-'))
writeFileSync(path.join(out, 'db.mjs'), `
export async function db() {
  return {
    getAll: async () => [],
    transaction: () => ({ store: { put: async () => {}, delete: async () => {} }, done: Promise.resolve() }),
  }
}
`)
writeFileSync(path.join(out, 'react.mjs'), `export const useSyncExternalStore = () => 0\n`)
await build({
  entryPoints: [path.join(root, 'src/core/store.ts')], bundle: true, format: 'esm', outfile: path.join(out, 'store.mjs'), logLevel: 'silent',
  plugins: [{ name: 'stubs', setup(b) {
    b.onResolve({ filter: /^\.\/db$/ }, () => ({ path: path.join(out, 'db.mjs') }))
    b.onResolve({ filter: /^react$/ }, () => ({ path: path.join(out, 'react.mjs') }))
  } }],
})
Object.defineProperty(globalThis, 'navigator', { value: { onLine: true }, configurable: true })
const S = await import(path.join(out, 'store.mjs') + '?' + Date.now())
let bad = 0
const check = (name, ok, got) => { if (!ok) bad++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (ok || got === undefined ? '' : ' ' + JSON.stringify(got).slice(0, 400))) }
let n = 0
const ev = (kind, pubkey, d, at, id) => ({ id: id ?? 'id' + (++n), pubkey, kind, created_at: at, tags: d === undefined ? [] : [['d', d]], content: '', sig: '' })
const A = 'a'.repeat(64), B = 'b'.repeat(64)

// current(): the same rule over any list, without the log
const c = (list) => S.current(list).map((e) => e.id)
check('30023: one address, the newest', JSON.stringify(c([ev(30023, A, 'p', 100, '1'), ev(30023, A, 'p', 200, '2')])) === JSON.stringify(['2']))
check('30023: another d is another proposal', c([ev(30023, A, 'p', 100, '1'), ev(30023, A, 'q', 50, '2')]).length === 2)
check('a calendar event: the newest version of its d', JSON.stringify(c([ev(31922, A, 'e', 100, '1'), ev(31922, A, 'e', 200, '2')])) === JSON.stringify(['2']))
check('another kind with the same d is kept', c([ev(31922, A, 'e', 100, '1'), ev(31923, A, 'e', 50, '2')]).length === 2)
check('another author with the same d is kept', c([ev(31922, A, 'e', 100, '1'), ev(31922, B, 'e', 50, '2')]).length === 2)
check('a tie: the lower id is newer', JSON.stringify(c([ev(30402, A, 'x', 100, 'b'), ev(30402, A, 'x', 100, 'a')])) === JSON.stringify(['a']))
check('no d: the empty one (NIP-01)', JSON.stringify(c([ev(30168, A, undefined, 100, 'b'), ev(30168, A, undefined, 100, 'a')])) === JSON.stringify(['a']))
check('the sealed anchor keeps every copy', c([ev(30078, A, 'belfry:sealed', 100, '1'), ev(30078, A, 'belfry:sealed', 200, '2')]).length === 2)
check('10000: one per author', JSON.stringify(c([ev(10000, A, undefined, 100, '1'), ev(10000, A, undefined, 200, '2')])) === JSON.stringify(['2']))

// addEvents(): the log itself drops what a newer copy replaced
S.addEvents([ev(30023, A, 'p', 100, 'old'), ev(30023, A, 'q', 100, 'other-d'), ev(31922, A, 'e', 100, 'cal')])
S.addEvents([ev(30023, A, 'p', 200, 'new')])
let ids = S.all().map((e) => e.id)
check('the superseded 30023 is gone from the log', !ids.includes('old') && ids.includes('new') && ids.includes('other-d') && ids.includes('cal'), ids)
S.addEvents([ev(30023, A, 'p', 50, 'older')])
ids = S.all().map((e) => e.id)
check('an older copy that arrives late is not kept', !ids.includes('older') && ids.includes('new'), ids)
S.addEvents([ev(30023, A, 'p', 200, 'aa')]) // same second, lower id
ids = S.all().map((e) => e.id)
check('a tie: the lower id replaces', !ids.includes('new') && ids.includes('aa'), ids)
S.addEvents([ev(30078, A, 'belfry:sealed', 100, 's1'), ev(30078, A, 'belfry:sealed', 200, 's2')])
ids = S.all().map((e) => e.id)
check('the sealed anchor keeps both', ids.includes('s1') && ids.includes('s2'), ids)
S.addEvents([ev(10000, A, undefined, 100, 'm1'), ev(10000, A, undefined, 200, 'm2')])
ids = S.all().map((e) => e.id)
check('the mute list: only the newest', !ids.includes('m1') && ids.includes('m2'), ids)
console.log(bad ? `store: ${bad} FAIL` : 'store: all ok')
process.exit(bad ? 1 : 0)
