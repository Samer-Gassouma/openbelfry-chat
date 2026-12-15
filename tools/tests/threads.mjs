// The thread engine (src/core/enc/threadengine.ts) end to end against mocks of the relay, the
// belfry's endpoints (docs/event-applications.md §9, answer shapes as the server's
// tests/test_event_threads.py) and the outbox: hosts' devices and a participant's, each its own
// engine, through held → first key → answers → replies → a device added (re-wrap, history) → a tie
// → a device removed (a new thread key) → the participant's new device → refusals.
//   node tools/tests/threads.mjs
import { build } from 'esbuild'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const out = path.join(root, 'tools/tests/.threads.mjs')
await build({ entryPoints: [path.join(root, 'src/core/enc/threadengine.ts')], bundle: true, platform: 'node', format: 'esm', outfile: out, logLevel: 'error' })
const T = await import(out + '?' + Date.now())
const so = path.join(root, 'tools/tests/.sc.mjs')
await build({ stdin: { contents: "export { signWith } from './src/core/sealedcore'; export { proofTemplate } from './src/core/enc/groupkeys'", resolveDir: root, loader: 'ts' }, bundle: true, platform: 'node', format: 'esm', outfile: so, logLevel: 'error' })
const S = await import(so + '?' + Date.now())
const { getPublicKey } = await import('nostr-tools')

let bad = 0
const check = (name, ok, got) => { if (!ok) bad++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (ok || got === undefined ? '' : ' ' + JSON.stringify(got).slice(0, 300))) }
const sk = (n) => new Uint8Array(createHash('sha256').update('threads-test:' + n).digest())
const pub = (n) => getPublicKey(sk(n))
let clock = 1_800_000_000
const now = () => clock

// ---- the world: one relay, one belfry ---------------------------------------------------------------
const HOSTS = 'pod-hosts-k2m3n4p5', THREAD = 'pod-apply-q6r7s8t9', LINK = 'garden-day'
const relay = [] // every event any group holds
const members = new Map([[HOSTS, new Set([pub('h1'), pub('h2')])], [THREAD, new Set([pub('p'), pub('h1'), pub('h2')])]])
const lists = new Map([[pub('h1'), { n: 1, devices: [pub('hd1'), pub('hd2')] }], [pub('h2'), { n: 1, devices: [pub('hd3')] }], [pub('p'), { n: 1, devices: [pub('pd1'), pub('pd2')] }], [pub('h3'), { n: 1, devices: [pub('hd5')] }]])
const history = new Map() // account → [{ n, at }]: every list with its date
for (const [a, l] of lists) history.set(a, [{ n: l.n, at: 0 }])
const setList = (acc, devices) => { const l = lists.get(pub(acc)); lists.set(pub(acc), { n: l.n + 1, devices: devices.map(pub) }); history.get(pub(acc)).push({ n: l.n + 1, at: now() }) }
const knownAt = (a, at) => { const h = (history.get(a) ?? []).filter((x) => x.at <= at); return h.length ? h[h.length - 1].n : undefined }
let answersSent = 0
const belfry = {
  label(device, group) {
    const account = [...lists].find(([, l]) => l.devices.includes(device))?.[0]
    if (!account) throw new Error('404 not_listed')
    if (!members.get(group)?.has(account)) throw new Error('403 not_member')
    return S.signWith(sk('belfry'), S.proofTemplate(account, device, lists.get(account).n, group, now()), new Uint8Array(32))
  },
}

function engine(account, device, { reader } = {}) {
  const io = {
    device: { secret: sk(device), pub: pub(device) },
    me: () => pub(account), now, belfry: () => pub('belfry'),
    members: (g) => (members.get(g)?.has(pub(account)) || reader ? new Set(members.get(g)) : undefined),
    knownListN: (a, at) => (members.get(HOSTS).has(pub(account)) ? knownAt(a, at) : undefined),
    devicesOf: async (accs) => accs.flatMap((a) => lists.get(a)?.devices ?? []),
    ownDevices: async () => lists.get(pub(account)).devices,
    label: async (g) => belfry.label(pub(device), g),
    groupKey: async (g) => {
      const anns = relay.filter((e) => e.kind === 8571 && e.tags.some((t) => t[0] === 'h' && t[1] === g) && e.tags.some((t) => t[0] === 'role' && t[1] === 'group'))
      if (!anns.length) return { no_key: true }
      const top = Math.max(...anns.map((e) => +e.tags.find((t) => t[0] === 'n')[1]))
      return { announcement: anns.filter((e) => +e.tags.find((t) => t[0] === 'n')[1] === top).sort((a, b) => (a.id < b.id ? -1 : 1))[0], stale: false }
    },
    // members read their groups; the participant reads its thread only (the relay refuses the hosts group)
    events: (g, kinds) => (members.get(g)?.has(pub(account)) ? relay.filter((e) => kinds.includes(e.kind) && e.tags.some((t) => t[0] === 'h' && t[1] === g)) : []),
    refresh: async () => {},
    publish: async (t) => { const e = S.signWith(sk(account), t, new Uint8Array(32)); relay.push(e); return e },
    answersSent: async () => { answersSent++ },
    load: async () => undefined, save: async () => {}, wait: async () => {},
  }
  return new T.ThreadEngine(io)
}
const msgs = (g) => relay.filter((e) => e.kind === 8572 && e.tags.some((t) => t[0] === 'h' && t[1] === g))
const read = (eng, e) => { const o = eng.open(e); return typeof o === 'string' ? o : o.rumor.content || o.rumor.kind }
const tpl = (g, text, kind = 9, tags = []) => ({ kind, created_at: now(), tags: [['h', g], ...tags], content: text })

