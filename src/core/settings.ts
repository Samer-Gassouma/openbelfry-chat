// My settings kept across my devices (docs/receipts.md §5, PRIV-37): one replaceable kind 30078 on the
// community relay, d = belfry:settings, content = NIP-44 to my own account key through the signer, as
// belfry:read. {"v": 1, "read_receipts": true | false}; keys this build doesn't know are kept on rewrite.
// Read receipts, on by default. Off works both ways: my devices send read "off" (delivered still goes),
// my e-mails carry ["receipts","off"] (no picture), and I see no blue on my own messages. Guests keep
// the setting on this device only.
import { kvGet, kvSet } from './db'
import { outsideOn } from './access'
import { decide, mergePeople, readPeople, type OutsidePeople, type OutsideState } from './outsidecore'
import { isGuest } from './invite'
import { reading } from './guestmode'
import { addEvents, all, dropOutbox, outboxItems, subscribe, touch } from './store'
import { currentSigner, enqueue, isLocalOnly, me, onEose } from './sync'

export const SETTINGS_D = 'belfry:settings'
const KV = 'belfry-settings'

interface Kept { at: number; id: string; raw: Record<string, unknown>; /** changed here, not written yet (the signer was away): written when it can be */ pending?: boolean }
let kept: Kept = { at: 0, id: '', raw: {} }
let owner = ''
const done = new Set<string>()

/** Read receipts (default on). */
export const readReceipts = (): boolean => kept.raw.read_receipts !== false
export const readReceiptsOff = () => !readReceipts()

const shared = () => !reading() && !isGuest(me())
const dOf = (e: { tags: string[][] }) => e.tags.find((t) => t[0] === 'd')?.[1]

/** Outside people (message requests): what I decided about each (outsidecore.ts). */
export const outsidePeople = (): OutsidePeople => readPeople(kept.raw.outside_people)
/** Accept, Delete (UPTO: the newest of their messages shown) or Block an outside person: kept here
 *  at once, then my settings event goes out. Block is this one call, so a NIP-51 mute list can be
 *  added here later without changing the shape (the lead, 13 Dec). */
export async function decideOutside(key: string, s: OutsideState, upto?: number) {
  const people = decide(outsidePeople(), key, s, Math.floor(Date.now() / 1000), upto)
  kept = { ...kept, raw: { ...kept.raw, v: 1, outside_people: people }, at: Math.max(kept.at + 1, Math.floor(Date.now() / 1000)), pending: true }
  touch()
  void kvSet(KV, kept)
  await writePending()
}

/** Change read receipts: kept here at once, then my settings event goes out (the outbox). */
export async function setReadReceipts(on: boolean) {
  const raw = { ...kept.raw, v: 1, read_receipts: on } // unknown keys kept
  kept = { ...kept, raw, at: Math.max(kept.at + 1, Math.floor(Date.now() / 1000)), pending: true }
  touch()
  void kvSet(KV, kept)
  await writePending()
}
/** My setting changed here and not written yet: encrypted to myself and queued (the outbox sends it
 *  when it can). The signer away: tried again at the next connection (as Android's wake). */
async function writePending() {
  if (!kept.pending || !shared() || !me()) return // a guest: this device only
  let content: string
  try { content = await currentSigner().encrypt(me(), JSON.stringify(kept.raw)) } catch { return }
  for (const o of outboxItems()) if (o.kind === 30078 && o.status === 'queued' && !o.tries && o.tags.some((t) => t[0] === 'd' && t[1] === SETTINGS_D)) await dropOutbox(o.localId)
  try { await enqueue('main', { kind: 30078, content, tags: [['d', SETTINGS_D]] }) } catch { return /* guest mode: this device only */ }
  kept = { ...kept, pending: false }
  void kvSet(KV, kept)
}

let scanning = false
async function scan() {
  if (scanning) return
  scanning = true
  try {
    const mine = me()
    if (!mine) return
    for (const e of all(mine)) {
      if (e.kind !== 30078 || e.pubkey !== mine || e.pending || done.has(e.id) || dOf(e) !== SETTINGS_D) continue
      done.add(e.id)
      const older = e.created_at < kept.at || (e.created_at === kept.at && e.id >= kept.id && !!kept.id)
      // an older copy changes nothing, except outside_people: merged per person (vectors/outside-requests.json;
      // a device that wrote before it saw another's choice must not undo it). Only where outside messages are on.
      if (older && !outsideOn()) continue
      let raw: unknown
      try { raw = JSON.parse(await currentSigner().decrypt(mine, e.content)) } catch { continue }
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue
      const people = mergePeople(readPeople(kept.raw.outside_people), readPeople((raw as Record<string, unknown>).outside_people))
      const withPeople = (r: Record<string, unknown>) => (Object.keys(people).length ? { ...r, outside_people: people } : r)
      if (older) { kept = { ...kept, raw: withPeople(kept.raw) }; void kvSet(KV, kept); touch(); continue }
      kept = { at: e.created_at, id: e.id, raw: withPeople(raw as Record<string, unknown>) } // newest wins (ties: the lower id, as iOS)
      void kvSet(KV, kept)
      touch()
    }
  } finally { scanning = false }
}

let listening = false
export async function startSettings() {
  if (owner === me()) return
  owner = me(); kept = { at: 0, id: '', raw: {} }; done.clear()
  if (!listening) {
    listening = true
    onEose((t) => { if (t === 'main') void scan().then(writePending) })
    let t: ReturnType<typeof setTimeout> | null = null
    subscribe(() => { t ??= setTimeout(() => { t = null; void scan() }, 400) })
  }
  const k = await kvGet<Kept>(KV).catch(() => undefined)
  if (k && typeof k === 'object' && k.raw) { kept = k; touch() }
  if (isLocalOnly()) return
  void scan()
}

/** demo tests */
export const settingsNow = () => kept.raw
/** demo tests: my settings event as a phone of mine wrote it (JSON encrypted to myself, dated AT). */
export async function demoPhoneSettings(json: string, at: number) {
  const s = currentSigner()
  const ev = await s.sign({ kind: 30078, created_at: at, tags: [['d', SETTINGS_D]], content: await s.encrypt(me(), json) })
  addEvents([ev])
}
