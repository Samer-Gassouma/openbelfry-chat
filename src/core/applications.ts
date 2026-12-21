// Applications with an encrypted thread, and answers to the hosts' questions (open-belfry/server
// docs/event-applications.md §4, §4b EV-74, §8, §9, §11). Only on a belfry whose belfry.json says
// "event_applications": "thread" (access.threadedApplications); elsewhere events.ts's 9021 path.
//
// The answers never go to the belfry: one kind 1069 rumor inside the participant's thread
// (pod-apply-…), encrypted with the thread key (threads.ts), then POST /application/sent.
// Never log or throw an answer's text.
import { BELFRY } from '../config'
import { kvGet, kvSet } from './db'
import { learnThreadedApplications, threadedApplications } from './access'
import { currentForm, currentAnswers, answersRumor, formEvent, parseField, unanswered, FORM, PROMPT, type Field, type Form, type Values, type Answers } from './forms'
import { threadEngine, HeldError } from './enc/threads'
import { addEvents, all, touch } from './store'
import { enqueue, isLocalOnly, me, signedFetch } from './sync'
import { eventEnd, requiresWords, type Ticket } from './events'
import { calendar, type CalEvent } from './model'

export type AppState = 'pending' | 'approved' | 'paid' | 'in' | 'declined' | 'withdrawn'
/** The belfry's record (§9; a holder's: §4b): no answers in it, ever. */
export interface AppRecord {
  id?: string
  kind: 'application' | 'holder'
  event: string
  ticket?: string
  waitlist?: boolean
  state: AppState | null
  agreed?: string[]
  answers_sent_at?: number | string | null
  created?: number | string
  decided_at?: number | string | null
  person?: { name?: string; email?: string } | null
  can_pay?: boolean
  checkout_url?: string | null
  thread: string
  hosts: string
  conversation_url?: string
  /** hosts only */ pubkey?: string
  /** hosts only */ email_known?: boolean
  /** hosts only: the host who decided, and the interface when it was not an app (docs/airtable.md §4) */ decided_by?: { name?: string; picture?: string; slug?: string } | null
  decided_via?: string | null
}
/** "Approved by Ada via Airtable" / "Declined by Ada": who decided, for the hosts; '' when the belfry didn't say. */
export function decidedWords(r: Pick<AppRecord, 'state' | 'decided_by' | 'decided_via'>): string {
  const name = typeof r.decided_by?.name === 'string' ? r.decided_by.name.trim().slice(0, 60) : ''
  const verb = r.state === 'declined' ? 'Declined' : r.state === 'approved' || r.state === 'paid' || r.state === 'in' ? 'Approved' : ''
  return name && verb ? `${verb} by ${name}${r.decided_via === 'airtable' ? ' via Airtable' : ''}` : ''
}
const THREAD = /^pod-apply-[a-z0-9-]{1,80}$/, HOSTS = /^pod-hosts-[a-z0-9-]{1,80}$/
const STATES = new Set(['pending', 'approved', 'paid', 'in', 'declined', 'withdrawn'])
/** A record as the belfry sent it, checked (anything odd: null). */
export function recordOf(x: unknown): AppRecord | null {
  if (!x || typeof x !== 'object') return null
  const r = x as Record<string, unknown>
  if (typeof r.thread !== 'string' || !THREAD.test(r.thread) || typeof r.hosts !== 'string' || !HOSTS.test(r.hosts)) return null
  const kind = r.kind === 'holder' ? 'holder' : 'application'
  const state = typeof r.state === 'string' && STATES.has(r.state) ? (r.state as AppState) : null
  if (kind === 'application' && !state) return null
  return { ...(r as object), kind, state, thread: r.thread, hosts: r.hosts, event: String(r.event ?? '') } as AppRecord
}

