import { registerSignedFetch } from './signedfetch'
import { b64json } from './b64'
import { encryptFile } from './dmfiles'
import type { Relay, Subscription } from 'nostr-tools/relay'
import { addTrace, backoffMs, onWake, sock, watchConnections, within, type Sock } from './conn'
import type { EventTemplate, Filter, NostrEvent, VerifiedEvent } from 'nostr-tools'
import { sha256 } from '@noble/hashes/sha256'
import { bytesToHex } from '@noble/hashes/utils'
import { ACCESS_KINDS, BELFRY, CLIENT_TAG, PLACE, getBackend } from '../config'
import { guestInfo, type Signer } from './auth'
import { myRole } from './myrole'
import { GUEST_MODE, askToJoin, reading, guestTopicPost } from './guestmode'
import { db, type Attachment, type OutboxItem, type Target } from './db'
import { demoReorderOutbox, heldEvent, addEvents, all, dropOutbox, hasEvent, latestCreatedAt, nextOutboxSeq, outboxItem, outboxItems, putOutbox, setRelay, setStatus, status } from './store'

// Offline first: every write lands in the outbox (IndexedDB) and shows in the UI
// at once. A flush loop signs, uploads attachments and publishes when it can.

export const KINDS_GROUPS = [0, 39000, 39001, 39002, 9, 1111, 1010, 7, 9007, 9002, 9008, 9000, 9001, 9005, 9021, 9022, 1068, 1018, 5, 1985, 30078, 2100, 2101, 2102, 2103, 31925, ...ACCESS_KINDS]
export const KINDS_MAIN = [0, 31922, 31923, 31925, 30023, 30402, 5]

const URLS: Record<Target, string> = { groups: BELFRY.groupsRelay, main: BELFRY.mainRelay }

let signer: Signer | null = null
let localOnly = true
/** the two relay sockets, owned by the connection manager (conn.ts) */
const socks: Partial<Record<Target, Sock>> = {}
const relayOf = (t: Target) => socks[t]?.relay
let lastCreatedAt = 0

export function me() {
  return signer?.pubkey ?? ''
}

export function currentSigner() {
  if (!signer) throw new Error('Not signed in.')
  return signer
}

// created_at must grow per client so quick sequences (claim → done) fold in order
export function now() {
  lastCreatedAt = Math.max(lastCreatedAt + 1, Math.floor(Date.now() / 1000))
  return lastCreatedAt
}

export function newId(bytes = 8) {
  return bytesToHex(crypto.getRandomValues(new Uint8Array(bytes)))
}

/** A rule every event to the groups relay passes first (model.ts: archived groups take nothing):
 *  it returns why not, or nothing. */
let writeGuard: ((t: { kind: number; tags: string[][] }) => string | undefined) | undefined
export function setWriteGuard(f: typeof writeGuard) { writeGuard = f }

export async function enqueue(
  target: Target,
  t: { kind: number; content?: string; tags: string[][]; created_at?: number },
  files: File[] = []
) {
  // guest mode: nothing is sent before joining; the Join sheet opens instead (but a plain message
  // in a topic reached through a card: guestmode.guestTopicPost, the lead's approved list)
  if (reading() && !guestTopicPost(target, t, files)) { askToJoin(); throw new Error(GUEST_MODE) }
  const refused = target === 'groups' ? writeGuard?.(t) : undefined
  if (refused) throw new Error(refused)
  return put(target, t, files)
}

/** Like enqueue, but sent as a call to the belfry (POST BELFRY.api + PATH with BODY), which
 *  publishes the change itself; T is how it shows meanwhile. */
export async function enqueueApi(target: Target, t: { kind: number; content?: string; tags: string[][] }, path: string, body: unknown, more: Omit<NonNullable<OutboxItem['http']>, 'path' | 'body'> = {}) {
  if (reading()) { askToJoin(); throw new Error(GUEST_MODE) }
  const refused = target === 'groups' ? writeGuard?.(t) : undefined
  if (refused) throw new Error(refused)
  // docs/retries.md: every outbox call is a write, sent with its own client_id (same on every try)
  const clientId = 'w' + newId().replace(/[^A-Za-z0-9-]/g, '').slice(0, 40).padEnd(12, '0')
  return put(target, t, [], { path, body, clientId, ...more })
}

/** Save and send, whoever asks (the app's own first events; everything else goes through enqueue). */
async function put(
  target: Target,
  t: { kind: number; content?: string; tags: string[][]; created_at?: number },
  files: File[] = [],
  http?: OutboxItem['http']
) {
  const d = await db()
  const attachments: Attachment[] = []
  for (const f of files) {
    const blobKey = newId()
    await d.put('blobs', f, blobKey)
    attachments.push({ blobKey, name: f.name, mime: f.type || 'application/octet-stream', size: f.size, ...(await dims(f)) })
  }
  const item: OutboxItem = {
    localId: 'local-' + newId(),
    target,
    kind: t.kind,
    content: t.content ?? '',
    tags: [...t.tags, CLIENT_TAG],
    created_at: Math.max(now() - demoShift, t.created_at ?? 0),
    attachments,
    status: 'queued',
    tries: 0,
    seq: nextOutboxSeq(),
    queuedAt: Date.now(),
    ...(http ? { http } : {}),
  }
  await putOutbox(item)
  void flush()
  return item.localId
}

async function dims(f: File): Promise<{ width?: number; height?: number }> {
  if (!f.type.startsWith('image/')) return {}
  try {
    const b = await createImageBitmap(f)
    const r = { width: b.width, height: b.height }
    b.close()
    return r
  } catch {
    return {}
  }
}

// ---- flushing the outbox ----------------------------------------------------

let flushing = false
let again = false // something was queued while a flush ran: run once more right after
// Everything you send is saved on this device first (the outbox, IndexedDB), then published
// when a relay answers, retried on every wake-up (online, back in the foreground, the 15 s
// watchdog) until the relay says yes or refuses for good.
// One queue per conversation, per group, and per relay for the rest, all sent side by side: order
// is kept within a queue, and a direct message never waits behind anything else. A queue whose
// item failed for now waits 1 s, 2 s, 4 s … up to 30 s before its next try. In the per-relay queue
// (profile, read state, calendar…), an item that failed for now 3 times stops holding back the
// items after it (it is still tried at each pass).
const sentListeners = new Set<(item: OutboxItem, ev: NostrEvent) => void>()
const failListeners = new Set<(item: OutboxItem) => void>()
/** Called when an outbox item is out (accepted by its relay), or refused for good. */
export function onOutbox(sent: (item: OutboxItem, ev: NostrEvent) => void, failed: (item: OutboxItem) => void) {
  sentListeners.add(sent)
  failListeners.add(failed)
}

/** enc/runtime.ts: a private group's event, as what to publish instead: its key's envelopes first
 *  (then beforeOut), then the 8572. Null: sent as it is. Throws "timeout: …" to be tried again. */
type GroupWrap = (tpl: EventTemplate) => Promise<{ before: EventTemplate[]; beforeOut?: () => void; event: EventTemplate } | null>
let groupWrap: GroupWrap | undefined
/** enc/runtime.ts: whether a group's files are encrypted before upload (a private group, §23). */
let encryptsFiles: ((h: string, kind: number) => boolean) | undefined
export function setEncryptsFiles(f: (h: string, kind: number) => boolean) { encryptsFiles = f }
export function setGroupWrap(f: GroupWrap) { groupWrap = f }
/** model.ts: whether a group write must be encrypted ('enc'), must wait ('hold': metadata unknown), or neither. */
let privateVerdict: ((h: string, t: { kind: number; tags: string[][] }) => 'enc' | 'hold' | undefined) | undefined
export function setPrivateVerdict(f: typeof privateVerdict) { privateVerdict = f }
/** Whether a private group's events can be encrypted here (enc/runtime started). */
export const groupWrapReady = () => !!groupWrap
let beforeFlushHook: (() => Promise<void>) | undefined
/** sealedrt.ts: sealed wraps are checked against fresh heads before they go out. */
export function setBeforeFlush(f: () => Promise<void>) { beforeFlushHook = f }
let holdBack: (item: OutboxItem) => boolean = () => false
/** sealedrt.ts: items that must not go now (sealed wraps from a device that left my head): kept. */
export function setHoldBack(f: (item: OutboxItem) => boolean) { holdBack = f }

/** A receipt (38576, 8576, or a copy tagged receipt, receipts.md §2/§3): its own queue (never holds
 *  back a message), in no unsent count, and silent when it fails: dropped after its tries. */
export const isReceiptItem = (o: Pick<OutboxItem, 'kind' | 'signed'>) =>
  o.kind === 38576 || o.kind === 8576 || !!o.signed?.tags.some((t) => t.length === 2 && t[0] === 'receipt' && t[1] === '1')
