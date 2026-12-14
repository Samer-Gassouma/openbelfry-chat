// Private receipts, sending (docs/receipts.md §3, open since 2026-12-04): what this device received
// and read in a people conversation or a private group becomes my kind 8576 there, carried exactly
// like a message (dm.sendReceipt: format 3 / sealed / NIP-17; a private group: inside its 8572 on the
// groups relay, sync.ts + enc/runtime.ts), each copy tagged silent + receipt. Reading: privreceipts.ts.
//   - only other people's messages move a value; delivered = the newest received, read = the newest at
//     or under my read mark (people: 'd', the conversation; group: 'c' and 't', as §2)
//   - debounce 3 s, at most one per conversation per 10 s, never equal to the last one this device
//     sent there (kept across restarts), raised to what my other devices said ("up to")
//   - never a new key; a held conversation sends none; one that can't go now is tried at the next change
//   - conversations with a message from someone else in the last 7 days; Notes (MSG-106): what this device
//     received and showed of the notes my other devices wrote (never off: my own devices)
import { readReceiptsOff } from './settings'
import { kvGet, kvSet } from './db'
import { isNotes, notesConv, notesShownHere, sendReceipt, thread, threads } from './dm'
import { encDevice } from './enc/runtime'
import { groupEncrypts } from './enc/runtime'
import { reading } from './guestmode'
import { group } from './model'
import { PRIV_RECEIPT_KIND, loadPrivReceipts, privReceiptsIn } from './privreceipts'
import { myReceipt } from './receipts'
import { RECEIPTS_MAX_MEMBERS, mergeReceipt, privReceiptTags, receiptMovesForward, type Receipt } from './receiptscore'
import { ownMark, readReady } from './readstate'
import { all, subscribe } from './store'
import { enqueue, me } from './sync'

const WEEK = 7 * 86400
const KV_SENT = 'priv-receipts-sent'
const nowS = () => Math.floor(Date.now() / 1000)
const hOf = (e: { tags: string[][] }) => e.tags.find((t) => t[0] === 'h')?.[1]

let sent: Record<string, Receipt> = {} // per conversation ('n:…' or 'g:<group>'): the last receipt this device wrote
let owner = ''
let loaded = false
/** my read receipts are off (§5, settings.ts): read goes as "off", delivered still goes */
const off = () => readReceiptsOff()

/** What this device knows in a people conversation (only others' messages move a value). */
function peopleReceipt(conv: string): Receipt {
  const mark = ownMark('d', conv)
  let delivered = 0, read = 0
  for (const d of thread(conv)) {
    if (d.mine || d.pending || d.opening || (d.kind !== 14 && d.kind !== 15)) continue
    if (d.at > delivered) delivered = d.at
    if (d.at <= mark && d.at > read) read = d.at
  }
  return { delivered, read, threads: {} }
}

/** Notes to myself: the notes another device of mine sealed that this device has, and has shown. */
function notesReceipt(conv: string): Receipt {
  const here = encDevice(), mark = notesShownHere() // shown here, not the shared read mark
  let delivered = 0, read = 0
  for (const d of thread(conv)) {
    if (!d.dev || d.dev === here || d.pending || d.opening || (d.kind !== 14 && d.kind !== 15)) continue
    if (d.at > delivered) delivered = d.at
    if (d.at <= mark && d.at > read) read = d.at
  }
  return { delivered, read, threads: {} }
}

