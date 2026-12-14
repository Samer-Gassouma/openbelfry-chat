// Private receipts, reading (docs/receipts.md §3; MSG-80…86, the lead 2026-12-04): an opened kind
// 8576 moves the ticks of my messages in a people conversation (format 1, version-1 sealed, format 3)
// or a private group (only a rumor opened from the group's 8572). dm.ts and enc/runtime.ts hand the
// opened rumors here; this keeps, per conversation and author, the highest values ever seen and the
// copies' dates (the times shown next to people). Pure rules: receiptscore.ts. Sending: part 3.
//   - a people receipt belongs to the conversation whose people are exactly its p tags plus its
//     author; it never creates one (one that matches no conversation yet waits here, in case its
//     conversation's messages are still being read, then is dropped)
//   - only from a participant (a private group: a member), never shown, never unread
import { kvGet, kvSet } from './db'
import { isNotesReceipt, mergeReceipt, receiptOf, type Receipt } from './receiptscore'
import { touch } from './store'

export const PRIV_RECEIPT_KIND = 8576
const KV_SEEN = 'priv-receipts-seen'
const KV_WAIT = 'priv-receipts-waiting'
const WAIT_KEEP = 30 * 86400
const WAIT_MAX = 500

interface Point { c: number; d: number; r: number | 'off'; t: Record<string, number> }
interface Seen { best: Receipt; points: Point[] }
/** A receipt whose conversation isn't known (yet): its people, author, date and values. */
interface Waiting { id: string; conv: string; author: string; c: number; r: Receipt }

let seen: Record<string, Record<string, Seen>> = {} // conversation ('n:<others>' or 'g:<group>') → author → values
let waiting: Waiting[] = []
const done = new Set<string>() // rumor ids taken in already
let loaded: Promise<void> | null = null
const nowS = () => Math.floor(Date.now() / 1000)

/** Load what this account's device kept (dm.ts calls it before taking any receipt). */
export function loadPrivReceipts(): Promise<void> {
  loaded ??= (async () => {
    const kept = (await kvGet<Record<string, Record<string, Seen>>>(KV_SEEN)) ?? {}
    // what was taken in while this loaded (a private group's 8572 can open first) merges in
    for (const [conv, per] of Object.entries(seen)) for (const [a, s] of Object.entries(per)) {
      const k = ((kept[conv] ??= {})[a])
      kept[conv][a] = k ? { best: mergeReceipt(k.best, s.best, true), points: [...k.points, ...s.points].sort((x, y) => x.c - y.c).slice(-40) } : s
    }
    seen = kept
    waiting = [...((await kvGet<Waiting[]>(KV_WAIT)) ?? []), ...waiting]
  })().catch(() => {})
  return loaded
}

let saveTimer: ReturnType<typeof setTimeout> | undefined
function save() {
  touch()
  clearTimeout(saveTimer)
  saveTimer = setTimeout(() => { void kvSet(KV_SEEN, seen); void kvSet(KV_WAIT, waiting) }, 500)
}

function put(conv: string, author: string, c: number, r: Receipt) {
  const per = (seen[conv] ??= {})
  const had = per[author]
  const newest = had?.points.length ? Math.max(...had.points.map((p) => p.c)) : 0
  const best = mergeReceipt(had?.best, r, c >= newest)
  const points = [...(had?.points ?? []), { c, d: r.delivered, r: r.read, t: r.threads }].sort((a, b) => a.c - b.c).slice(-40)
  per[author] = { best, points }
}

/** An opened 8576 in a people conversation. ME: my key; KNOWN: is there a conversation with these
 *  people (the others, sorted, as dm.ts keys them). Returns whether it was taken in or kept waiting. */
export function takePeopleReceipt(rumor: { id: string; pubkey: string; created_at: number; tags: string[][] }, me: string, known: (conv: string) => boolean, dev?: string): void {
  if (done.has(rumor.id)) return
  done.add(rumor.id)
  const r = receiptOf(rumor.tags)
  if (!r) return
  const people = new Set([rumor.pubkey, ...rumor.tags.filter((t) => t[0] === 'p' && /^[0-9a-f]{64}$/.test(t[1] ?? '')).map((t) => t[1])])
  if (!people.has(me)) return
  people.delete(me)
  // Notes to myself (MSG-106, receipts.md §3): mine only, counted per device (the signer of its seal);
  // format 1 names no device: none, as before
  if (!people.size) { if (isNotesReceipt(rumor.pubkey, rumor.tags, me) && dev && /^[0-9a-f]{64}$/.test(dev)) { put('n:' + me, dev, rumor.created_at, r); save() } return }
  const conv = 'n:' + [...people].sort().join(',')
  if (known(conv)) { put(conv, rumor.pubkey, rumor.created_at, r); save(); return }
  if (rumor.created_at < nowS() - WAIT_KEEP) return
  waiting = [...waiting.filter((w) => w.id !== rumor.id), { id: rumor.id, conv, author: rumor.pubkey, c: rumor.created_at, r }].slice(-WAIT_MAX)
  save()
}

/** dm.ts: conversations may have appeared; waiting receipts whose conversation is known now are taken. */
export function recheckWaiting(known: (conv: string) => boolean) {
  if (!waiting.length) return
  const old = nowS() - WAIT_KEEP
  const keep: Waiting[] = []
  let changed = false
  for (const w of waiting) {
    if (known(w.conv)) { put(w.conv, w.author, w.c, w.r); changed = true }
    else if (w.c >= old) keep.push(w)
    else changed = true
  }
  if (changed) { waiting = keep; save() }
}

/** An 8576 opened from a private group's 8572 (enc/runtime.ts; the author already checked a member). */
export function takeGroupReceipt(h: string, rumor: { id: string; pubkey: string; created_at: number; tags: string[][] }) {
  if (done.has(rumor.id)) return
  done.add(rumor.id)
  const r = receiptOf(rumor.tags)
  if (!r) return
  put('g:' + h, rumor.pubkey, rumor.created_at, r)
  save()
}

/** The receipts of a conversation by author: the highest values ever seen (§2 "up to"). */
export const privReceiptsIn = (conv: string): Record<string, Receipt> =>
  Object.fromEntries(Object.entries(seen[conv] ?? {}).map(([k, s]) => [k, s.best]))
/** Has AUTHOR ever written a receipt in CONV ("Not picked up yet" shows only for them). */
export const privEverWrote = (conv: string, author: string) => !!seen[conv]?.[author]
/** When AUTHOR's receipts first said delivered (or read) up to AT; undefined when they don't yet. */
export function privWhenReached(conv: string, author: string, at: number, what: 'd' | 'r', root?: string): number | undefined {
  for (const p of seen[conv]?.[author]?.points ?? []) {
    const v = what === 'd' ? p.d : root ? (p.t[root] ?? 0) : p.r
    if (typeof v === 'number' && v >= at) return p.c
  }
  return undefined
}
/** Everything (demo tests). */
export const privReceiptsAll = () => ({ seen, waiting: waiting.length })