const RECEIPT_TRIES = 5
/** What the person has waiting to go (receipts aside). */
export const unsentItems = () => outboxItems().filter((o) => !isReceiptItem(o))
const queueOf = (o: OutboxItem) => {
  if (isReceiptItem(o)) return 'r:' + (o.conv ?? o.tags.find((t) => t[0] === 'h')?.[1] ?? o.target)
  if (o.http?.queue) return 'q:' + o.http.queue
  if (o.conv) return 'c:' + o.conv
  if (o.dm) return 'd:' + o.dm
  const h = o.tags.find((t) => t[0] === 'h')?.[1]
  return h && o.target === 'groups' ? 'g:' + h : 't:' + o.target
}
/** a queue's back-off after a failure for now: when it may try again, and its step */
const notBefore = new Map<string, number>()
const steps = new Map<string, number>()

/** Where a send stands right now (the UI's "Still sending… · <step>"). */
const sending = new Map<string, { step: string; since: number }>()
export const sendStep = (localId: string) => sending.get(localId)?.step

export async function flush() {
  if (!signer) return
  if (localOnly && demoHold) return // tests: a relay that takes its time
  if (flushing) { again = true; return }
  flushing = true
  again = false
  try {
    if (beforeFlushHook && !localOnly && navigator.onLine) await beforeFlushHook().catch(() => { /* heads unknown: what is queued goes as it is */ })
    const queues = new Map<string, OutboxItem[]>()
    for (const item of outboxItems()) {
      if (item.status === 'failed' || holdBack(item)) continue
      if (item.http?.setsState && Date.now() - (item.queuedAt ?? item.created_at * 1000) > STATE_KEEP_MS) {
        addTrace({ at: Date.now(), what: `call to the belfry ${item.http.path}`, steps: [], ms: 0, result: 'dropped: waited over 24 h (newer changes may exist)', tries: item.tries })
        await dropOutbox(item.localId)
        failListeners.forEach((f) => f({ ...item, status: 'failed', error: 'error: It waited more than a day without a connection, so it was not sent.' }))
        continue
      }
      const k = queueOf(item)
      if ((notBefore.get(k) ?? 0) > Date.now()) continue
      const q = queues.get(k)
      if (q) q.push(item)
      else queues.set(k, [item])
    }
    const kindOrder = (kind: number) => (kind === 8571 ? 0 : kind === 8572 ? 1 : kind === 8573 ? 2 : kind === 8575 ? 3 : 1)
    for (const q of queues.values()) {
      q.sort((a, b) => (a.created_at !== b.created_at ? a.created_at - b.created_at : kindOrder(a.kind) - kindOrder(b.kind)))
    }
    await Promise.all([...queues].map(([k, items]) => runQueue(k, items)))
  } finally {
    flushing = false
  }
  if (again) void flush()
  retrySoon()
}

/** UI-66: each try of a message has 30 seconds (the lead, 30 Nov: the boards' 15 s was a placeholder; an
 *  upload has its own, longer limits); past that without going out an item reads "Not sent" (Sending.tsx). */
export const TRY_MS = 30_000
/** A queued set-to-a-state call older than this is dropped, not sent (the lead, 2026-12-05). */
const STATE_KEEP_MS = 24 * 3600_000
/** UI-66: once an item reads "Not sent" the outbox keeps trying quietly, never faster than once a minute. */
const LATE_EVERY_MS = 60_000
const lateItem = (o: OutboxItem) => Date.now() - (o.triedAt ?? o.queuedAt ?? o.created_at * 1000) > TRY_MS

/** One queue, in order: true when something in it waits for a later try.
 *  The shared rule (the lead, 2026-12-08, all three apps): an item gone from the store at its turn
 *  is skipped, not attempted; an item changed since the pass began is sent as its current copy
 *  (its stored client_id with it); nothing is ever written back for an item that is no longer in
 *  the store (sendOne). */
async function runQueue(k: string, items: OutboxItem[]) {
  let waits = false
  let packWaits = false // a key pack (8573) waits: no answer (8575) goes before it (§7.7), the rest of the queue goes on
  for (const snap of items) {
    if (!localOnly && !navigator.onLine) return true
    const item = outboxItem(snap.localId)
    if (!item || item.status === 'failed') continue // replaced, cancelled or refused meanwhile
    if (packWaits && item.kind === 8575) { waits = true; continue }
    const r = await sendOne(item)
    if (r === 'gone') continue
    if (r === 'retry') {
      waits = true
      const tries = (outboxItems().find((o) => o.localId === item.localId)?.tries ?? item.tries + 1)
      if (item.kind === 8573) packWaits = true
      if (k.startsWith('t:') && tries >= 3) continue // stops holding back the rest of its queue (answers stay behind a pack)
      break
    }
  }
  if (waits) {
    const n = steps.get(k) ?? 0; steps.set(k, n + 1)
    const late = items.some((o) => outboxItems().some((x) => x.localId === o.localId && x.status === 'queued' && lateItem(x)))
    notBefore.set(k, Date.now() + (late ? Math.max(LATE_EVERY_MS, backoffMs(n)) : backoffMs(n)))
  }
  else { steps.delete(k); notBefore.delete(k) }
  return waits
}

