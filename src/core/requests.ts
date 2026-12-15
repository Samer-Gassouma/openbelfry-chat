// Requests waiting for someone to decide (Xavier, 2026-11-14): the Requests screen at the top of
// the channel list. Three kinds:
//   - agents asking to join the belfry (Belfry agentrequests.py; belfry admins only):
//       POST /agent-requests {list: true} → {requests: [{id, pubkey, name, about, created, for_me}]}
//       POST /agent-requests {decide: id, approve} → let it in as my own agent, or decline
//   - people asking to join the belfry (/apply; Belfry membership.py):
//       POST /applications {list: true} → {applications: [{id, name, motivation, created, vouches,
//         vouched, email?}], accept, needed}   (admins; members too while vouching is on)
//       POST /applications {decide: id, approve} (admins) · {vouch: id, on} (members, vouching on)
//   - people asking to join a group (NIP-29 9021 with their answer): its admins accept (9000) or
//     decline (9001); when the group accepts by vouches its members vouch (kind 1985
//     `belfry/vouch`) and Belfry admits them (vouches.py; POST /group-requests/check right after).
// And the belfry's Membership settings: GET/POST /membership → {invite, accept, vouches,
// may_invite_members, admin}.
// Accept / Decline are instant and work offline (UI-71, SRV-67, docs/membership.md; Xavier
// 2026-12-04): the decision is an outbox item (a call to the belfry, signed when it goes, its own
// queue), the row leaves the list at once and stays out while it waits, also when a fresh list
// still has it; 5xx / no answer: tried again; "decided" (someone answered first, or the same
// decision again) counts as done; any other refusal puts the row back with why.
// Names, notes and answers are the askers' own words: shown as plain text, never as HTML.
import { BELFRY, getBackend } from '../config'
import { agentOwner, agentOwners } from './access'
import { kvGet, kvSet } from './db'
import { isAgent, isGuest } from './invite'
import { groups, vouchesFor, type Application, type Group } from './model'
import { cleanTag, isBelfryAdmin } from './people'
import { addEvents, dropOutbox, outboxItems, touch } from './store'
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools'
import { JOINING_ID } from './places'
import { enqueue, enqueueApi, isLocalOnly, me, onOutbox, signedFetch } from './sync'
import { vouch } from './actions'

export interface Membership { invite: 'admins' | 'members'; accept: 'admins' | 'vouches'; vouches: number; mayInviteMembers: boolean }
export interface Voucher { pubkey: string; name: string; /** unix seconds; 0 = before the belfry kept the time */ at: number }
export interface BelfryRequest { id: number; /** the request's message in `joining` (docs/join-requests.md §5; absent for older requests) */ event?: string; /** who vouched and when (POST /applications `vouches_by`, 2026-12-05) */ vouchesBy?: Voucher[]; /** the belfry could not finish an accepted / declined one (it tried five times): back in the list */ failed?: boolean; name: string; /** the username they asked for (canvas v54) */ username?: string; motivation: string; created: string; vouches: number; vouched: boolean; email?: string; /** a guest asking from the app (docs/membership.md): their key, channels, who invited them, since when */ guest?: { pubkey?: string; channels: string[]; inviter: string; since: string } }
export interface AgentRequest { id: number; pubkey: string; name: string; about: string; created: string; forMe: boolean }

export type RequestError = 'not_admin' | 'not_here' | 'not_vouching' | 'not_found' | 'decided' | 'invalid' | 'unsupported' | 'limit' | 'offline' | 'failed'
export const REQUEST_ERRORS: Record<RequestError, string> = {
  not_admin: 'Only admins of the belfry can do this.',
  not_here: 'Only members of the belfry can do this.',
  not_vouching: 'Requests here are accepted by the admins.',
  not_found: 'This request is gone.',
  decided: 'Someone answered this request already.',
  invalid: 'That did not work. Try again.',
  unsupported: 'This belfry can’t keep requests yet.',
  limit: 'You can’t take more agents.',
  offline: 'No connection to the belfry. Try again.',
  failed: 'That did not work. Try again.',
}
export class RequestFailed extends Error { constructor(public code: RequestError) { super(REQUEST_ERRORS[code]) } }

const DEFAULT: Membership = { invite: 'admins', accept: 'admins', vouches: 2, mayInviteMembers: false }
let settings: Membership = { ...DEFAULT }
let settingsLoaded = false
let people: BelfryRequest[] = []
let agents: AgentRequest[] = []