const hd1 = engine('h1', 'hd1'), hd2 = engine('h1', 'hd2'), hd3 = engine('h2', 'hd3'), pd1 = engine('p', 'pd1'), pd2 = engine('p', 'pd2')

// 1. the hosts have no key yet: the participant holds
const answers = tpl(THREAD, '', 1069, [['a', `30168:${pub('h1')}:ev1`], ['response', 'prompt', 'Seed saving', '{}']])
const r1 = await pd1.startThread(THREAD, HOSTS, LINK, [answers])
check('no key yet: the thread is held', r1 === 'held' && pd1.isHeld(THREAD), r1)
check('…only its own envelope went out, nothing the hosts can read', msgs(THREAD).length === 0 && relay.filter((e) => e.kind === 8571).length === 1 && answersSent === 0)
let threw = ''; try { await pd1.encrypt(tpl(THREAD, 'hi')) } catch (e) { threw = e.message }
check('…writing in a held thread is refused (HeldError)', /^held/.test(threw), threw)

// 2. a host's device makes n = 1
clock += 60
const w1 = await hd1.rotate(HOSTS)
check('first key: the host device makes n = 1 (no_key)', w1.join() === 'no_key' && hd1.current(HOSTS)?.a.n === 1 && !!hd1.current(HOSTS)?.key, w1)
check('…the other hosts’ devices hold it too', !!hd3.current(HOSTS)?.key && !!hd2.current(HOSTS)?.key)
check('…nobody rotates again at once', (await hd3.rotate(HOSTS)).length === 0)

// 3. the participant's app retries: held_wrapped, then the answers
clock += 60
const done = await pd1.retryHeld()
check('held → wrapped for the hosts’ key, answers sent, /application/sent called', done.join() === THREAD && !pd1.isHeld(THREAD) && msgs(THREAD).length === 1 && answersSent === 1, { done, n: msgs(THREAD).length, answersSent })
const m1 = msgs(THREAD)[0]
check('…the answers ride silent', m1.tags.some((t) => t[0] === 'silent' && t[1] === '1'))
check('…a host reads the 1069', read(hd3, m1) === 1069, read(hd3, m1))
check('…the participant’s other device reads it', read(pd2, m1) === 1069, read(pd2, m1))

// 4. a host replies, both participant devices read it
clock += 60
await hd3.send(tpl(THREAD, 'Welcome! What will you bring?'))
const m2 = msgs(THREAD).at(-1)
check('a host’s reply reads on both participant devices', read(pd1, m2) === 'Welcome! What will you bring?' && read(pd2, m2) === 'Welcome! What will you bring?')
check('…and on the other host’s device', read(hd1, m2) === 'Welcome! What will you bring?')
await hd1.send(tpl(HOSTS, 'Ben looks great.'))
check('the hosts’ own conversation: d = Gp, read by the other host', read(hd3, msgs(HOSTS).at(-1)) === 'Ben looks great.')
check('…the participant can’t read the hosts’ conversation', pd1.open(msgs(HOSTS).at(-1)) === 'wait')