/** One try of one item: sent, refused for good, or to retry later; each try is traced. */
async function sendOne(item: OutboxItem): Promise<'sent' | 'failed' | 'retry' | 'gone'> {
  const t0 = Date.now()
  const marks: [string, number][] = []
  const step = (name: string) => {
    const last = marks[marks.length - 1]
    // upload progress: one line in the trace, with the time it was last reported
    if (last && last[0].startsWith('uploading') && name.startsWith('uploading')) marks[marks.length - 1] = [name, Date.now() - t0]
    else marks.push([name, Date.now() - t0])
    sending.set(item.localId, { step: name, since: t0 })
  }
  const what = `${item.dm ? 'direct message' : 'kind ' + item.kind}${item.http ? ' (call to the belfry)' : ''} → ${item.target}`
  const trace = (result: string) => addTrace({ at: t0, what, steps: marks, ms: Date.now() - t0, result, tries: item.tries + 1 })
  try {
    // UI-66: a try that gets no answer in TRY_MS counts as failed (tried again later); an upload
    // still running has its own limits, and a call to the belfry has its own (belfryFetch, UI-76;
    // a repeat is answered the same way, so a cut call is simply sent again)
    const uploading = !!item.upload && !item.upload.done
    if (demoRelayFail && localOnly && !item.http && !item.dm) { const m = demoRelayFail; demoRelayFail = ''; step('publishing'); throw new Error(m) } // tests: the relay refuses the next event
    const ev = item.http || uploading ? await send(item, step) : await within(send(item, step), TRY_MS, `no answer within ${TRY_MS / 1000} seconds`)
    sending.delete(item.localId)
    trace('sent')
    if (!item.signed && !item.http) addEvents([ev])
    await dropOutbox(item.localId)
    sentListeners.forEach((f) => f(item, ev))
    return 'sent'
  } catch (e) {
    sending.delete(item.localId)
    const msg = e instanceof Error ? e.message : String(e)
    trace(msg.split(/[:(]/)[0].trim().slice(0, 40) || 'error')
    // a file the storage refuses (too big, a type it does not take, not allowed) will be refused
    // again: fail this one message instead of holding back every later one to that relay.
    // 401, 408 and 429 can pass on a later try.
    const refusedUpload = /^upload failed \((4\d\d)/.exec(msg)
    // the community relay (rnostr main, 2026-11-23): an authenticated key not on its whitelist gets
    // "restricted: pubkey not in whitelist" (was auth-required): a member just let in is added within
    // seconds, so that one is tried again, with the back-off, for 10 minutes before it counts
    const notListedYet = item.target === 'main' && /^restricted\b.*whitelist/i.test(msg) && Date.now() - (item.queuedAt ?? Date.now()) < 10 * 60e3
    const permanent = !notListedYet && (/^(blocked|invalid|restricted|pow|duplicate|error):/.test(msg) || /not allowed|denied|unauthori[sz]ed/i.test(msg))
      || (!!refusedUpload && !['401', '408', '429'].includes(refusedUpload[1]))
    if (msg.startsWith('restricted') && item.target === 'groups') noteRefusal(msg)
    // Xavier, 18 Dec (#comms on OSV): my own "make this group" (9007) reached the relay, its answer was lost, and
    // every later try of the SAME signed event was answered "invalid: that group already exists". The relay has
    // it: out, like a duplicate. Only when an earlier try of this item did publish (a first try so answered is
    // someone else's group of that address: refused as before).
    const mineAlready = item.kind === 9007 && (!!(item.signed ?? item.signedOnce) || localOnly) && /group already exists/i.test(msg)
      && (item.log ?? []).some((l) => l.steps.some(([n]) => n === 'publishing') && !/already exists/i.test(l.result))
    if (/^duplicate:/.test(msg) || mineAlready) { // the relay has it already: out
      await dropOutbox(item.localId)
      if (mineAlready && item.signedOnce && !item.signed) addEvents([item.signedOnce])
      sentListeners.forEach((f) => f(item, item.signed ?? item.signedOnce ?? ({} as NostrEvent)))
      return 'sent'
    }
    // replaced or cancelled during the try (and it didn't go): nothing written back, no fail
    // listeners, no refused line; the trace above says what happened to the call
    if (!outboxItem(item.localId)) return 'gone'
    const log = [...(outboxItems().find((o) => o.localId === item.localId)?.log ?? item.log ?? []), { at: t0, ms: Date.now() - t0, steps: marks.slice(0, 12), result: msg.slice(0, 300) }].slice(-6)
    const cur = outboxItems().find((o) => o.localId === item.localId)
    const next = { ...item, ...(cur?.triedAt ? { triedAt: cur.triedAt } : {}), tries: item.tries + 1, status: permanent ? 'failed' as const : 'queued' as const, error: msg, log }
    if (isReceiptItem(item) && (permanent || next.tries >= RECEIPT_TRIES)) { await dropOutbox(item.localId); return 'failed' } // silent (§3)
    await putOutbox(next)
    if (permanent) {
      failListeners.forEach((f) => f(next))
      // the other copies of the same message (its gift wraps) can't go without this one: they fail
      // with it (a refused upload, a refused wrap), and Retry puts them all back
      if (item.dm) for (const o of outboxItems().filter((o) => o.dm === item.dm && o.localId !== item.localId && o.status === 'queued')) {
        const f = { ...o, status: 'failed' as const, error: msg }
        await putOutbox(f)
        failListeners.forEach((l) => l(f))
      }
      return 'failed'
    }
    return 'retry'
  }
}

// The next try of the queues that wait: when the first of them may go.
let retryTimer: ReturnType<typeof setTimeout> | undefined
function retrySoon() {
  clearTimeout(retryTimer)
  retryTimer = undefined
  if (!notBefore.size) return
  const at = Math.min(...notBefore.values())
  retryTimer = setTimeout(() => { retryTimer = undefined; void flush() }, Math.max(50, at - Date.now()))
}

/** Every queue may try again now (back in the foreground, online, Retry). */
export function retryNow() {
  notBefore.clear()
  steps.clear()
  void flush()
}

/** Save an event that is signed already (gift wraps) and publish it when the relay answers. */
// browser tests only (?backend=demo, nothing leaves the device): publish raw events, e.g. a to-do heartbeat
if (typeof window !== 'undefined' && getBackend() === 'demo') (window as unknown as { __demoEnqueue: typeof enqueue; __demoAt: (secs: number) => void }).__demoEnqueue = (...a) => enqueue(...a)
// and pretend the clock is earlier for the next events (to test what a long stretch looks like)
if (typeof window !== 'undefined' && getBackend() === 'demo') (window as unknown as { __demoAt: (secs: number) => void }).__demoAt = (secs) => { demoShift = secs }
let demoShift = 0
// and hold the outbox (a slow relay: what is queued stays queued until released)
let demoHold = false
if (typeof window !== 'undefined' && getBackend() === 'demo') (window as unknown as { __demoHold: (on: boolean) => void }).__demoHold = (on) => { demoHold = on; if (!on) void flush() }

export async function enqueueSigned(target: Target, ev: NostrEvent, dm?: string, conv?: string, upload?: Blob) {
  if (reading()) { askToJoin(); throw new Error(GUEST_MODE) }
  let up: OutboxItem['upload']
  if (upload) { const blobKey = newId(); await (await db()).put('blobs', upload, blobKey); up = { blobKey, size: upload.size } }
  const item: OutboxItem = {
    localId: 'local-' + newId(), target, kind: ev.kind, content: ev.content, tags: ev.tags, created_at: ev.created_at,
    attachments: [], status: 'queued', tries: 0, seq: nextOutboxSeq(), signed: ev, dm, conv, queuedAt: Date.now(), ...(up ? { upload: up } : {}),
  }
  await putOutbox(item)
  void flush()
  return item.localId
}

// MSG-82: tries count the person's own Try again too ("2 by itself, 1 by you"): Try agains by key
// (an outbox item's localId, a direct message's rumor id), kept on this device
const MANUAL = 'belfry-manual-tries'
function manualMap(): Record<string, number> { try { return JSON.parse(localStorage.getItem(MANUAL) || '{}') } catch { return {} } }
export function manualTries(key: string): number { return manualMap()[key] ?? 0 }
export function countManualTry(key: string) {
  try {
    const m = manualMap(); m[key] = (m[key] ?? 0) + 1
    const keys = Object.keys(m); for (const k of keys.slice(0, Math.max(0, keys.length - 200))) delete m[k]
    localStorage.setItem(MANUAL, JSON.stringify(m))
  } catch { /* private mode: the split is lost, the total stays */ }
}

export async function retry(localId: string) {
  countManualTry(localId)
  const item = outboxItems().find((o) => o.localId === localId)
  if (item) await putOutbox({ ...item, status: 'queued', error: undefined, triedAt: Date.now() }) // UI-66: a new try window
  retryNow()
}

/** Why the belfry refused a call, in a sentence (its `error` codes, Belfry checkin.py). */
let apiErrors: Record<string, string> = {}
export function setApiErrors(m: Record<string, string>) { apiErrors = m }
// demo only (tests): the next API calls from the outbox fail with this code ('' = they pass)
let demoApiFail = ''
/** demo only (tests): the next event sent to a relay is refused with this OK message ("invalid: …") */
let demoRelayFail = ''
if (typeof window !== 'undefined' && getBackend() === 'demo') (window as unknown as { __demoRelayFail: (msg: string) => void }).__demoRelayFail = (msg) => { demoRelayFail = msg }
if (typeof window !== 'undefined' && getBackend() === 'demo') (window as unknown as { __demoApiFail: (code: string) => void }).__demoApiFail = (code) => { demoApiFail = code }

/** What the belfry answered an outbox call (its JSON), for whoever listens for it going out. */
const apiAnswers = new Map<string, unknown>()
export const apiAnswer = (localId: string) => { const a = apiAnswers.get(localId); apiAnswers.delete(localId); return a as Record<string, unknown> | undefined }
/** An outbox call to the belfry. Refused for good (4xx but 401, 408, 429): "error: <sentence>";
 *  anything else (offline, 5xx, a signer that was away) is tried again. */
/** demo tests: extra fields in the belfry's answer (a bunker_url that must never be kept or shown) */
let demoAnswerExtra: Record<string, unknown> = {}
if (typeof window !== 'undefined') (window as unknown as { __demoAnswerExtra: (x: Record<string, unknown>) => void }).__demoAnswerExtra = (x) => { if (localOnly) demoAnswerExtra = x }
// demo only (tests): hold each outbox call in flight until the test releases it with a code
// ('' = it passes), to replace or cancel an item while its call is on its way
let demoGate = false
// demo only (tests, vectors/outbox.json): called where a relay event would go out, with the item as
// sent; it may change the store meanwhile and throw the relay's answer
let demoSendHook: ((item: OutboxItem) => Promise<void>) | undefined
const demoGated: ((code: string) => void)[] = []
const demoCalls: unknown[] = []
if (typeof window !== 'undefined' && getBackend() === 'demo') Object.assign(window, {
  __demoApiGate: (on: boolean) => { demoGate = on },
  __demoApiRelease: (code = '') => { const r = demoGated.shift(); r?.(code); return !!r },
  __demoApiWaiting: () => demoGated.length,
  __demoApiCalls: () => demoCalls.slice(),
  __demoEnqueueApi: (path: string, body: unknown, more: Omit<NonNullable<OutboxItem['http']>, 'path' | 'body'>) => enqueueApi('main', { kind: -1, tags: [] }, path, body, more),
  __outboxDrop: (localId: string) => dropOutbox(localId),
  __outboxReorder: (ids: string[]) => demoReorderOutbox(ids),
  __demoSendHook: (f: typeof demoSendHook) => { demoSendHook = f },
  __outboxPut: (o: OutboxItem) => putOutbox(o),
  __outboxRetry: (localId: string) => retry(localId),
  __outboxFull: (localId: string) => outboxItem(localId),
  __outboxIds: () => outboxItems().map((o) => o.localId),
  __outboxList: () => outboxItems().map((o) => ({ content: o.content, key: o.http?.key, body: o.http?.body, localId: o.localId, error: o.error, status: o.status, tries: o.tries, seq: o.seq, clientId: o.http?.clientId })),
})
async function sendApi(item: OutboxItem): Promise<NostrEvent> {
  const http = item.http!
  if (localOnly && demoGate) {
    const code = await new Promise<string>((r) => demoGated.push(r))
    if (code === 'timeout') throw new Error('timeout: the belfry answered 503')
    if (code && http.said?.[code]) throw new Error('error: ' + http.said[code])
    if (code) throw new Error('error: ' + code)
  }
  if (localOnly) {
    if (demoApiFail === 'timeout') throw new Error('timeout: the belfry answered 503')
    if (demoApiFail && http.done?.includes(demoApiFail)) return {} as NostrEvent
    if (demoApiFail && http.retry?.includes(demoApiFail)) throw new Error('timeout: the belfry said ' + demoApiFail)
    if (demoApiFail && http.said?.[demoApiFail]) throw new Error('error: ' + http.said[demoApiFail])
    if (demoApiFail) throw new Error('error: ' + (apiErrors[demoApiFail] ?? apiErrors.failed ?? 'That did not work.'))
    demoCalls.push(http.body)
    if (item.kind < 0) { // a call with no event (requests.ts, localcalls.ts): the belfry's answer
      const u = (http.body as { username?: string } | undefined)?.username
      if (http.path === '/username' && u) { apiAnswers.set(item.localId, { nip05: `${u}@${BELFRY.domain}`, ...demoAnswerExtra }); (window as unknown as { __demoAnswered: number }).__demoAnswered = Object.keys(demoAnswerExtra).length }
      return {} as NostrEvent
    }
    // what the belfry would publish: the event, as the groups key would sign it
    const ev = await signer!.sign({ kind: item.kind, content: item.content, tags: item.tags, created_at: item.created_at })
    addEvents([ev])
    synthesizeRelayEvents(ev)
    return {} as NostrEvent
  }
  let r: Response
  const body = http.clientId && http.body && typeof http.body === 'object' && !Array.isArray(http.body) ? { ...(http.body as object), client_id: http.clientId } : http.body
  try { r = await signedFetch(`${BELFRY.api}${http.path}`, http.method ?? 'POST', body) } catch (e) {
    throw new Error('timeout: no connection to the belfry (' + (e instanceof Error ? e.message : String(e)) + ')')
  }
  const d = (await r.json().catch(() => ({}))) as { error?: string }
  if (r.ok) { apiAnswers.set(item.localId, d); return {} as NostrEvent }
  if (d.error && http.done?.includes(d.error)) return {} as NostrEvent // decided already: done
  if (r.status === 409 && d.error === 'in_progress') throw new Error('timeout: the belfry is still on it') // its first try still runs
  if (d.error && http.retry?.includes(d.error)) throw new Error(`timeout: the belfry said ${d.error}`)
  if (d.error && http.said?.[d.error]) throw new Error('error: ' + http.said[d.error])
  if (r.status >= 400 && r.status < 500 && ![401, 408, 429].includes(r.status)) {
    const code = r.status === 404 && !d.error ? 'missing' : String(d.error ?? 'failed')
    throw new Error('error: ' + (apiErrors[code] ?? (code === 'missing' ? 'This belfry can’t do this yet.' : apiErrors.failed ?? 'That did not work.')))
  }
  throw new Error(`timeout: the belfry answered ${r.status}`)
}

async function send(item: OutboxItem, step: (name: string) => void): Promise<NostrEvent> {
  if (item.http) { step('calling the belfry'); return sendApi(item) }
  if (item.signed) {
    if (localOnly) { await demoSendHook?.(item); return item.signed }
    if (item.upload && !item.upload.done) await uploadFirst(item, step)
    await publish(item.target, item.signed, step)
    return item.signed
  }
  const d = await db()
  let content = item.content
  const tags = [...item.tags]
  const h = item.target === 'groups' ? item.tags.find((t) => t[0] === 'h')?.[1] : undefined
  // a private group (the review's P1.2, re-read P1-2): decided before anything is uploaded or sent:
  // never clear because encryption isn't running yet (the outbox flushes before enc/runtime registers),
  // nor while the group or the format is unknown
  const verdict = !localOnly && item.target === 'groups' && privateVerdict ? privateVerdict(h ?? '', { kind: item.kind, tags: item.tags }) : undefined
  if (verdict === 'hold') throw new Error('timeout: waiting for this group to be known')
  if (verdict === 'enc' && (!groupWrap || (item.attachments.length && !encryptsFiles))) throw new Error('timeout: encryption isn’t ready on this device yet')
  const sealFiles = !localOnly && !!h && !!encryptsFiles?.(h, item.kind)
  if (verdict === 'enc' && item.attachments.length && !sealFiles) throw new Error('timeout: encryption isn’t ready on this device yet')
  // Plain event already signed on an earlier try: reuse it (same id, no duplicate signing) once
  // privateVerdict above still permits clear sending.
  if (verdict !== 'enc' && item.signedOnce) {
    if (localOnly) { await demoSendHook?.(item); return item.signedOnce }
    await publish(item.target, item.signedOnce, step)
    return item.signedOnce
  }
  for (const a of item.attachments) {
    const blob = await d.get('blobs', a.blobKey)
    if (!blob) continue
    const mb = (n: number) => (n / 1e6).toFixed(1)
    // §23: in a private group the file is encrypted first (AES-GCM, as kind 15); the imeta inside the
    // rumor carries what opens it (the event itself is encrypted by the group wrap below)
    const sealed = sealFiles ? await encryptFile(new Uint8Array(await blob.arrayBuffer())) : null
    const body = sealed ? new Blob([sealed.cipher as BlobPart], { type: 'application/octet-stream' }) : blob
    step(`uploading 0.0 of ${mb(body.size)} MB`)
    // (an encrypted file: its name stays inside the message, never in the upload's authorization)
    const url = localOnly ? 'idb:' + a.blobKey : await upload(body, sealed ? { ...a, mime: 'application/octet-stream', name: 'file' } : a, (done) => step(`uploading ${mb(done)} of ${mb(body.size)} MB`))
    const x = localOnly ? '' : url.split('/').pop()!.split('.')[0]
    tags.push(['imeta', `url ${url}`, `m ${a.mime}`, `size ${a.size}`, ...(x ? [`x ${x}`] : []),
      ...(sealed ? [`ox ${sealed.ox}`, 'encryption-algorithm aes-gcm', `decryption-key ${sealed.key}`, `decryption-nonce ${sealed.nonce}`] : []),
      ...(a.width ? [`dim ${a.width}x${a.height}`] : []), `alt ${a.name}`])
    content = content ? content + '\n' + url : url
  }
  const tpl: EventTemplate = { kind: item.kind, content, tags, created_at: item.created_at }
  // a private receipt (8576) on the groups relay goes only inside the group's 8572, never clear
  const privReceipt = item.kind === 8576 && item.target === 'groups'
  if (privReceipt && !localOnly && (verdict !== 'enc' || !groupWrap)) throw new Error('error: a private receipt is never sent clear')
  // a private group (docs/encrypted.md §6): encrypted now, after its uploads (enc/runtime.ts)
  if (!localOnly && groupWrap && item.target === 'groups') {
    step('encrypting')
    const w = await groupWrap(tpl)
    if (!w && privReceipt) throw new Error('error: a private receipt is never sent clear')
    if (w) {
      for (const b of w.before) { step('signing'); await publish(item.target, await signer!.sign(b), step) }
      w.beforeOut?.()
      step('signing')
      const ev = await signer!.sign(w.event)
      await publish(item.target, ev, step)
      return ev
    }
  }
  step('signing')
  const ev = await signer!.sign(tpl)
  if (localOnly) {
    await demoSendHook?.(item)
    synthesizeRelayEvents(ev)
    return ev
  }
  // Persist signedOnce immediately before publish so a timeout/reload never re-signs the same item
  const cur = outboxItem(item.localId)
  if (!cur) throw new Error('gone: discarded before it was published') // never published, never written back
  if (!cur.signed && !cur.signedOnce) {
    item.signedOnce = ev
    await putOutbox({ ...cur, signedOnce: ev })
  }
  await publish(item.target, ev, step)
  // the blob stays cached: the uploaded URL is served from it until the next reload
  return ev
}

/** A kind 15's encrypted file, uploaded before its wrap is published (dm-files.json): once the
 *  storage took it, the item says so and the copy on this device goes. */
async function uploadFirst(item: OutboxItem, step: (name: string) => void) {
  const up = item.upload!
  const d = await db()
  const blob = await d.get('blobs', up.blobKey)
  if (!blob) throw new Error('error: the file is no longer on this device')
  const mb = (n: number) => (n / 1e6).toFixed(1)
  step(`uploading 0.0 of ${mb(blob.size)} MB`)
  await upload(blob, { blobKey: up.blobKey, name: 'file', mime: 'application/octet-stream', size: blob.size }, (done) => step(`uploading ${mb(done)} of ${mb(blob.size)} MB`))
  const now = outboxItem(item.localId)
  if (!now) { // discarded during the upload: no half state (the wrap is never published, nothing written back)
    await d.delete('blobs', up.blobKey).catch(() => {})
    throw new Error('gone: discarded during the upload')
  }
  await putOutbox({ ...now, upload: { ...up, done: true } })
  item.upload = { ...up, done: true }
  await d.delete('blobs', up.blobKey).catch(() => {})
}

// ---- Blossom (BUD-02) ---------------------------------------------------------

/** A new profile picture: resized on the device, uploaded to Blossom (or kept as a small data
 *  URL in demo mode), then the kind-0 profile is republished with it, the rest kept. */
export async function setAvatar(file: File) {
  if (!signer) throw new Error('Not signed in.')
  const small = await resize(file, localOnly ? 160 : 512)
  const url = localOnly
    ? await new Promise<string>((res) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.readAsDataURL(small) })
    : await upload(small, { blobKey: '', name: 'avatar.jpg', mime: 'image/jpeg', size: small.size })
  const { content, after } = myProfile()
  await enqueue('main', { kind: 0, content: JSON.stringify({ ...content, picture: url }), tags: [], created_at: after })
}

/** My newest profile (kind 0), queued ones included, and the second a new one must come after:
 *  never the same second as the last, or two quick changes (a picture, then the name) tie and
 *  one of them is lost (relays keep the lowest id of a tie). */
export function myProfile(): { content: Record<string, unknown>; after: number } {
  const pk = signer?.pubkey ?? ''
  const mine = all(pk).filter((e) => e.kind === 0 && e.pubkey === pk).sort((a, b) => b.created_at - a.created_at)[0]
  let content: Record<string, unknown> = {}
  try { content = mine ? JSON.parse(mine.content) : {} } catch { content = {} }
  return { content, after: mine ? mine.created_at + 1 : 0 }
}

/** A picture (an event's cover) on Blossom, resized on the device; a data URL in demo mode. */
export async function uploadBlob(file: File, max = 1600): Promise<string> {
  if (!signer) throw new Error('Not signed in.')
  const small = file.type.startsWith('image/') ? await resize(file, localOnly ? 640 : max) : file
  if (localOnly) return new Promise<string>((res) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.readAsDataURL(small) })
  return upload(small, { blobKey: '', name: file.name || 'cover.jpg', mime: small.type || 'image/jpeg', size: small.size })
}

