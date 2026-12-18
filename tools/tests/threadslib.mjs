// The websites' library (src/lib/threads.ts) as BUILT (dist/lib/threads.json → threads-<hash>.js),
// against mocks of the belfry's site endpoints (docs/event-applications.md §7, §9; answer shapes from
// belfry 17 Dec) and hosts' devices running the chat's ThreadEngine from source:
// held → the hosts' first key → retryHeld → the hosts read the answers → a reply the site reads →
// a reload keeps the held state → refusals (no storage, a forged 39002, errors without secrets).
//   VITE_THEME=belfry npx vite build && node tools/build-lib.mjs && node tools/tests/threadslib.mjs
import { build } from 'esbuild'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const cur = JSON.parse(readFileSync(path.join(root, 'dist/lib/threads.json'), 'utf8')).current
const L = await import(path.join(root, 'dist/lib', cur))
const out = path.join(root, 'tools/tests/.threadslib-engine.mjs')
await build({ stdin: { contents: "export { ThreadEngine } from './src/core/enc/threadengine'; export { signWith } from './src/core/sealedcore'; export { proofTemplate } from './src/core/enc/groupkeys'", resolveDir: root, loader: 'ts' }, bundle: true, platform: 'node', format: 'esm', outfile: out, logLevel: 'error' })
const T = await import(out + '?' + Date.now())
const { getPublicKey, finalizeEvent } = await import('nostr-tools')

let bad = 0
const check = (name, ok, got) => { if (!ok) bad++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (ok || got === undefined ? '' : ' ' + JSON.stringify(got).slice(0, 300))) }
const sk = (n) => new Uint8Array(createHash('sha256').update('threadslib-test:' + n).digest())
const hex = (b) => Buffer.from(b).toString('hex')
const pub = (n) => getPublicKey(sk(n))
const realNow = () => Math.floor(Date.now() / 1000)

const HOSTS = 'pod-hosts-k2m3n4p5', THREAD = 'pod-apply-q6r7s8t9', LINK = 'garden-day', D = '2026-garden'
const members = new Map([[HOSTS, new Set([pub('h1')])], [THREAD, new Set([pub('p'), pub('h1')])]])
const lists = new Map([[pub('h1'), { n: 1, devices: [pub('hd1')] }], [pub('p'), { n: 1, devices: [pub('site'), pub('pd2')] }]])
const relay = []
let answersSent = 0
const label = (device, group) => {
  const account = [...lists].find(([, l]) => l.devices.includes(device))?.[0]
  if (!account) throw new Error('404')
  if (!members.get(group)?.has(account)) throw new Error('403')
  return T.signWith(sk('belfry'), T.proofTemplate(account, device, lists.get(account).n, group, realNow()), new Uint8Array(32))
}
const listEvent = (account) => { const l = lists.get(account); return finalizeEvent({ kind: 8570, created_at: realNow() - 3600, tags: [['p', account], ['n', String(l.n)], ...[...l.devices].sort().map((d) => ['device', d])], content: '' }, sk('belfry')) }
const meta39002 = (g, signer = 'relay') => finalizeEvent({ kind: 39002, created_at: realNow() - 60, tags: [['d', g], ...[...members.get(g)].map((p) => ['p', p])], content: '' }, sk(signer))
const hOf = (e) => e.tags.find((t) => t[0] === 'h')?.[1]
const groupKey = (g) => {
  const anns = relay.filter((e) => e.kind === 8571 && hOf(e) === g && e.tags.some((t) => t[0] === 'role' && t[1] === 'group'))
  if (!anns.length) return { no_key: true }
  const top = Math.max(...anns.map((e) => +e.tags.find((t) => t[0] === 'n')[1]))
  return { announcement: anns.filter((e) => +e.tags.find((t) => t[0] === 'n')[1] === top).sort((a, b) => (a.id < b.id ? -1 : 1))[0], stale: false }
}

