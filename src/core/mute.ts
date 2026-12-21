// NIP-51 mute list (kind 10000): the pubkeys I muted, kept as a replaceable event so every device
// of mine sees the same list. Applied across channels and DMs.
import { kvGet, kvSet } from './db'
import { all, dropOutbox, outboxItems, subscribe, touch } from './store'
import { enqueue, isLocalOnly, me, onEose } from './sync'

const KIND = 10000
const KV = 'belfry-mute'
const HEX = /^[0-9a-f]{64}$/

interface Kept { at: number; id: string; list: string[]; pending?: boolean }
let kept: Kept = { at: 0, id: '', list: [] }
let muted = new Set<string>()
let owner = ''
let listening = false
let timer: ReturnType<typeof setTimeout> | null = null

const pTags = (e: { tags: string[][] }) => e.tags.filter((t) => t[0] === 'p' && typeof t[1] === 'string' && HEX.test(t[1])).map((t) => t[1])
const newer = (e: { created_at: number; id: string }, at: number, id: string) => e.created_at > at || (e.created_at === at && (!!id && e.id < id))

function loadFromStore() {
  const mine = me()
  if (!mine) return
  let best: { created_at: number; id: string; tags: string[][] } | undefined
  for (const e of all(mine)) {
    if (e.kind !== KIND || e.pubkey !== mine || e.pending) continue
    if (!best || newer(e, best.created_at, best.id)) best = e
  }
  if (!best || !newer(best, kept.at, kept.id)) return
  kept = { at: best.created_at, id: best.id, list: pTags(best) }
  muted = new Set(kept.list)
  void kvSet(KV, kept)
  touch()
}

async function publish() {
  if (!kept.pending || !me()) return
  const tags = [...muted].sort().map((p) => ['p', p])
  for (const o of outboxItems()) if (o.kind === KIND && o.status === 'queued' && !o.tries) await dropOutbox(o.localId)
  try { await enqueue('main', { kind: KIND, content: '', tags }) } catch { return }
  kept = { ...kept, pending: false }
  void kvSet(KV, kept)
}

export function isMuted(pk: string): boolean { return muted.has(pk) }
export function mutedPubkeys(): string[] { return [...muted] }

export async function setMuted(pk: string, on: boolean) {
  if (!HEX.test(pk) || !me()) return
  if (on ? muted.has(pk) : !muted.has(pk)) return
  const next = new Set(muted)
  if (on) next.add(pk); else next.delete(pk)
  muted = next
  kept = { at: Math.max(kept.at + 1, Math.floor(Date.now() / 1000)), id: kept.id, list: [...muted], pending: true }
  touch()
  void kvSet(KV, kept)
  if (isLocalOnly()) { kept = { ...kept, pending: false }; void kvSet(KV, kept); return }
  await publish()
}

export async function startMute() {
  if (owner === me()) return
  owner = me(); kept = { at: 0, id: '', list: [] }; muted = new Set()
  if (!listening) {
    listening = true
    onEose((t) => { if (t === 'main') { loadFromStore(); void publish() } })
    subscribe(() => { timer ??= setTimeout(() => { timer = null; loadFromStore() }, 400) })
  }
  const k = await kvGet<Kept>(KV).catch(() => undefined)
  if (k && typeof k === 'object' && Array.isArray(k.list)) { kept = k; muted = new Set(k.list.filter((x): x is string => typeof x === 'string' && HEX.test(x))); touch() }
  if (isLocalOnly()) return
  loadFromStore()
  if (kept.pending) void publish()
}