/** An encrypted file's bytes (CH-101: a to-do's picture or file, already AES-GCM sealed) to Blossom: its url. */
export async function uploadCipher(blob: Blob): Promise<string> {
  if (!signer) throw new Error('Not signed in.')
  return upload(blob, { blobKey: '', name: 'file', mime: 'application/octet-stream', size: blob.size })
}

/** A picture as it is (a link preview's, made small already) to Blossom: its address and x (sha256). The
 *  demo (no relay) keeps it in the page. */
export async function uploadImage(blob: Blob): Promise<{ url: string; x: string }> {
  if (!signer) throw new Error('Not signed in.')
  const x = bytesToHex(sha256(new Uint8Array(await blob.arrayBuffer())))
  if (localOnly) return { url: await new Promise<string>((res) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.readAsDataURL(blob) }), x }
  return { url: await upload(blob, { blobKey: '', name: 'preview.jpg', mime: blob.type || 'image/jpeg', size: blob.size }), x }
}

async function resize(file: File, max: number): Promise<Blob> {
  const img = await createImageBitmap(file)
  const scale = Math.min(1, max / Math.max(img.width, img.height))
  const side = (n: number) => Math.max(1, Math.round(n * scale))
  const canvas = document.createElement('canvas')
  canvas.width = side(img.width)
  canvas.height = side(img.height)
  canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height)
  return new Promise((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('Could not read the image.'))), 'image/jpeg', 0.85))
}