const json = async (r: Response) => (await r.json().catch(() => ({}))) as Record<string, unknown>
/** Fixed words by error code (never the server's text). */
const WORDS: Record<string, string> = {
  ended: 'The event has ended.', cancelled: 'The event is cancelled.', no_ticket: 'This ticket is no longer offered.',
  not_on_sale: 'This ticket is not on sale now.', members_only: 'This ticket is for members.', requires: 'This ticket needs another ticket first.',
  not_found: 'This event is no longer here.', already_in: 'You already have your place.', none: 'There is no application to change.',
  not_allowed: 'Only the event’s hosts can do this.', unsupported: 'This belfry can’t take applications this way yet.',
}
const fail = (j: Record<string, unknown>, fallback: string) => new Error(j.error === 'requires' ? requiresWords(j) : WORDS[String(j.error)] ?? fallback)

// ---- the questions ---------------------------------------------------------------------------------

/** The ticket's own question as the form's first field (answered under id "prompt", §11). */
export function promptField(t: Pick<Ticket, 'closed' | 'prompt'>): Field | null {
  const p = t.prompt?.trim()
  if (!p) return null
  return { id: PROMPT, render: 'paragraph', label: p.slice(0, 500), options: [], required: !!t.closed }
}
/** The event's questions: the hosts' 30168 (from the relay for members of the event's group, else the
 *  belfry's `questions`: the event itself or its field tags). */
export function eventForm(e: Pick<CalEvent, 'd' | 'creator' | 'hosts'> & { questions?: unknown }): Form | null {
  const hosts = [e.creator, ...(e.hosts ?? [])]
  const local = currentForm(all(me()), e.d, hosts)
  if (local) return local
  return parsedForm(e.questions)
}
const RENDERS = new Set(['shortText', 'paragraph', 'radioButton', 'checkboxes'])
/** GET /events/<link>'s `questions`: the server's PARSED form (groupkeys.py parse_field per field; belfry 17 Dec),
 *  or null. Each field is checked again here: one that breaks the shape is left out, never shown half. */
export function parsedForm(q: unknown): Form | null {
  if (!q || typeof q !== 'object') return null
  const f = q as Partial<Form>
  if (typeof f.id !== 'string' || typeof f.author !== 'string' || typeof f.d !== 'string' || typeof f.coord !== 'string' || !Array.isArray(f.fields)) return null
  const fields = (f.fields as unknown[]).filter((x): x is Form['fields'][number] => {
    const y = x as Form['fields'][number]
    return !!y && typeof y === 'object' && typeof y.id === 'string' && RENDERS.has(y.render) && typeof y.label === 'string' && !!y.label.trim() &&
      Array.isArray(y.options) && y.options.every((o) => o && typeof o.id === 'string' && typeof o.label === 'string') && typeof y.required === 'boolean' &&
      (!/^(radioButton|checkboxes)$/.test(y.render) || y.options.length > 0)
  })
  return { id: f.id, author: f.author, d: f.d, coord: f.coord, at: typeof f.at === 'number' ? f.at : 0, fields }
}
/** What the person is asked for TICKET: its own question, then the hosts' questions (EV-74 pick d). */
export function askedFor(e: Parameters<typeof eventForm>[0] & { coord?: string }, t: Ticket | null): Form {
  const f = eventForm(e)
  const p = t ? promptField(t) : null
  const ticketD = t?.d ?? ''
  const fields = [...(p ? [p] : []), ...(f?.fields ?? []).filter((x) => x.id !== PROMPT && (!x.tickets || x.tickets.includes(ticketD)))]
  // with no 30168 the answers still name the event's form coordinate (§11: any author)
  return f ? { ...f, fields } : { id: '', author: e.creator, d: e.d, coord: `30168:${e.creator}:${e.d}`, at: 0, fields }
}
export { unanswered }

// ---- the questions builder (D, §11) ----------------------------------------------------------------------

export const NEW_QUESTION = 'New question from the hosts'
/** The card of a "New question from the hosts" line in a thread (events/new-question-notice; the kind 9
 *  with ["a", the form] a host's app posts in every thread, §11): the questions that were new for this
 *  thread's person then (the form's questions their newest answers before the line don't have; every
 *  question when they hadn't answered), whether they answered since, and whether I am that person. */
