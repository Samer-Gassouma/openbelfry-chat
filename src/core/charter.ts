// The charter (iOS SPEC 19.32, the owner's canvas "Charter", 2026-11-16): a short list of
// agreements every person ticks for themselves. It reuses the to-do list of one NIP-29 group so
// no new kind is needed.
//  - Where: the group `charter` on the groups relay, made by the steward who writes the first
//    agreement (9007, then 9002 name "Charter", open). Never listed as a channel or a group.
//  - An agreement = kind 2100 in that group, content = its title (≤ 300), tags = the to-do list's
//    ["t", listIdFor("charter")], ["h","charter"], ["each","1"], ["order","<int>"], optional
//    ["about","<one line ≤ 200>"]. Only a belfry admin's 2100 with each = 1 counts.
//  - A change = 2101 ["e",id],["action","edit"] by a belfry admin: content = the full title, the
//    full about / order tags (latest wins; a missing about empties it; a missing order keeps the
//    place). A changed title or explanation makes that edit's time the agreement's text time.
//    Removal = 2101 action delete by a belfry admin.
//  - A person's agreement = their own 2101 done (undone takes it back), latest per author wins;
//    agreed when it is done and not older than the text time; a done before it is stale: that
//    person is asked again, for that rule only (the owner's decision). A new or changed rule never
//    stops anyone from posting: Home reminds them.
//  - Order: order ascending (none last), then the 2100's created_at, then id.
//  - ONB-102 (server docs/charter.md, 2026-12-15; vectors: server services/onboarding/tests/data/charter.json
//    reaction_cases): a tick is a NIP-25 reaction, kind 7, content 👍 (or +), e = the agreement (the LAST e
//    tag), p = its author, k 2100 (or no k), h charter. Un-ticking = a kind 5 by the same person deleting it
//    (e = the reaction, k 7 or no k, h charter). The older 2101 done / undone still count: per person the
//    newest of a 2101, a reaction and a reaction's deletion decides. Writers send only the reaction; when
//    my only tick is an old 2101 done, un-ticking sends a 2101 undone.
import { keptGet, keptSet } from './keep'
import { belfryFetch } from './net'
import { BELFRY } from '../config'
import { belfryAdminKeys } from './access'
import { group, listIdFor } from './model'
import { isBelfryAdmin } from './people'
import { CHARTER_ID } from './places'
import { all, dropOutbox, touch, type Ev } from './store'
import { enqueue, isLocalOnly, me } from './sync'

export interface Agreement {
  id: string
  title: string
  about: string
  order: number
  author: string
  addedAt: number
  /** When its text (title or explanation) last changed: its 2100, or a steward's edit. */
  textAt: number
  /** People whose latest tick is done and not older than textAt → when. */
  agreed: Map<string, number>
  /** People who had agreed before the text changed (they are asked again). */
  stale: Set<string>
  /** Each person's reactions not taken back (what un-ticking deletes), oldest first. */
  reactions: Map<string, string[]>
  pending: boolean
}

const tag = (e: Ev, k: string) => e.tags.find((t) => t[0] === k)?.[1]
const byTime = (a: Ev, b: Ev) => a.created_at - b.created_at || (a.id < b.id ? -1 : 1)
const units = (s: string, n: number) => s.slice(0, n)
const NONE = Number.MAX_SAFE_INTEGER

/** The charter's agreements from EVENTS, ADMINS = the belfry's admins' keys (pure; tested against
 *  the iOS vector vectors/charter.json). */
