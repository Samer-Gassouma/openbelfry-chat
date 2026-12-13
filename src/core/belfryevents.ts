// Your belfry's events (UI-75, UI-83; Local first v21 section E: local/belfry-list-*, local/belfry-events*,
// local/belfry-raw*): everything this device sent to the belfry or received from it, as rows in plain
// words. The row model does not depend on how a thing travels (the lead, 2026-12-05): a relay event and
// a call to the belfry are both a BelfryEvent, so a call can become an event later without the screen
// changing. Rows come from the outbox (relay events and calls not confirmed yet), from this device's log
// of calls the belfry answered or refused, and from the local event store. Encrypted events are listed
// and marked, their contents never shown.
import { kvGet, kvSet, type OutboxItem } from './db'
import { convName, dmByRid } from './dm'
import { displayName, group } from './model'
import { all, outboxItems, touch, type Ev } from './store'
import { isReceiptItem, me, onOutbox } from './sync'

export type Dir = 'out' | 'in'
export type State = 'waiting' | 'failed' | 'done'
export interface BelfryEvent {
  id: string // outbox:<localId> | dm:<rid> | log:<n> | ev:<event id>
  dir: Dir
  /** plain words: "Message to Ana Silva", "Profile: username → samrivera", "Ana in #Garden: The tomatoes…" */
  what: string
  /** "kind 9", or "call to the belfry, not an event yet" */
  how: string
  call?: boolean
  /** encrypted: 'encrypted' (mine to read) or 'not for you' (between other members) */
  sealed?: 'encrypted' | 'not for you'
  state: State
  /** why it was refused (failed): fixed words (refusalWords), never the relay's own text */
  why?: string
  /** the relay's own answer, kept for the payload view only (Copy details) */
  answer?: string
  at: number // ms
  /** the outbox items behind it (Send now / Cancel) */
  items?: string[]
  /** what it is about: 'username', 'p:12'… (screens that offer a fix: Edit username) */
  key?: string
  /** the payload: an event (outer only for encrypted ones), or a call */
  payload: () => { call?: { method: string; path: string; body: unknown }; event?: unknown }
  /** mine (sent by this account, or addressed to me) */
  mine: boolean
}

// ---- the log of calls (a record per item, kept on this device: the lead's plumbing, 2026-12-04) ----

interface Logged { n: number; key?: string; method: string; path: string; body: unknown; at: number; done: number; ok: boolean; why?: string }

/** UI-75, the lead's rule (2026-12-05): no secret is ever kept or shown. Only calls that went through
 *  the outbox are logged; never a code step (sign-in, apply, guest save, claim, the token exchange:
 *  those never go through the outbox anyway); the request body without client_id and without any
 *  field that could carry a credential; of the answer only ok / failed and the error sentence, never
 *  its body. The payload view uses the same scrub. */
const CODE_STEP = /\/(login|apply|session|guest\/save|claim|oauth|token)(\/|$|-)/i
const SECRET_KEY = /^(client_id|bunker(_url)?|token|.*_token|code|.*_code|proof|secret|.*_secret|password|key|nsec|thread_key|confirm|link)$/i
export function scrubBody(body: unknown): unknown {
  if (!body || typeof body !== 'object') return body
  if (Array.isArray(body)) return body.map(scrubBody)
  return Object.fromEntries(Object.entries(body as Record<string, unknown>).filter(([k]) => !SECRET_KEY.test(k)).map(([k, v]) => [k, typeof v === 'string' && /^(bunker|nsec1|nostrconnect):/i.test(v) ? '(not shown)' : scrubBody(v)]))
}
let log: Logged[] = []
let logOwner = ''
const KV_LOG = 'belfry-call-log'
function loadLog() {
  if (logOwner === me()) return
  logOwner = me(); log = []
  void kvGet<Logged[]>(KV_LOG).then((l) => { if (Array.isArray(l) && logOwner === me()) { log = [...l, ...log].slice(-200); touch() } }).catch(() => {})
}
function record(o: OutboxItem, ok: boolean) {
  if (!o.http || CODE_STEP.test(o.http.path)) return
  loadLog()
  const why = ok ? undefined : (o.error ?? '').replace(/^error:\s*/, '')
  log = [...log, { n: Date.now(), key: o.http.key, method: o.http.method ?? 'POST', path: o.http.path, body: scrubBody(o.http.body), at: o.queuedAt ?? o.created_at * 1000, done: Date.now(), ok, why }].slice(-200)
  void kvSet(KV_LOG, log).catch(() => {})
}
let listening = false
export function listenBelfryEvents() {
  if (listening || typeof window === 'undefined') return
  listening = true
  onOutbox((o) => record(o, true), (o) => record(o, false))
}
listenBelfryEvents()