function ticketForThread(thread: string): string | undefined {
  for (const v of demoRecords.values()) if (v.thread === thread) return v.ticket
  for (const v of records.values()) { if (v.r?.thread === thread) return v.r.ticket }
  for (const v of lists.values()) { const r = v.l?.applications.find((x) => x.thread === thread) ?? v.l?.holders.find((x) => x.thread === thread); if (r?.ticket) return r.ticket }
  return undefined
}
export function newQuestionCard(ev: { kind: number; created_at: number; tags: string[][] }, thread: string): { questions: string[]; answered: boolean; mine: boolean } | null {
  if (ev.kind !== 9 || !THREAD.test(thread)) return null
  const coord = ev.tags.find((t) => t[0] === 'a' && typeof t[1] === 'string' && t[1].startsWith(FORM + ':'))?.[1]
  if (!coord) return null
  const d = coord.split(':').slice(2).join(':')
  const e = calendar().find((x) => x.d === d)
  const ticket = ticketForThread(thread)
  const form = e ? eventForm(e) : null
  const sent = all(me()).filter((x) => x.kind === 1069 && x.tags.some((t) => t[0] === 'h' && t[1] === thread)).sort((x, y) => y.created_at - x.created_at)
  const before = sent.find((x) => x.created_at <= ev.created_at), after = sent.find((x) => x.created_at > ev.created_at)
  const had = new Set((before?.tags ?? []).filter((t) => t[0] === 'response' && (t[2] ?? '').trim()).map((t) => t[1]))
  const questions = (form?.fields ?? []).filter((f) => !had.has(f.id) && (!f.tickets || !ticket || f.tickets.includes(ticket))).map((f) => f.label)
  const k = me()
  return { questions, answered: !!after, mine: !!e && e.creator !== k && !e.hosts.has(k) }
}
/** How many questions wait for this person (§11 "A question added later"): every question when they
 *  have not answered at all; else the required ones without an answer, and the ones the hosts added
 *  after their answers (a form version newer than them, a question they never saw). */
export function toAnswer(form: Form, a: Answers | null): number {
  if (!a) return form.fields.length
  const ids = new Set(unanswered(form, a))
  if (form.at > a.at) for (const f of form.fields) if (!(f.id in a.values)) ids.add(f.id)
  return ids.size
}
const FIELD_CHARS = 'abcdefghijklmnopqrstuvwxyz0123456789'
/** a new field id: 6 of [a-z0-9] (§11: 4–8), none of TAKEN, never "prompt" */
export function newFieldId(taken: Iterable<string>): string {
  const t = new Set(taken)
  for (;;) {
    const b = crypto.getRandomValues(new Uint8Array(6))
    const id = [...b].map((x) => FIELD_CHARS[x % 36]).join('')
    if (!t.has(id) && id !== PROMPT) return id
  }
}
/** A host saves the event's questions: the whole new 30168 (d = the event's id, signed by this host)
 *  on the community relay through the outbox. A question added (an id the earlier form didn't have):
 *  "New question from the hosts" (kind 9, ["a", the form]) in every thread of the event this host's
 *  list knows (§11 "A question added later"). */
export async function saveQuestions(e: Pick<CalEvent, 'd' | 'title'> & { link: string }, fields: Form['fields'], before: Form['fields']): Promise<void> {
  const tpl = formEvent(e.d, e.title.slice(0, 200), fields.filter((f) => f.id !== PROMPT), Math.floor(Date.now() / 1000))
  await enqueue('main', tpl)
  const had = new Set(before.map((f) => f.id))
  if (!before.length || !fields.some((f) => f.id !== PROMPT && !had.has(f.id))) return
  // the list as the belfry has it now (the cached one may be empty while it is first asked)
  let l = hostsList(e.link)
  if (!l && !isLocalOnly()) {
    try { const r = await signedFetch(`${BELFRY.api}/events/${encodeURIComponent(e.link)}/applications`, 'GET'); if (r.ok) { const j = await json(r); const arr = (k: string, kind: 'application' | 'holder') => (Array.isArray(j[k]) ? (j[k] as unknown[]) : []).map((x) => recordOf({ kind, ...(x as object) })).filter((x): x is AppRecord => !!x); l = { applications: arr('applications', 'application'), holders: arr('holders', 'holder'), earlier: [] } } } catch { /* no list: no notice */ }
  }
  const threads = [...new Set([...(l?.applications ?? []), ...(l?.holders ?? [])].filter((r) => r.state !== 'declined' && r.state !== 'withdrawn').map((r) => r.thread).filter((t): t is string => !!t))]
  const coord = `${FORM}:${me()}:${e.d}`
  for (const t of threads) await enqueue('groups', { kind: 9, content: NEW_QUESTION, tags: [['h', t], ['a', coord]] })
}

