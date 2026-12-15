// Writes vectors/groupkeys.json: group keys (ENC-63) and thread keys (ENC-64), collective-belfry
// docs/event-applications.md §5–§6 with the lead's answers of 2026-12-15 (proof = a belfry-signed
// label per device). Every key, nonce and date fixed: the file is the same on every run. The
// expected values come from src/core/enc/groupkeys.ts, reviewed by hand; tools/vectors/check.mjs
// checks the web against it, the server's enc.py port and the phones check theirs.
//   node tools/vectors/gen-groupkeys.mjs
import { build } from 'esbuild'
import { writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const bundle = async (entry, name) => { const o = path.join(root, `tools/vectors/.${name}.mjs`); await build({ entryPoints: [path.join(root, entry)], bundle: true, platform: 'node', format: 'esm', outfile: o, logLevel: 'error' }); return import(o + '?' + Date.now()) }
const G = await bundle('src/core/enc/groupkeys.ts', 'gk')
const S = await (async () => { const o = path.join(root, 'tools/vectors/.sc.mjs'); await build({ stdin: { contents: "export { signWith } from './src/core/sealedcore'", resolveDir: root, loader: 'ts' }, bundle: true, platform: 'node', format: 'esm', outfile: o, logLevel: 'error' }); return import(o + '?' + Date.now()) })()
const { getPublicKey } = await import('nostr-tools')

const h = (s) => createHash('sha256').update(s).digest()
const sk = (name) => new Uint8Array(h('belfry-vector:' + name))
const hex = (u) => Buffer.from(u).toString('hex')
const pub = (name) => getPublicKey(sk(name))
const nonce = (label) => (i) => new Uint8Array(h(`nonce:${label}:${i}`))
const aux = new Uint8Array(32)
const fixed = (label, at) => ({ at, sealAt: at - 100, nonce: nonce(label), aux })
const signed = (name, t) => S.signWith(sk(name), t, aux)

const DAY = 86400, NOW = 1_800_000_000
const HOSTS = 'pod-hosts-a2b3c4d5', THREAD = 'pod-apply-e6f7g8h9'
// people: hosts h1 (devices hd1, hd2), h2 (hd3); later h2 adds hd4; outsider h3 (hd5); participant p (pd1, pd2)
const names = ['belfry', 'relay', 'h1', 'h2', 'h3', 'p', 'hd1', 'hd2', 'hd3', 'hd4', 'hd5', 'pd1', 'pd2', 'other']
const keys = Object.fromEntries(names.map((n) => [n, pub(n)]))
const devs = ['hd1', 'hd2', 'hd3', 'hd4', 'hd5', 'pd1', 'pd2']
const secrets = Object.fromEntries(devs.map((n) => [n, hex(sk(n))]))
const Gs = (n) => hex(sk('G' + n)), Ts = (n) => hex(sk('T' + n))

const members = (group, list, at) => signed('relay', { kind: 39002, created_at: at, tags: [['d', group], ...list.map((p) => ['p', keys[p]])], content: '' })
const M = { hosts: members(HOSTS, ['h1', 'h2'], NOW - 40 * DAY), thread: members(THREAD, ['p', 'h1', 'h2'], NOW - 40 * DAY) }
const label = (account, device, n, group, at, signer = 'belfry') => signed(signer, G.proofTemplate(keys[account], keys[device], n, group, at))
const L = {
  hd1: label('h1', 'hd1', 2, HOSTS, NOW - 30 * DAY), hd3: label('h2', 'hd3', 1, HOSTS, NOW - 30 * DAY), hd2: label('h1', 'hd2', 2, HOSTS, NOW - 30 * DAY),
  hd5: label('h3', 'hd5', 1, HOSTS, NOW - 10 * DAY),
  hd1_old: label('h1', 'hd1', 2, HOSTS, NOW - 60 * DAY), hd1_forged: label('h1', 'hd1', 2, HOSTS, NOW - 10 * DAY, 'other'),
  hd1_thread: label('h1', 'hd1', 2, THREAD, NOW - 10 * DAY), hd2_thread: label('h1', 'hd2', 2, THREAD, NOW - 10 * DAY), hd3_thread: label('h2', 'hd3', 1, THREAD, NOW - 10 * DAY),
  pd1_thread: label('p', 'pd1', 1, THREAD, NOW - 2 * DAY), pd2_thread: label('p', 'pd2', 1, THREAD, NOW - 2 * DAY),
}
const allDevs = (...ns) => ns.map((n) => keys[n])
const ann = (name, accountSigner, device, n, prev, devices, lab, at) => signed(accountSigner, G.groupAnnouncement(sk(device), HOSTS, Gs(name), n, prev, allDevs(...devices), lab, fixed('ann:' + name, at)))

// ---- announcements ----------------------------------------------------------------------------------
const A = {}
A['1'] = ann('1', 'h1', 'hd1', 1, undefined, ['hd1', 'hd2', 'hd3'], L.hd1, NOW - 20 * DAY)
A['2a'] = ann('2a', 'h1', 'hd1', 2, A['1'].id, ['hd1', 'hd2', 'hd3', 'hd4'], L.hd1, NOW - 5 * DAY)
A['2b'] = ann('2b', 'h2', 'hd3', 2, A['1'].id, ['hd1', 'hd2', 'hd3', 'hd4'], L.hd3, NOW - 5 * DAY)
A['2x'] = ann('2x', 'h2', 'hd3', 2, 'f'.repeat(64), ['hd1', 'hd2', 'hd3'], L.hd3, NOW - 5 * DAY) // prev unknown to every reader
// invalid ones
A.declare_by_other = (() => { const t = G.groupAnnouncement(sk('hd1'), HOSTS, Gs('bad1'), 1, undefined, allDevs('hd1'), L.hd1, fixed('ann:bad1', NOW - DAY)); const c = JSON.parse(t.content); c.declare = signed('hd2', { kind: 8571, created_at: NOW - DAY, tags: c.declare.tags, content: '' }); return signed('h1', { ...t, content: JSON.stringify(c) }) })()
A.declare_n_differs = (() => { const t = G.groupAnnouncement(sk('hd1'), HOSTS, Gs('bad2'), 1, undefined, allDevs('hd1'), L.hd1, fixed('ann:bad2', NOW - DAY)); const c = JSON.parse(t.content); c.declare = signed('hd1', { kind: 8571, created_at: NOW - DAY, tags: [['h', HOSTS], ['d', c.declare.tags[1][1]], ['n', '2']], content: '' }); return signed('h1', { ...t, content: JSON.stringify(c) }) })()
A.proof_forged = ann('bad3', 'h1', 'hd1', 1, undefined, ['hd1'], L.hd1_forged, NOW - DAY)
A.proof_other_device = ann('bad4', 'h1', 'hd1', 1, undefined, ['hd1'], L.hd2, NOW - DAY)
A.proof_other_account = ann('bad5', 'h2', 'hd1', 1, undefined, ['hd1'], L.hd1, NOW - DAY)
A.proof_other_group = ann('bad6', 'h1', 'hd1', 1, undefined, ['hd1'], L.hd1_thread, NOW - DAY)
A.proof_too_old = ann('bad7', 'h1', 'hd1', 1, undefined, ['hd1'], L.hd1_old, NOW - DAY)
A.not_member = ann('bad8', 'h3', 'hd5', 1, undefined, ['hd5'], L.hd5, NOW - DAY)
A.n1_with_prev = signed('h1', (() => { const t = G.groupAnnouncement(sk('hd1'), HOSTS, Gs('bad9'), 1, undefined, allDevs('hd1'), L.hd1, fixed('ann:bad9', NOW - DAY)); return { ...t, tags: [...t.tags, ['prev', A['1'].id]] } })())
A.future = ann('bad10', 'h1', 'hd1', 1, undefined, ['hd1'], L.hd1, NOW + 3600)

const trustHosts = { belfry: keys.belfry, members: new Set([keys.h1, keys.h2]) }
const verdict = (v) => (typeof v === 'string' ? v : 'ok')
const checks = []
for (const [name, e] of Object.entries(A)) {
  const v = G.checkAnnouncement(e, HOSTS, trustHosts, NOW)
  checks.push({ name, announcement: name, expect: verdict(v), ...(typeof v === 'string' ? {} : { parsed: { Gp: v.Gp, n: v.n, prev: v.prev ?? null, maker: v.maker, account: v.account, at: v.at, devices: v.devices } }) })
}
// a label naming an older list than the reader knows
checks.push({ name: 'proof_behind', announcement: '1', known_list_n: { [keys.h1]: 3 }, expect: verdict(G.checkAnnouncement(A['1'], HOSTS, { ...trustHosts, knownListN: (a) => (a === keys.h1 ? 3 : undefined) }, NOW)) })
// a list made AFTER what the label proves never makes it behind: known lists come with their dates
{
  const lists = { [keys.h1]: [[2, NOW - 40 * DAY], [3, NOW - DAY]] } // n = 3 is newer than announcement 1's declare (20 days ago)
  const at = (a, t) => { const l = (lists[a] ?? []).filter(([, d]) => d <= t); return l.length ? l[l.length - 1][0] : undefined }
  checks.push({ name: 'a later list does not make it behind', announcement: '1', known_lists: lists, expect: verdict(G.checkAnnouncement(A['1'], HOSTS, { ...trustHosts, knownListN: at }, NOW)) })
  checks.push({ name: 'a list made before it: behind', announcement: '1', known_lists: { [keys.h1]: [[3, NOW - 30 * DAY]] }, expect: verdict(G.checkAnnouncement(A['1'], HOSTS, { ...trustHosts, knownListN: (a, t) => (a === keys.h1 && NOW - 30 * DAY <= t ? 3 : undefined) }, NOW)) })
}
for (const c of checks) if (c.name === '2x' || ['1', '2a', '2b'].includes(c.name)) { if (c.expect !== 'ok') throw new Error('valid announcement refused: ' + c.name + ' ' + c.expect) }

const ok = Object.fromEntries(['1', '2a', '2b', '2x'].map((n) => [n, G.checkAnnouncement(A[n], HOSTS, trustHosts, NOW)]))
const byId = (a) => Object.keys(ok).find((n) => ok[n].id === a?.id) ?? null
const cur = (valid, held = []) => byId(G.currentGroupKey(valid.map((n) => ok[n]), held.map((n) => A[n].id)))
const current = [
  { name: 'only n = 1', valid: ['1'], held: [], expect: cur(['1']) },
  { name: 'tie at n = 2: the lowest id', valid: ['1', '2a', '2b'], held: [], expect: cur(['1', '2a', '2b']) },
  { name: 'n = 2 on an unknown prev does not chain', valid: ['1', '2a', '2x'], held: [], expect: cur(['1', '2a', '2x']) },
  { name: 'nothing chains: the highest n, lowest id', valid: ['2x', '2b'], held: [], expect: cur(['2x', '2b']) },
  { name: 'held n = 1 not on the relay any more', valid: ['2a', '2b'], held: ['1'], expect: cur(['2a', '2b'], ['1']) },
]
const winner2 = A[cur(['1', '2a', '2b'])]

const devicesNow = allDevs('hd1', 'hd2', 'hd3', 'hd4')
const opens = [
  { name: 'hd2 opens n = 1', announcement: '1', device: 'hd2' }, { name: 'hd4 has no entry in n = 1', announcement: '1', device: 'hd4' },
  { name: 'hd4 opens n = 2', announcement: '2a', device: 'hd4' }, { name: 'pd1 (not a member) has none', announcement: '1', device: 'pd1' },
].map((c) => { const k = G.openAnnouncement(sk(c.device), A[c.announcement], ok[c.announcement]); return { ...c, expect: k ? { Gs: k.Gs, Gp: k.Gp, n: k.n } : null } })
if (opens[0].expect.Gs !== Gs('1')) throw new Error('open')
const entries_match = [
  { name: 'n = 1 against hd1 hd2 hd3', announcement: '1', devices: allDevs('hd1', 'hd2', 'hd3'), expect: G.entriesMatch(ok['1'], allDevs('hd1', 'hd2', 'hd3')) },
  { name: 'n = 1 against the lists with hd4', announcement: '1', devices: devicesNow, expect: G.entriesMatch(ok['1'], devicesNow) },
]
const stale = [
  { name: 'n = 1, 20 days', announcement: '1', now: NOW, expect: G.isStale(ok['1'], NOW) },
  { name: 'n = 1, 38 days', announcement: '1', now: NOW + 18 * DAY, expect: G.isStale(ok['1'], NOW + 18 * DAY) },
]
const rotation = [
  { name: 'no key yet', announcement: null, devices: allDevs('hd1', 'hd3'), now: NOW },
  { name: 'nothing changed', announcement: '2a', devices: devicesNow, now: NOW },
  { name: 'a device added', announcement: '1', devices: devicesNow, now: NOW },
  { name: 'a device removed (h2 left)', announcement: '2a', devices: allDevs('hd1', 'hd2'), now: NOW },
  { name: '30 days old', announcement: '2a', devices: devicesNow, now: NOW + 25 * DAY },
].map((c) => ({ ...c, expect: G.rotationDue(c.announcement ? ok[c.announcement] : null, c.devices, c.now) }))

// ---- threads -------------------------------------------------------------------------------------------
const trustThread = { belfry: keys.belfry, members: new Set([keys.p, keys.h1, keys.h2]) }
const G1 = { id: HOSTS, Gp: ok['1'].Gp, n: 1 }
const W = ok[cur(['1', '2a', '2b'])]
const env = (name, signer, device, Tsec, to, lab, at, prevThread) => signed(signer, G.threadEnvelope(sk(device), THREAD, Tsec, to, lab, fixed('thr:' + name, at), prevThread))
const E = {}
E.start = env('start', 'p', 'pd1', Ts(1), { group: G1, devices: allDevs('pd1', 'pd2') }, L.pd1_thread, NOW - 2 * DAY)
// the hosts group has no key yet: the starter holds the thread key on its own devices only (nothing for
// the hosts, never their devices: ENC-26), then wraps it to g: once n = 1 appears
E.held = env('held', 'p', 'pd1', Ts(9), { devices: allDevs('pd1', 'pd2') }, L.pd1_thread, NOW - 2 * DAY)
E.held_wrapped = env('held_wrapped', 'p', 'pd2', Ts(9), { group: G1, devices: [] }, L.pd2_thread, NOW - DAY)
E.rewrap = env('rewrap', 'h1', 'hd1', Ts(1), { group: { id: HOSTS, Gp: W.Gp, n: 2 }, devices: [] }, L.hd1_thread, NOW - DAY)
E.change = env('change', 'h1', 'hd2', Ts(2), { group: { id: HOSTS, Gp: W.Gp, n: 2 }, devices: allDevs('pd1', 'pd2') }, L.hd2_thread, NOW - 3600, E.start.tags.find((t) => t[0] === 'd')[1])
// invalid
E.g_without_for = signed('p', (() => { const t = G.threadEnvelope(sk('pd1'), THREAD, Ts(3), { group: G1, devices: [] }, L.pd1_thread, fixed('thr:bad1', NOW - DAY)); return { ...t, tags: t.tags.filter((x) => x[0] !== 'for') } })())
E.proof_other_device = env('bad2', 'p', 'pd1', Ts(4), { group: G1, devices: [] }, L.pd2_thread, NOW - DAY)
E.proof_hosts_group = env('bad3', 'h1', 'hd1', Ts(5), { group: G1, devices: [] }, L.hd1, NOW - DAY)
E.not_member = env('bad4', 'h3', 'hd5', Ts(6), { group: G1, devices: [] }, label('h3', 'hd5', 1, THREAD, NOW - 10 * DAY), NOW - DAY)
const tv = {}
const thread_checks = Object.entries(E).map(([name, e]) => { const v = G.checkThreadEnvelope(e, THREAD, trustThread, NOW); if (typeof v !== 'string') tv[name] = v; return { name, envelope: name, expect: verdict(v), ...(typeof v === 'string' ? {} : { parsed: { Tp: v.Tp, maker: v.maker, account: v.account, for: v.for ?? null, prev_thread: v.prevThread ?? null, devices: v.devices } }) } })
for (const n of ['start', 'held', 'held_wrapped', 'rewrap', 'change']) if (!tv[n]) throw new Error('valid envelope refused: ' + n)
const gk = (n) => ({ Gs: Gs(n), Gp: ok[n].Gp, group: HOSTS, n: ok[n].n })
const thread_opens = [
  { name: 'a host opens g: with the group key n = 1', envelope: 'start', by: { group: '1' } },
  { name: 'the participant’s other device', envelope: 'start', by: { device: 'pd2' } },
  { name: 'n = 2’s key does not open the n = 1 entry', envelope: 'start', by: { group: cur(['1', '2a', '2b']) } },
  { name: 'the re-wrap opens with n = 2', envelope: 'rewrap', by: { group: cur(['1', '2a', '2b']) } },
  { name: 'held: the participant’s other device opens it', envelope: 'held', by: { device: 'pd2' } },
  { name: 'held: a host device has nothing', envelope: 'held', by: { device: 'hd3' } },
  { name: 'held: the group key has nothing either', envelope: 'held', by: { group: '1' } },
  { name: 'held, then wrapped to g: after n = 1 appears: a host opens it', envelope: 'held_wrapped', by: { group: '1' } },
  { name: 'the new thread key, with n = 2', envelope: 'change', by: { group: cur(['1', '2a', '2b']) } },
  { name: 'a host device has no own entry in start', envelope: 'start', by: { device: 'hd1' } },
].map((c) => { const k = G.openThreadEnvelope(E[c.envelope], tv[c.envelope], c.by.device ? { device: sk(c.by.device) } : { group: gk(c.by.group) }); return { ...c, expect: k ? { Ts: k.Ts, Tp: k.Tp } : null } })
if (thread_opens[0].expect?.Ts !== Ts(1) || thread_opens[3].expect?.Ts !== Ts(1)) throw new Error('thread open')
const thread_current = [
  { name: 'started', envelopes: ['start'], expect: G.currentThreadKey([tv.start]) },
  { name: 'started, re-wrapped', envelopes: ['start', 'rewrap'], expect: G.currentThreadKey([tv.start, tv.rewrap]) },
  { name: 'changed after a removal', envelopes: ['start', 'rewrap', 'change'], expect: G.currentThreadKey([tv.start, tv.rewrap, tv.change]) },
]

// ---- messages ----------------------------------------------------------------------------------------
const Tp1 = tv.start.Tp
const rumor = (author, text, at, kind = 9, tags = []) => ({ pubkey: keys[author], created_at: at, kind, tags: [['h', THREAD], ...tags], content: text })
const msg = (name, author, device, Tsec, Tp, r, lab, at, extra = []) => signed(author, G.threadMessage(sk(device), r, Tp, THREAD, lab, fixed('msg:' + name, at), extra))
const MS = {
  participant: msg('participant', 'p', 'pd1', Ts(1), Tp1, rumor('p', 'Hello hosts, I would love to come.', NOW - 2 * DAY + 60), L.pd1_thread, NOW - 2 * DAY + 60),
  host: msg('host', 'h2', 'hd3', Ts(1), Tp1, rumor('h2', 'Welcome! One question about your workshop.', NOW - DAY), L.hd3_thread, NOW - DAY),
  answers: msg('answers', 'p', 'pd2', Ts(1), Tp1, { ...rumor('p', '', NOW - 2 * DAY + 30, 1069), tags: [['h', THREAD], ['a', '30168:' + keys.h1 + ':ev1'], ['response', 'prompt', 'Seed saving', '{}']] }, L.pd2_thread, NOW - 2 * DAY + 30, [['silent', '1']]),
  after_change: msg('after_change', 'h1', 'hd2', Ts(2), tv.change.Tp, rumor('h1', 'New key from here on.', NOW - 1800), L.hd2_thread, NOW - 1800),
  wrong_label: msg('wrong_label', 'h2', 'hd3', Ts(1), Tp1, rumor('h2', 'Signed by hd3, label of hd1.', NOW - DAY), L.hd1_thread, NOW - DAY),
  author_not_outer: (() => { const t = G.threadMessage(sk('hd3'), rumor('h1', 'Rumor by h1, sent by h2.', NOW - DAY), Tp1, THREAD, L.hd3_thread, fixed('msg:ano', NOW - DAY)); return signed('h2', t) })(),
}
const thread_reads = [
  ['participant', 1], ['host', 1], ['answers', 1], ['after_change', 2], ['wrong_label', 1], ['author_not_outer', 1], ['participant', 2],
].map(([m, t]) => { const v = G.readThreadMessage(Ts(t), MS[m], THREAD, trustThread); return { name: `${m} with T${t}`, message: m, thread_key: Ts(t), expect: verdict(v), ...(typeof v === 'string' ? {} : { rumor: { pubkey: v.rumor.pubkey, kind: v.rumor.kind, content: v.rumor.content, tags: v.rumor.tags }, seal_signer: v.seal.pubkey }) } })

const doc = {
  about: 'Group keys (ENC-63) and thread keys (ENC-64): collective-belfry docs/event-applications.md §5–§6, proof = a belfry-signed NIP-32 label (kind 1985) per device (the lead, 2026-12-15). Generated by belfry-webapp tools/vectors/gen-groupkeys.mjs from src/core/enc/groupkeys.ts. Secrets: sha256("belfry-vector:<name>"); nonces sha256("nonce:<label>:<i>"); aux 32 zero bytes. Verdicts: "ok" or a reason code (shape, future, declare, proof, proof_device, proof_account, proof_group, proof_old, proof_behind, not_member, entry). Every check is at `now` unless a case says otherwise. proof_behind: a label naming a list older than the newest list of that account the reader knows DATED AT OR BEFORE the event the label proves (known_lists: account → [[n, created_at]…]); a case with known_list_n knows that n at every date.',
  now: NOW, stale_after: G.STALE, rotate_after: G.ROTATE_AGE, hosts_group: HOSTS, thread_group: THREAD,
  keys, secrets, belfry: keys.belfry, relay: keys.relay,
  group_secrets: Object.fromEntries(Object.keys(ok).map((n) => [n, Gs(n)])), thread_secrets: { T1: Ts(1), T2: Ts(2), T9: Ts(9) }, held_note: 'With no group key, the starter wraps the thread key only for its own devices (held) and writes nothing the hosts can read; once the group key n = 1 exists it publishes one more envelope for the same thread key with only the g: entry (held_wrapped). Hosts devices are never wrapped one by one (ENC-26).',
  members: M, labels: L,
  announcements: A, announcement_checks: checks, current, opens, entries_match, stale, rotation,
  thread_envelopes: E, thread_checks, thread_opens, thread_current,
  thread_messages: MS, thread_reads,
}
writeFileSync(path.join(root, 'vectors/groupkeys.json'), JSON.stringify(doc, null, 1) + '\n')
console.log('vectors/groupkeys.json:', checks.length, 'announcement checks,', current.length, 'current,', thread_checks.length, 'thread checks,', thread_opens.length, 'opens,', thread_reads.length, 'reads')
console.log(checks.map((c) => c.name + '=' + c.expect).join(' '))
console.log(current.map((c) => c.name + '=' + c.expect).join(' | '))
console.log(thread_checks.map((c) => c.name + '=' + c.expect).join(' '), '|', thread_reads.map((c) => c.name + '=' + c.expect).join(' '))
console.log(thread_opens.map((c) => c.name + '=' + (c.expect ? 'opens' : 'null')).join(' | '), '|', thread_current.map((c) => c.expect && c.expect.slice(0, 8)).join(' '), winner2.id.slice(0, 8))
console.log(rotation.map((c) => c.name + '=' + c.expect.join('+')).join(' | '), entries_match.map((c) => c.expect).join(','), stale.map((c) => c.expect).join(','))
