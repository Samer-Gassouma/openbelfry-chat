// The hosts' questions for an event (collective-belfry docs/event-applications.md §11, EV-81, EV-85,
// EV-86): NIP-101 "Forms on Nostr" (draft), a kind 30168 template per event and kind 1069 answers
// sent inside the participant's encrypted thread. The pure rules only: no store, no network, no
// browser APIs, so the community websites can bundle this file alone (vectors/forms.json).
//
// Never log or throw an answer's text: errors here say what failed only.

export const FORM = 30168, ANSWERS = 1069
export const PROMPT = 'prompt' // the ticket's own prompt, answered under this field id
const FIELD_ID = /^[a-z0-9]{4,8}$/
const MAX_FIELDS = 50, MAX_LABEL = 500, MAX_OPTIONS = 50, MAX_ANSWER = 5000

export type Render = 'shortText' | 'paragraph' | 'radioButton' | 'checkboxes'
export interface Option { id: string; label: string }
export interface Field {
  id: string
  render: Render
  label: string
  options: Option[] // option fields only
  required: boolean
  /** EV-86: the tickets this question is for (their d); undefined = everyone. Read, not applied yet. */
  tickets?: string[]
}
export interface Form { id: string; author: string; d: string; coord: string; at: number; fields: Field[] }
export const fieldsForTicket = (form: Form, ticket: string): Form => ({ ...form, fields: form.fields.filter((f) => !f.tickets || f.tickets.includes(ticket)) })

interface Ev { id: string; pubkey: string; kind: number; created_at: number; tags: string[][]; content: string }
const isEv = (e: unknown): e is Ev => !!e && typeof e === 'object' && typeof (e as Ev).id === 'string' && typeof (e as Ev).pubkey === 'string' &&
  typeof (e as Ev).kind === 'number' && typeof (e as Ev).created_at === 'number' && Array.isArray((e as Ev).tags)
const tag = (e: { tags: string[][] }, k: string) => e.tags.find((t) => t[0] === k)?.[1]
const json = (s: unknown): unknown => { if (typeof s !== 'string') return undefined; try { return JSON.parse(s) } catch { return undefined } }
/** newest first; the same second: the lowest id */
const newer = (a: { created_at: number; id: string }, b: { created_at: number; id: string }) => b.created_at - a.created_at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)

const RENDERS: Record<string, Render[]> = { text: ['shortText', 'paragraph'], option: ['radioButton', 'checkboxes'] }

/** One ["field", id, type, label, options, settings] tag → a Field, or null when it breaks a rule. */
export function parseField(t: string[]): Field | null {
  if (t[0] !== 'field' || t.length < 6) return null
  const [, id, type, label, optJson, setJson] = t
  if (!(FIELD_ID.test(id) || id === PROMPT) || !RENDERS[type] || typeof label !== 'string' || !label.trim() || label.length > MAX_LABEL) return null
  const s = json(setJson)
  if (!s || typeof s !== 'object' || Array.isArray(s)) return null
  const st = s as { renderElement?: unknown; required?: unknown; tickets?: unknown }
  const render = (st.renderElement ?? (type === 'text' ? 'shortText' : 'radioButton')) as Render
  if (!RENDERS[type].includes(render)) return null
  let options: Option[] = []
  if (type === 'option') {
    const o = json(optJson)
    if (!Array.isArray(o) || !o.length || o.length > MAX_OPTIONS) return null
    options = o.map((x) => (Array.isArray(x) && typeof x[0] === 'string' && typeof x[1] === 'string' && x[0] && !x[0].includes(';') && x[1].trim() ? { id: x[0], label: x[1] } : null)).filter((x): x is Option => !!x)
    if (options.length !== o.length || new Set(options.map((x) => x.id)).size !== options.length) return null
  }
  const tickets = Array.isArray(st.tickets) ? [...new Set(st.tickets.filter((x): x is string => typeof x === 'string' && !!x))] : undefined
  return { id, render, label: label.trim(), options, required: st.required === true, ...(tickets && tickets.length ? { tickets } : {}) }
}

/** The event's form: the newest 30168 with d = the event's id by one of its current HOSTS (EV-85).
 *  Fields that break a rule are left out; a repeated field id keeps its first. */
export function currentForm(events: unknown[], eventId: string, hosts: Iterable<string>): Form | null {
  const hs = new Set(hosts)
  const cands = events.filter((e): e is Ev => isEv(e) && e.kind === FORM && hs.has(e.pubkey) && tag(e, 'd') === eventId).sort(newer)
  const e = cands[0]
  if (!e) return null
  const seen = new Set<string>(), fields: Field[] = []
  for (const t of e.tags) {
    if (fields.length >= MAX_FIELDS) break
    const f = parseField(t)
    if (f && !seen.has(f.id)) { seen.add(f.id); fields.push(f) }
  }
  return { id: e.id, author: e.pubkey, d: eventId, coord: `${FORM}:${e.pubkey}:${eventId}`, at: e.created_at, fields }
}

