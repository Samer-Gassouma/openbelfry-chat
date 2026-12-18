// The web chat's binding of the thread engine (threadengine.ts; docs/event-applications.md §4–§7):
// the engine's IO from the chat's store, outbox, signer and the belfry's endpoints, and the
// background work a device does: the hosts' group key (first key, rotation), re-wraps and thread-key
// changes for the hosts' devices, held threads and own-device changes for a participant.
// runtime.ts starts it (startThreads) and routes pod-hosts- / pod-apply- messages here.
//
// Never log or throw a secret or a rumor's text.
import { bytesToHex } from '@noble/hashes/utils'
import { b64json } from '../b64'
import { sha256 } from '@noble/hashes/sha256'
import type { NostrEvent } from 'nostr-tools'
import { BELFRY } from '../../config'
import { belfryNostrKey } from '../access'
import { kvGet, kvSet } from '../db'
import { allGroups, group as groupOf } from '../model'
import { belfryFetch } from '../net'
import { metadataPinned } from '../relayself'
import { addEvents, all } from '../store'
import { currentSigner, enqueueSigned, me, queryPaged, signedFetch } from '../sync'
import { signWith } from '../sealedcore'
import { parseList, receivers, current as currentList, SERVICE, type Devices } from './core'
import { ThreadEngine, HeldError, isHostsGroup, isKeyedGroup, isThreadGroup, type IO, type KeyAnswer } from './threadengine'

export { HeldError, isHostsGroup, isKeyedGroup, isThreadGroup }

let engine: ThreadEngine | null = null
/** The engine of this device (null before encryption started). */
export const threadEngine = () => engine

interface Helpers {
  chainFor(account: string): Devices
  readLists(accounts: string[], ms: number): Promise<boolean>
}

const hOf = (e: { tags: string[][] }) => e.tags.find((t) => t[0] === 'h')?.[1]
const json = async <T,>(r: Response): Promise<T> => { const j = await r.json().catch(() => null); if (!r.ok || !j) throw new Error(`error: ${r.status} ${(j as { error?: string } | null)?.error ?? ''}`.trim()); return j as T }

/** NIP-98 by the DEVICE's own key (GET /devices/proof: the belfry finds the account from its records). */
async function deviceGet(secret: Uint8Array, url: string): Promise<Response> {
  const auth = signWith(secret, { kind: 27235, created_at: Math.floor(Date.now() / 1000), tags: [['u', url], ['method', 'GET']], content: '' })
  return belfryFetch(url, { method: 'GET', headers: { Authorization: 'Nostr ' + b64json(auth) } })
}

export function startThreads(device: { secret: Uint8Array; pub: string }, h: Helpers) {
  if (engine) return engine
  const io: IO = {
    device,
    me: () => me(),
    now: () => Math.floor(Date.now() / 1000),
    belfry: () => belfryNostrKey(),
    // the members only from a 39002 signed by the relay's own pinned key (model.group)
    members: (g) => { if (!metadataPinned()) return undefined; const m = groupOf(g)?.members; return m && m.size ? new Set(m) : undefined },
    knownListN: (a, at) => {
      const c = h.chainFor(a)
      if (!c || c === SERVICE) return undefined
      const l = c.lists.filter((x) => x.created_at <= at)
      return l.length ? l[l.length - 1].n : undefined
    },
    devicesOf: async (accounts) => {
      if (!(await h.readLists(accounts, 5000))) return null
      const out: string[] = []
      for (const a of accounts) {
        const c = h.chainFor(a)
        if (!c) return null
        if (c === SERVICE) { out.push(a); continue }
        if (c.fork || c.invalidAbove) return null
        out.push(...receivers(currentList(c)))
      }
      return [...new Set(out)]
    },
    ownDevices: async () => {
      try {
        const j = await json<{ list: unknown }>(await signedFetch(`${BELFRY.api}/me/devices`, 'GET'))
        const l = j.list ? parseList(j.list, belfryNostrKey()) : null
        if (l && l.account === me()) { addEvents([j.list as NostrEvent]); return receivers(l) }
        return null
      } catch { return null }
    },
    label: async (g) => (await json<{ proof: NostrEvent }>(await deviceGet(device.secret, `${BELFRY.api}/devices/proof?group=${encodeURIComponent(g)}`))).proof,
    groupKey: async (g) => json<KeyAnswer>(await signedFetch(`${BELFRY.api}/groups/${encodeURIComponent(g)}/key`, 'GET')),
    events: (g, kinds) => all(me()).filter((e) => kinds.includes(e.kind) && !!e.sig && hOf(e) === g) as NostrEvent[],
    refresh: async (g) => { const got = await queryPaged('groups', [{ kinds: [8571], '#h': [g] }], 5000).catch(() => null); if (got?.length) addEvents(got) },
    // signed now (a rotation names this event's id as the next one's prev), then the outbox sends it
    publish: async (t) => { const ev = await currentSigner().sign(t); await enqueueSigned('groups', ev); addEvents([ev]); return ev },
    answersSent: async (link) => { await json(await signedFetch(`${BELFRY.api}/events/${encodeURIComponent(link)}/application/sent`, 'POST', {})) },
    load: (k) => kvGet(k),
    save: (k, v) => kvSet(k, v),
    wait: (ms) => new Promise((r) => setTimeout(r, ms)),
  }
  engine = new ThreadEngine(io)
  void engine.load().then(() => { schedule(); void work() })
  return engine
}