// ---- plain words ------------------------------------------------------------------------------

const short = (t: string, n = 60) => { const x = (t || '').replace(/\s+/g, ' ').trim(); return x.length > n ? x.slice(0, n - 1) + '…' : x }
const tag = (e: { tags: string[][] }, k: string) => e.tags.find((t) => t[0] === k)?.[1]
const where = (h?: string) => { const g = h ? group(h) : undefined; return g ? (g.isPod || g.isEvent ? g.name : '#' + g.name) : h ? 'a group' : '' }

/** A call's words: its path in plain words (no event kind: it is not an event yet). */
export function callWords(path: string, body: unknown): string {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>
  if (path === '/username') return `Profile: username → ${String(b.username ?? '')}`
  if (path === '/applications' && 'decide' in b) return `${b.approve ? 'Accepted' : 'Declined'} a request to join`
  if (path === '/agent-requests' && 'decide' in b) return `${b.approve ? 'Let in' : 'Declined'} an agent`
  if (path === '/group-requests/decide') return `${b.action === 'approve' ? 'Accepted' : 'Declined'} ${typeof b.pubkey === 'string' ? displayName(b.pubkey) : 'someone'} in ${where(String(b.channel ?? ''))}`
  const slug = /^\/events\/([^/]+)\/slug$/.exec(path)
  if (slug) return `Event address → ${String(b.slug ?? '')}`
  if (path === '/group-meta') return `Settings of ${where(String(b.channel ?? b.h ?? ''))}`
  return `Call to the belfry: ${path}`
}

/** An event's words, by kind (what a person would say it is). */
export function eventWords(e: Ev, mine: boolean): string {
  const by = mine ? '' : displayName(e.pubkey)
  const h = tag(e, 'h')
  switch (e.kind) {
    case 0: return mine ? 'Your profile' : `${by}: profile updated`
    case 9: return `${by ? by + ' in ' : ''}${where(h)}: ${short(e.content)}`
    case 1111: return `${by ? by + ': ' : ''}reply in ${where(h)}: ${short(e.content)}`
    case 7: return `${by || 'You'} reacted ${short(e.content, 8)}${h ? ' in ' + where(h) : ''}`
    case 5: return `${by || 'You'} deleted something${h ? ' in ' + where(h) : ''}`
    case 9000: { const p = e.tags.find((t) => t[0] === 'p')?.[1]; return `${by || 'You'} added ${p ? displayName(p) : 'someone'} to ${where(h)}` }
    case 9001: { const p = e.tags.find((t) => t[0] === 'p')?.[1]; return `${by || 'You'} took ${p ? displayName(p) : 'someone'} out of ${where(h)}` }
    case 9021: return `${by || 'You'} asked to join ${where(h)}`
    case 9002: return `${by || 'You'} changed the settings of ${where(h)}`
    case 9007: return `${by || 'You'} made ${where(h)}`
    case 1985: return `${by || 'You'} ${tag(e, 'L') === 'belfry/vouch' ? 'vouched' : 'labelled something'}${h ? ' in ' + where(h) : ''}`
    case 2100: return `${by || 'You'}: a to-do${h ? ' in ' + where(h) : ''}`
    case 2101: return `${by || 'You'}: a to-do changed${h ? ' in ' + where(h) : ''}`
    case 31922: case 31923: return `${by || 'You'}: an event in the calendar`
    case 30078: return mine ? 'Your settings and read marks' : `${by}: settings`
    case 39000: return `About ${where(tag(e, 'd'))} (the relay's record)`
    case 39001: return `Admins of ${where(tag(e, 'd'))} (the relay's record)`
    case 39002: return `Members of ${where(tag(e, 'd'))} (the relay's record)`
    case 38576: return `${by || 'You'}: read receipt in ${where(h)}`
    case 1059: case 8572: return mine ? 'Encrypted message' : 'Encrypted message between two members'
    default: return `${by || 'You'}: kind ${e.kind}`
  }
}

