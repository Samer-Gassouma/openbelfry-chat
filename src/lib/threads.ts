// The applicant's side of an event application for a community WEBSITE (collective-belfry
// docs/event-applications.md §7: "the web chat's encryption core as a library"). The same
// ThreadEngine the chat runs, behind an IO made of the site session's calls:
//   GET  /me/devices, GET /devices/proof?group=, GET /groups/<hosts>/key,
//   GET  /site/groups/<g>/events (8571 / 8572, and the relay-signed 39000–39002),
//   POST /site/groups/<g>/events (201 {id, event}), POST /events/<link>/application/sent.
// No UI, no chat store, no network of its own: the site passes api(), which signs each call (NIP-98)
// with the session's browser key, the same key as deviceSecret.
//
// Never logs or exposes deviceSecret, a thread key or an answer: errors say what failed only, and
// readThread returns only what this device can open.
import { hexToBytes } from '@noble/hashes/utils'
import { getPublicKey, verifyEvent, type NostrEvent } from 'nostr-tools'
import { ThreadEngine, HeldError, notYet, isThreadGroup, isHostsGroup, type IO, type KeyAnswer } from '../core/enc/threadengine'
import { parseList, receivers } from '../core/enc/core'
import { answersRumor, currentAnswers, ANSWERS, type Form, type Values, type Answers } from '../core/forms'

export const VERSION = 2
export { HeldError }
/** sendMessage refused before anything was sent. `code`: 'no_key' (this device can't open the thread: it has no
 *  key for it; nothing is kept, nothing is sent) | 'empty' (no text). */
export class MessageError extends Error {
  code: 'no_key' | 'empty'
  constructor(code: 'no_key' | 'empty') { super(code === 'no_key' ? 'sendMessage: this device has no key for the thread' : 'sendMessage: no text'); this.name = 'MessageError'; this.code = code }
}
export { FormError } from '../core/forms'
export type { Form, Values, Answers }
/** the pure rules the vectors check (vectors/groupkeys.json, forms.json run against this file) */
export * as groupkeys from '../core/enc/groupkeys'
export * as forms from '../core/forms'

export interface Api { (method: 'GET' | 'POST', path: string, body?: unknown): Promise<{ status: number; json: unknown }> }
export interface Storage { get(key: string): Promise<unknown> | unknown; set(key: string, value: unknown): Promise<void> | void }
export interface Options {
  /** the site session's browser key (hex): the device */
  deviceSecret: string
  /** the session's account (hex pubkey) */
  account: string
  /** belfry.json's nostr key: it signs the 8570 lists and the device labels */
  belfry: string
  /** the groups relay's own key (NIP-11 `self`): it signs the 39000–39002 */
  relay: string
  /** calls the belfry's API (paths under /api/v1), signed by the site */
  api: Api
  /** REQUIRED: keeps the thread key and the held answers on this site (a reload must not lose them) */
  storage: Storage
}
export interface ThreadMessage { id: string; from: string; at: number; kind: number; content: string; tags: string[][]; answers?: Answers }

const hOf = (e: { tags: string[][] }) => e.tags.find((t) => t[0] === 'h')?.[1]
const dOf = (e: { tags: string[][] }) => e.tags.find((t) => t[0] === 'd')?.[1]
const HEX64 = /^[0-9a-f]{64}$/
const fail = (what: string, status?: number) => new Error(status ? `${what}: ${status}` : what)

