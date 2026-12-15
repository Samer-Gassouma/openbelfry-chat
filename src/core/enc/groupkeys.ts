// Group keys (ENC-63) and thread keys (ENC-64): collective-belfry docs/event-applications.md §5–§6,
// with the lead's answers of 2026-12-15 (the proof is a belfry-signed NIP-32 label per device, never
// device lists). Pure rules on top of format 3 (core.ts): no store, no network, no browser APIs, so
// the community websites can bundle this file alone. Checked by vectors/groupkeys.json.
//
// Never log or throw a secret or a rumor's text: errors here say what failed only.
import { bytesToHex, hexToBytes, randomBytes } from '@noble/hashes/utils'
import { getPublicKey, nip44, type NostrEvent } from 'nostr-tools'
import { isKey, signWith, validEvent, type Rumor } from '../sealedcore'
import { KEY, MSG, SKEW, FUTURE, MAX_ENVELOPE, groupMessage, openGroupMessage, type Fixed } from './core'

export const LABEL = 1985, LABEL_NS = 'belfry/device', LABEL_MEMBER = 'member-device'
export const ROTATE_AGE = 30 * 86400 // §5: a member's device rotates a key this old
export const STALE = 37 * 86400 // §5: an announcement (or a label) this old is not used to start a thread
export const ROLE_GROUP = 'group', ROLE_THREAD = 'thread'
export const G_ENTRY = 'g:'

const conv = (secret: Uint8Array, pub: string) => nip44.v2.utils.getConversationKey(secret, pub)
const tagsOf = (e: { tags: string[][] }, name: string) => e.tags.filter((t) => t[0] === name)
const one = (e: { tags: string[][] }, name: string) => { const v = tagsOf(e, name); return v.length === 1 ? v[0][1] : undefined }
const N = /^[1-9][0-9]{0,8}$/
const nonce = (f: Fixed | undefined, i: number) => f?.nonce?.(i)
const now0 = () => Math.floor(Date.now() / 1000)
const lowestFirst = (a: { id: string }, b: { id: string }) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
const pubOf = (k: string) => getPublicKey(hexToBytes(k))

/** Why a check failed: fixed codes (apps show their own words for them, never a secret). */
export type Why =
  | 'shape' | 'future' | 'declare' | 'proof' | 'proof_device' | 'proof_account' | 'proof_group' | 'proof_old' | 'proof_behind'
  | 'members' | 'not_member' | 'entry' | 'too_big'

// ---- the proof: a belfry-signed label naming one device of one member ----------------------------

export interface Proof { id: string; account: string; device: string; group: string; listN: number; at: number }
/** The label (kind 1985 by the BELFRY key): L belfry/device, l member-device, p = the account,
 *  device = D, list = [account, n of its 8570 at signing], h = the group. Unsigned template for the server's port. */
export const proofTemplate = (account: string, device: string, listN: number, group: string, at: number) => ({
  kind: LABEL, created_at: at, content: '',
  tags: [['L', LABEL_NS], ['l', LABEL_MEMBER, LABEL_NS], ['p', account], ['device', device], ['list', account, String(listN)], ['h', group]],
})
/** A label as the belfry signed it, or why not. */
export function readProof(label: unknown, belfry: string): Proof | Why {
  if (!validEvent(label) || label.kind !== LABEL) return 'proof'
  if (label.pubkey !== belfry) return 'proof'
  if (one(label, 'L') !== LABEL_NS || !label.tags.some((t) => t[0] === 'l' && t[1] === LABEL_MEMBER && t[2] === LABEL_NS)) return 'proof'
  const account = one(label, 'p'), device = one(label, 'device'), group = one(label, 'h')
  const l = tagsOf(label, 'list')
  if (!isKey(account) || !isKey(device) || !group || l.length !== 1 || l[0][1] !== account || !N.test(l[0][2] ?? '')) return 'proof'
  return { id: label.id, account, device, group, listN: Number(l[0][2]), at: label.created_at }
}
/** The ["proof", <label JSON>] tag an announcement, envelope or message carries. */
export const proofTag = (label: NostrEvent) => ['proof', JSON.stringify(label)]
function proofOf(e: { tags: string[][] }): unknown {
  const p = tagsOf(e, 'proof')
  if (p.length !== 1) return undefined
  try { return JSON.parse(p[0][1]) } catch { return undefined }
}