// ---- the hosts (§5 "The first key") -------------------------------------------------------------------

const hostsGroups = new Set<string>() // event d asked this session
/** A host's app, opening (or having just made or saved) event D on a threaded belfry: ask the belfry for the
 *  hosts group (POST /events/<d>/hosts-group, §9). Its 39002 then reaches this device and threads.ts makes
 *  key n = 1 at once (rotate: no key yet), so the first applicant's answers aren't held. Once per event and
 *  device (kv); a failure asks again on the next open. */
export function ensureHostsGroup(d: string): Promise<void> {
  if (!d || isLocalOnly() || !me() || hostsGroups.has(d)) return Promise.resolve()
  hostsGroups.add(d)
  return (async () => {
    if (await kvGet<string>('hosts-group:' + d)) return
    try {
      const r = await signedFetch(`${BELFRY.api}/events/${encodeURIComponent(d)}/hosts-group`, 'POST', { client_id: 'hg-' + d })
      if (!r.ok) { hostsGroups.delete(d); return }
      const j = await r.json() as { group?: unknown }
      if (typeof j.group === 'string' && j.group.startsWith('pod-hosts-')) await kvSet('hosts-group:' + d, j.group)
    } catch { hostsGroups.delete(d) }
  })()
}

/** An applicant never waits on a host (Xavier, #website, 17 Dec: "It's not the user's problem"): a
 *  host's app asks for the hosts group of EVERY event it hosts that hasn't ended, in the background
 *  (runtime.ts: at start and whenever the store changes, at most once a minute), not only when the
 *  event is opened. Each group's 39002 then reaches this device and threads.ts makes key n = 1. One
 *  event at a time; an event asked this session, or already answered on this device (kv), costs nothing. */
let sweeping = false, sweptAt = 0
export function ensureMyHostsGroups() {
  if (sweeping || !threadedApplications() || isLocalOnly() || !me() || Date.now() - sweptAt < 60e3) return
  const k = me(), now = Date.now()
  const ds = calendar().filter((e) => e.isNew && !e.meeting && e.status !== 'cancelled' && e.hosts.has(k) && eventEnd(e) > now && !hostsGroups.has(e.d)).map((e) => e.d)
  sweptAt = now
  if (!ds.length) return
  sweeping = true
  void (async () => { try { for (const d of ds) await ensureHostsGroup(d) } finally { sweeping = false } })()
}

// ---- the participant ------------------------------------------------------------------------------

