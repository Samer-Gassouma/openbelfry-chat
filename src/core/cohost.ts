// Co-host invitations, the invitee's side, in one place (docs/checkin.md "Co-host invitations";
// Events canvas v24: events/cohost-cal-many, -list, -list-swipe, -list-undo, -list-open, -cal-laptop,
// -list-laptop; events/cohost-banner). Every pending invitation comes from
// GET /me/cohost-invites (soonest first), so Calendar shows them where people look, not only on
// the event's own page (Xavier on votc, 15 Dec: 8 invitations he could not find). One state for
// Calendar's Invited and the event's banner: what was answered here, what this device
// ignores (nothing sent), what a swipe holds for Undo and what the belfry refused.
import { BELFRY, getBackend } from '../config'
import { reading } from './guestmode'
import { touch } from './store'
import { isLocalOnly, me, signedFetch } from './sync'
import { refreshEvent } from './events'
import { heldDecisions, holdDecision } from './requests'

export interface CohostInvite {
  id: string; d: string; link: string; title: string; start: string | null; url?: string
  by: { name?: string; slug?: string; picture?: string } | null; at: string | number | null
}

/** Fixed words per error code (never the server's text). */
export const COHOST_ERRORS: Record<string, string> = {
  no_invite: 'This invitation is no longer open.',
  event_over: 'This event is over.',
  cancelled: 'This event was cancelled.',
  archived: 'This event is archived.',
  not_member: 'Only members of the community can co-host.',
  relay: 'The belfry could not make you a co-host just now. Try again.',
  offline: 'No connection to the belfry. Try again when you are back online.',
}
export const cohostError = (code: string) => COHOST_ERRORS[code] ?? 'That did not work. Try again.'

// ---- what the belfry says ---------------------------------------------------------------------

let list: CohostInvite[] = []
let owner = ''
let at = 0
let asking = false
const fresh = (x: unknown): x is CohostInvite => {
  const v = x as CohostInvite
  return !!v && typeof v.id === 'string' && typeof v.d === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(v.d) && typeof v.title === 'string'
    && (typeof v.link !== 'string' || /^[A-Za-z0-9_-]{1,120}$/.test(v.link))
}
/** Ask the belfry again (at most once a minute unless FORCE). A guest who is only reading has none. */
export async function loadCohostInvites(force = false): Promise<void> {
  const m = me()
  if (!m || reading()) return
  if (owner !== m) { owner = m; list = []; at = 0 }
  if (asking || (!force && Date.now() - at < 60_000)) return
  asking = true
  // every try counts, answered or not: a refused or failed ask waits its minute like any other (a
  // failure that set nothing used to ask again at once from the next render, and touch() made that
  // render: a loop of signed requests that starved the app, encrypted conversations included)
  at = Date.now()
  let changed = false
  try {
    let got: unknown
    if (isLocalOnly()) got = (window as unknown as { __demoCohostInvites?: unknown }).__demoCohostInvites ?? []
    else {
      const r = await signedFetch(`${BELFRY.api}/me/cohost-invites`)
      if (!r.ok) return
      got = ((await r.json().catch(() => null)) as { invites?: unknown } | null)?.invites
    }
    const next = (Array.isArray(got) ? got : []).filter(fresh).map((x) => ({ ...x, link: x.link || x.d }))
    changed = JSON.stringify(next) !== JSON.stringify(list)
    list = next
  } catch { /* offline: what was there stays */ } finally { asking = false; if (changed) touch() }
}

// ---- what this device knows ------------------------------------------------------------------

/** Answered on this device (by event d): the belfry's next answer has it no more. */
const answered = new Map<string, 'accepted' | 'declined'>()
export const answeredHere = (d: string) => answered.get(d)
export function setAnswered(d: string, state: 'accepted' | 'declined') { answered.set(d, state); failed.delete(d); touch() }

/** Ignore (the banner's): this device only, nothing is sent. Hidden from the banner and from
 *  Calendar's Invited (events/cohost-list-open). */
const IGNORED = 'belfry-cohost-ignored'
export const ignoredInvites = (): string[] => { try { const v = JSON.parse(localStorage.getItem(IGNORED) ?? '[]'); return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : [] } catch { return [] } }
export function ignoreInvite(id: string) { try { localStorage.setItem(IGNORED, JSON.stringify([...ignoredInvites().filter((x) => x !== id), id].slice(-50))) } catch { /* private mode */ } touch() }

/** A swipe the belfry refused (by d): the row is back with its line. */
const failed = new Map<string, string>()
export const cohostFailed = (d: string) => failed.get(d) ?? ''
export function clearCohostFailed(d: string) { failed.delete(d); touch() }

const heldKey = (d: string) => 'cohost:' + d
const isHeld = (d: string) => heldDecisions().some((h) => h.key === heldKey(d))

/** The pending invitations to show (Calendar's Invited): soonest first, without what was
 *  answered here, ignored on this device or held for Undo. */
export function cohostInvites(): CohostInvite[] {
  if (me() && !reading() && (owner !== me() || Date.now() - at >= 60_000)) void loadCohostInvites()
  if (owner !== me()) return []
  const ign = new Set(ignoredInvites())
  return list.filter((x) => !answered.has(x.d) && !ign.has(x.id) && !isHeld(x.d))
}

// ---- answering ---------------------------------------------------------------------------------

/** POST /events/<d>/cohost-invites/answer. Throws an Error whose message is the error code
 *  (no_invite, event_over, cancelled, archived, not_member, relay, failed, offline). */
export async function answerInvite(d: string, accept: boolean): Promise<'accepted' | 'declined'> {
  if (isLocalOnly()) {
    const code = (window as unknown as { __demoCohostError?: string }).__demoCohostError
    await new Promise((r) => setTimeout(r, 300))
    if (code) throw new Error(code)
    setAnswered(d, accept ? 'accepted' : 'declined')
    return accept ? 'accepted' : 'declined'
  }
  let r: Response
  try { r = await signedFetch(`${BELFRY.api}/events/${d}/cohost-invites/answer`, 'POST', { accept }) } catch { throw new Error('offline') }
  const j = (await r.json().catch(() => ({}))) as { state?: string; error?: string }
  if (!r.ok) throw new Error(typeof j.error === 'string' && /^[a-z_]{1,40}$/.test(j.error) ? j.error : 'failed')
  const state = j.state === 'accepted' ? 'accepted' : 'declined'
  setAnswered(d, state)
  refreshEvent(d)
  return state
}

/** A swipe in the list (list-swipe, -list-undo): the row leaves at once, Undo for 8 s, sent only
 *  when Undo lapses (or the page goes). Refused: the row is back with fixed words for the code;
 *  "no_invite" on a decline is a decline done. */
export function swipeInvite(x: CohostInvite, accept: boolean) {
  failed.delete(x.d)
  holdDecision(heldKey(x.d), accept ? `Co-host of ${x.title}` : `Declined ${x.title}`, accept, async () => {
    try { await answerInvite(x.d, accept) } catch (e) {
      const code = e instanceof Error ? e.message : 'failed'
      if (code === 'no_invite' && !accept) { setAnswered(x.d, 'declined'); return }
      failed.set(x.d, code); touch()
    }
  })
}

// demo mode (tests): read window.__demoCohostInvites again now
if (typeof window !== 'undefined' && getBackend() === 'demo') Object.assign(window, { __cohostReload: () => loadCohostInvites(true) })