/** The members of GROUP from its 39002 (or 39001) as the groups relay signed it (RELAY = its NIP-11 self), or null. */
export function membersOf(ev: unknown, relay: string, group: string): Set<string> | null {
  if (!validEvent(ev) || (ev.kind !== 39002 && ev.kind !== 39001) || ev.pubkey !== relay || one(ev, 'd') !== group) return null
  return new Set(ev.tags.filter((t) => t[0] === 'p' && isKey(t[1])).map((t) => t[1]))
}

export interface Trust {
  belfry: string // the belfry key (belfry.json), which signs the 8570s and the labels
  members: Set<string> // the group's members, from membersOf
  /** the newest n this reader knows of an account's 8570 dated at or before AT (the date of what the
   *  label proves): a label naming an older list is behind. A list made later never makes an earlier
   *  message unreadable. */
  knownListN?: (account: string, at: number) => number | undefined
}
/** §5 check 3–4, for one signing DEVICE writing as ACCOUNT in GROUP at time AT (the event's date). */
export function checkProof(label: unknown, device: string, account: string, group: string, at: number, t: Trust): Proof | Why {
  const p = readProof(label, t.belfry)
  if (typeof p === 'string') return p
  if (p.device !== device) return 'proof_device'
  if (p.account !== account) return 'proof_account'
  if (p.group !== group) return 'proof_group'
  if (p.at > at + FUTURE || at - p.at > STALE) return 'proof_old'
  const known = t.knownListN?.(account, at)
  if (known !== undefined && p.listN < known) return 'proof_behind'
  if (!t.members.has(account)) return 'not_member'
  return p
}

// ---- §5 the group key -----------------------------------------------------------------------------

export interface Announcement { id: string; group: string; Gp: string; n: number; prev?: string; maker: string; account: string; at: number; devices: string[] }

const entryBody = (o: Record<string, unknown>) => JSON.stringify(o)
function entries(maker: Uint8Array, body: string, to: string[], f: Fixed | undefined, from = 0): Record<string, string> {
  const out: Record<string, string> = {}
  let i = from
  for (const d of [...new Set(to)].sort()) out[d] = nip44.v2.encrypt(body, conv(maker, d), nonce(f, i++))
  return out
}

/** A new group key G for GROUP: Gs random (or f.oneTime for vectors). */
export const newGroupSecret = (f?: Fixed) => bytesToHex(f?.oneTime ?? randomBytes(32))

/** The announcement (kind 8571, unsigned: the maker's account signs it through its session or, for a
 *  website session, the belfry wraps it, §7). DEVICES: every device of every member, the maker's
 *  included; LABEL: the belfry's label for the maker device in this group. */
export function groupAnnouncement(makerDevice: Uint8Array, group: string, Gs: string, n: number, prev: string | undefined, devices: string[], label: NostrEvent, f?: Fixed) {
  const Gp = pubOf(Gs), maker = getPublicKey(makerDevice), at = f?.at ?? now0()
  const dtags = [['h', group], ['d', Gp], ['n', String(n)], ...(prev ? [['prev', prev]] : [])]
  const declare = signWith(makerDevice, { kind: KEY, created_at: at, tags: dtags, content: '' }, f?.aux)
  const content = JSON.stringify({ ...entries(makerDevice, entryBody({ k: Gs, K: Gp, h: group, n }), devices, f), maker, declare })
  if (new TextEncoder().encode(content).length > MAX_ENVELOPE) throw new Error('too many devices for one announcement')
  return { kind: KEY, created_at: at, content, tags: [['h', group], ['d', Gp], ['role', ROLE_GROUP], ['n', String(n)], ...(prev ? [['prev', prev]] : []), ['maker', maker], proofTag(label)] }
}