const records = new Map<string, { at: number; r: AppRecord | null }>() // link → my record
const asking = new Set<string>()
/** My record for the event (GET /events/<link>/application), asked at most once a minute; null: none. */
export function myRecord(link: string): AppRecord | null | undefined {
  if (isLocalOnly() && !records.has(link)) return demoRecords.get(link)
  const got = records.get(link)
  if ((!got || Date.now() - got.at > 60_000) && !asking.has(link) && !isLocalOnly() && me()) {
    asking.add(link)
    records.set(link, { at: Date.now(), r: got?.r ?? null }) // the time first: a failed ask waits its minute
    void (async () => {
      try {
        const r = await signedFetch(`${BELFRY.api}/events/${encodeURIComponent(link)}/application`, 'GET')
        if (r.status === 404) { records.set(link, { at: Date.now(), r: null }); touch(); return }
        if (!r.ok) return
        const rec = recordOf(await json(r))
        const before = JSON.stringify(got?.r ?? null)
        records.set(link, { at: Date.now(), r: rec })
        void kvSet('app:' + link, rec)
        if (JSON.stringify(rec) !== before) touch()
      } catch { /* offline: as before */ } finally { asking.delete(link) }
    })()
    if (!got) void kvGet<AppRecord>('app:' + link).then((k) => { if (k && !records.get(link)?.r) { records.set(link, { at: records.get(link)?.at ?? 0, r: k }); touch() } })
  }
  return got ? got.r : undefined
}
export const forgetRecord = (link: string) => { const g = records.get(link); if (g) g.at = 0 }
const demoRecords = new Map<string, AppRecord>()
/** demo: the thread group as the relay would list it (me and the hosts) */
function demoThread(thread: string, e: CalEvent) {
  const now = Math.floor(Date.now() / 1000), relay = '0'.repeat(63) + '1'
  addEvents([
    { id: thread.slice(-20).padStart(64, '0'), pubkey: relay, sig: '0'.repeat(128), kind: 39000, created_at: now, tags: [['d', thread], ['name', 'Application'], ['private'], ['closed']], content: '' },
    { id: thread.slice(-20).padStart(64, '1'), pubkey: relay, sig: '0'.repeat(128), kind: 39002, created_at: now, tags: [['d', thread], ['p', me()], ['p', e.creator], ...[...(e.hosts ?? [])].map((h) => ['p', h])], content: '' },
  ] as unknown as Parameters<typeof addEvents>[0])
}
/** Demo / tests: set my record. */
export function demoSetRecord(link: string, r: AppRecord | null) { records.set(link, { at: Date.now() + 3600e3, r }); touch() }

/** The answers I sent in THREAD for the event (my newest 1069). */
export const myAnswers = (thread: string, eventD: string): Answers | null => currentAnswers(all(me()).filter((x) => x.tags.some((t) => t[0] === 'h' && t[1] === thread)), me(), eventD)
/** Someone's answers in their thread (the hosts' side). */
export const answersOf = (thread: string, who: string, eventD: string): Answers | null => currentAnswers(all(me()).filter((x) => x.tags.some((t) => t[0] === 'h' && t[1] === thread)), who, eventD)

/** What a thread's application card and answers sheet show (Xavier on votc, 17 Dec: "Application ·
 *  0 answers" while a later version had content, made with the website's stand-in form): the current
 *  answers when they say something, else the person's newest 1069 in the thread that does (the thread
 *  is this event's). An answer to a question the event's form doesn't have is shown too, labelled by
 *  the 30168 that 1069 names when the store has it, else by the answer's own metadata label, else its
 *  field id. Display only: currentAnswers (SPEC) and what counts as unanswered don't change. */
export function shownAnswers(thread: string, who: string, eventD: string, form: Form): { a: Answers | null; form: Form } {
  const mine = all(me()).filter((x) => x.kind === 1069 && x.pubkey === who && x.tags.some((t) => t[0] === 'h' && t[1] === thread))
  const said = (v: Record<string, string>) => Object.values(v).some((x) => x.trim())
  let a = currentAnswers(mine, who, eventD)
  let src = a ? mine.find((x) => x.id === a!.id) : undefined
  if (!a || !said(a.values)) {
    for (const r of [...mine].sort((x, y) => y.created_at - x.created_at || (x.id < y.id ? -1 : 1))) {
      const values: Record<string, string> = {}
      for (const t of r.tags) if (t[0] === 'response' && typeof t[1] === 'string' && typeof t[2] === 'string' && !(t[1] in values)) values[t[1]] = t[2]
      if (said(values)) { a = { id: r.id, at: r.created_at, ticket: r.tags.find((t) => t[0] === 'ticket')?.[1], values }; src = r; break }
    }
  }
  if (!a || !src) return { a, form }
  const known = new Set(form.fields.map((f) => f.id))
  const extra = Object.keys(a.values).filter((k) => !known.has(k) && a!.values[k].trim())
  if (!extra.length) return { a, form }
  // the form the 1069 names (30168:<author>:<d>), when it is here
  const coord = src.tags.find((t) => t[0] === 'a' && typeof t[1] === 'string' && t[1].startsWith(FORM + ':'))?.[1]
  const [, author, d] = coord ? coord.split(':') : []
  const named = author ? all(me()).filter((x) => x.kind === FORM && x.pubkey === author && x.tags.some((t) => t[0] === 'd' && t[1] === d)).sort((x, y) => y.created_at - x.created_at)[0] : undefined
  const theirs = new Map((named?.tags ?? []).filter((t) => t[0] === 'field').map(parseField).filter((f): f is Field => !!f).map((f) => [f.id, f]))
  const own = (k: string) => { const t = src!.tags.find((x) => x[0] === 'response' && x[1] === k); try { const m = JSON.parse(t?.[3] ?? '') as { label?: unknown }; return typeof m?.label === 'string' && m.label.trim() ? m.label.trim().slice(0, 500) : '' } catch { return '' } }
  const fields: Field[] = extra.map((k) => theirs.get(k) ?? { id: k, render: 'paragraph', label: own(k) || (k === PROMPT ? 'Answer' : k), options: [], required: false })
  return { a, form: { ...form, fields: [...form.fields, ...fields] } }
}