import { belfryFetch } from './net'
export { belfryFetch } from './net'

/** fetch() with a NIP-98 Authorization signed by the member's key (through the session). */
export async function signedFetch(url: string, method = 'GET', body?: unknown): Promise<Response> {
  if (!signer) throw new Error('Not signed in.')
  // guest mode: only joining itself (and ending the session, using a link) is asked of the belfry,
  // and /whois, a read sent as POST (myrole.ts asks it at start: it opened the Join sheet over every
  // guest link 1.5 s in, Xavier on votc, 15 Dec)
  if (method !== 'GET' && reading() && !/\/(guest\/save(\/verify)?|me\/sessions\/revoke|channel-invites\/[^/]+\/join|whois)$/.test(url)) { askToJoin(); throw new Error(GUEST_MODE) }
  const text = body === undefined ? '' : JSON.stringify(body)
  const tags = [['u', url], ['method', method]]
  if (text) tags.push(['payload', bytesToHex(sha256(new TextEncoder().encode(text)))])
  const auth = await signer.sign({ kind: 27235, content: '', tags, created_at: Math.floor(Date.now() / 1000) })
  return belfryFetch(url, {
    method,
    headers: { Authorization: 'Nostr ' + b64json(auth), ...(text ? { 'Content-Type': 'application/json' } : {}) },
    body: text || undefined,
  })
}
registerSignedFetch(signedFetch)

/** Someone signed in uses a guest link: their account gets the channel (no second account). */
export async function joinWithAccount(token: string): Promise<{ channel: string; already: boolean }> {
  const res = await signedFetch(`${BELFRY.api}/channel-invites/${token}/join`, 'POST', {})
  const body = (await res.json().catch(() => ({}))) as { channel?: string; already?: boolean; message?: string; error?: string }
  if (!res.ok || !body.channel) throw new Error(body.error === 'name_needed' ? 'This account can\u2019t use invites.' : 'The invite could not be used just now.')
  return { channel: body.channel, already: !!body.already }
}

const UPLOAD_STALL_MS = 45_000
async function upload(blob: Blob, a: Attachment, progress?: (sent: number) => void): Promise<string> {
  const buf = new Uint8Array(await blob.arrayBuffer())
  const x = bytesToHex(sha256(buf))
  const auth = await signer!.sign({
    kind: 24242,
    content: 'Upload ' + a.name,
    created_at: Math.floor(Date.now() / 1000),
    tags: [['t', 'upload'], ['x', x], ['expiration', String(Math.floor(Date.now() / 1000) + 600)]],
  })
  // XMLHttpRequest, not fetch: it says how much is sent ("uploading 2.2 of 4.8 MB")
  return new Promise<string>((resolve, reject) => {
    const q = new XMLHttpRequest()
    q.open('PUT', BELFRY.blossom + '/upload')
    q.setRequestHeader('Authorization', 'Nostr ' + b64json(auth))
    q.setRequestHeader('Content-Type', a.mime)
    // UI-76: an upload that makes no progress for UPLOAD_STALL_MS counts as no answer (tried again);
    // a slow one that keeps moving is never cut
    let stall: ReturnType<typeof setTimeout> | undefined
    const watch = () => { clearTimeout(stall); stall = setTimeout(() => q.abort(), UPLOAD_STALL_MS) }
    q.onloadend = () => clearTimeout(stall)
    q.onabort = () => reject(new Error('timeout: the upload stopped moving'))
    watch()
    q.upload.onprogress = (e) => { watch(); progress?.(e.loaded) }
    q.upload.onload = () => watch() // all sent: its answer gets the same time
    q.onload = () => {
      if (q.status < 200 || q.status >= 300) { reject(new Error(`upload failed (${q.status} ${q.getResponseHeader('x-reason') ?? ''})`)); return }
      try { resolve((JSON.parse(q.responseText) as { url: string }).url) } catch { reject(new Error('timeout: the upload answer could not be read')) }
    }
    q.onerror = () => reject(new Error('timeout: no connection for the upload'))
    q.ontimeout = () => reject(new Error('timeout: the upload took too long'))
    q.send(blob)
  })
}

// ---- relays ---------------------------------------------------------------------

const connGen: Partial<Record<Target, number>> = {}
/** Which socket to TARGET this is (a new one each reconnect): sealedrt's knowledge is per socket. */
export const connectionOf = (target: Target) => (relayAuthed(target) ? connGen[target] ?? 0 : -1)

/** The manager's socket for TARGET (typing.ts sends and listens on it, outside the outbox). */
export const sockFor = (target: Target) => sockOf(target)

/** The connections (one Relay object each) that answered a NIP-42 challenge. */
const signedIn = new WeakSet<Relay>()
function sockOf(target: Target): Sock {
  const have = socks[target]
  if (have) return have
  const url = URLS[target]
  const so = sock(url)
  socks[target] = so
  so.listen({
    open: () => {
      // a new socket: not signed in until it says so. NIP-42 is per connection: a socket shared with
      // the other target (the same URL: the local test relay) whose current connection already signed
      // in carries that sign-in (a hook added after the challenge never hears one). Kept per Relay
      // object, so a reconnect (a new Relay) never inherits the old connection's sign-in.
      authed[target] = !!so.relay && signedIn.has(so.relay)
      if (authed[target]) replay[target] = !replayed[target]
      connGen[target] = (connGen[target] ?? 0) + 1 // answers given on an earlier socket say nothing about this one
      setRelay(url, 'up')
      resubscribe(target) // catches up from the mark
      void flush()
      // Diagnostics: still not signed in 10 s after connecting means every REQ there is refused and only stored
      // data shows (Xavier's stale event on OSV, 25 Nov): say so in the console
      const gen = connGen[target]
      setTimeout(() => { if (connGen[target] === gen && !authed[target] && signer && !localOnly) noteAuth(target, url, 'not yet', 'no sign-in 10 s after connecting: what this relay holds is refused; stored data only') }, 10_000)
    },
    down: () => { authed[target] = false; setRelay(url, 'down') },
    auth: (r) => {
      setRelay(url, 'auth')
      r.auth((t) => signer!.sign(t) as Promise<VerifiedEvent>)
        .then(() => {
          signedIn.add(r)
          setRelay(url, 'up'); authed[target] = true; replay[target] = !replayed[target]; resubscribe(target); noteAuth(target, url, 'signed in')
          // the other target on this same connection (same URL) is signed in too, even if it joined after the challenge
          const other: Target = target === 'groups' ? 'main' : 'groups'
          if (socks[other] === so && so.relay === r && !authed[other]) { authed[other] = true; replay[other] = !replayed[other]; resubscribe(other); noteAuth(other, url, 'signed in') }
        })
        .catch((e) => {
          setRelay(url, 'down')
          noteRefusal(String(e?.message ?? e))
          noteAuth(target, url, 'failed', String(e?.message ?? e))
          // Never leave an unauthenticated socket sitting connected forever: drop it so it reconnects with backoff
          if (so.relay === r) so.drop('sign-in failed')
        })
    },
  })
  return so
}