export const membership = () => settings
export const membershipLoaded = () => settingsLoaded
/** May I make member links (Belfry: admins, or any member when the setting says so)? */
export const mayInviteMembers = () => isBelfryAdmin(me()) || (settings.mayInviteMembers && !isGuest(me()) && !agentOwner(me()))
export const belfryRequests = () => people.filter((p) => !deciding('p:' + p.id))
export const agentRequests = () => agents.filter((a) => !deciding('a:' + a.id))

// ---- decisions on their way (UI-71) ----------------------------------------------------------

/** A local outbox item kind: never published, never shown (only its call to the belfry goes). */
const DECIDE_KIND = -1
/** decisions out (key → when): kept out of a list fetched before the belfry had them */
const sentAt = new Map<string, number>()
const GROUP_SENT_KEEP = 10 * 60_000
const decision = (key: string) => outboxItems().find((o) => o.http?.key === key)
/** decisions the belfry refused for good (key → why): their rows are back, with it */
const refused = new Map<string, string>()
/** Is a decision on KEY queued, or out but not yet in a fresh list? */
export function deciding(key: string): boolean {
  if (held.has(key)) return true
  const o = decision(key)
  if (o) return o.status !== 'failed'
  const t = sentAt.get(key)
  return t !== undefined && (!key.startsWith('g:') || Date.now() - t < GROUP_SENT_KEEP)
}
/** Why a decision on KEY was refused (its row is back), or ''. */
export const decideError = (key: string): string => refused.get(key) ?? ''
/** Which answer was refused ("Could not be accepted" / "declined", board home/members-failed). */
const refusedWhat = new Map<string, boolean>()
export const refusedApprove = (key: string): boolean | undefined => refusedWhat.get(key)
/** Discard a refusal: the row stays, without its line. */
export function clearRefusal(key: string) { refused.delete(key); refusedWhat.delete(key); touch() }

// ---- Undo (boards home/members-request-swipe, -request-undo; the lead 2026-12-05): a decision is
// shown at once and held here for 8 s with Undo; only when Undo lapses does it go to the queue.
export const UNDO_MS = 8000
interface Held { key: string; label: string; approve: boolean; until: number; timer: ReturnType<typeof setTimeout>; go: () => Promise<void> }
const held = new Map<string, Held>()
/** The decisions held for Undo, newest last (the Undo bar shows the newest). */
export const heldDecisions = () => [...held.values()].sort((a, b) => a.until - b.until)
function hold(key: string, label: string, approve: boolean, go: () => Promise<void>, local?: Accepted) {
  const was = held.get(key); if (was) clearTimeout(was.timer)
  refused.delete(key); refusedWhat.delete(key)
  const h: Held = { key, label, approve, until: Date.now() + UNDO_MS, go, timer: setTimeout(() => { held.delete(key); touch(); void go() }, UNDO_MS) }
  held.set(key, h)
  if (approve && local) addAccepted(local)
  touch()
}
/** The same 8 s hold for another kind of decision (a co-host invitation swiped in its list, cohost.ts). */
export const holdDecision = (key: string, label: string, approve: boolean, go: () => Promise<void>) => hold(key, label, approve, go)
/** Undo: nothing was sent; the request is back as it was. */
export function undoDecision(key: string) {
  const h = held.get(key); if (!h) return
  clearTimeout(h.timer); held.delete(key); dropAccepted(key); touch()
}
/** Leaving the page or the app: what is held goes now (never lost, never sent twice). */
export function flushHeld() { for (const h of [...held.values()]) { clearTimeout(h.timer); held.delete(h.key); void h.go() } }
if (typeof window !== 'undefined') window.addEventListener('pagehide', flushHeld)

