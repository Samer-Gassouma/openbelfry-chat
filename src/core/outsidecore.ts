// Message requests for outside conversations (docs/outside-messages.md, MSG-99; boards
// messages/outside-requests*, Messages v67): what the member decided about each outside person,
// kept in their encrypted settings (belfry:settings, settings.ts) so every device of theirs, the
// phones too, shows the same. PROPOSED to the lead, 13 Dec: vectors/outside-requests.json.
//
// belfry:settings gains   "outside_people": { "<hex key>": { "s": "accepted" | "deleted" | "blocked", "at": <unix>, "upto"?: <unix> } }
//  - accepted: their messages show as a conversation.
//  - deleted: their messages dated ≤ upto are gone; a later one is a new request.
//  - blocked: nothing from them shows, ever (until the member changes it: a newer entry).
//  - no entry: a request, unless I wrote to them first (my own message in the conversation).
// Merge across devices: per key, the entry with the greater "at" wins (equal: blocked > deleted >
// accepted). At most 2000 entries: the oldest "deleted" ones go first, then the oldest accepted;
// blocked entries are never dropped.

export type OutsideState = 'accepted' | 'deleted' | 'blocked'
export interface OutsideEntry { s: OutsideState; at: number; upto?: number }
export type OutsidePeople = Record<string, OutsideEntry>
export type Place = 'conversation' | 'request' | 'hidden'

const HEX = /^[0-9a-f]{64}$/
const RANK: Record<OutsideState, number> = { accepted: 0, deleted: 1, blocked: 2 }
export const MAX_ENTRIES = 2000

/** A stored value read leniently: unknown or malformed entries are left out (never thrown). */
export function readPeople(v: unknown): OutsidePeople {
  const out: OutsidePeople = {}
  if (!v || typeof v !== 'object' || Array.isArray(v)) return out
  for (const [k, e] of Object.entries(v as Record<string, unknown>)) {
    if (!HEX.test(k) || !e || typeof e !== 'object') continue
    const { s, at, upto } = e as { s?: unknown; at?: unknown; upto?: unknown }
    if ((s !== 'accepted' && s !== 'deleted' && s !== 'blocked') || typeof at !== 'number' || !Number.isFinite(at)) continue
    out[k] = s === 'deleted' && typeof upto === 'number' && Number.isFinite(upto) ? { s, at, upto } : { s, at }
  }
  return out
}

const wins = (a: OutsideEntry, b: OutsideEntry) => (a.at !== b.at ? a.at > b.at : RANK[a.s] >= RANK[b.s])

/** Two devices' maps as one. */
export function mergePeople(a: OutsidePeople, b: OutsidePeople): OutsidePeople {
  const out: OutsidePeople = { ...a }
  for (const [k, e] of Object.entries(b)) if (!out[k] || !wins(out[k], e)) out[k] = e
  return prune(out)
}

/** Over MAX_ENTRIES: the oldest deleted entries go first, then the oldest accepted; blocked stay. */
export function prune(p: OutsidePeople): OutsidePeople {
  const keys = Object.keys(p)
  if (keys.length <= MAX_ENTRIES) return p
  const order = keys.filter((k) => p[k].s !== 'blocked').sort((x, y) => (RANK[p[y].s] - RANK[p[x].s]) || (p[x].at - p[y].at))
  const out = { ...p }
  for (const k of order.slice(0, keys.length - MAX_ENTRIES)) delete out[k]
  return out
}

/** Where a message from outside person KEY, dated AT, goes. I_WROTE: I sent a message in this conversation. */
export function placeOf(p: OutsidePeople, key: string, at: number, iWrote: boolean): Place {
  const e = p[key]
  if (e?.s === 'blocked') return 'hidden'
  if (e?.s === 'deleted' && at <= (e.upto ?? e.at)) return 'hidden'
  if (e?.s === 'accepted' || iWrote) return 'conversation'
  return 'request'
}

/** The member's choice now. Delete: everything dated up to UPTO (the newest message shown) goes. */
export function decide(p: OutsidePeople, key: string, s: OutsideState, now: number, upto?: number): OutsidePeople {
  const at = Math.max(now, (p[key]?.at ?? 0) + 1)
  return prune({ ...p, [key]: s === 'deleted' ? { s, at, upto: upto ?? now } : { s, at } })
}