// ---- the rows ---------------------------------------------------------------------------------

/** Fixed words for a relay's refusal, by its standard prefix (NIP-01 OK messages), never its free
 *  text (the lead, 10 Dec). A 9007 refused because the group exists says so. Our own sentence about
 *  waiting more than a day stays as it is. */
export function refusalWords(raw: string | undefined, kind?: number): string {
  const m = (raw ?? '').trim()
  const own = /^error: (It waited more than a day.*)$/.exec(m)
  if (own) return own[1]
  if (kind === 9007 && /already exists|duplicate/i.test(m)) return 'A group with this name already exists'
  switch (/^([a-z-]+):/.exec(m)?.[1]) {
    case 'duplicate': return 'Already there'
    case 'restricted': case 'auth-required': return 'The belfry did not allow this'
    case 'invalid': return 'The belfry could not accept this'
    case 'rate-limited': return 'Too many at once, try again later'
    case 'blocked': return 'Not allowed'
    default: return 'Refused by the belfry'
  }
}

const ENCRYPTED = new Set([4, 1059, 8571, 8572, 8573, 8574])
const toMe = (e: Ev, mine: string) => e.tags.some((t) => t[0] === 'p' && t[1] === mine)

function outboxRows(mine: string): BelfryEvent[] {
  const out: BelfryEvent[] = []
  const byDm = new Map<string, OutboxItem[]>()
  for (const o of outboxItems()) {
    if (isReceiptItem(o)) continue // receipts: silent, never a row
    if (o.dm) { (byDm.get(o.dm) ?? byDm.set(o.dm, []).get(o.dm)!).push(o); continue }
    const at = o.queuedAt ?? o.created_at * 1000
    const state: State = o.status === 'failed' ? 'failed' : 'waiting'
    // a call: our own words by error code ("error: <sentence>", sync.ts); an event: fixed words by the relay's prefix
    const why = state === 'failed' ? (o.http ? (o.error ?? '').replace(/^error:\s*/, '') : refusalWords(o.error, o.kind)) : undefined
    const answer = state === 'failed' && !o.http ? o.error : undefined
    if (o.http) {
      const h = o.http
      out.push({ id: 'outbox:' + o.localId, dir: 'out', what: callWords(h.path, h.body), how: 'call to the belfry, not an event yet', call: true, state, why, at, items: [o.localId], key: h.key, mine: true,
        payload: () => ({ call: { method: h.method ?? 'POST', path: h.path, body: scrubBody(h.body) } }) })
      continue
    }
    const h = tag(o, 'h')
    const priv = o.target === 'groups' && !!h && !!group(h) && group(h)!.closed && group(h)!.isPod && group(h)!.inviteOnly // a private group: encrypted when it goes
    const e = { ...(o.signed ?? { kind: o.kind, tags: o.tags, content: o.content, created_at: o.created_at, pubkey: mine }) } as Ev
    out.push({ id: 'outbox:' + o.localId, dir: 'out', what: priv ? `Message in ${where(h)}` : eventWords(e, true), how: `kind ${o.kind}`, sealed: priv || ENCRYPTED.has(o.kind) ? 'encrypted' : undefined, state, why, answer, at, items: [o.localId], mine: true,
      payload: () => ({ event: priv && !o.signed ? { kind: o.kind, tags: o.tags, created_at: o.created_at, content: '(encrypted when it goes: not shown)' } : o.signed ?? { kind: o.kind, tags: o.tags, content: o.content, created_at: o.created_at } }) })
  }
  for (const [rid, items] of byDm) {
    const d = dmByRid(rid)
    const at = Math.min(...items.map((o) => o.queuedAt ?? o.created_at * 1000))
    const failed = items.find((o) => o.status === 'failed')
    const k = items[0].signed?.kind ?? items[0].kind
    out.push({ id: 'dm:' + rid, dir: 'out', what: d ? `${d.kind === 1301 ? 'E-mail' : 'Message'} to ${convName(d.conv)}` : 'Direct message', how: `kind ${k}`, sealed: 'encrypted', state: failed ? 'failed' : 'waiting', why: failed ? refusalWords(failed.error, k) : undefined, answer: failed?.error, at, items: items.map((o) => o.localId), mine: true,
      payload: () => ({ event: items.map((o) => o.signed ?? { kind: o.kind, tags: o.tags }) }) })
  }
  return out
}