export function parseCharter(events: Ev[], admins: (pk: string) => boolean): Agreement[] {
  const listId = listIdFor(CHARTER_ID)
  const evs = events.filter((e) => tag(e, 'h') === CHARTER_ID && (((e.kind === 2100 || e.kind === 2101) && tag(e, 't') === listId) || e.kind === 7 || e.kind === 5)).sort(byTime)
  const rules = new Map<string, Agreement>()
  const ticks = new Map<string, Map<string, { on: boolean; at: number }>>()
  const setTick = (rid: string, pk: string, on: boolean, at: number) => {
    let m = ticks.get(rid)
    if (!m) ticks.set(rid, (m = new Map()))
    const was = m.get(pk)
    if (!was || at >= was.at) m.set(pk, { on, at })
  }
  // ONB-102: reactions (👍 / + with k 2100 or none; the target is the last e) and their deletions (k 7 or none, same author)
  const lastE = (e: Ev) => [...e.tags].reverse().find((t) => t[0] === 'e')?.[1]
  const isTick = (e: Ev) => e.kind === 7 && (e.content === '👍' || e.content === '+') && ((tag(e, 'k') ?? '2100') === '2100')
  const reactionById = new Map<string, Ev>()
  for (const e of evs) if (isTick(e)) reactionById.set(e.id, e)
  const deletedAt = new Map<string, number>() // reaction id → when its author deleted it
  for (const e of evs) {
    if (e.kind !== 5 || (tag(e, 'k') ?? '7') !== '7') continue
    for (const t of e.tags) if (t[0] === 'e') { const r = reactionById.get(t[1]); if (r && r.pubkey === e.pubkey && !deletedAt.has(r.id)) deletedAt.set(r.id, e.created_at) }
  }
  for (const e of evs) {
    if (e.kind === 5) continue
    if (e.kind === 7) {
      if (!isTick(e)) continue
      const rid = lastE(e)
      if (!rid || !rules.has(rid)) continue
      setTick(rid, e.pubkey, true, e.created_at)
      const del = deletedAt.get(e.id)
      if (del !== undefined) setTick(rid, e.pubkey, false, del)
      else { const r = rules.get(rid)!; r.reactions.set(e.pubkey, [...(r.reactions.get(e.pubkey) ?? []), e.id]) }
      continue
    }
    if (e.kind === 2100) {
      if (tag(e, 'each') !== '1' || !admins(e.pubkey) || rules.has(e.id)) continue
      const title = units(e.content.trim(), 300)
      if (!title) continue
      const o = Number.parseInt(tag(e, 'order') ?? '', 10)
      rules.set(e.id, { id: e.id, title, about: units((tag(e, 'about') ?? '').trim(), 200), order: Number.isFinite(o) ? o : NONE, author: e.pubkey, addedAt: e.created_at, textAt: e.created_at, agreed: new Map(), stale: new Set(), reactions: new Map(), pending: !!e.pending })
      continue
    }
    const r = rules.get(tag(e, 'e') ?? '')
    if (!r) continue
    const a = tag(e, 'action') ?? ''
    if (a === 'edit') {
      if (!admins(e.pubkey)) continue
      const title = units(e.content.trim(), 300)
      const about = units((tag(e, 'about') ?? '').trim(), 200)
      if (title && (title !== r.title || about !== r.about)) { r.title = title; r.about = about; r.textAt = e.created_at }
      const o = Number.parseInt(tag(e, 'order') ?? '', 10)
      if (Number.isFinite(o)) r.order = o
    } else if (a === 'delete') {
      if (admins(e.pubkey)) { rules.delete(r.id); ticks.delete(r.id) }
    } else if (a === 'done' || a === 'undone') {
      setTick(r.id, e.pubkey, a === 'done', e.created_at)
    }
  }
  const out = [...rules.values()]
  for (const r of out) for (const [pk, t] of ticks.get(r.id) ?? []) if (t.on) { if (t.at >= r.textAt) r.agreed.set(pk, t.at); else r.stale.add(pk) }
  return out.sort((a, b) => a.order - b.order || a.addedAt - b.addedAt || (a.id < b.id ? -1 : 1))
}

let cacheList: Ev[] | undefined, cacheAdmins = '', cache: Agreement[] = []
/** The agreements on this device, in the stewards' order. */
export function charter(): Agreement[] {
  const evs = all(me()) // a new array whenever the log changes
  const admins = belfryAdminKeys().join(',')
  if (evs !== cacheList || admins !== cacheAdmins) { cache = parseCharter(evs, isBelfryAdmin); cacheList = evs; cacheAdmins = admins }
  return cache
}
/** The charter's group exists on this device (a steward made it). */
export const charterExists = () => !!group(CHARTER_ID)?.known || charter().length > 0
/** The rules I haven't agreed to (or agreed to before their text changed). */
export const toAgree = (pk = me()) => charter().filter((r) => !r.agreed.has(pk))
/** When I agreed to the last rule I ticked, while I have agreed to all of them. */
export function agreedAt(pk = me()): number | undefined {
  const list = charter()
  if (!list.length || list.some((r) => !r.agreed.has(pk))) return undefined
  return Math.max(...list.map((r) => r.agreed.get(pk)!))
}
export const isStale = (r: Agreement, pk = me()) => r.stale.has(pk) && !r.agreed.has(pk)

/** The charter's to-do list id: sha256hex("osv-village:charter")[:16] = d93ecde52eff27c7. */
export const listIdForCharter = () => listIdFor(CHARTER_ID)
const tags = () => [['t', listIdFor(CHARTER_ID)], ['h', CHARTER_ID], ['each', '1']]
const aboutTag = (about: string) => { const a = units(about.trim(), 200); return a ? [['about', a]] : [] }

