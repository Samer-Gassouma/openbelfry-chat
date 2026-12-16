// Outside messages (docs/outside-messages.md; Messages v67 boards messages/outside-*): people on
// any Nostr app write to a member at name@domain; the belfry carries it (not end to end, MSG-98).
// This file: the belfry's endpoints (NIP-98 by the account key). A device never asks a public relay
// and never fetches an outside picture: the profile and its picture come through the belfry (PRIV-21).
import { BELFRY } from '../config'
import { outsideOn } from './access'
import { isGuest } from './invite'
import { agentOwner } from './access'
import { signedFetch } from './sync'
import { me } from './sync'
import { touch } from './store'

export interface OutsideProfile { pubkey: string; name?: string; about?: string; picture?: string; nip05?: string }
export interface Lookup extends OutsideProfile { relays: string[]; inside: boolean }

/** Outside conversations for this account: the belfry has them on, and I am a member (never a guest or an agent). */
export const outsideHere = () => outsideOn() && !!me() && !isGuest(me()) && !agentOwner(me())

class Failed extends Error { constructor(public code: string, words: string) { super(words) } }
const LOOKUP_WORDS: Record<string, string> = {
  unknown: 'No one on Nostr has this address.',
  invalid: 'This isn’t an address to write to.',
  too_many: 'Too many searches. Try again in a minute.',
  unreachable: 'Their server didn’t answer. Try again in a moment.',
  off: 'People outside can’t be written to from here.',
}
async function call<T>(path: string, method: string, body?: unknown): Promise<T> {
  let r: Response
  try { r = await signedFetch(`${BELFRY.api}${path}`, method, body) } catch { throw new Failed('offline', 'No connection to the belfry. Try again.') }
  const j = (await r.json().catch(() => ({}))) as { error?: string } & T
  if (!r.ok) { const c = String(j.error || r.status); throw new Failed(c, LOOKUP_WORDS[c] ?? 'Not done: try again.') }
  return j
}

// ---- profiles (kept a day here; the belfry keeps its own copy too) ----
const profiles = new Map<string, { p: OutsideProfile | null; at: number }>()
const asking = new Set<string>()
const triedAt = new Map<string, number>()
const DAY = 86_400_000, HOUR = 3_600_000
const HEX = /^[0-9a-f]{64}$/
/** What to show of outside person PK; undefined while it is asked (a redraw follows). */
export function outsideProfile(pk: string): OutsideProfile | null | undefined {
  const c = profiles.get(pk)
  if (c && Date.now() - c.at < (c.p ? DAY : HOUR)) return c.p
  // a failed ask waits a minute like any other: set at the start of each try (no loop of asks from
  // each redraw while the belfry is unreachable; the lesson of cohost.ts 3cb8e28)
  if ((triedAt.get(pk) ?? 0) > Date.now() - 60_000) return c?.p
  if (!asking.has(pk) && HEX.test(pk) && outsideHere()) {
    triedAt.set(pk, Date.now())
    asking.add(pk)
    call<OutsideProfile>(`/outside-profile?pubkey=${pk}`, 'GET')
      .then((p) => profiles.set(pk, { p: { pubkey: pk, name: clean(p.name, 80), about: clean(p.about, 300), picture: ownPicture(p.picture), nip05: clean(p.nip05, 120) }, at: Date.now() }))
      .catch((e) => { if (e instanceof Failed && e.code === 'unknown') profiles.set(pk, { p: null, at: Date.now() }) })
      .finally(() => { asking.delete(pk); touch() })
  }
  return c?.p
}
const clean = (s: unknown, n: number) => (typeof s === 'string' && s.trim() ? s.trim().replace(/\s+/g, ' ').slice(0, n) : undefined)
/** Only the belfry's image proxy: never a picture from anywhere else (PRIV-21). */
function ownPicture(u: unknown): string | undefined {
  if (typeof u !== 'string') return undefined
  try { const x = new URL(u); const api = new URL(BELFRY.api); return x.protocol === 'https:' && x.host === api.host && x.pathname.startsWith('/api/v1/link-preview/image/') ? x.href : undefined } catch { return undefined }
}
/** The name shown for an outside person: never an npub or a key as text. */
export function outsideName(pk: string): string {
  const p = outsideProfile(pk)
  return p?.name || p?.nip05 || 'Someone on Nostr'
}

/** New message: who an address is (name@domain, a domain, an npub, a hex key). */
export async function lookupOutside(address: string): Promise<Lookup> {
  const l = await call<Lookup>('/outside-lookup', 'POST', { address: address.trim() })
  if (!HEX.test(l.pubkey)) throw new Failed('invalid', LOOKUP_WORDS.invalid)
  const p = { pubkey: l.pubkey, name: clean(l.name, 80), about: clean(l.about, 300), picture: ownPicture(l.picture), nip05: clean(l.nip05, 120) }
  if (!l.inside) profiles.set(l.pubkey, { p, at: Date.now() })
  return { ...p, relays: Array.isArray(l.relays) ? l.relays : [], inside: l.inside === true }
}
/** An address New message should ask the belfry about: name@another-domain, a bare domain, an npub. */
export const looksOutside = (v: string) => /^npub1[02-9ac-hj-np-z]{58}$/.test(v.trim()) || /^[^@\s]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(v.trim()) || /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(v.trim())

// ---- Me › Privacy: People outside can message me ----
export interface OutsideSwitch { on: boolean; available: boolean; address: string }
export const readOutsideSwitch = () => call<OutsideSwitch>('/outside-messages', 'POST', {})
export const setOutsideSwitch = (on: boolean) => call<OutsideSwitch>('/outside-messages', 'POST', { on })