/** §5 checks 1–4 (anyone: a member or an outsider). Valid → the announcement; else why. */
export function checkAnnouncement(e: unknown, group: string, t: Trust, now = now0()): Announcement | Why {
  if (!validEvent(e) || e.kind !== KEY || one(e, 'role') !== ROLE_GROUP) return 'shape'
  const h = one(e, 'h'), Gp = one(e, 'd'), nS = one(e, 'n'), prev = one(e, 'prev'), maker = one(e, 'maker')
  if (h !== group || !isKey(Gp) || !N.test(nS ?? '') || !isKey(maker) || (prev !== undefined && !isKey(prev))) return 'shape'
  const n = Number(nS)
  if ((n === 1) !== (prev === undefined)) return 'shape'
  if (e.created_at > now + FUTURE) return 'future'
  let c: Record<string, unknown>
  try { c = JSON.parse(e.content) } catch { return 'shape' }
  if (!c || typeof c !== 'object' || c.maker !== maker) return 'shape'
  // 1. the declaration, by the maker device, names the same h, d, n, prev
  const d = c.declare
  if (!validEvent(d) || d.kind !== KEY || d.pubkey !== maker || one(d, 'h') !== h || one(d, 'd') !== Gp || one(d, 'n') !== nS || one(d, 'prev') !== prev || d.created_at > now + FUTURE) return 'declare'
  // 2–4. the maker device is attested by the belfry for the announcing account, a member
  const p = checkProof(proofOf(e), maker, e.pubkey, group, d.created_at, t)
  if (typeof p === 'string') return p
  const devices = Object.keys(c).filter(isKey).sort()
  return { id: e.id, group, Gp, n, ...(prev ? { prev } : {}), maker, account: e.pubkey, at: d.created_at, devices }
}

/** §5 check 5 (members): the entries are exactly DEVICES (every member's current list). */
export const entriesMatch = (a: Announcement, devices: Iterable<string>) => {
  const want = [...new Set(devices)].sort()
  return want.length === a.devices.length && want.every((d, i) => d === a.devices[i])
}

export interface GroupKey { Gs: string; Gp: string; group: string; n: number }
/** My entry (DEVICE's secret), checked: it opens to Gs whose public half is Gp, for this group and n. Null: no entry for me. */
export function openAnnouncement(device: Uint8Array, e: NostrEvent, a: Announcement): GroupKey | null {
  let c: Record<string, unknown>
  try { c = JSON.parse(e.content) } catch { throw new Error('entry') }
  const entry = c[getPublicKey(device)]
  if (typeof entry !== 'string') return null
  let x: { k?: unknown; K?: unknown; h?: unknown; n?: unknown }
  try { x = JSON.parse(nip44.v2.decrypt(entry, conv(device, a.maker))) } catch { throw new Error('entry') }
  if (!isKey(x.k) || x.K !== a.Gp || x.h !== a.group || x.n !== a.n || pubOf(x.k) !== a.Gp) throw new Error('entry')
  return { Gs: x.k, Gp: a.Gp, group: a.group, n: a.n }
}

/** §5 the current group key among VALID announcements: the highest n whose prev chains to one the
 *  reader HOLDS (or to n = 1); the same n: the lowest id. When nothing chains: the highest n, lowest id. */
export function currentGroupKey(valid: Announcement[], held: Iterable<string> = []): Announcement | null {
  if (!valid.length) return null
  const ok = new Map<string, Announcement>()
  const heldSet = new Set(held)
  for (const a of valid) if (a.n === 1 || heldSet.has(a.id)) ok.set(a.id, a)
  for (let grew = true; grew;) {
    grew = false
    for (const a of valid) {
      if (ok.has(a.id) || !a.prev) continue
      const p = ok.get(a.prev)
      // a key the reader holds chains its successor even when the relay no longer serves it
      if ((p && p.n === a.n - 1) || (!p && heldSet.has(a.prev))) { ok.set(a.id, a); grew = true }
    }
  }
  const pool = ok.size ? [...ok.values()] : valid
  const top = Math.max(...pool.map((a) => a.n))
  return pool.filter((a) => a.n === top).sort(lowestFirst)[0]
}

/** §5: stale for an outsider starting a thread (falls back to device wraps); a member rotates it. */
export const isStale = (a: Announcement, now = now0()) => now - a.at > STALE