// ---- accepted at once (boards home/members-accepted, -accepted-offline, groups/requests-accepted):
// the person shows in the members list right away, "Accepted by you", with the decision's mark
// until the belfry confirms; kept on this device a day (or until they are a member for real).
export interface Accepted { key: string; name: string; pubkey?: string; group?: string; at: number }
let accepted: Accepted[] = []
let acceptedOwner = ''
const KV_ACCEPTED = 'req-accepted'
const DAY = 86400_000
function loadAccepted() {
  if (acceptedOwner === me()) return
  acceptedOwner = me(); accepted = []
  void kvGet<Accepted[]>(KV_ACCEPTED).then((a) => { if (Array.isArray(a) && acceptedOwner === me()) { accepted = [...a.filter((x) => Date.now() - x.at < DAY), ...accepted]; touch() } }).catch(() => {})
}
function addAccepted(a: Accepted) { loadAccepted(); accepted = [...accepted.filter((x) => x.key !== a.key), a]; void kvSet(KV_ACCEPTED, accepted).catch(() => {}) }
function dropAccepted(key: string) { accepted = accepted.filter((x) => x.key !== key); void kvSet(KV_ACCEPTED, accepted).catch(() => {}) }
/** People I accepted here lately (in GROUP, or the belfry's when undefined). */
export function acceptedHere(group?: string): Accepted[] { loadAccepted(); return accepted.filter((a) => a.group === group && Date.now() - a.at < DAY) }
/** The decision on KEY: held for Undo, queued (its outbox item), or neither (confirmed). */
export const decisionItem = (key: string) => decision(key)
export const isHeld = (key: string) => held.has(key)
async function queueDecision(key: string, path: string, body: unknown, done: string[]) {
  for (const o of outboxItems()) if (o.http?.key === key) await dropOutbox(o.localId) // a refused one, or the other answer
  sentAt.delete(key)
  refused.delete(key)
  await enqueueApi('main', { kind: DECIDE_KIND, tags: [] }, path, body, { queue: 'decide', done, key })
  touch()
}
let listening = false
function listen() {
  if (listening || typeof window === 'undefined') return
  listening = true
  onOutbox((item) => {
    const key = item.http?.key
    if (!key) return
    sentAt.set(key, Date.now())
    if (isLocalOnly()) { // demo: what the belfry does
      if (key.startsWith('p:')) people = people.filter((p) => 'p:' + p.id !== key)
      if (key.startsWith('a:')) agents = agents.filter((a) => 'a:' + a.id !== key)
      const b = item.http!.body as { channel?: string; pubkey?: string; action?: string }
      if (key.startsWith('g:') && b.channel && b.pubkey) void enqueue('groups', b.action === 'approve' ? { kind: 9000, tags: [['h', b.channel], ['p', b.pubkey, 'member']] } : { kind: 9001, tags: [['h', b.channel], ['p', b.pubkey]] })
    } else if (!key.startsWith('g:')) void loadRequests()
    touch()
  }, (item) => {
    const key = item.http?.key
    if (!key) return
    // refused for good (not an admin, …): the row is back with why; nothing stays stuck in the outbox
    const said = (item.error ?? '').replace(/^error:\s*/, '')
    const known = Object.values(REQUEST_ERRORS).includes(said) && said !== REQUEST_ERRORS.failed && said !== REQUEST_ERRORS.invalid
    refused.set(key, known ? said : 'Your answer did not go through. Try again.')
    const b = item.http?.body as { approve?: boolean; action?: string } | undefined
    refusedWhat.set(key, b?.approve ?? b?.action === 'approve')
    dropAccepted(key)
    void dropOutbox(item.localId).then(touch)
  })
}

async function call(path: string, method: 'GET' | 'POST', body?: unknown): Promise<Record<string, unknown>> {
  let r: Response
  try { r = await signedFetch(`${BELFRY.api}${path}`, method, body) } catch { throw new RequestFailed('offline') }
  const d = (await r.json().catch(() => ({}))) as Record<string, unknown>
  if (!r.ok) throw new RequestFailed((String(d.error) in REQUEST_ERRORS ? d.error : 'failed') as RequestError)
  return d
}

const KV_MEMBERSHIP = 'req-membership'
const KV_PEOPLE = 'req-people'
const KV_AGENTS = 'req-agents'
const KV_DIR = 'req-directory'
let hydratedSettings = false
let hydratedReqs = false
let hydratedDir = false

