import { useSyncExternalStore } from 'react'
import type { NostrEvent } from 'nostr-tools'
import { db, type OutboxItem } from './db'

// In-memory mirror of IndexedDB, plus optimistic copies of queued outbox items.
// Every change bumps `version`; views derive what they need from `all()`.

export type Ev = NostrEvent & { pending?: OutboxItem }
export const tag = (e: { tags: string[][] }, k: string) => e.tags.find((t) => t[0] === k)?.[1]
export const nowS = () => Math.floor(Date.now() / 1000)

const events = new Map<string, Ev>()
const outbox = new Map<string, OutboxItem>()
let version = 0
let eventsVer = 0
let outboxVer = 0
const listeners = new Set<() => void>()

export const status = {
  online: navigator.onLine,
  relays: {} as Record<string, 'up' | 'down' | 'auth'>,
  // the relays only let in keys with an active pass: 'denied' means no pass (yet)
  access: 'unknown' as 'unknown' | 'ok' | 'denied',
  accessReason: '',
}

function bump() {
  version++
  listeners.forEach((l) => l())
}

/** Something outside the event log changed (decrypted messages): views read again. */
export function touch() { bump() }

export function subscribe(l: () => void) {
  listeners.add(l)
  return () => listeners.delete(l)
}

export function useVersion() {
  return useSyncExternalStore(subscribe, () => version)
}

export async function loadAll() {
  const d = await db()
  events.clear()
  outbox.clear()
  replaceableBest.clear()
  for (const e of await d.getAll('events')) {
    if (refuse(e)) continue
    const addr = addressOf(e)
    if (addr) {
      const prev = replaceableBest.get(addr)
      if (prev && !newer(e, prev)) continue
      if (prev && prev.id !== e.id) events.delete(prev.id)
      replaceableBest.set(addr, e)
    }
    events.set(e.id, e)
  }
  for (const o of await d.getAll('outbox')) { outbox.set(o.localId, o); lastSeq = Math.max(lastSeq, o.seq ?? 0) }
  eventsVer++
  outboxVer++
  bump()
}

const writeQueue: NostrEvent[] = []
const deleteQueue: string[] = []
let writeTimer: ReturnType<typeof setTimeout> | null = null
const replaceableBest = new Map<string, Ev>()

function flushWritesNow() {
  if (writeTimer) { clearTimeout(writeTimer); writeTimer = null }
  const batch = writeQueue.splice(0)
  const drops = deleteQueue.splice(0)
  if (!batch.length && !drops.length) return
  void db().then(async (d) => {
    const tx = d.transaction('events', 'readwrite')
    await Promise.all([...batch.map((e) => tx.store.put(e)), ...drops.map((id) => tx.store.delete(id)), tx.done])
  }).catch(() => {})
}
if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', flushWritesNow)
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushWritesNow() })
}

/** Already held (a relay's copy of it is skipped before its signature is checked: sync.ts). */
export const hasEvent = (id: string) => events.has(id)
/** An event held already (checked when it came in). */
export const heldEvent = (id: string): Ev | undefined => events.get(id)

/** enc/runtime.ts (§17.2): an event that must never count (a clear event in a private group after its first key). */
let refuse: (e: NostrEvent) => boolean = () => false
export const setRefuse = (f: (e: NostrEvent) => boolean) => { refuse = f; recheck() }
/** Events already held that the rule now refuses (a private group's first key just became known)
 *  go too: out of memory and out of the database. */
export function recheck() {
  const out = [...events.values()].filter((e) => refuse(e))
  if (!out.length) return
  for (const e of out) events.delete(e.id)
  replaceableBest.clear()
  for (const e of events.values()) {
    const addr = addressOf(e)
    if (addr) replaceableBest.set(addr, e)
  }
  eventsVer++
  bump()
  void db().then((d) => Promise.all(out.map((e) => d.delete('events', e.id)))).catch(() => {})
}

export function addEvents(list: NostrEvent[]) {
  let changed = false
  for (const e of list) {
    if (events.has(e.id) || refuse(e)) continue
    const addr = addressOf(e)
    if (addr) {
      const prev = replaceableBest.get(addr)
      if (prev && !newer(e, prev)) continue // superseded replaceable event: don't store or keep
      if (prev && prev.id !== e.id) {
        events.delete(prev.id)
        deleteQueue.push(prev.id)
      }
      replaceableBest.set(addr, e)
    }
    events.set(e.id, e)
    writeQueue.push(e)
    changed = true
  }
  if (!changed) return
  eventsVer++
  bump()
  // batch IndexedDB writes: relays can deliver hundreds of events at once
  writeTimer ??= setTimeout(flushWritesNow, 150)
}

// Outbox order never depends on the second (the lead, 2026-12-08): each item gets a per-device
// increasing sequence when it is made, kept with it (a retry keeps it).
let lastSeq = 0
export function nextOutboxSeq() { lastSeq = Math.max(Date.now(), lastSeq + 1); return lastSeq }