// the belfry, as the site session's account p, its device = the site's browser key
let forged = false, failAll = false
const calls = []
async function api(method, p, body) {
  calls.push(`${method} ${p.split('?')[0]}`)
  if (failAll) return { status: 503, json: { error: 'relay' } }
  const u = new URL('https://x/api/v1' + p)
  const path = u.pathname.replace('/api/v1', '')
  let m
  if (method === 'GET' && path === '/me/devices') return { status: 200, json: { list: listEvent(pub('p')) } }
  if (method === 'GET' && path === '/devices/proof') { try { return { status: 200, json: { proof: label(pub('site'), u.searchParams.get('group')) } } } catch (e) { return { status: +e.message, json: {} } } }
  if (method === 'GET' && (m = /^\/groups\/([^/]+)\/key$/.exec(path))) return { status: 200, json: groupKey(decodeURIComponent(m[1])) }
  if ((m = /^\/site\/groups\/([^/]+)\/events$/.exec(path))) {
    const g = decodeURIComponent(m[1])
    if (!members.get(g)?.has(pub('p'))) return { status: 403, json: { error: 'not_member' } }
    if (method === 'GET') {
      const kinds = (u.searchParams.get('kinds') || '8571,8572').split(',').map(Number)
      const evs = relay.filter((e) => kinds.includes(e.kind) && hOf(e) === g).reverse()
      if (kinds.includes(39002)) evs.push(meta39002(g, forged ? 'mallory' : 'relay'))
      return { status: 200, json: { events: evs } }
    }
    const e = T.signWith(sk('p'), { kind: body.kind, created_at: realNow(), tags: body.tags, content: body.content }, new Uint8Array(32))
    relay.push(e)
    return { status: 201, json: { id: e.id, event: e } }
  }
  if (method === 'POST' && path === `/events/${LINK}/application/sent`) { answersSent++; return { status: 200, json: { ok: true } } }
  return { status: 404, json: {} }
}
const mem = () => { const m = new Map(); return { m, get: (k) => m.get(k), set: (k, v) => { m.set(k, JSON.parse(JSON.stringify(v))) } } }
const opts = (storage) => ({ deviceSecret: hex(sk('site')), account: pub('p'), belfry: pub('belfry'), relay: pub('relay'), api, storage })

// the host's device: the chat's engine from source
const host = new T.ThreadEngine({
  device: { secret: sk('hd1'), pub: pub('hd1') }, me: () => pub('h1'), now: realNow, belfry: () => pub('belfry'),
  members: (g) => (members.get(g)?.has(pub('h1')) ? new Set(members.get(g)) : undefined),
  knownListN: () => undefined,
  devicesOf: async (accs) => accs.flatMap((a) => lists.get(a)?.devices ?? []),
  ownDevices: async () => lists.get(pub('h1')).devices,
  label: async (g) => label(pub('hd1'), g),
  groupKey: async (g) => groupKey(g),
  events: (g, kinds) => relay.filter((e) => kinds.includes(e.kind) && hOf(e) === g),
  refresh: async () => {},
  publish: async (t) => { const e = T.signWith(sk('h1'), t, new Uint8Array(32)); relay.push(e); return e },
  answersSent: async () => {}, load: async () => undefined, save: async () => {}, wait: async () => {},
})

const form = { id: 'f'.repeat(64), author: pub('h1'), d: D, coord: `30168:${pub('h1')}:${D}`, at: 1, fields: [
  { id: 'prompt', render: 'paragraph', label: 'A few words about you', options: [], required: true },
  { id: 'day1', render: 'radioButton', label: 'Which day?', options: [{ id: 'sat', label: 'Saturday' }, { id: 'sun', label: 'Sunday' }], required: true }] }
const SECRET_ANSWER = 'I keep bees on the roof'
const SECRET_MESSAGE = 'My neighbour may come along'
const app = { thread: THREAD, hosts: HOSTS, link: LINK, eventCoord: `31923:${pub('h1')}:${D}`, ticket: 'standard', form, values: { prompt: SECRET_ANSWER, day1: 'sun' } }

// 0. the contract
check('the built file is an ES module with createThreads, VERSION 2 (sendMessage)', typeof L.createThreads === 'function' && L.VERSION === 2 && typeof L.MessageError === 'function')
let threw = ''; try { L.createThreads({ ...opts(undefined) }) } catch (e) { threw = e.message }
check('storage is required', /storage is required/.test(threw), threw)
const src = readFileSync(path.join(root, 'dist/lib', cur), 'utf8')
check('no React, no app store, no console logging in the bundle', !/createElement|useState|indexedDB|console\.(log|info|debug)/.test(src))

// 1. no hosts' key yet: held, kept in storage
const store = mem()
const site = L.createThreads(opts(store))
const r1 = await site.sendAnswers(app)
check('no key yet: held', r1 === 'held' && site.isHeld(THREAD), r1)
check('…only the site device’s own envelope went out; nothing readable, /sent not called', relay.filter((e) => e.kind === 8572).length === 0 && relay.filter((e) => e.kind === 8571).length === 1 && answersSent === 0)
check('…the storage holds the thread (a reload keeps it)', JSON.stringify([...store.m.values()]).includes(THREAD))