const str = (x: unknown) => (typeof x === 'string' ? x : '')
const takeSettings = (d: Record<string, unknown>, persist = true) => {
  settings = {
    invite: d.invite === 'members' ? 'members' : 'admins',
    accept: d.accept === 'vouches' ? 'vouches' : 'admins',
    vouches: typeof d.vouches === 'number' && d.vouches >= 1 && d.vouches <= 5 ? d.vouches : 2,
    mayInviteMembers: !!d.may_invite_members,
  }
  settingsLoaded = true
  if (persist && !isLocalOnly()) void kvSet(KV_MEMBERSHIP, d).catch(() => {})
  touch()
}
const cleanPeople = (x: unknown): BelfryRequest[] => (Array.isArray(x) ? x : []).filter((r) => r && typeof r.id === 'number').map((r) => ({
  id: r.id, name: str(r.name), ...(typeof r.event === 'string' && /^[0-9a-f]{64}$/.test(r.event) ? { event: r.event } : {}), ...(Array.isArray(r.vouches_by) ? { vouchesBy: r.vouches_by.filter((v: { pubkey?: unknown }) => v && typeof v.pubkey === 'string' && /^[0-9a-f]{64}$/.test(v.pubkey)).map((v: { pubkey: string; name?: unknown; at?: unknown }) => ({ pubkey: v.pubkey, name: str(v.name).slice(0, 100), at: typeof v.at === 'number' && v.at > 0 ? v.at : 0 })) } : {}), ...(typeof r.username === 'string' && /^[a-z0-9][a-z0-9._-]{0,29}$/.test(r.username) ? { username: r.username } : {}), motivation: str(r.motivation), created: str(r.created), vouches: Number(r.vouches) || 0, vouched: !!r.vouched, ...(typeof r.email === 'string' ? { email: r.email } : {}), ...(r.failed === true ? { failed: true } : {}),
  ...(r.kind === 'guest' ? { guest: { pubkey: /^[0-9a-f]{64}$/.test(r.pubkey) ? r.pubkey : undefined, channels: (Array.isArray(r.channels) ? r.channels : []).filter((c: unknown): c is string => typeof c === 'string'), inviter: str(r.inviter), since: str(r.since) } } : {}),
}))
const cleanAgents = (x: unknown): AgentRequest[] => (Array.isArray(x) ? x : []).filter((r) => r && typeof r.id === 'number' && /^[0-9a-f]{64}$/.test(r.pubkey)).map((r) => ({
  id: r.id, pubkey: r.pubkey, name: str(r.name), about: str(r.about), created: str(r.created), forMe: !!r.for_me,
}))

export async function loadMembership(): Promise<void> {
  if (isLocalOnly()) { settingsLoaded = true; touch(); return }
  if (!hydratedSettings) {
    hydratedSettings = true
    const cached = await kvGet<Record<string, unknown>>(KV_MEMBERSHIP).catch(() => undefined)
    if (cached && !settingsLoaded) takeSettings(cached, false)
  }
  try { takeSettings(await call('/membership', 'GET')) } catch { /* offline: what we had */ }
}

export async function saveMembership(patch: Partial<Pick<Membership, 'invite' | 'accept' | 'vouches'>>): Promise<void> {
  if (isLocalOnly()) {
    await new Promise((r) => setTimeout(r, 300))
    settings = { ...settings, ...patch, mayInviteMembers: settings.mayInviteMembers }
    if (settings.accept === 'vouches') people = people.filter((p) => p.vouches < settings.vouches)
    touch(); return
  }
  takeSettings(await call('/membership', 'POST', patch))
  void loadRequests()
}

let inflight: Promise<void> | null = null
/** What the belfry has waiting: people (admins, or members while vouching) and agents (admins). */
export function loadRequests(): Promise<void> {
  if (isLocalOnly()) return Promise.resolve()
  inflight ??= (async () => {
    if (!hydratedReqs) {
      hydratedReqs = true
      const [cp, ca] = await Promise.all([
        kvGet<BelfryRequest[]>(KV_PEOPLE).catch(() => undefined),
        kvGet<AgentRequest[]>(KV_AGENTS).catch(() => undefined),
      ])
      if (Array.isArray(cp) && !people.length) people = cp
      if (Array.isArray(ca) && !agents.length) agents = ca
      if (cp || ca) touch()
    }
    await loadMembership()
    const admin = isBelfryAdmin(me())
    const jobs: Promise<unknown>[] = []
    // any member sees who asks and vouches (#issues 2026-11-15), whatever the setting
    const started = Date.now()
    const fresh = (prefix: string) => { for (const [k, t] of sentAt) if (k.startsWith(prefix) && t < started) sentAt.delete(k) }
    if (admin || (!isGuest(me()) && !agentOwner(me())))
      jobs.push(call('/applications', 'POST', { list: true }).then((d) => { people = cleanPeople(d.applications); fresh('p:'); void kvSet(KV_PEOPLE, people).catch(() => {}) }, () => { /* not allowed or offline */ }))
    else people = []
    if (admin) jobs.push(call('/agent-requests', 'POST', { list: true }).then((d) => { agents = cleanAgents(d.requests); fresh('a:'); void kvSet(KV_AGENTS, agents).catch(() => {}) }, () => { /* offline */ }))
    else agents = []
    await Promise.all(jobs)
    touch()
  })().finally(() => { inflight = null })
  return inflight
}