export async function putOutbox(o: OutboxItem) {
  outbox.set(o.localId, o)
  outboxVer++
  await (await db()).put('outbox', o)
  bump()
}

export async function dropOutbox(localId: string) {
  outbox.delete(localId)
  outboxVer++
  await (await db()).delete('outbox', localId)
  bump()
}

let outboxCache: { v: number; list: OutboxItem[] } = { v: -1, list: [] }
export const outboxItems = () => {
  if (outboxCache.v !== outboxVer) outboxCache = { v: outboxVer, list: [...outbox.values()].sort((a, b) => a.created_at - b.created_at || (a.seq ?? 0) - (b.seq ?? 0)) }
  return outboxCache.list
}
/** Tests only: rebuild the outbox in this insertion order (what a reload from IndexedDB does: its
 *  own key order), to check the order never depends on it. */
export function demoReorderOutbox(ids: string[]) { const m = new Map(outbox); outbox.clear(); for (const id of ids) { const o = m.get(id); if (o) outbox.set(id, o) } for (const [k, o] of m) if (!outbox.has(k)) outbox.set(k, o); outboxVer++; bump() }
/** The item as the store has it now (undefined: dropped, replaced or cancelled). */
export const outboxItem = (localId: string) => outbox.get(localId)

export function setStatus(patch: Partial<typeof status>) {
  Object.assign(status, patch)
  bump()
}

export function setRelay(url: string, s: 'up' | 'down' | 'auth') {
  status.relays = { ...status.relays, [url]: s }
  bump()
}

// A replaceable or addressable event is replaced on the relay by its author's newer one (kind +
// author, + d for 30000–39999), but this store keeps every copy it ever saw: a reader filtering by
// h first found a superseded copy (OSV's #hello inbox, 2026-11-22). So only the newest copy of
// each address is shown, as the relay keeps it (newest created_at, then the lowest id): kinds 0, 3,
// 10000–19999, the 30078 settings and the 38576 group receipts (receipts.ts takes each copy in as it
// comes). Not 30023 (a proposal's versions are its history) nor other
// 3xxxx whose readers already take the newest; not the sealed anchor (d = belfry:sealed, read by
// sealedcore.newestAnchor, which skips an anchor that doesn't parse). Queued events are added
// after: they are newer than what they replace and their readers take the newest.
const SEALED_ANCHOR_D = 'belfry:sealed'
function addressOf(e: NostrEvent): string | undefined {
  const k = e.kind
  if (k === 0 || k === 3 || (k >= 10000 && k < 20000)) return `${k}:${e.pubkey}`
  if (k !== 30078 && k !== 38576) return undefined
  const d = e.tags.find((t) => t[0] === 'd')?.[1] ?? ''
  return d === SEALED_ANCHOR_D ? undefined : `${k}:${e.pubkey}:${d}`
}
const newer = (a: NostrEvent, b: NostrEvent) => a.created_at > b.created_at || (a.created_at === b.created_at && a.id < b.id)
export function current<T extends NostrEvent>(list: T[]): T[] {
  const best = new Map<string, T>()
  for (const e of list) {
    const a = addressOf(e)
    if (!a) continue
    const b = best.get(a)
    if (!b || newer(e, b)) best.set(a, e)
  }
  return list.filter((e) => { const a = addressOf(e); return !a || best.get(a) === e })
}

// All events, with queued ones shown as if they were already published.
// Keyed by eventsVer + outboxVer + ME (not `version`, so touch() never busts perLog caches).
let baseCache: { evVer: number; list: Ev[] } = { evVer: -1, list: [] }
let cache: { evVer: number; obVer: number; me: string; list: Ev[] } = { evVer: -1, obVer: -1, me: '', list: [] }
export function all(me?: string): Ev[] {
  if (baseCache.evVer !== eventsVer) baseCache = { evVer: eventsVer, list: [...events.values()] }
  if (outbox.size === 0) return baseCache.list
  const who = me ?? ''
  if (cache.evVer === eventsVer && cache.obVer === outboxVer && cache.me === who) return cache.list
  const list: Ev[] = baseCache.list.slice()
  for (const o of outbox.values()) {
    if (o.signed) continue // a gift wrap on its way: its message shows from dm.ts, not as an event
    list.push({
      id: o.localId,
      pubkey: who,
      kind: o.kind,
      content: o.content,
      tags: o.tags,
      created_at: o.created_at,
      sig: '',
      pending: o,
    })
  }
  cache = { evVer: eventsVer, obVer: outboxVer, me: who, list }
  return list
}

export function latestCreatedAt(filter: (e: NostrEvent) => boolean) {
  let max = 0
  for (const e of events.values()) if (filter(e) && e.created_at > max) max = e.created_at
  return max
}