/** Each relay's sign-in, for Diagnostics (window.__belfryRelays): never a key, an event or a token. */
export const relayAuth: Partial<Record<Target, { url: string; state: 'signed in' | 'failed' | 'not yet'; at: string; why?: string }>> = {}
function noteAuth(target: Target, url: string, state: 'signed in' | 'failed' | 'not yet', why = '') {
  relayAuth[target] = { url, state, at: new Date().toISOString(), ...(why ? { why: why.slice(0, 200) } : {}) }
  if (state !== 'signed in') console.warn(`[belfry] ${url}: ${state === 'failed' ? 'sign-in failed' : 'not signed in'}${why ? `: ${why.slice(0, 200)}` : ''}`)
}
if (typeof window !== 'undefined') (window as unknown as { __belfryRelays: typeof relayAuth }).__belfryRelays = relayAuth

/** The open socket for TARGET (opened if needed). */
const relay = (target: Target): Promise<Relay> => sockOf(target).get()

async function publish(target: Target, ev: NostrEvent, step: (name: string) => void = () => {}) {
  const so = sockOf(target)
  step(so.connected ? 'checking the connection' : 'connecting')
  // before a send: a socket quiet for over 10 s is checked first (conn.ts)
  const r = await within(so.fresh(), 15000, 'no connection to the relay')
  try {
    step('publishing')
    try {
      await within(r.publish(ev), 15000, 'the relay did not answer')
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      if (!msg.startsWith('auth-required')) throw e
      step('signing in')
      await within(r.auth((t) => signer!.sign(t) as Promise<VerifiedEvent>), 15000, 'sign-in to the relay')
      signedIn.add(r)
      // signed in only now: the live subscription had the public part only
      authed[target] = true; replay[target] = !replayed[target]; resubscribe(target)
      step('publishing')
      await within(r.publish(ev), 15000, 'the relay did not answer')
    }
  } catch (e) {
    // a timeout on a socket that says it is open: it is dead (a proxy restart, a phone that slept).
    // Drop it; the manager reconnects at once and the outbox tries again on the new one.
    if (/timed out|timeout/i.test(e instanceof Error ? e.message : String(e)) && so.relay === r) so.drop('publish: no answer')
    throw e
  }
}

/** Publish at once, outside the outbox (gift wraps: they must not wait behind refused events). */
export async function publishNow(target: Target, ev: NostrEvent) {
  if (localOnly) throw new Error('Not in demo mode.')
  await publish(target, ev)
}

/** One-off query up to EOSE. */
export async function queryOnce(target: Target, filter: Filter, timeoutMs = 8000): Promise<NostrEvent[]> {
  const r = await relay(target)
  return new Promise((resolve) => {
    const out: NostrEvent[] = []
    const done = () => { clearTimeout(timer); sub.close(); resolve(out) }
    const timer = setTimeout(done, timeoutMs)
    const sub = r.subscribe([filter], { onevent: (e) => out.push(e), oneose: done, onclose: () => resolve(out) })
  })
}

/** A one-shot read that counts only once the relay signed this socket in: a REQ sent before AUTH is
 *  CLOSED "auth-required" on the belfries' relays, never an empty answer (queryOnce took it for one).
 *  Tries again a few times; still nothing known: []. */
export async function queryAuthed(target: Target, filter: Filter, timeoutMs = 8000, tries = 3): Promise<NostrEvent[]> {
  if (localOnly || !signer) return [] // (the demo: no relay)
  for (let i = 0; i < tries; i++) {
    const got = await queryComplete(target, [filter], timeoutMs, false, true)
    if (got) return got
    await new Promise((r) => setTimeout(r, 2500 * (i + 1)))
  }
  return []
}

/** What the relay has for FILTERS, once it said that was all (EOSE). `null` when it never said
 *  so (no connection, a timeout, the subscription closed): then nothing is known, and an empty
 *  list would be a guess. */
export async function queryComplete(target: Target, filters: Filter[], timeoutMs = 8000, knownFromStore = false, afterAuth = false): Promise<NostrEvent[] | null> {
  if (localOnly || !signer) return null
  let r: Relay
  try { r = await within(relay(target), timeoutMs, 'no connection to the relay') } catch { return null }
  // AFTER_AUTH (§5.1): the REQ goes out only on a socket already signed in, and the answer must come
  // back on that same socket; else nothing is known. A CLOSED is never a complete answer (null).
  const conn = connectionOf(target)
  if (afterAuth && conn < 0) return null
  const done = (v: NostrEvent[]) => (afterAuth && connectionOf(target) !== conn ? null : v)
  return new Promise<NostrEvent[] | null>((resolve) => {
    const out: NostrEvent[] = []
    let over = false
    const end = (v: NostrEvent[] | null) => {
      if (over) return
      over = true
      clearTimeout(timer)
      setTimeout(() => { try { sub.close() } catch { /* closed */ } }, 0)
      resolve(v)
    }
    const timer = setTimeout(() => end(null), timeoutMs)
    // KNOWN_FROM_STORE: an event the store holds already is taken from it (its signature was checked
    // when it came in), not checked again
    const sub = r.subscribe(filters, {
      onevent: (e) => out.push(e), oneose: () => end(done(out)), onclose: () => end(null),
      ...(knownFromStore ? { alreadyHaveEvent: (id: string) => { const e = heldEvent(id); if (e) out.push(e); return !!e } } : {}),
    })
  })
}

/** The relay gives at most PAGE events per filter in one REQ (rnostr max_limit): every page of
 *  FILTERS, newest first, stepping back with `until` (the oldest created_at seen, inclusive, ids
 *  de-duplicated), stopping only on a page that brings nothing new (a short page proves nothing).
 *  null when any page went unanswered: then nothing is known. */
export const PAGE = 300
export async function queryPaged(target: Target, filters: Filter[], timeoutMs = 8000, maxPages = 100, totalMs?: number): Promise<NostrEvent[] | null> {
  const out = new Map<string, NostrEvent>()
  const deadline = totalMs ? Date.now() + totalMs : Infinity
  for (const f of filters) {
    let until: number | undefined
    let complete = false
    for (let i = 0; i < maxPages; i++) {
      const left = deadline - Date.now()
      if (left <= 0) return null // the whole read is bounded (§4: 3 s before a send)
      const page = await queryComplete(target, [{ ...f, limit: PAGE, ...(until !== undefined ? { until } : {}) }], Math.min(timeoutMs, left), true, true)
      if (page === null) return null
      const fresh = page.filter((e) => !out.has(e.id))
      for (const e of fresh) out.set(e.id, e)
      const oldest = page.length ? Math.min(...page.map((e) => e.created_at)) : 0
      if (!fresh.length) {
        // a full page all in one second that brings nothing new: more than a page share that second;
        // go on from the second before (the rest of that one second is lost) instead of stopping
        if (page.length >= PAGE && page.every((e) => e.created_at === oldest) && oldest > 0) { until = oldest - 1; continue }
        complete = true
        break
      }
      until = oldest
    }
    if (!complete) return null // past the page limit: can't tell
  }
  return [...out.values()]
}

/** Ask the relays again whether this key is in (after a request, an invite code or an approval). */
export function recheckAccess() {
  for (const t of ['groups', 'main'] as Target[]) {
    if (socks[t]?.connected) resubscribe(t)
    else void connect(t)
  }
}

// the community relay refuses a REQ of more than 10 filters as a whole (rnostr max_filters = 10,
// server infra/relay/rnostr.toml): a signed-in device with DMs and encrypted groups has 13–15, so
// each live subscription goes out in parts of at most 10 (one subscription to the code here)
const MAX_FILTERS = 10
const subs: Partial<Record<Target, Pick<Subscription, 'close'>>> = {}
const eoseListeners = new Set<(target: Target) => void>()
/** Called each time a relay has sent what it stored for the live subscription (EOSE). */
export function onEose(f: (target: Target) => void) { eoseListeners.add(f) }

