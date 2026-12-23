// The event log's newest-wins rule (store.ts): replaceable kinds (0, 3, 10000–19999) by kind and
// author, only kinds 30078 and 38576 by kind, author and d (sealed anchor left alone), and 30023 /
// 31923 versions all kept (proposals and calendar events keep their history).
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
check('30023: every version of a proposal is kept', JSON.stringify(c([ev(30023, A, 'p', 100, '1'), ev(30023, A, 'p', 200, '2')])) === JSON.stringify(['1', '2']))
check('30023: another d is another proposal, all kept', c([ev(30023, A, 'p', 100, '1'), ev(30023, A, 'q', 50, '2')]).length === 2)
check('31923: every version of a calendar event is kept', JSON.stringify(c([ev(31923, A, 'e', 100, '1'), ev(31923, A, 'e', 200, '2')])) === JSON.stringify(['1', '2']))
check('another kind with the same d is kept', c([ev(31923, A, 'e', 100, '1'), ev(31922, A, 'e', 50, '2')]).length === 2)
check('another author with the same d is kept', c([ev(30078, A, 'x', 100, '1'), ev(30078, B, 'x', 50, '2')]).length === 2)
check('30078 settings by d: the newest', JSON.stringify(c([ev(30078, A, 'x', 100, 'b'), ev(30078, A, 'x', 100, 'a')])) === JSON.stringify(['a']))
check('the sealed anchor keeps every copy', c([ev(30078, A, 'belfry:sealed', 100, '1'), ev(30078, A, 'belfry:sealed', 200, '2')]).length === 2)
check('10000: one per author', JSON.stringify(c([ev(10000, A, undefined, 100, '1'), ev(10000, A, undefined, 200, '2')])) === JSON.stringify(['2']))

// addEvents(): the log keeps 30023 / 31923 history, drops only what a newer replaceable copy replaced
S.addEvents([ev(30023, A, 'p', 100, 'old'), ev(30023, A, 'q', 100, 'other-d'), ev(31923, A, 'e', 100, 'cal-old')])
S.addEvents([ev(30023, A, 'p', 200, 'new'), ev(31923, A, 'e', 200, 'cal-new')])
let ids = S.all().map((e) => e.id)
check('older 30023 and 31923 versions are still in the log', ids.includes('old') && ids.includes('new') && ids.includes('other-d') && ids.includes('cal-old') && ids.includes('cal-new'), ids)
S.addEvents([ev(30023, A, 'p', 50, 'older')])
ids = S.all().map((e) => e.id)
check('an older proposal version that arrives late is kept too', ids.includes('older') && ids.includes('new'), ids)
S.addEvents([ev(30078, A, 'belfry:sealed', 100, 's1'), ev(30078, A, 'belfry:sealed', 200, 's2')])
ids = S.all().map((e) => e.id)
check('the sealed anchor keeps both', ids.includes('s1') && ids.includes('s2'), ids)
S.addEvents([ev(30078, A, 'settings', 100, 'set1'), ev(30078, A, 'settings', 200, 'set2')])
ids = S.all().map((e) => e.id)
check('the settings 30078: only the newest', !ids.includes('set1') && ids.includes('set2'), ids)
S.addEvents([ev(10000, A, undefined, 100, 'm1'), ev(10000, A, undefined, 200, 'm2')])
ids = S.all().map((e) => e.id)
check('the mute list: only the newest', !ids.includes('m1') && ids.includes('m2'), ids)
console.log(bad ? `store: ${bad} FAIL` : 'store: all ok')
process.exit(bad ? 1 : 0)