// 1b. a message typed while the answers are still held: kept after them, nothing goes out
const hm = await site.sendMessage({ thread: THREAD, text: '  ' + SECRET_MESSAGE + '  ' })
check('sendMessage in a held thread: held, nothing sent', hm === 'held' && relay.filter((e) => e.kind === 8572).length === 0, hm)
check('…kept in storage', JSON.stringify([...store.m.values()]).includes(SECRET_MESSAGE))

// 2. a reload of the page: a new library instance on the same storage still knows it is held
const site2 = L.createThreads(opts(store))
await site2.retryHeld([{ thread: THREAD, hosts: HOSTS }])
check('after a reload: still held (the hosts still have no key)', site2.isHeld(THREAD))

// 3. the host's device makes n = 1; the site retries
const w = await host.rotate(HOSTS)
check('the host’s device makes the first key', w.join() === 'no_key', w)
const done = await site2.retryHeld([{ thread: THREAD, hosts: HOSTS }])
check('retryHeld: held → sent, /application/sent called', done.join() === THREAD && !site2.isHeld(THREAD) && answersSent === 1, { done, answersSent })
const m1 = relay.filter((e) => e.kind === 8572 && hOf(e) === THREAD)[0]
const o1 = m1 && host.open(m1)
check('…the host reads the 1069 with the answers', o1 && typeof o1 !== 'string' && o1.rumor.kind === 1069 && o1.rumor.tags.some((t) => t[0] === 'response' && t[1] === 'prompt' && t[2] === SECRET_ANSWER), o1 && typeof o1 === 'string' ? o1 : undefined)
check('…it rides silent', m1 && m1.tags.some((t) => t[0] === 'silent' && t[1] === '1'))
const m1b = relay.filter((e) => e.kind === 8572 && hOf(e) === THREAD)[1], o1b = m1b && host.open(m1b)
check('…then the held message, after the answers: the host reads it (kind 9, trimmed)', relay.filter((e) => e.kind === 8572 && hOf(e) === THREAD).length === 2 && o1b && typeof o1b !== 'string' && o1b.rumor.kind === 9 && o1b.rumor.content === SECRET_MESSAGE && o1b.rumor.pubkey === pub('p'), o1b && typeof o1b === 'string' ? o1b : undefined)
check('…a message is not silent, and never travels in clear', m1b && !m1b.tags.some((t) => t[0] === 'silent') && !relay.some((e) => JSON.stringify(e).includes(SECRET_MESSAGE)))
check('…the answers never travel in clear', !relay.some((e) => JSON.stringify(e).includes(SECRET_ANSWER)))

// 4. the host replies; the site reads its thread
await host.send({ kind: 9, created_at: realNow(), tags: [['h', THREAD]], content: 'Welcome! Bring a hat.' })
const t1 = await site2.readThread(THREAD)
const ans1 = t1.find((m) => m.kind === 1069), rep1 = t1.find((m) => m.kind === 9 && m.from === pub('h1'))
check('readThread: the answers, my message and the host’s reply', t1.length === 3 && t1.some((m) => m.kind === 9 && m.content === SECRET_MESSAGE && m.from === pub('p')) && !!ans1 && rep1?.content === 'Welcome! Bring a hat.' && rep1?.from === pub('h1'), t1.map((m) => [m.kind, m.content]))
check('…oldest first (the same second: by id)', t1.every((m, i) => i === 0 || t1[i - 1].at < m.at || (t1[i - 1].at === m.at && t1[i - 1].id < m.id)))
check('…the answers parsed', ans1?.answers?.values.prompt === SECRET_ANSWER && ans1?.answers?.values.day1 === 'sun' && ans1?.answers?.ticket === 'standard', ans1?.answers)