// Once signed in to a relay (NIP-42), the next subscription replays from the start: what came
// before the sign-in was only what anyone may read, and its newer timestamps must not become the
// `since` that hides the members-only events (Xavier, 2026-11-18: channels missing, the charter's
// older agreement missing).
// Only once per page load (the lead, 2026-11-19, from an iOS bug): resent from 0 on every
// reconnect, live events queued behind a 2000-event replay (the 15 s watchdog makes reconnects
// frequent on a phone). Later connections still resend after AUTH, from the mark.
const replay: Partial<Record<Target, boolean>> = {}
const replayed: Partial<Record<Target, boolean>> = {} // a replay's EOSE came, signed in, this page load
// groups known at this page's first answer: one learned later gets its own history from 0
const knownGroups = new Set<string>()
let groupsAnswered = false
function learnGroup(e: NostrEvent) {
  const d = e.tags.find((t) => t[0] === 'd')?.[1]
  if (!d || knownGroups.has(d)) return
  knownGroups.add(d)
  if (!groupsAnswered) return
  void queryAuthed('groups', { kinds: KINDS_GROUPS, '#h': [d], limit: 2000 }, 10000).then(addEvents).catch(() => {})
}
// signed in to that relay (NIP-42) on its current connection: only then does an empty answer mean
// "it has nothing" (groupstate.ts), not "you may not see it yet"
const authed: Partial<Record<Target, boolean>> = {}
export const relayAuthed = (target: Target) => !!authed[target] && !!socks[target]?.connected
// The catch-up mark: up to when this device has everything the relay would show it signed in. It
// moves only at an EOSE received after AUTH (an answer given before the sign-in is the public part
// only, and its newer events must not hide the rest at the next reconnect or start). Per account
// (a belfry- key: accounts.ts keeps one copy per account).
const MARK = (t: Target) => 'belfry-sync-mark:' + t
export const syncMark = (t: Target): number => { try { return Number(localStorage.getItem(MARK(t)) || 0) } catch { return 0 } }
function moveMark(t: Target) {
  const kinds = t === 'groups' ? KINDS_GROUPS : KINDS_MAIN
  const at = latestCreatedAt((e) => kinds.includes(e.kind)) // relay events only (store.ts: not the outbox)
  if (at > syncMark(t)) try { localStorage.setItem(MARK(t), String(at)) } catch { /* private mode */ }
}

// sealed conversations (sealedrt.ts): its own filters on the community relay (rosters, anchors,
// device requests, wraps to this device's key), set once it knows the device
const extraGroupsBy = new Map<string, () => Filter[]>()
const extraGroups = () => [...extraGroupsBy.values()].flatMap((f) => f())
/** NAME's own live filters on the groups relay (enc/runtime.ts: a private group's 8571/8572). */
export function setExtraGroupsFilters(f: () => Filter[], name = 'enc') { extraGroupsBy.set(name, f); resubscribe('groups') }
const extraMainBy = new Map<string, () => Filter[]>()
const extraMain = () => [...extraMainBy.values()].flatMap((f) => f())
/** NAME's own live filters on the community relay (sealedrt.ts 'sealed', enc/runtime.ts 'enc'). */
export function setExtraMainFilters(f: () => Filter[], name = 'sealed') { extraMainBy.set(name, f); resubscribe('main') }
/** Read the gift wraps again from the start once (a device that just received keys, §4). */
export function replayWraps() { setFromZero(true); void pageMain() }
const ZERO = 'belfry-wraps-from-zero' // per account (accounts.ts keeps one copy per account)
const fromZero = () => { try { return localStorage.getItem(ZERO) === '1' } catch { return false } }
const setFromZero = (on: boolean) => { try { if (on) localStorage.setItem(ZERO, '1'); else localStorage.removeItem(ZERO) } catch { /* private mode */ } }
let lastWrapsSince = 0
const extraPagedBy = new Map<string, () => Filter[]>()
const extraPaged = () => [...extraPagedBy.values()].flatMap((f) => f())
/** NAME's filters that must be read whole (sealedrt.ts: rosters, anchors, wraps; enc: lists, keys, messages). */
export function setPagedMainFilters(f: () => Filter[], name = 'sealed') { extraPagedBy.set(name, f) }
/** After an EOSE on the community relay: the gift wraps since the catch-up mark (or from 0 after
 *  replayWraps) and the sealed filters, read page by page (a REQ gives at most PAGE per filter). */
let paging = false, pageAgain = false
async function pageMain() {
  if (!signer || localOnly) return
  if (paging) { pageAgain = true; return } // asked during a read: run again after it
  paging = true
  try {
    do {
      pageAgain = false
      const p = signer.pubkey
      const zero = fromZero()
      const got = await queryPaged('main', [{ kinds: [1059], '#p': [p], since: zero ? 0 : lastWrapsSince }, ...extraPaged()])
      if (got) { addEvents(got); if (zero) setFromZero(false) } // "from 0" done only once a read from 0 completed
    } while (pageAgain && signer)
  } finally { paging = false }
}

function filters(target: Target): Filter[] {
  const kinds = target === 'groups' ? KINDS_GROUPS : KINDS_MAIN
  // from the catch-up mark (moved only at an EOSE after the relay signed us in), overlapping by
  // an hour: relays may deliver late events with older timestamps. No mark yet: from the start.
  const m = syncMark(target)
  const since = replay[target] || !m ? 0 : Math.max(0, m - 3600)
  // every group's metadata and the charter, always whole: a device that saw less before (a guest,
  // a sign-in after the first answer) still gets every channel and every agreement
  if (target === 'groups') return [
    { kinds, since, limit: 2000 },
    ...extraGroups(),
    // each kind its own filter: one cap of 1000 for the four left some groups' admins out on a big belfry
    // (OSV: an event's co-host versions were dropped as not a host's: model.calendar, 25 Nov)
    { kinds: [39000], limit: 3000 }, { kinds: [39001], limit: 3000 }, { kinds: [39002], limit: 3000 }, { kinds: [39003], limit: 1000 },
    { kinds: [2100, 2101, 2102, 2103], '#h': ['charter'], limit: 2000 },
  ]
  if (!signer) return [{ kinds, since, limit: 2000 }]
  // direct messages and e-mail (dm.ts) on the community relay, my DM relay (10050): gift wraps
  // are back-dated up to two days (NIP-59), so they overlap by three
  const p = signer.pubkey
  const nowS = Math.floor(Date.now() / 1000)
  const wrapsSince = !m ? 0 : Math.max(0, Math.min(latestCreatedAt((e) => e.kind === 1059 && e.tags.some((t) => t[0] === 'p' && t[1] === p)), nowS) - 3 * 86400)
  lastWrapsSince = wrapsSince
  const oldSince = !m ? 0 : Math.max(0, Math.min(latestCreatedAt((e) => e.kind === 4), nowS) - 3600)
  // members' tags and places (people.ts): one replaceable event each, members-only relay
  const extrasSince = !m ? 0 : Math.max(0, Math.min(latestCreatedAt((e) => e.kind === 30078 && e.tags.some((t) => t[0] === 'd' && t[1] === 'belfry:profile')), nowS) - 3600)
  return [
    { kinds, since, limit: 2000 },
    { kinds: [30078], '#d': ['belfry:profile', 'belfry:channel-order'], since: extrasSince, limit: 2000 },
    // my read state (readstate.ts): one replaceable event, always the exact d
    { kinds: [30078], authors: [p], '#d': ['belfry:read', 'belfry:settings'], limit: 10 },
    // my mute list (NIP-51 kind 10000, mute.ts): one replaceable event, the newest
    { kinds: [10000], authors: [p], limit: 5 },
    { kinds: [1059], '#p': [p], since: wrapsSince, limit: PAGE }, // more than a page: pageWraps
    { kinds: [4], '#p': [p], since: oldSince, limit: 500 },
    { kinds: [4], authors: [p], since: oldSince, limit: 500 },
    ...extraMain(),
  ]
}

/** Back in the foreground (Xavier 2026-11-23): a fresh subscription on each relay from the last
 *  event received (the catch-up mark, an hour's overlap; gift wraps three days), so what came while
 *  the tab slept arrives even when the socket survived and the relay dropped or never delivered
 *  the live one. A dead socket is reconnected by the check (conn.ts) and resubscribes after AUTH.
 *  Once per 2 s (visibility, pageshow and online can come together). */
let caughtUpAt = 0
export const lastCatchUp = () => caughtUpAt
function catchUp() {
  if (localOnly || !signer || Date.now() - caughtUpAt < 2000) return
  caughtUpAt = Date.now()
  for (const t of ['groups', 'main'] as Target[]) if (relayOf(t)?.connected) resubscribe(t) // before AUTH: auth-required, then _onauth resubscribes
}