export type RotateWhy = 'no_key' | 'old' | 'device_added' | 'device_removed'
/** §5 rotation: why a member's device should publish n + 1 (empty: not due). DEVICES: every member's
 *  current devices (a member added or removed shows here as devices added or removed). */
export function rotationDue(current: Announcement | null, devices: Iterable<string>, now = now0()): RotateWhy[] {
  if (!current) return ['no_key']
  const want = new Set(devices), have = new Set(current.devices), out: RotateWhy[] = []
  if (now - current.at >= ROTATE_AGE) out.push('old')
  if ([...want].some((d) => !have.has(d))) out.push('device_added')
  if ([...have].some((d) => !want.has(d))) out.push('device_removed')
  return out
}

// ---- §6 the thread key ------------------------------------------------------------------------------

export interface ThreadTo {
  /** the group's current key: one g:<Gp> entry */
  group?: { id: string; Gp: string; n: number }
  /** devices wrapped one by one: only the writer's own account's (never the hosts': ENC-26). No group key yet: these alone (the key is held), then g: once it exists */
  devices: string[]
}
export interface ThreadEnvelope { id: string; thread: string; Tp: string; maker: string; account: string; at: number; for?: { group: string; Gp: string; n: number }; prevThread?: string; gEntry?: string; devices: string[] }

/** The thread key's envelope (kind 8571, role thread, unsigned: the writer's account signs it).
 *  Starting a thread, a re-wrap for a new group key (same Ts, only TO.group), or a thread-key change (PREV_THREAD). */
export function threadEnvelope(makerDevice: Uint8Array, thread: string, Ts: string, to: ThreadTo, label: NostrEvent, f?: Fixed, prevThread?: string) {
  const Tp = pubOf(Ts), maker = getPublicKey(makerDevice), at = f?.at ?? now0()
  const body = entryBody({ k: Ts, K: Tp, h: thread })
  const c: Record<string, string> = {}
  if (to.group) c[G_ENTRY + to.group.Gp] = nip44.v2.encrypt(body, conv(makerDevice, to.group.Gp), nonce(f, 0))
  Object.assign(c, entries(makerDevice, body, to.devices, f, 1))
  const content = JSON.stringify({ ...c, maker })
  if (new TextEncoder().encode(content).length > MAX_ENVELOPE) throw new Error('too many devices for one envelope')
  return {
    kind: KEY, created_at: at, content,
    tags: [['h', thread], ['d', Tp], ['role', ROLE_THREAD], ['maker', maker], ...(to.group ? [['for', to.group.id, to.group.Gp, String(to.group.n)]] : []),
      ...(prevThread ? [['prev-thread', prevThread]] : []), proofTag(label)],
  }
}

/** §6 checks (every reader): role thread, h = THREAD, the maker device attested for the envelope's
 *  account in the thread group, that account a member of it (T = the thread group's members). */
export function checkThreadEnvelope(e: unknown, thread: string, t: Trust, now = now0()): ThreadEnvelope | Why {
  if (!validEvent(e) || e.kind !== KEY || one(e, 'role') !== ROLE_THREAD) return 'shape'
  const Tp = one(e, 'd'), maker = one(e, 'maker'), prevThread = one(e, 'prev-thread')
  if (one(e, 'h') !== thread || !isKey(Tp) || !isKey(maker) || (prevThread !== undefined && !isKey(prevThread))) return 'shape'
  const fr = tagsOf(e, 'for')
  if (fr.length > 1 || (fr[0] && (!fr[0][1] || !isKey(fr[0][2]) || !N.test(fr[0][3] ?? '')))) return 'shape'
  if (e.created_at > now + FUTURE) return 'future'
  let c: Record<string, unknown>
  try { c = JSON.parse(e.content) } catch { return 'shape' }
  if (!c || typeof c !== 'object' || c.maker !== maker) return 'shape'
  const gKeys = Object.keys(c).filter((k) => k.startsWith(G_ENTRY))
  if (gKeys.length > 1 || (gKeys[0] && (!fr[0] || gKeys[0] !== G_ENTRY + fr[0][2])) || (fr[0] && !gKeys[0])) return 'shape'
  const p = checkProof(proofOf(e), maker, e.pubkey, thread, e.created_at, t)
  if (typeof p === 'string') return p
  return {
    id: e.id, thread, Tp, maker, account: e.pubkey, at: e.created_at,
    ...(fr[0] ? { for: { group: fr[0][1], Gp: fr[0][2], n: Number(fr[0][3]) }, gEntry: gKeys[0] } : {}),
    ...(prevThread ? { prevThread } : {}), devices: Object.keys(c).filter(isKey).sort(),
  }
}