/** Answers kept on this device while they could not go (no device set up yet, offline): link → … */
interface Kept { link: string; thread: string; hosts: string; eventCoord: string; eventD: string; ticket: string; form: Form; values: Values }
const KEPT = 'app-kept'
async function keep(k: Kept | null, link: string) { const m = (await kvGet<Record<string, Kept>>(KEPT)) ?? {}; if (k) m[link] = k; else delete m[link]; await kvSet(KEPT, m) }

/** §4 steps 4–5 / §4b (b): the answers as the thread's first message (or a new version), then
 *  /application/sent. 'held': the hosts have no key yet; kept on this device and sent by the
 *  engine (retryHeld) as soon as a host opened an app. */
export async function sendAnswers(link: string, rec: Pick<AppRecord, 'thread' | 'hosts'>, e: Pick<CalEvent, 'd' | 'coord'>, ticket: string, form: Form, values: Values): Promise<'sent' | 'held'> {
  const rumor = answersRumor(me(), form, e.coord, ticket, values, Math.floor(Date.now() / 1000))
  const tpl = { kind: rumor.kind, created_at: rumor.created_at, content: '', tags: [['h', rec.thread], ...rumor.tags] }
  if (isLocalOnly()) { await enqueue('groups', tpl); return 'sent' }
  const eng = threadEngine()
  if (!eng) { await keep({ link, thread: rec.thread, hosts: rec.hosts, eventCoord: e.coord, eventD: e.d, ticket, form, values }, link); throw new Error('timeout: this device isn’t set up for encrypted messages yet. Your answers are kept here.') }
  try {
    // a thread this device already has a key of: a new version through the outbox (the newest counts)
    if (eng.threadKey(rec.thread)) {
      await enqueue('groups', tpl)
      await signedFetch(`${BELFRY.api}/events/${encodeURIComponent(link)}/application/sent`, 'POST', {}).catch(() => undefined)
      await keep(null, link)
      return 'sent'
    }
    const r = await eng.startThread(rec.thread, rec.hosts, link, [tpl])
    await keep(null, link)
    forgetRecord(link); touch()
    return r
  } catch (x) {
    if (x instanceof HeldError) return 'held'
    throw x
  }
}
/** The thread is held on this device (Ready, not sent yet: apply-held). */
export const isHeld = (thread: string) => !!threadEngine()?.isHeld(thread)

/** POST /events/<d>/apply (§4 step 3; no answers in it). 422 private_answers on a belfry that wasn't
 *  known to thread: it was updated while this tab was open (belfry 17 Dec). */