function resubscribe(target: Target) {
  const r = relayOf(target)
  if (!r) return
  subs[target]?.close()
  const fs = filters(target)
  const wasReplay = !!replay[target]
  replay[target] = false
  const buf: NostrEvent[] = []
  let flushBufTimer: ReturnType<typeof setTimeout> | null = null
  const flushBuf = () => {
    if (flushBufTimer) { clearTimeout(flushBufTimer); flushBufTimer = null }
    if (!buf.length) return
    const batch = buf.splice(0)
    addEvents(batch)
  }
  const parts: Filter[][] = []
  for (let i = 0; i < fs.length; i += MAX_FILTERS) parts.push(fs.slice(i, i + MAX_FILTERS))
  let waiting = parts.length // EOSE once every part has sent what it stored
  const live = parts.map((part) => r.subscribe(part, {
    alreadyHaveEvent: hasEvent, // known events skipped before the signature check
    onevent: (e) => {
      if (target === 'groups' && e.kind === 39000) learnGroup(e)
      buf.push(e)
      if (buf.length >= 200) flushBuf()
      else flushBufTimer ??= setTimeout(flushBuf, 30)
    },
    oneose: () => {
      if (--waiting > 0) return
      flushBuf()
      if (relayAuthed(target)) { moveMark(target); if (wasReplay) replayed[target] = true }
      if (target === 'groups' && !groupsAnswered && relayAuthed(target)) {
        for (const e of all()) if (e.kind === 39000) { const d = e.tags.find((t) => t[0] === 'd')?.[1]; if (d) knownGroups.add(d) }
        groupsAnswered = true
      }
      eoseListeners.forEach((f) => f(target))
      if (target === 'main' && relayAuthed('main')) void pageMain()
      if (target !== 'groups') return
      if (status.access !== 'ok') setStatus({ access: 'ok', accessReason: '' })
      markSeenIn(); refusalBackoff = 0 // the groups relay answered our subscription to its end: let in
      void firstChannel()
    },
    onclose: (reason) => {
      if (reason.startsWith('auth-required')) return // _onauth resubscribes
      // only the groups relay decides whether you're in: a channel's guest is in there, while
      // the community relay (members only) turns them away
      if (target === 'groups') noteRefusal(reason)
      // the relay ended the live subscription for another reason (or we closed it to replace it):
      // without a new one nothing arrives until a reload, so open it again while the socket lives
      // a refusal (a rate limit above all): back off, 2 s then doubling up to 2 min, so we never
      // hammer the relay into refusing again
      if (subs[target] === sub && relayOf(target) === r && r.connected && status.access !== 'denied') {
        // (the community relay's "restricted: pubkey not in whitelist" for a guest or a removed member: backed off too, never every 2 s)
        const refused = /rate.?limit|too many|slow down/i.test(reason) || (target === 'groups' && Date.now() - refusedAt < 5000) || (target === 'main' && /^restricted\b/i.test(reason))
        const wait = refused ? (refusalBackoff = Math.min(120e3, Math.max(2000, refusalBackoff * 2))) : 2000
        setTimeout(() => { if (subs[target] === sub && relayOf(target) === r) resubscribe(target) }, wait)
      }
    },
  }))
  // one part closed by the relay: the whole target is subscribed again (resubscribe closes the rest)
  const sub = { close: () => live.forEach((s) => s.close()) }
  subs[target] = sub
}

// "Almost in" only on a definite answer (Xavier 2026-11-23: a member and admin saw it for a second
// after "restricted: connection rate limit exceeded"). A refusal counts as being about membership
// only when its words say so and not a limit, a connection or a timeout; then /whois must confirm
// that this key holds no pass; a key this browser has ever seen let in never gets it from the
// relay's word alone. Anything else: stay, and the subscription is tried again with a back-off.
const NOT_MEMBERSHIP = /rate|limit|too many|slow down|connection|timeout|timed out|later|busy|overload|error|network/i
export const aboutMembership = (reason: string) => /^(restricted|blocked)\b|\bpass\b|member|invite|not allowed|not permitted/i.test(reason) && !NOT_MEMBERSHIP.test(reason)
const SEEN_IN = 'belfry:seen-in:' // + pubkey: this browser saw the groups relay let this key in (not secret)
const seenIn = () => { try { return !!(signer && localStorage.getItem(SEEN_IN + signer.pubkey)) } catch { return false } }
function markSeenIn() { try { if (signer) localStorage.setItem(SEEN_IN + signer.pubkey, '1') } catch { /* private window */ } }
let refusedAt = 0, refusalBackoff = 0
function noteRefusal(reason: string) {
  refusedAt = Date.now()
  if (!aboutMembership(reason)) return // a limit, the connection…: the back-off in onclose tries again
  void confirmNoPass(reason)
}
/** /whois for my own key: a 200 naming me = in (member, agent or guest); a 401/403 or an answer
 *  without me = no pass; anything else (offline, 5xx, a timeout) = can't tell: nothing changes. */
async function confirmNoPass(reason: string) {
  if (!signer || status.access === 'denied') return
  if (seenIn()) return // seen let in here: never from the relay's word alone
  let r: Response
  try { r = await signedFetch(`${BELFRY.api}/whois`, 'POST', { pubkeys: [signer.pubkey] }) } catch { return }
  let no = r.status === 401 || r.status === 403
  if (r.ok) { const d = await r.json().catch(() => null) as { people?: Record<string, string> } | null; no = !!d && typeof d.people === 'object' && !d.people?.[signer.pubkey] }
  if (no && status.access !== 'ok') setStatus({ access: 'denied', accessReason: reason })
}

function connect(target: Target): Promise<void> {
  if (localOnly || !signer) return Promise.resolve()
  const so = sockOf(target)
  so.wanted = true
  if (so.connected) return Promise.resolve()
  // offline: nothing to try; the 'online' event calls again
  if (!navigator.onLine) { setRelay(URLS[target], 'down'); return Promise.resolve() }
  return so.get().then(() => {}, () => { setRelay(URLS[target], 'down') }) // the manager retries (1 s, 2 s, 4 s … 30 s)
}

// Going offline and back online syncs by itself: the connection manager (conn.ts) checks every
// socket when the app comes back to the foreground or online, keeps them alive while visible and
// reconnects; here the outbox is sent again and the online flag follows.
let watching = false
function watchNetwork() {
  if (watching) return
  watching = true
  watchConnections()
  onWake(() => {
    if (!signer) return
    if (status.online !== navigator.onLine) setStatus({ online: navigator.onLine })
    void connect('groups')
    void connect('main')
    retryNow()
    catchUp()
  })
  window.addEventListener('offline', () => setStatus({ online: false }))
  setInterval(() => {
    if (!signer) return
    if (status.online !== navigator.onLine) setStatus({ online: navigator.onLine })
    if (!localOnly && navigator.onLine) for (const t of ['groups', 'main'] as Target[]) if (!socks[t]?.connected) void connect(t)
    if (outboxItems().some((o) => o.status !== 'failed')) void flush()
  }, 15_000)
}

export async function start(s: Signer, opts: { localOnly: boolean }) {
  signer = s
  localOnly = opts.localOnly
  lastCreatedAt = Math.max(lastCreatedAt, latestCreatedAt((e) => e.pubkey === s.pubkey))
  watchNetwork()
  if (localOnly) {
    if (!latestCreatedAt((e) => e.kind === 39000)) {
      await put('groups', { kind: 9007, tags: [['h', 'general']] })
      await put('groups', { kind: 9002, tags: [['h', 'general'], ['name', 'general'], ['about', `Everything about ${PLACE}. Say hi 👋`]] })
    }
  } else {
    void connect('groups')
    void connect('main')
  }
  void flush()
}

// A new belfry's groups relay has no channel yet: the first member in opens #general (any member
// may create a group; its creator administers it). Once per page load, after the relay's EOSE.
let firstChannelTried = false
async function firstChannel() {
  // only once signed in to the relay: before, its answer can't show the members-only channels
  // never a guest: the relay shows a guest only their own channels, so "no channel" proves nothing there (a guest's
  // app made #general on belfry.brussels' view, Xavier 27 Nov); members only
  if (firstChannelTried || reading() || guestInfo() || myRole() === 'guest' || !relayAuthed('groups') || latestCreatedAt((e) => e.kind === 39000)) return
  firstChannelTried = true
  await enqueue('groups', { kind: 9007, tags: [['h', 'general']] })
  await enqueue('groups', { kind: 9002, tags: [['h', 'general'], ['name', 'general'], ['about', `Everything about ${PLACE}. Say hi 👋`]] })
  void flush()
}

export function stop() {
  for (const t of ['groups', 'main'] as Target[]) {
    subs[t]?.close()
    socks[t]?.stop()
  }
  signer = null
}

// In local-only (demo) mode there is no relay to turn 9007/9002 into 39000
// metadata and member lists, so do what the relay would do.
function synthesizeRelayEvents(ev: NostrEvent) {
  const h = ev.tags.find((t) => t[0] === 'h')?.[1]
  if (!h || (ev.kind !== 9007 && ev.kind !== 9002)) return
  const base = { pubkey: ev.pubkey, created_at: ev.created_at, sig: '', content: '' }
  const meta = ev.tags.filter((t) => ['name', 'about', 'picture'].includes(t[0]))
  if (ev.kind === 9002 || meta.length)
    addEvents([{ ...base, id: 'meta-' + ev.id, kind: 39000, tags: [['d', h], ...meta] }])
  if (ev.kind === 9007)
    addEvents([{ ...base, id: 'members-' + ev.id, kind: 39002, tags: [['d', h], ['p', ev.pubkey]] },
      // the relay lists its creator as its admin (Belfry's relay patch)
      { ...base, id: 'admins-' + ev.id, kind: 39001, tags: [['d', h], ['p', ev.pubkey, 'admin']] }])
}

export const isLocalOnly = () => localOnly