/** A steward writes an agreement; the first one makes the charter's group. */
export async function addAgreement(title: string, about: string) {
  if (!charterExists()) {
    await enqueue('groups', { kind: 9007, tags: [['h', CHARTER_ID]] })
    await enqueue('groups', { kind: 9002, tags: [['h', CHARTER_ID], ['name', 'Charter'], ['about', 'The agreements everyone here ticks.'], ['open']] })
  }
  const order = Math.max(0, ...charter().map((r) => (r.order === NONE ? 0 : r.order + 1)))
  await enqueue('groups', { kind: 2100, content: units(title.trim(), 300), tags: [...tags(), ...aboutTag(about), ['order', String(order)]] })
}
/** A steward's change: the full text, explanation and place (latest wins). */
export const editAgreement = (r: Agreement, title: string, about: string, order = r.order) =>
  enqueue('groups', { kind: 2101, content: units(title.trim(), 300), tags: [['e', r.id], ['action', 'edit'], ...tags(), ...aboutTag(about), ...(order === NONE ? [] : [['order', String(order)]])] })
export const removeAgreement = (r: Agreement) => enqueue('groups', { kind: 2101, content: '', tags: [['e', r.id], ['action', 'delete'], ...tags()] })
/** My own tick (ONB-102: a 👍 reaction), or taking it back: a kind 5 deleting my reactions; when my only
 *  tick is an old 2101 done, a 2101 undone. A reaction still in the outbox is simply dropped from it. */
export async function agree(r: Agreement, on: boolean) {
  if (on) return enqueue('groups', { kind: 7, content: '👍', tags: [['e', r.id], ['p', r.author], ['k', '2100'], ['h', CHARTER_ID]] })
  const mine = r.reactions.get(me()) ?? []
  const held = all(me()).filter((e) => !!e.pending && mine.includes(e.id))
  for (const e of held) await dropOutbox(e.id)
  const sent = mine.filter((id) => !held.some((e) => e.id === id))
  if (sent.length) return enqueue('groups', { kind: 5, content: '', tags: [...sent.map((id) => ['e', id]), ['k', '7'], ['h', CHARTER_ID]] })
  if (held.length) touch()
  // nothing of mine left to delete, yet still ticked: an older 2101 done counts, so a 2101 undone takes it back
  if (charter().find((x) => x.id === r.id)?.agreed.has(me())) return enqueue('groups', { kind: 2101, content: '', tags: [['e', r.id], ['action', 'undone'], ...tags()] })
}
/** Move R up or down one place: every rule gets its place written once (0, 1, 2…). */
export async function moveAgreement(r: Agreement, by: -1 | 1) {
  const list = charter()
  const i = list.findIndex((x) => x.id === r.id)
  const j = i + by
  if (i < 0 || j < 0 || j >= list.length) return
  const next = [...list]
  ;[next[i], next[j]] = [next[j], next[i]]
  for (let k = 0; k < next.length; k++) if (next[k].order !== k) await editAgreement(next[k], next[k].title, next[k].about, k)
}

/** Whether the belfry says it has a charter (belfry.json `charter`), for people who can't read
 *  the group (guests): undefined when the belfry doesn't say. */
let remoteCharter: { agreements: RemoteAgreement[] } | null = null
export interface RemoteAgreement { id: string; title: string; about: string; order: number }
/** Guests and applicants read the charter from the belfry (GET /api/v1/charter: it reads the group
 *  for them). Demo: the device's own. */
/** FROM_BELFRY: ask the belfry even before signing in (the application form, Login.tsx). */
export async function loadRemoteCharter(fromBelfry = false): Promise<RemoteAgreement[]> {
  if (isLocalOnly() && !fromBelfry) { remoteCharter = { agreements: charter().map((r) => ({ id: r.id, title: r.title, about: r.about, order: r.order })) }; touch(); return remoteCharter.agreements }
  try {
    const r = await belfryFetch(`${BELFRY.api}/charter`)
    if (!r.ok) return remoteCharter?.agreements ?? []
    const d = (await r.json()) as { agreements?: unknown }
    const list = (Array.isArray(d.agreements) ? d.agreements : []).filter((a): a is RemoteAgreement => !!a && typeof a === 'object' && typeof (a as RemoteAgreement).id === 'string' && typeof (a as RemoteAgreement).title === 'string')
      .map((a) => ({ id: a.id, title: String(a.title).slice(0, 300), about: String(a.about ?? '').slice(0, 200), order: Number(a.order) || 0 }))
    remoteCharter = { agreements: list }
    keptSet('charter', list)
    touch()
    return list
  } catch {
    // UI-72: the charter kept from the last time, never "no agreements" because the belfry is away
    const kept = remoteCharter?.agreements ?? await keptGet<RemoteAgreement[]>('charter')
    if (kept) { remoteCharter = { agreements: kept }; touch(); return kept }
    if (isLocalOnly()) { remoteCharter = { agreements: charter().map((r) => ({ id: r.id, title: r.title, about: r.about, order: r.order })) }; touch(); return remoteCharter.agreements } // demo: the device's own
    throw new Error('No connection to the belfry: the charter could not be read. Try again.')
  }
}
export const remoteAgreements = () => remoteCharter?.agreements