// 5. h2 adds a device: rotation (device_added), re-wrap, the new device reads the whole thread
clock += 3600
setList('h2', ['hd3', 'hd4'])
const hd4 = engine('h2', 'hd4')
const w2 = await hd1.rotate(HOSTS)
check('a device added: n = 2', w2.join() === 'device_added' && hd1.current(HOSTS).a.n === 2, w2)
check('…hd4 holds n = 2', !!hd4.current(HOSTS)?.key && hd4.current(HOSTS).a.n === 2)
check('…before the re-wrap hd4 can’t read the thread', hd4.open(m1) === 'wait')
const s2 = await hd1.settleThreads(HOSTS, [THREAD])
check('…re-wrapped (the same thread key)', s2 === 1 && relay.filter((e) => e.kind === 8571 && e.tags.some((t) => t[0] === 'h' && t[1] === THREAD)).length === 3, s2)
check('…hd4 reads the answers from the start', read(hd4, m1) === 1069 && read(hd4, m2) === 'Welcome! What will you bring?')
check('…settling again does nothing', (await hd3.settleThreads(HOSTS, [THREAD])) === 0)

// 6. a tie: two devices rotate at the same time (the 30-day schedule)
clock += 31 * 86400
const [a, b] = await Promise.all([hd1.rotate(HOSTS), hd3.rotate(HOSTS)])
const n3 = relay.filter((e) => e.kind === 8571 && e.tags.some((t) => t[0] === 'n' && t[1] === '3'))
check('a tie: both published n = 3', a.join() === 'old' && b.join() === 'old' && n3.length === 2, { a, b, n: n3.length })
const cur = [hd1, hd2, hd3, hd4].map((e) => e.current(HOSTS).a.id)
check('…every device takes the same one: the lowest id', new Set(cur).size === 1 && cur[0] === n3.map((e) => e.id).sort()[0], cur)
await hd3.settleThreads(HOSTS, [THREAD])
check('…the thread is wrapped for the winner', relay.some((e) => e.kind === 8571 && e.tags.some((t) => t[0] === 'for' && t[2] === hd1.current(HOSTS).a.Gp)))

// 7. h1 removes hd2: a new group key, then a new thread key; hd2 can't read what follows
clock += 3600
setList('h1', ['hd1'])
const w4 = await hd1.rotate(HOSTS)
check('a device removed: n = 4', w4.join() === 'device_removed' && hd1.current(HOSTS).a.n === 4, w4)
const s4 = await hd1.settleThreads(HOSTS, [THREAD])
const change = relay.filter((e) => e.kind === 8571 && e.tags.some((t) => t[0] === 'prev-thread'))
check('…the thread key changed (prev-thread), wrapped for the participant’s devices too', s4 === 1 && change.length === 1, s4)
clock += 60
await pd1.send(tpl(THREAD, 'Seeds and a trowel.'))
const m3 = msgs(THREAD).at(-1)
check('…the participant writes with the new key', m3.tags.find((t) => t[0] === 'd')[1] === change[0].tags.find((t) => t[0] === 'd')[1])
check('…the hosts still in read it', read(hd1, m3) === 'Seeds and a trowel.' && read(hd4, m3) === 'Seeds and a trowel.' && read(hd3, m3) === 'Seeds and a trowel.')
check('…the removed device can’t', hd2.open(m3) === 'wait')
check('…but keeps what it had', read(hd2, m1) === 1069)

// 8. the participant adds a device
clock += 60
setList('p', ['pd1', 'pd2', 'pd3'])
const pd3 = engine('p', 'pd3')
const own = await pd1.settleOwn(THREAD, HOSTS)
check('the participant’s new device: an envelope with the current key', own === 'added' && read(pd3, m3) === 'Seeds and a trowel.', own)

// 9. refusals
clock += 60
const h3 = engine('h3', 'hd5', { reader: true })
members.get(THREAD).add(pub('h3')) // (on the relay a moment, so the belfry would label it…)
const sneaky = await (async () => { const l = belfry.label(pub('hd5'), THREAD); members.get(THREAD).delete(pub('h3')); return l })()
const forged = S.signWith(sk('h3'), { ...(await hd1.encrypt(tpl(THREAD, 'x'))), tags: [['h', THREAD], ['d', change[0].tags.find((t) => t[0] === 'd')[1]], ['proof', JSON.stringify(sneaky)]] }, new Uint8Array(32))
check('a message by someone no longer a member: not_member', hd1.open(forged) !== 'wait' && typeof hd1.open(forged) === 'string', hd1.open(forged))
const e1 = await hd1.encrypt(tpl(THREAD, 'label of another device'))
const swapped = S.signWith(sk('h1'), { ...e1, tags: e1.tags.map((t) => (t[0] === 'proof' ? ['proof', JSON.stringify(belfry.label(pub('hd4'), THREAD))] : t)) }, new Uint8Array(32))
check('a seal whose label names another device: proof_device', hd3.open(swapped) === 'proof_device', hd3.open(swapped))
void h3

console.log(`threads: ${bad ? bad + ' failed' : 'all ok'}`)
process.exit(bad ? 1 : 0)