export async function applyThreaded(e: Pick<CalEvent, 'd'>, ticket: string, agreed: string[], clientId: string): Promise<AppRecord & { already?: boolean }> {
  if (isLocalOnly()) { // demo: what the belfry would answer, and the thread group the relay would hold
    const rec: AppRecord = { id: 'demo-' + e.d, kind: 'application', event: e.d, ticket, state: 'pending', thread: `pod-apply-demo-${e.d}`, hosts: `pod-hosts-demo-${e.d}`, answers_sent_at: null }
    demoThread(rec.thread, e as CalEvent)
    const link = (e as CalEvent).slug || e.d
    records.delete(link)
    demoRecords.set(link, rec)
    return rec
  }
  const r = await signedFetch(`${BELFRY.api}/events/${e.d}/apply`, 'POST', { ticket, ...(agreed.length ? { agreed } : {}), client_id: clientId })
  const j = await json(r)
  if (r.status === 422 && j.error === 'private_answers') learnThreadedApplications()
  if (!r.ok) throw fail(j, 'Your application did not go through. Try again.')
  if (j.already === true) return { ...(j as object), already: true } as AppRecord & { already: boolean }
  const rec = recordOf({ ...j, kind: 'application', state: 'pending', event: (j.event as string) ?? e.d })
  if (!rec) throw new Error('Your application did not go through. Try again.')
  return rec
}

/** EV-88: the applicant withdraws (the thread stays; they keep writing). */
export async function withdrawThreaded(link: string): Promise<void> {
  if (isLocalOnly()) { const r = demoRecords.get(link); if (r) { r.state = 'withdrawn'; touch() } return }
  const r = await signedFetch(`${BELFRY.api}/events/${encodeURIComponent(link)}/application/withdraw`, 'POST', {})
  if (!r.ok) throw fail(await json(r), 'That did not work. Try again.')
  forgetRecord(link); touch()
}

// ---- the hosts ------------------------------------------------------------------------------------

export interface HostsList { applications: AppRecord[]; holders: AppRecord[]; earlier: unknown[] }
const lists = new Map<string, { at: number; l: HostsList | null }>()
const listing = new Set<string>()
/** GET /events/<link>/applications (hosts): asked at most every 30 s while shown. */
export function hostsList(link: string): HostsList | null | undefined {
  const got = lists.get(link)
  if ((!got || Date.now() - got.at > 30_000) && !listing.has(link) && !isLocalOnly()) {
    listing.add(link)
    lists.set(link, { at: Date.now(), l: got?.l ?? null })
    void (async () => {
      try {
        const r = await signedFetch(`${BELFRY.api}/events/${encodeURIComponent(link)}/applications`, 'GET')
        if (!r.ok) return
        const j = await json(r)
        const arr = (k: string, kind: 'application' | 'holder') => (Array.isArray(j[k]) ? (j[k] as unknown[]) : []).map((x) => recordOf({ kind, ...(x as object) })).filter((x): x is AppRecord => !!x)
        const l: HostsList = { applications: arr('applications', 'application'), holders: arr('holders', 'holder'), earlier: Array.isArray(j.earlier) ? j.earlier : [] }
        const before = JSON.stringify(got?.l ?? null)
        lists.set(link, { at: Date.now(), l })
        if (JSON.stringify(l) !== before) touch()
      } catch { /* offline */ } finally { listing.delete(link) }
    })()
  }
  return got ? got.l : undefined
}
/** The hosts' list as this device has it now, without asking (core/appgroups.ts reads names from it). */
export const hostsListKnown = (link: string): HostsList | null | undefined => lists.get(link)?.l
export const forgetList = (link: string) => { const g = lists.get(link); if (g) g.at = 0 }
/** Demo / tests: the hosts' list. */
export function demoSetHostsList(link: string, l: HostsList) { lists.set(link, { at: Date.now() + 3600e3, l }); touch() }

/** §8: approve, decline, or mark paid, by application id (the belfry checks no question). */
export async function decideThreaded(e: Pick<CalEvent, 'd'>, link: string, app: AppRecord, action: 'approve' | 'decline', paid?: boolean): Promise<void> {
  if (isLocalOnly()) { app.state = action === 'decline' ? 'declined' : paid ? 'in' : 'approved'; touch(); return }
  const r = await signedFetch(`${BELFRY.api}/events/${e.d}/decide`, 'POST', { ...(app.id ? { application: app.id } : { pubkey: app.pubkey }), action, ...(app.ticket ? { ticket: app.ticket } : {}), ...(paid ? { paid: true } : {}) })
  if (!r.ok) throw fail(await json(r), 'That did not work. Try again.')
  forgetList(link); touch()
}