/** The conversations I write a receipt for now, with what this device knows there. */
function wanted(): Map<string, Receipt> {
  const out = new Map<string, Receipt>()
  const mine = me()
  if (!mine || reading()) return out
  const since = nowS() - WEEK
  for (const t of threads()) {
    if (!t.conv.startsWith('n:') || isNotes(t.conv)) continue
    const r = peopleReceipt(t.conv)
    if (r.delivered >= since) out.set(t.conv, r)
  }
  const nc = notesConv()
  if (encDevice()) { const r = notesReceipt(nc); if (r.delivered >= since) out.set(nc, r) }
  const groups = new Set<string>()
  for (const e of all(mine)) {
    if ((e.kind !== 9 && e.kind !== 1111) || e.pubkey === mine || e.pending || e.created_at < since) continue
    const h = hOf(e)
    if (h) groups.add(h)
  }
  for (const h of groups) {
    const g = group(h)
    if (!g || !g.members.has(mine) || g.members.size > RECEIPTS_MAX_MEMBERS || !groupEncrypts(h)) continue
    out.set('g:' + h, { ...myReceipt(h), threads: {} })
  }
  return out
}

/** Mine, raised to what my other devices said there and to what this device sent before; read off
 *  when the setting says so; at most 20 threads. */
function raised(conv: string, now: Receipt): Receipt {
  let r = now
  const others = privReceiptsIn(conv)[me()]
  if (others) r = mergeReceipt(others.read === 'off' ? { ...others, read: 0 } : others, r)
  const s = sent[conv]
  if (s) r = mergeReceipt(s.read === 'off' ? { ...s, read: 0 } : s, r)
  return { ...r, read: off() && !isNotes(conv) ? 'off' : r.read, threads: {} } // no thread tags in a private receipt (vectors); Notes: never off
}

const timers = new Map<string, ReturnType<typeof setTimeout>>()
const lastWrite = new Map<string, number>()
const queue: string[] = []
let lastAny = 0
let pumping: ReturnType<typeof setTimeout> | undefined

function scan() {
  if (!loaded) return
  for (const [conv, r] of wanted()) schedule(conv, r)
}

function schedule(conv: string, now: Receipt) {
  if (timers.has(conv) || queue.includes(conv)) return
  if (!receiptMovesForward(sent[conv], raised(conv, now))) return
  const wait = Math.max(3000, (lastWrite.get(conv) ?? 0) + 10_000 - Date.now())
  timers.set(conv, setTimeout(() => { timers.delete(conv); queue.push(conv); pump() }, wait))
}

function pump() { // at most one conversation per second
  if (pumping) return
  const conv = queue.shift()
  if (!conv) return
  const wait = Math.max(0, lastAny + 1000 - Date.now())
  pumping = setTimeout(() => { pumping = undefined; void write(conv).finally(pump) }, wait)
}


async function write(conv: string) {
  const now = wanted().get(conv)
  if (!now) return
  const r = raised(conv, now)
  if (!receiptMovesForward(sent[conv], r)) return
  let ok = false
  if (conv.startsWith('g:')) {
    const h = conv.slice(2)
    try { await enqueue('groups', { kind: PRIV_RECEIPT_KIND, content: '', tags: privReceiptTags([['h', h]], r) }); ok = true } catch { /* refused here (guest mode): none */ }
  } else ok = await sendReceipt(conv, r)
  lastAny = Date.now(); lastWrite.set(conv, lastAny)
  if (!ok) return // not now (held, no key, the way undecided): the next change tries again
  sent = { ...sent, [conv]: r }
  void kvSet(KV_SENT, sent)
}

let listening = false
export async function startPrivReceipts() {
  if (owner === me()) return
  owner = me()
  loaded = false; sent = {}
  for (const t of timers.values()) clearTimeout(t)
  timers.clear(); lastWrite.clear(); queue.length = 0
  if (!listening) {
    listening = true
    let t: ReturnType<typeof setTimeout> | null = null
    subscribe(() => { t ??= setTimeout(() => { t = null; scan() }, 500) })
  }
  await readReady
  await loadPrivReceipts()
  sent = (await kvGet<Record<string, Receipt>>(KV_SENT)) ?? {}
  // my other devices' receipts (my own copies) come with the conversations: a first look after they had time
  setTimeout(() => { loaded = true; scan() }, 5000)
}

/** demo tests: what this device sent last, per conversation */
export const privSentAll = () => sent