export interface ThreadKey { Ts: string; Tp: string; thread: string }
/** Open the envelope with a device's own secret (its entry) or the group's secret (the g: entry). Null: nothing for me. */
export function openThreadEnvelope(e: NostrEvent, env: ThreadEnvelope, by: { device: Uint8Array } | { group: GroupKey }): ThreadKey | null {
  let c: Record<string, unknown>
  try { c = JSON.parse(e.content) } catch { throw new Error('entry') }
  let entry: unknown, secret: Uint8Array
  if ('device' in by) { secret = by.device; entry = c[getPublicKey(by.device)] } else {
    if (!env.for || env.for.Gp !== by.group.Gp || env.for.group !== by.group.group) return null
    secret = hexToBytes(by.group.Gs); entry = c[G_ENTRY + by.group.Gp]
  }
  if (typeof entry !== 'string') return null
  let x: { k?: unknown; K?: unknown; h?: unknown }
  try { x = JSON.parse(nip44.v2.decrypt(entry, conv(secret, env.maker))) } catch { throw new Error('entry') }
  if (!isKey(x.k) || x.K !== env.Tp || x.h !== env.thread || pubOf(x.k) !== env.Tp) throw new Error('entry')
  return { Ts: x.k, Tp: env.Tp, thread: env.thread }
}

/** The current thread key among valid envelopes: follow prev-thread from the first key (one without
 *  it) to the newest change; several changes of the same key: the lowest id. */
export function currentThreadKey(envs: ThreadEnvelope[]): string | null {
  const byPrev = new Map<string, ThreadEnvelope[]>()
  for (const e of envs) if (e.prevThread) { const l = byPrev.get(e.prevThread) ?? []; l.push(e); byPrev.set(e.prevThread, l) }
  if (!envs.some((e) => !e.prevThread)) return null
  // several starts (shouldn't happen): the lowest id
  let cur = envs.filter((e) => !e.prevThread).sort(lowestFirst)[0].Tp
  for (let i = 0; i < envs.length; i++) {
    const next = (byPrev.get(cur) ?? []).filter((e) => e.Tp !== cur).sort(lowestFirst)[0]
    if (!next) break
    cur = next.Tp
  }
  return cur
}

// ---- §6 writing in the thread --------------------------------------------------------------------------

/** A thread message: format 3's group 8572 with d = Tp, plus ["proof", label] for the writing device. Unsigned. */
export function threadMessage(device: Uint8Array, rumor: Rumor, Tp: string, thread: string, label: NostrEvent, f?: Fixed, extraTags: string[][] = []) {
  const m = groupMessage(device, rumor, Tp, thread, f)
  return { ...m, tags: [...m.tags, ...extraTags, proofTag(label)] }
}

/** Open and check a thread message: the seal's signer is attested for the rumor's author in the thread
 *  group, the outer event is the author's, h matches, the rumor no newer than the outer + 5 minutes. */
export function readThreadMessage(Ts: string, msg: unknown, thread: string, t: Trust): { seal: NostrEvent; rumor: Rumor } | Why {
  if (!validEvent(msg) || msg.kind !== MSG || one(msg, 'h') !== thread) return 'shape'
  let o: { seal: NostrEvent; rumor: Rumor }
  try { o = openGroupMessage(Ts, msg) } catch { return 'entry' }
  if (msg.pubkey !== o.rumor.pubkey || one(o.rumor, 'h') !== thread || o.rumor.created_at > msg.created_at + SKEW) return 'shape'
  const p = checkProof(proofOf(msg), o.seal.pubkey, o.rumor.pubkey, thread, msg.created_at, t)
  return typeof p === 'string' ? p : o
}