// 4b. sendMessage in an open thread: sent at once; the host reads it; refusals are typed
const before4 = relay.filter((e) => e.kind === 8572 && hOf(e) === THREAD).length
const sm = await site2.sendMessage({ thread: THREAD, text: 'Thank you, see you Sunday.' })
const m4 = relay.filter((e) => e.kind === 8572 && hOf(e) === THREAD).at(-1), o4 = host.open(m4)
check('sendMessage: sent, one 8572 more, the host reads it', sm === 'sent' && relay.filter((e) => e.kind === 8572 && hOf(e) === THREAD).length === before4 + 1 && typeof o4 !== 'string' && o4.rumor.content === 'Thank you, see you Sunday.' && o4.rumor.kind === 9, sm)
check('…/application/sent is not called for a message', answersSent === 1, answersSent)
let me1 = ''; try { await site2.sendMessage({ thread: THREAD, text: '   ' }) } catch (e) { me1 = `${e.name}:${e.code}` }
check('no text: MessageError empty', me1 === 'MessageError:empty', me1)
// another browser of the same account (pd2 was on the list from the start, so the envelope has its entry) can; a device with no entry can't
const stranger = L.createThreads({ ...opts(mem()), deviceSecret: hex(sk('pd3')) })
const nb = relay.length
let me2 = ''; try { await stranger.sendMessage({ thread: THREAD, text: 'hello?' }) } catch (e) { me2 = `${e.name}:${e.code}:${e.message}` }
check('a device with no key for the thread: MessageError no_key, nothing sent, nothing kept', /^MessageError:no_key:/.test(me2) && relay.length === nb && !stranger.isHeld(THREAD) && !me2.includes('hello'), me2)
let me3 = ''; try { await site2.sendMessage({ thread: 'general', text: 'x' }) } catch (e) { me3 = e.message }
check('not an application thread: refused', /not an application thread/.test(me3), me3)

// 5. a second version of the answers goes straight in (the thread key is known)
await new Promise((r) => setTimeout(r, 1100)) // a later second: the newest version is the one sent last
const r2 = await site2.sendAnswers({ ...app, values: { prompt: SECRET_ANSWER, day1: 'sat' } })
const t2 = await site2.readThread(THREAD)
check('a new version: sent at once, the newest reads Saturday', r2 === 'sent' && t2.filter((m) => m.kind === 1069).at(-1).answers.values.day1 === 'sat' && answersSent === 2, r2)

// 5b. votc 17 Dec: the thread's group isn't on the relay yet a second after /apply (proof 404/403)
const LATE = 'pod-apply-late0001'
const late = L.createThreads(opts(mem()))
const before = relay.length
const t0 = Date.now()
const r5 = await late.sendAnswers({ ...app, thread: LATE })
check('a thread whose group isn’t there yet: held after three tries, never an error', r5 === 'held' && late.isHeld(LATE) && Date.now() - t0 >= 4000, r5)
check('…nothing went out for it', relay.length === before)
members.set(LATE, new Set([pub('p'), pub('h1')]))
const sentBefore = answersSent
const d5 = await late.retryHeld([{ thread: LATE, hosts: HOSTS }])
check('…once it exists: retryHeld starts it and sends the answers', d5.join() === LATE && !late.isHeld(LATE) && answersSent === sentBefore + 1, { d5, answersSent })
const o5 = host.open(relay.filter((e) => e.kind === 8572 && hOf(e) === LATE).at(-1) ?? {})
check('…the host reads them', o5 && typeof o5 !== 'string' && o5.rumor.tags.some((t) => t[0] === 'response' && t[1] === 'prompt'))

// 5c. the form guard (votc 17 Dec: a stand-in form named the event, an empty 1069 went out)
let fe = ''; try { await late.sendAnswers({ ...app, form: { ...form, coord: app.eventCoord } }) } catch (e) { fe = `${e.name}:${e.code}` }
check('a form that is not 30168:<host>:<d>: FormError form_coord, nothing sent', fe === 'FormError:form_coord', fe)
let fv = ''; try { await late.sendAnswers({ ...app, values: { name: 'x' } }) } catch (e) { fv = `${e.name}:${e.code}` }
check('values that answer no question of the form: FormError no_answers', fv === 'FormError:no_answers', fv)

// 6. refusals
forged = true
const site3 = L.createThreads(opts(mem()))
const t3 = await site3.readThread(THREAD)
check('a 39002 not signed by the relay’s key: no members, nothing opens', t3.length === 0, t3.length)
forged = false
failAll = true
let err = ''; try { await L.createThreads(opts(mem())).sendAnswers(app) } catch (e) { err = String(e.message) }
check('a failing belfry: an error that names the call, never a secret or an answer', /503/.test(err) && !err.includes(hex(sk('site'))) && !err.includes(SECRET_ANSWER), err)
failAll = false
let wrong = ''; try { await site2.sendAnswers({ ...app, thread: 'general' }) } catch (e) { wrong = e.message }
check('not an application thread: refused', /not an application thread/.test(wrong), wrong)

console.log(bad ? `threadslib: ${bad} FAIL` : 'threadslib: all ok')
process.exit(bad ? 1 : 0)