// ---- the background: on start, when the groups change, every 15 minutes, back in the foreground ----

const mine = (pred: (id: string) => boolean) => allGroups().filter((g) => pred(g.id) && g.members.has(me())).map((g) => g.id)
let working = false
let lastShape = ''
async function work() {
  const e = engine
  if (!e || working || !me()) return
  working = true
  try {
    const hosts = mine(isHostsGroup), threads = mine(isThreadGroup)
    // a host's device: the group key (first key, rotation) and the threads wrapped for its current key
    for (const g of hosts) {
      await e.rotate(g).catch(() => [])
      // the threads whose hosts are this group's members (every thread of the event names it in `for`)
      const mineThreads = threads.filter((t) => forOf(t) === g)
      await e.settleThreads(g, mineThreads).catch(() => 0)
    }
    // a participant's device: held threads, then its own devices
    await e.retryHeld().catch(() => [])
    for (const t of threads) {
      const g = forOf(t)
      if (g && !hosts.includes(g)) await e.settleOwn(t, g).catch(() => 'later')
    }
  } finally { working = false }
}
/** the hosts group a thread's envelopes name */
function forOf(thread: string): string | undefined {
  for (const x of all(me())) if (x.kind === 8571 && hOf(x) === thread) { const f = x.tags.find((t) => t[0] === 'for')?.[1]; if (f) return f }
  return undefined
}
function schedule() {
  setInterval(() => void work(), 15 * 60e3)
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') void work() })
}
/** runtime.ts: the store changed: work again when the set of keyed groups or their 8571s changed. */
export function threadsMaybeChanged() {
  if (!engine) return
  const ids = allGroups().filter((g) => isKeyedGroup(g.id) && g.members.has(me())).map((g) => g.id).sort()
  if (!ids.length) return
  const shape = bytesToHex(sha256(new TextEncoder().encode(ids.join() + '|' + all(me()).filter((x) => x.kind === 8571 && isKeyedGroup(hOf(x))).length + '|' + ids.map((i) => groupOf(i)?.members.size ?? 0).join())))
  if (shape === lastShape) return
  lastShape = shape
  void work()
}

// ---- messages: runtime.ts calls these for pod-hosts- / pod-apply- ----------------------------------

/** The 8572 template for a send in a keyed group (the outbox signs it as the account). */
export async function wrapKeyed(tpl: { kind: number; content: string; tags: string[][]; created_at: number }) {
  if (!engine) throw new Error('timeout: this device isn’t set up for encrypted messages yet')
  await engine.load()
  return engine.encrypt(tpl)
}
/** A keyed group's 8572 opened: the rumor, 'wait' (no key or members yet), or 'no' (refused for good). */
export function openKeyed(e: NostrEvent): { rumor: NostrEvent; seal: NostrEvent } | 'wait' | 'no' {
  if (!engine) return 'wait'
  const o = engine.open(e)
  if (o === 'wait') return 'wait'
  if (typeof o === 'string') {
    // my own label behind my newest list: asked again next time; another's: refused
    if (o === 'proof_behind' && e.pubkey === me()) engine.dropLabel(hOf(e)!)
    return 'no'
  }
  return { rumor: { ...o.rumor, sig: '' } as NostrEvent, seal: o.seal }
}