/** A field's tag, for a host's app writing the form. */
export function fieldTag(f: Field): string[] {
  const type = f.render === 'shortText' || f.render === 'paragraph' ? 'text' : 'option'
  const settings: Record<string, unknown> = { renderElement: f.render, required: f.required }
  if (f.tickets && f.tickets.length) settings.tickets = f.tickets
  return ['field', f.id, type, f.label, JSON.stringify(type === 'option' ? f.options.map((o) => [o.id, o.label]) : []), JSON.stringify(settings)]
}
/** The 30168 template (unsigned; the host's account signs it). */
export const formEvent = (eventId: string, name: string, fields: Field[], at: number) =>
  ({ kind: FORM, created_at: at, tags: [['d', eventId], ['name', name], ...fields.map(fieldTag)], content: '' })

export type Values = Record<string, string | string[]>

/** An answer's text in a response tag: options joined by ';' (their ids, in the form's order). */
function valueOf(f: Field, v: string | string[] | undefined): string | null {
  if (v === undefined) return null
  if (f.render === 'checkboxes') {
    const picked = new Set(Array.isArray(v) ? v : v.split(';'))
    const ids = f.options.map((o) => o.id).filter((id) => picked.has(id))
    return ids.length ? ids.join(';') : null
  }
  const s = (Array.isArray(v) ? v[0] : v) ?? ''
  if (f.render === 'radioButton') return f.options.some((o) => o.id === s) ? s : null
  const t = s.trim()
  return t ? t.slice(0, MAX_ANSWER) : null
}

/** The kind 1069 rumor of a participant's answers (every answer each time; the newest counts):
 *  a = the form, e = its version, a = the event, ticket, one response per answered field, in the
 *  form's order. Unsigned: it goes inside the thread's 8572 (outer ["silent","1"]). */
/** answersRumor's refusals, by name: 'form_coord' (the form is not 30168:<64 hex>:<the event's d>),
 *  'no_answers' (no value names a question of the form). */
export class FormError extends Error { constructor(public code: 'form_coord' | 'no_answers') { super(code === 'form_coord' ? 'These questions don’t belong to this event. Reload and try again.' : 'Answer at least one question.'); this.name = 'FormError' } }
export function answersRumor(author: string, form: Form, eventCoord: string, ticket: string, values: Values, at: number) {
  // votc 17 Dec: a stand-in form named the event (31923) instead of 30168:<host>:<d>, and an answer
  // went out that read back empty. Refuse both before anything is sent.
  const d = eventCoord.split(':').slice(2).join(':')
  if (!new RegExp(`^${FORM}:[0-9a-f]{64}:`).test(form.coord) || !d || form.coord.slice(String(FORM).length + 66) !== d) throw new FormError('form_coord')
  const ids = new Set(form.fields.map((f) => f.id))
  if (!Object.keys(values).some((k) => ids.has(k))) throw new FormError('no_answers')
  const tags: string[][] = [['a', form.coord], ['e', form.id], ['a', eventCoord], ['ticket', ticket]]
  for (const f of form.fields) { const v = valueOf(f, values[f.id]); if (v !== null) tags.push(['response', f.id, v, '{}']) }
  return { pubkey: author, kind: ANSWERS, created_at: at, tags, content: '' }
}

export interface Answers { id: string; at: number; formVersion?: string; ticket?: string; values: Record<string, string> }
/** Does a tags's value name the event's form: 30168:<any author>:<the event's id> (a host who
 *  republishes the form changes its author, not what earlier answers answer). */
const namesForm = (v: unknown, eventId: string) => typeof v === 'string' && v.startsWith(FORM + ':') && v.endsWith(':' + eventId) && v.length === String(FORM).length + 66 + eventId.length
/** AUTHOR's answers to the event's form (EVENT_ID = its d): their newest 1069 naming it (a); it
 *  replaces every earlier one. Responses to fields the form no longer has are kept (apps may show them as an earlier question). */
export function currentAnswers(rumors: unknown[], author: string, eventId: string): Answers | null {
  const r = rumors.filter((e): e is Ev => isEv(e) && e.kind === ANSWERS && e.pubkey === author && e.tags.some((t) => t[0] === 'a' && namesForm(t[1], eventId))).sort(newer)[0]
  if (!r) return null
  const values: Record<string, string> = {}
  for (const t of r.tags) if (t[0] === 'response' && typeof t[1] === 'string' && typeof t[2] === 'string' && !(t[1] in values)) values[t[1]] = t[2]
  return { id: r.id, at: r.created_at, formVersion: tag(r, 'e'), ticket: tag(r, 'ticket'), values }
}

/** The values an app shows back in the form (checkboxes as lists of option ids). */
export function valuesOf(form: Form, a: Answers | null): Values {
  const out: Values = {}
  if (!a) return out
  for (const f of form.fields) { const v = a.values[f.id]; if (v !== undefined) out[f.id] = f.render === 'checkboxes' ? v.split(';').filter(Boolean) : v }
  return out
}

/** "Hasn't answered N questions": the REQUIRED fields of the current form with no valid answer in
 *  the newest answers (an empty text, an unknown option, no option ticked: not answered). The
 *  ticket scope is not applied yet (EV-86). */
export function unanswered(form: Form, a: Answers | null): string[] {
  return form.fields.filter((f) => f.required && valueOf(f, a?.values[f.id]) === null).map((f) => f.id)
}