function logRows(): BelfryEvent[] {
  loadLog()
  return log.map((l) => ({
    id: 'log:' + l.n, dir: 'out' as Dir, what: callWords(l.path, l.body), how: 'call to the belfry, not an event yet', call: true, state: (l.ok ? 'done' : 'failed') as State, why: l.why, at: l.at, key: l.key, mine: true,
    payload: () => ({ call: { method: l.method, path: l.path, body: scrubBody(l.body) } }),
  }))
}

function storeRows(mine: string, limit: number): BelfryEvent[] {
  // the belfry's 9000 / 9001 around an applicant's write in `joining` (tagged reading + request): no line (docs/join-requests.md §2)
  const quiet = (e: Ev) => (e.kind === 9000 || e.kind === 9001) && e.tags.some((t) => t[0] === 'reading') && e.tags.some((t) => t[0] === 'request')
  const list = all(mine).filter((e) => !e.pending && !quiet(e)).sort((a, b) => b.created_at - a.created_at).slice(0, limit)
  return list.map((e) => {
    const sent = e.pubkey === mine
    const enc = ENCRYPTED.has(e.kind)
    const forMe = sent || toMe(e, mine)
    return {
      id: 'ev:' + e.id, dir: sent ? 'out' : 'in', what: enc && !forMe ? 'Encrypted message between two members' : enc ? (sent ? 'Encrypted message' : 'Encrypted message for you') : eventWords(e, sent),
      how: `kind ${e.kind}`, sealed: enc ? (forMe ? 'encrypted' : 'not for you') : undefined, state: 'done' as State, at: e.created_at * 1000, mine: forMe,
      payload: () => ({ event: { id: e.id, pubkey: e.pubkey, created_at: e.created_at, kind: e.kind, tags: e.tags, content: e.content, sig: e.sig } }),
    }
  })
}

/** The rows, newest first: MINE (this person's: sent, or addressed to them) or ALL. */
export function belfryEvents(which: 'mine' | 'all', limit = 300): BelfryEvent[] {
  const mine = me()
  if (!mine) return []
  const rows = [...outboxRows(mine), ...logRows(), ...storeRows(mine, limit)]
  return rows.filter((r) => which === 'all' || r.mine).sort((a, b) => b.at - a.at).slice(0, limit)
}
export const belfryEvent = (id: string) => belfryEvents('all', 1000).find((r) => r.id === id)

/** What waits to go and what was refused (the Messages tab's grey count and red !, the pinned row). */
export function belfrySummary(): { waiting: BelfryEvent[]; failed: BelfryEvent[]; last?: BelfryEvent } {
  const mine = me()
  if (!mine) return { waiting: [], failed: [] }
  const out = outboxRows(mine)
  const logged = logRows()
  // a refusal counts until it is cancelled or fixed: the outbox's failed items, and refused calls the
  // outbox dropped (their screens keep them: the username, a decision) while newer than any success
  const failedLog = logged.filter((l) => l.state === 'failed' && !logged.some((x) => x.state === 'done' && x.key && x.key === l.key && x.at > l.at) && !dismissed.has(l.id))
  const last = [...out, ...logged].sort((a, b) => b.at - a.at)[0]
  return { waiting: out.filter((r) => r.state === 'waiting'), failed: [...out.filter((r) => r.state === 'failed'), ...failedLog].sort((a, b) => b.at - a.at), last } // newest first: the row says the latest refusal
}
/** A refusal seen and set aside (Cancel on a logged call): no longer counted. */
const dismissed = new Set<string>()
export function dismissLogged(id: string) { dismissed.add(id); touch() }

export function belfryTab(): { waiting: number; failed: boolean } {
  const s = belfrySummary()
  return { waiting: s.waiting.length, failed: s.failed.length > 0 }
}