export function createThreads(o: Options) {
  if (!HEX64.test(o.deviceSecret) || !HEX64.test(o.account) || !HEX64.test(o.belfry) || !HEX64.test(o.relay)) throw fail('options: a key is not 64 hex')
  if (!o.storage || typeof o.storage.get !== 'function' || typeof o.storage.set !== 'function') throw fail('options: storage is required')
  const secret = hexToBytes(o.deviceSecret)
  const device = { secret, pub: getPublicKey(secret) }
  const evs = new Map<string, NostrEvent>() // id → event: the groups' 8571 / 8572 this session read or sent
  const meta = new Map<string, NostrEvent>() // `${kind}:${group}` → the newest relay-signed metadata
  let ownList: { n: number; at: number } | null = null

  const call = async (method: 'GET' | 'POST', path: string, body?: unknown) => {
    const r = await o.api(method, path, body)
    if (r.status < 200 || r.status >= 300) throw fail(`${method} ${path.split('?')[0]}`, r.status)
    return r.json as Record<string, unknown>
  }
  const add = (list: unknown) => {
    for (const e of Array.isArray(list) ? list : []) {
      if (!e || typeof e !== 'object' || typeof (e as NostrEvent).id !== 'string') continue
      const ev = e as NostrEvent
      if (ev.kind >= 39000 && ev.kind <= 39002) {
        // the group's metadata counts only as the relay signed it
        if (ev.pubkey !== o.relay || !verifyEvent(ev)) continue
        const k = `${ev.kind}:${dOf(ev)}`, had = meta.get(k)
        if (!had || ev.created_at > had.created_at) meta.set(k, ev)
      } else if (!evs.has(ev.id) && verifyEvent(ev)) evs.set(ev.id, ev)
    }
  }
  const read = async (group: string, kinds: number[]) => {
    const j = await call('GET', `/site/groups/${encodeURIComponent(group)}/events?kinds=${kinds.join(',')}`)
    add(j.events)
  }

  const io: IO = {
    device,
    me: () => o.account,
    now: () => Math.floor(Date.now() / 1000),
    belfry: () => o.belfry,
    members: (g) => {
      const m = meta.get(`39002:${g}`)
      if (!m) return undefined
      const s = new Set(m.tags.filter((t) => t[0] === 'p' && HEX64.test(t[1] ?? '')).map((t) => t[1]))
      return s.size ? s : undefined
    },
    // only this account's list is known here (GET /me/devices); other accounts: unknown
    knownListN: (a, at) => (a === o.account && ownList && ownList.at <= at ? ownList.n : undefined),
    devicesOf: async () => null, // an applicant never rotates a hosts' key
    ownDevices: async () => {
      try {
        const j = await call('GET', '/me/devices')
        const l = j.list ? parseList(j.list, o.belfry) : null
        if (!l || l.account !== o.account) return null
        ownList = { n: l.n, at: (j.list as NostrEvent).created_at }
        return receivers(l)
      } catch { return null }
    },
    label: async (g) => {
      const j = await call('GET', `/devices/proof?group=${encodeURIComponent(g)}`)
      if (!j.proof || typeof j.proof !== 'object') throw fail('proof: no label')
      return j.proof as NostrEvent
    },
    groupKey: async (g) => (await call('GET', `/groups/${encodeURIComponent(g)}/key`)) as unknown as KeyAnswer,
    events: (g, kinds) => [...evs.values()].filter((e) => kinds.includes(e.kind) && hOf(e) === g),
    refresh: async (g) => { await read(g, isThreadGroup(g) ? [8571, 39002] : [8571]) },
    publish: async (t) => {
      const g = hOf(t)
      if (!g) throw fail('publish: no group')
      const j = await call('POST', `/site/groups/${encodeURIComponent(g)}/events`, { kind: t.kind, tags: t.tags, content: t.content })
      const ev = j.event as NostrEvent | undefined
      if (!ev || typeof ev !== 'object' || ev.id !== j.id || !verifyEvent(ev)) throw fail('publish: the belfry’s answer has no signed event')
      evs.set(ev.id, ev)
      return ev
    },
    answersSent: async (link) => { await call('POST', `/events/${encodeURIComponent(link)}/application/sent`, {}) },
    load: async <T,>(k: string) => (await o.storage.get(k)) as T | undefined,
    save: async (k, v) => { await o.storage.set(k, v) },
    wait: (ms) => new Promise((r) => setTimeout(r, ms)),
  }
  const engine = new ThreadEngine(io)
  const ready = engine.load()

  /** what a thread needs before the engine looks at it: its members (39002) and its envelopes */
  const prime = async (thread: string, hosts?: string) => {
    await read(thread, [8571, 39000, 39001, 39002])
    if (hosts) await read(hosts, [39000, 39001, 39002]).catch(() => undefined) // a participant may not read it: the thread's 39002 stands in
  }

  return {
    /** The answers as the thread's first message (or a new version of them). 'held': the hosts have no
     *  key yet; the answers wait in storage and retryHeld() sends them once they have one. */
    async sendAnswers(a: { thread: string; hosts: string; link: string; eventCoord: string; ticket: string; form: Form; values: Values }): Promise<'sent' | 'held'> {
      if (!isThreadGroup(a.thread) || !isHostsGroup(a.hosts)) throw fail('sendAnswers: not an application thread')
      await ready
      const r = answersRumor(o.account, a.form, a.eventCoord, a.ticket, a.values, io.now()) // FormError before any call
      // right after /apply the thread's group may not be there yet: 404 / 403 not_member → the engine holds
      await prime(a.thread, a.hosts).catch((x) => { if (!notYet(x)) throw x })
      const tpl = { kind: r.kind, created_at: r.created_at, content: '', tags: [['h', a.thread], ...r.tags] }
      try {
        if (engine.threadKey(a.thread)) { await engine.send(tpl); await io.answersSent(a.link); return 'sent' }
        return await engine.startThread(a.thread, a.hosts, a.link, [tpl])
      } catch (x) {
        if (x instanceof HeldError) return 'held'
        throw x
      }
    },
    /** Send what is held, for every thread whose hosts now have a key: the threads sent. Call it on
     *  each visit (the chat does on open and every 15 minutes). */
    async retryHeld(threads: { thread: string; hosts: string }[] = []): Promise<string[]> {
      await ready
      for (const t of threads) await prime(t.thread, t.hosts).catch(() => undefined)
      return engine.retryHeld()
    },
    isHeld: (thread: string) => engine.isHeld(thread),
    /** A text message into a thread this device can already open (kind 9). 'held': the thread's answers
     *  still wait for the hosts' key; the message waits after them in storage and retryHeld() sends both, in
     *  order. Throws MessageError 'no_key' when this device holds no key for the thread (never a silent drop). */
    async sendMessage(a: { thread: string; text: string }): Promise<'sent' | 'held'> {
      if (!isThreadGroup(a.thread)) throw fail('sendMessage: not an application thread')
      const text = typeof a.text === 'string' ? a.text.trim() : ''
      if (!text) throw new MessageError('empty')
      await ready
      const tpl = { kind: 9, created_at: io.now(), content: text, tags: [['h', a.thread]] }
      if (engine.isHeld(a.thread)) { await engine.holdMore(a.thread, tpl); return 'held' }
      await prime(a.thread).catch((x) => { if (!notYet(x)) throw x })
      if (!engine.threadKey(a.thread)) throw new MessageError('no_key')
      try { await engine.send(tpl); return 'sent' } catch (x) {
        if (x instanceof HeldError) { await engine.holdMore(a.thread, tpl); return 'held' }
        throw x
      }
    },
    /** The thread's messages this device can open, oldest first (the answers parsed on kind 1069). */
    async readThread(thread: string): Promise<ThreadMessage[]> {
      if (!isThreadGroup(thread)) throw fail('readThread: not an application thread')
      await ready
      await prime(thread)
      await read(thread, [8572])
      const out: ThreadMessage[] = []
      for (const e of evs.values()) {
        if (e.kind !== 8572 || hOf(e) !== thread) continue
        const got = engine.open(e)
        if (typeof got === 'string') continue
        const r = got.rumor
        const m: ThreadMessage = { id: r.id, from: r.pubkey, at: r.created_at, kind: r.kind, content: r.content, tags: r.tags }
        if (r.kind === ANSWERS) {
          // the event's d from the form's coordinate the answers name (30168:<author>:<d>)
          const coord = r.tags.find((t) => t[0] === 'a' && typeof t[1] === 'string' && t[1].startsWith('30168:'))?.[1]
          const d = coord?.split(':').slice(2).join(':')
          if (d) m.answers = currentAnswers([r], r.pubkey, d) ?? undefined
        }
        out.push(m)
      }
      return out.sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1))
    },
  }
}