let timer = 0
/** Keep the lists fresh while the app is open (every two minutes, and when it comes back). */
export function startRequests() {
  listen()
  if (timer) return
  void loadRequests()
  timer = window.setInterval(() => { if (document.visibilityState === 'visible') void loadRequests() }, 120_000)
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') void loadRequests() })
}

/** Accept or decline someone asking to join the belfry: at once, from the outbox (UI-71). NOW:
 *  straight to the queue (Try again); otherwise held 8 s for Undo first. */
export function decidePerson(id: number, approve: boolean, now = false): Promise<void> {
  listen()
  const key = 'p:' + id
  const go = () => queueDecision(key, '/applications', { decide: id, approve }, ['decided', 'not_found'])
  if (now) return go()
  const p = people.find((x) => x.id === id)
  const name = p?.name || 'Someone'
  hold(key, `${name} ${approve ? 'accepted' : 'declined'}`, approve, go, { key, name, pubkey: p?.guest?.pubkey, at: Date.now() })
  return Promise.resolve()
}

/** Vouch for (or take back) a request to join the belfry; true when it got in by it. */
export async function vouchPerson(id: number, on: boolean): Promise<boolean> {
  if (isLocalOnly()) {
    await new Promise((r) => setTimeout(r, 300))
    const p = people.find((x) => x.id === id)
    if (!p) throw new RequestFailed('not_found')
    p.vouched = on; p.vouches = Math.max(0, p.vouches + (on ? 1 : -1))
    p.vouchesBy = [...(p.vouchesBy ?? []).filter((v) => v.pubkey !== me()), ...(on ? [{ pubkey: me(), name: '', at: Math.floor(Date.now() / 1000) }] : [])]
    const done = settings.accept === 'vouches' && p.vouches >= settings.vouches
    if (done) people = people.filter((x) => x.id !== id)
    touch(); return done
  }
  try { const d = await call('/applications', 'POST', { vouch: id, on }); return !!d.accepted } finally { await loadRequests() }
}

/** Let an agent in as my own agent, or decline it (held 8 s for Undo unless NOW). */
export function decideAgent(id: number, approve: boolean, now = false): Promise<void> {
  listen()
  const key = 'a:' + id
  const go = () => queueDecision(key, '/agent-requests', { decide: id, approve }, ['decided', 'not_found'])
  if (now) return go()
  const a = agents.find((x) => x.id === id)
  hold(key, `${a?.name || 'The agent'} ${approve ? 'let in as your agent' : 'declined'}`, approve, go)
  return Promise.resolve()
}

/** Accept or decline A's request to join group G through the belfry, from the outbox (UI-71);
 *  the 9000 / 9001 it publishes comes back from the relay. "already" / no_request: done. */
export function decideInGroup(g: Group, a: Application, approve: boolean, now = false, name = 'Someone'): Promise<void> {
  listen()
  const key = 'g:' + a.ev.id
  const go = () => queueDecision(key, '/group-requests/decide', { channel: g.id, pubkey: a.pubkey, action: approve ? 'approve' : 'decline' }, ['no_request', 'decided'])
  if (now) return go()
  hold(key, `${name} ${approve ? 'accepted' : 'declined'}`, approve, go, { key, name, pubkey: a.pubkey, group: g.id, at: Date.now() })
  return Promise.resolve()
}
/** G's open requests, without those I answered (on their way). */
export const openApplications = (g: Group): Application[] => g.applications.filter((a) => !deciding('g:' + a.ev.id))

// ---- groups --------------------------------------------------------------------------------

/** Only members of the belfry count when vouching (Belfry leaves out guests and agents). */
export const counts = (pk: string) => !isGuest(pk) && !isAgent(pk)

/** Whether I decide group G's requests to join: its own stewards (MOD-9, ONB-89; Group.stewards). */
export const stewardOf = (g: Group) => g.stewards.has(me())

/** Requests to group G I see (ONB-89, the info bubble: "Everyone sees requests for groups they are
 *  in"): all of them for its stewards; its members (of the belfry) see the others' to react, reply
 *  and vouch; only the stewards decide. */
export function groupRequestsFor(g: Group): Application[] {
  if (!g.closed || g.applications.length === 0) return []
  if (stewardOf(g)) return openApplications(g)
  if (g.members.has(me()) && counts(me())) return openApplications(g).filter((a) => a.pubkey !== me())
  return []
}
export const groupRequests = (): { g: Group; list: Application[] }[] =>
  groups().map((g) => ({ g, list: groupRequestsFor(g) })).filter((x) => x.list.length > 0)

export const groupVouches = (g: Group, a: Application) => vouchesFor(g, a, counts)

/** Vouch in a group, then ask Belfry to count at once (it also does every few minutes). */
export async function vouchInGroup(g: Group, a: Application, on: boolean): Promise<void> {
  await vouch(g.id, { id: a.ev.id, pubkey: a.pubkey }, on)
  if (getBackend() === 'demo' || isLocalOnly()) return
  setTimeout(() => { void signedFetch(`${BELFRY.api}/group-requests/check`, 'POST', { channel: g.id }).catch(() => { /* the round does it */ }) }, 2500)
}

/** How many things wait for me: the count on ☰ and next to Requests. */
export function requestCount(): number {
  const admin = isBelfryAdmin(me())
  let n = 0
  if (admin) n += agentRequests().length
  n += belfryRequests().filter((p) => admin || !p.vouched).length
  for (const { g, list } of groupRequests()) n += stewardOf(g) ? list.length : list.filter((a) => !groupVouches(g, a).includes(me())).length // (Members' line counts the list itself)
  return n
}
/** Whether to show Requests at all: something waits, or I'm someone who decides things. */
export const showRequests = () => requestCount() > 0 || isBelfryAdmin(me()) || groups().some((g) => g.closed && stewardOf(g))

// ---- demo ----------------------------------------------------------------------------------

/** Demo only: a few requests to look at (window.demoRequests). */
export function demoRequests(opts: { vouching?: boolean; needed?: number; inviteMembers?: boolean; messages?: boolean } = {}) {
  if (getBackend() !== 'demo') return
  settings = { invite: opts.inviteMembers ? 'members' : 'admins', accept: opts.vouching ? 'vouches' : 'admins', vouches: opts.needed ?? 2, mayInviteMembers: !!opts.inviteMembers }
  settingsLoaded = true
  for (const k of [...sentAt.keys()]) if (!k.startsWith('g:')) sentAt.delete(k) // a fresh list
  const ago = (h: number) => new Date(Date.now() - h * 3600_000).toISOString().slice(0, 19).replace('T', ' ')
  people = [
    { id: 1, name: 'Nora Lindqvist', username: 'nora', motivation: 'I run the repair café on Thursdays and would like to bring it here. <b>not bold</b>', created: ago(5), vouches: 1, vouched: false, vouchesBy: [{ pubkey: 'a'.repeat(64), name: 'Ana Silva', at: Math.floor(Date.now() / 1000) - 3 * 3600 }], ...(isBelfryAdmin(me()) ? { email: 'nora@example.org' } : {}) },
    { id: 2, name: 'Omar B.', motivation: 'A friend of Ana’s.', created: ago(30), vouches: 0, vouched: false, ...(isBelfryAdmin(me()) ? { email: 'omar@example.org' } : {}) },
  ]
  agents = isBelfryAdmin(me()) ? [{ id: 7, pubkey: 'b'.repeat(64), name: 'Scout', about: 'Sorts the bug reports in #issues.', created: ago(2), forMe: true }] : []
  // stage 2 (docs/join-requests.md): Nora's request as the belfry posts it in `joining`, signed as her,
  // with Ana's 👍 and ☕ and a reply from Ana
  if (opts.messages) {
    const nora = generateSecretKey(), ana = generateSecretKey()
    const now = Math.floor(Date.now() / 1000)
    const msg = finalizeEvent({ kind: 9, created_at: now - 5 * 3600, content: people[0].motivation, tags: [['h', JOINING_ID], ['request', 'join'], ['application', '1'], ['name', 'Nora Lindqvist'], ['username', 'nora'], ['client', 'belfry-join']] }, nora)
    const r = (emoji: string, at: number) => finalizeEvent({ kind: 7, created_at: at, content: emoji, tags: [['h', JOINING_ID], ['e', msg.id], ['p', msg.pubkey], ['k', '9']] }, ana)
    const reply = finalizeEvent({ kind: 1111, created_at: now - 3 * 3600, content: 'Could you fix the café’s coffee grinder too?', tags: [['h', JOINING_ID], ['E', msg.id, '', msg.pubkey], ['K', '9'], ['P', msg.pubkey], ['e', msg.id, '', msg.pubkey], ['k', '9'], ['p', msg.pubkey]] }, ana)
    addEvents([msg, r('👍', now - 4 * 3600), r('☕', now - 4 * 3600 + 5), reply])
    people[0] = { ...people[0], event: msg.id, vouchesBy: [{ pubkey: getPublicKey(ana), name: 'Ana Silva', at: now - 4 * 3600 }] }
  }
  touch()
}

// ---- the members directory (whois {"directory": true}, #issues 2026-11-15) ------------------

export interface DirMember { pubkey: string; name: string; role?: string; agents: { pubkey: string; name: string }[] }
let dir: DirMember[] | null = null
export const directory = () => dir
/** Every member of the belfry, their own agents under them (members only). */
export async function loadDirectory(): Promise<void> {
  if (isLocalOnly()) {
    const keys = [...new Set(groups().flatMap((g) => [...g.members]))].filter((k) => !isGuest(k) && !agentOwner(k))
    dir = keys.map((k) => ({ pubkey: k, name: '', agents: Object.entries(agentOwners()).filter(([, o]) => o === k).map(([a]) => ({ pubkey: a, name: '' })) }))
    touch(); return
  }
  if (!hydratedDir) {
    hydratedDir = true
    const cached = await kvGet<DirMember[]>(KV_DIR).catch(() => undefined)
    if (Array.isArray(cached) && !dir) { dir = cached; touch() }
  }
  try {
    const d = await call('/whois', 'POST', { directory: true })
    const agents = (d.agents && typeof d.agents === 'object' ? d.agents : {}) as Record<string, string>
    const names = (d.names && typeof d.names === 'object' ? d.names : {}) as Record<string, string>
    const hex = /^[0-9a-f]{64}$/
    dir = (Array.isArray(d.members) ? d.members : []).filter((m: { pubkey?: unknown }) => typeof m?.pubkey === 'string' && hex.test(m.pubkey as string))
      .map((m: { pubkey: string; name?: unknown; role?: unknown }) => ({
        pubkey: m.pubkey, name: typeof m.name === 'string' ? m.name.slice(0, 100) : '', role: typeof m.role === 'string' ? m.role : undefined,
        agents: Object.entries(agents).filter(([a, o]) => o === m.pubkey && hex.test(a)).map(([a]) => ({ pubkey: a, name: String(names[a] ?? '').slice(0, 100) })),
      }))
    void kvSet(KV_DIR, dir).catch(() => {})
  } catch { /* offline: what was kept (UI-72), else still unknown: never "nobody" */ }
  touch()
}

// ---- a guest's tags (whois {"pubkeys"} answers "tags": {"<hex>": [..]} for guests; board
// home/profile-guest, canvas v66). A guest edits them on the website: here they are read only.
const guestTagsOf = new Map<string, string[]>()
const askedTags = new Set<string>()
export const guestTags = (pk: string) => guestTagsOf.get(pk)
/** Asks once per key; an older server leaves `tags` out and nothing shows. */
export async function loadGuestTags(pk: string): Promise<void> {
  if (askedTags.has(pk)) return
  askedTags.add(pk)
  if (isLocalOnly()) { guestTagsOf.set(pk, ['repair', 'bikes']); touch(); return }
  try {
    const d = await call('/whois', 'POST', { pubkeys: [pk] })
    const t = d.tags && typeof d.tags === 'object' ? (d.tags as Record<string, unknown>)[pk] : undefined
    if (!Array.isArray(t)) return
    const clean = [...new Set(t.filter((x): x is string => typeof x === 'string').map(cleanTag).filter(Boolean))].slice(0, 30)
    guestTagsOf.set(pk, clean); touch()
  } catch { askedTags.delete(pk) }
}

if (typeof window !== 'undefined' && getBackend() === 'demo') Object.assign(window, { __decisions: () => outboxItems().filter((o) => o.http?.key).map((o) => ({ key: o.http!.key, status: o.status, tries: o.tries })), __held: () => heldDecisions().map((h) => h.key), __flushHeld: flushHeld, __accepted: () => acceptedHere() })
listen() // decisions queued on an earlier visit go out with the first flush
