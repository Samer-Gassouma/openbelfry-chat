// To-dos in any private conversation (CH-103, collective-belfry docs/encrypted.md §30b): the usual
// 2100 / 2101 / 2103 (and 1010 edits, CH-106) as rumors of a people conversation (one 8572 copy per person), p = every
// participant, no h. Personal to-dos (§30, CH-102) are the case of a conversation of one. Pure:
// no store, no network; checked by vectors/dm-todos.json and vectors/personal-todos.json.

export const TODO = 2100, TODO_ACTION = 2101, TODO_COMMENT = 2103, TODO_EDIT = 1010
const HEX = /^[0-9a-f]{64}$/
const ACTIONS = new Set(['claim', 'unclaim', 'working', 'idle', 'done', 'undone', 'assign', 'unassign', 'delete', 'moved'])

// ---- CH-109: a to-do moved to another place (vectors/todo-move.json) ---------------------------------
// A place on the wire: "h:<group id>" (a channel or group every reader of the other place may know), ""
// (not named: a personal to-do, or a place the other place's readers may not all know), and, in
// moved-from only, "private" (a private conversation or private group, not named).
const PLACE = /^h:[A-Za-z0-9_-]{1,100}$/
export interface Moved { /** who moved it */ by: string; at: number; /** "h:<id>" or "" */ place: string; /** the new 2100's id, "" when the place is not named */ id: string }
export interface MovedFrom { /** "h:<id>", "private" or "" (a personal to-do) */ place: string; /** the to-do's FIRST id (kept when moved again) */ first: string }
/** The old place's 2101 ["action","moved"]: its one ["moved-to", <place>, <new id>]: both named or both "". */
export function movedToOf(r: { tags: string[][] }): { place: string; id: string } | null {
  const l = r.tags.filter((t) => t[0] === 'moved-to')
  if (l.length !== 1 || typeof l[0][1] !== 'string' || typeof l[0][2] !== 'string') return null
  const [, place, id] = l[0]
  return (place === '' && id === '') || (PLACE.test(place) && HEX.test(id)) ? { place, id } : null
}
/** The new place's 2100: its one ["moved-from", <place>, <first id>]; anything else: an ordinary to-do. */
export function movedFromOf(r: { tags: string[][] }): MovedFrom | undefined {
  const l = r.tags.filter((t) => t[0] === 'moved-from')
  if (l.length !== 1 || typeof l[0][1] !== 'string' || typeof l[0][2] !== 'string') return undefined
  const [, place, first] = l[0]
  return (place === '' || place === 'private' || PLACE.test(place)) && HEX.test(first) ? { place, first } : undefined
}
/** A 2101 the mover re-sent in the new place to carry the state over (assign, done): ["moved","1"]. It
 *  counts as any 2101; apps that know it show no line for it (the "moved this here" line stands for it). */
export const carried = (r: { tags: string[][] }) => r.tags.some((t) => t[0] === 'moved' && t[1] === '1')

export interface TodoRumor { id: string; pubkey: string; created_at: number; kind: number; tags: string[][]; content: string }
export interface ConvTodo { /** CH-109: moved away from here (read-only from then on) */ moved?: Moved; /** CH-109: it came from another place */ movedFrom?: MovedFrom; id: string; title: string; author: string; at: number; done: boolean; assignee: string | null; comments: { author: string; text: string; at: number; /** CH-111: the comment's own pictures and files (imeta) */ files?: string[][] }[]; /** the 2100's ["due", <unix seconds>], when it has one valid tag */ due?: number
  /** its pictures and files (CH-101): the imeta tags (NIP-92) of its latest version, each with a url */
  files: string[][]
  /** CH-108: its ["description", text] of its latest version (trimmed, at most 2000 UTF-16 units; absent or empty = none) */
  description?: string
  /** CH-106: each kept edit (1010) that changed something, in order: who, when, which fields */
  edits: TodoEdit[] }
/** one kept edit that changed something: which fields; files: how many were added and removed (by url);
 *  due: the new due date (null: cleared) when it changed */
export interface TodoEdit { who: string; at: number; changed: ('title' | 'due' | 'files' | 'description')[]; added?: number; removed?: number; due?: number | null; /** CH-108: true when the description was taken away */ cleared?: true }
export type EditField = 'title' | 'due' | 'files' | 'description'

const vals = (r: { tags: string[][] }, k: string) => r.tags.filter((t) => t[0] === k).map((t) => t[1])
const one = (r: { tags: string[][] }, k: string) => { const v = vals(r, k); return v.length === 1 ? v[0] : undefined }
/** a version's due date: one tag of unix seconds, else none */
const dueOf = (r: { tags: string[][] }) => { const d = one(r, 'due'); return d && /^[1-9][0-9]{0,11}$/.test(d) ? Number(d) : undefined }
/** a version's description (CH-108, as iOS reads it): the first ["description"] tag, trimmed, at most 2000 UTF-16 units; empty = none */
export const DESCRIPTION_MAX = 2000
export const descOf = (r: { tags: string[][] }) => { const t = r.tags.find((x) => x[0] === 'description' && typeof x[1] === 'string'); const d = t ? t[1].trim().slice(0, DESCRIPTION_MAX) : ''; return d || undefined }
/** a version's pictures and files: imeta tags with an https url (at most 20) */
let webUrl = /^url https:\/\/\S+$/
/** Tests against a local relay only (VITE_TEST_RELAYS; its file server is http://127.0.0.1): http counts too. */
export const testAllowHttpFiles = () => { webUrl = /^url https?:\/\/\S+$/ }
export const imetaOf = (r: { tags: string[][] }) => r.tags.filter((t) => t[0] === 'imeta' && t.slice(1).some((x) => webUrl.test(x))).slice(0, 20)
const fieldOf = (m: string[], k: string) => { const x = m.slice(1).find((y) => y.startsWith(k + ' ')); return x ? x.slice(k.length + 1) : '' }
/** CH-111, the ONE reader rule (vectors/todo-files.json; channel, group, conversation, each 1010, a comment): the
 *  files are the imeta tags; their addresses leave the text (an address without an imeta stays); what is left,
 *  trimmed. */
export function textAndFiles(r: { content: string; tags: string[][] }): { text: string; files: string[][] } {
  const files = imetaOf(r)
  let text = r.content
  for (const m of files) text = text.split(fieldOf(m, 'url')).join('')
  return { text: text.trim(), files }
}
/** A to-do version's title and files: the text cut at 300 UTF-16 units; one that is only files is titled with
 *  the first file's name (alt). */
export function titleAndFiles(r: { content: string; tags: string[][] }): { title: string; files: string[][] } {
  const { text, files } = textAndFiles(r)
  return { title: (text || (files.length ? fileName(files[0]) : '')).slice(0, 300), files }
}
/** what a file is called: its name (alt), else by what it is */
export const fileName = (m: string[]) => fieldOf(m, 'alt').trim() || (fieldOf(m, 'm').startsWith('image/') ? 'Picture' : fieldOf(m, 'm').startsWith('audio/') ? 'Audio recording' : 'File')
/** a file with a decryption-key is sealed: it opens only when the algorithm is aes-gcm, the key 64 hex, the nonce
 *  24 hex, x and ox 64 lowercase hex (else it stays, as a file that can't be opened); without one it is shown
 *  from its address (vectors/dm-todo-files.json) */
export function fileState(m: string[]): { sealed: boolean; readable: boolean } {
  const f = (k: string) => fieldOf(m, k), hex = (v: string, n: number) => v.length === n && /^[0-9a-f]+$/.test(v)
  if (!m.slice(1).some((x) => x.startsWith('decryption-key '))) return { sealed: false, readable: true }
  return { sealed: true, readable: f('encryption-algorithm') === 'aes-gcm' && hex(f('decryption-key'), 64) && hex(f('decryption-nonce'), 24) && hex(f('x'), 64) && hex(f('ox'), 64) }
}

/** Why a rumor found in the conversation of PEOPLE (every participant, me included) is dropped, or
 *  null to keep it: a to-do kind; no h, no t; its p exactly the conversation's people; its author
 *  one of them; a 2101's action known, e naming one to-do; assign / unassign: one `to`, a participant. */
export function dropWhy(r: TodoRumor, people: string[]): string | null {
  if (r.kind !== TODO && r.kind !== TODO_ACTION && r.kind !== TODO_COMMENT && r.kind !== TODO_EDIT) return 'not a to-do kind'
  if (vals(r, 'h').length || vals(r, 't').length) return 'an h or t tag: a channel’s to-do'
  const want = [...new Set(people)].sort(), ps = [...new Set(vals(r, 'p'))].sort()
  if (ps.length !== want.length || ps.some((p, i) => p !== want[i])) return 'its p are not the conversation’s people'
  if (!want.includes(r.pubkey)) return 'its author is not a participant'
  if (r.kind === TODO) return titleAndFiles(r).title ? null : 'no title'
  const e = one(r, 'e')
  if (!e || !HEX.test(e)) return 'no single e'
  if (r.kind === TODO_COMMENT) { const c = textAndFiles(r); return c.text || c.files.length ? null : 'an empty comment' }
  if (r.kind === TODO_EDIT) return titleAndFiles(r).title ? null : 'an edit without a title'
  const a = one(r, 'action')
  if (!a || !ACTIONS.has(a)) return 'an unknown action'
  if (a === 'moved' && !movedToOf(r)) return 'moved without one valid moved-to'
  if (a === 'assign' || a === 'unassign') {
    const to = vals(r, 'to')
    if (to.length !== 1) return 'assign / unassign without one to'
    if (!want.includes(to[0])) return 'to names someone outside the conversation'
  }
  return null
}

/** The conversation's to-dos from its rumors (any order): kept rumors only, in date order (the same
 *  second: by id). Any participant adds, claims, assigns, updates and edits (CH-106: a 1010 naming the
 *  to-do is its whole new version: title = content, its due and imeta tags; the latest wins); only the
 *  author deletes. An edit naming no to-do (or one before it was made) changes nothing. */
export function convTodos(rumors: TodoRumor[], people: string[]): ConvTodo[] {
  const kept = rumors.filter((r) => dropWhy(r, people) === null).sort((a, b) => a.created_at - b.created_at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  const todos = new Map<string, ConvTodo>()
  for (const r of kept) {
    if (r.kind === TODO) {
      if (todos.has(r.id)) continue
      const d = dueOf(r) // a due date as on a channel's to-do: one tag of unix seconds, else none (the to-do is kept)
      todos.set(r.id, { id: r.id, title: titleAndFiles(r).title, author: r.pubkey, at: r.created_at, done: false, assignee: null, comments: [], files: imetaOf(r), edits: [], ...(d !== undefined ? { due: d } : {}), ...(descOf(r) ? { description: descOf(r) } : {}), ...(movedFromOf(r) ? { movedFrom: movedFromOf(r) } : {}) })
      continue
    }
    const t = todos.get(one(r, 'e')!)
    if (!t) continue
    // CH-109: once moved, nothing dated after the move counts here (the same second counts as before)
    if (t.moved && r.created_at > t.moved.at) continue
    if (r.kind === TODO_EDIT) {
      const title = titleAndFiles(r).title, due = dueOf(r), files = imetaOf(r), description = descOf(r)
      const changed: EditField[] = []
      if (title !== t.title) changed.push('title')
      if (due !== t.due) changed.push('due')
      if (JSON.stringify(files) !== JSON.stringify(t.files)) changed.push('files')
      if (description !== t.description) changed.push('description')
      if (changed.length) {
        const urls = (l: string[][]) => new Set(l.map((x) => x.find((y) => y.startsWith('url '))!))
        const was = urls(t.files), now = urls(files)
        const e: TodoEdit = { who: r.pubkey, at: r.created_at, changed }
        if (changed.includes('files')) { e.added = [...now].filter((u) => !was.has(u)).length; e.removed = [...was].filter((u) => !now.has(u)).length }
        if (changed.includes('due')) e.due = due ?? null
        if (changed.includes('description') && description === undefined) e.cleared = true
        t.edits.push(e)
      }
      t.title = title; t.files = files
      if (due !== undefined) t.due = due; else delete t.due
      if (description !== undefined) t.description = description; else delete t.description
      continue
    }
    if (r.kind === TODO_COMMENT) { const c = textAndFiles(r); t.comments.push({ author: r.pubkey, text: c.text.slice(0, 2000), at: r.created_at, ...(c.files.length ? { files: c.files } : {}) }); continue }
    const a = one(r, 'action')!, to = one(r, 'to')
    if (a === 'claim') t.assignee = r.pubkey
    else if (a === 'unclaim') { if (t.assignee === r.pubkey) t.assignee = null }
    else if (a === 'assign') t.assignee = to!
    else if (a === 'unassign') { if (t.assignee === to) t.assignee = null }
    else if (a === 'done') t.done = true
    else if (a === 'undone') t.done = false
    else if (a === 'delete') { if (r.pubkey === t.author) todos.delete(t.id) }
    else if (a === 'moved') { if (!t.moved) t.moved = { by: r.pubkey, at: r.created_at, ...movedToOf(r)! } } // the earliest valid one wins
  }
  return [...todos.values()]
}

/** The open count and state the conversation's header shows: open, of them assigned, done. */
export function todoState(todos: ConvTodo[]) {
  const open = todos.filter((t) => !t.done)
  return { open: open.length, assigned: open.filter((t) => t.assignee).length, done: todos.length - open.length }
}

/** §30b: each person's copy is silent (no push), except the copy to the person an assignment gives
 *  the to-do to, when that is not its sender (they are told). */
export function silentCopy(r: { pubkey: string; kind: number; tags: string[][] }, recipient: string): boolean {
  if (r.kind === TODO_ACTION && one(r, 'action') === 'assign' && one(r, 'to') === recipient && recipient !== r.pubkey) return false
  return true
}

/** Whether the copy of R (any rumor of a people conversation, sent by ME) to RECIPIENT goes silent:
 *  my own copy always; a to-do's (2100–2103, and its edits 1010) every copy but an assignment's to someone else (§30b); any
 *  other kind (a message) only mine. What dm.ts puts on each outer copy. */
export function copyIsSilent(r: { pubkey: string; kind: number; tags: string[][] }, recipient: string, me: string): boolean {
  if (recipient === me) return true
  return ((r.kind >= TODO && r.kind <= TODO_COMMENT) || r.kind === TODO_EDIT) && silentCopy(r, recipient)
}

/** The tags of a to-do rumor in the conversation of PEOPLE: p = every participant, then the rest. */
export const convTags = (people: string[], more: string[][] = []) => [...[...new Set(people)].sort().map((p) => ['p', p]), ...more]

// ---- CH-109: what a move sends (pure; the senders add each place's own tags: h + t, or p) --------------
/** A place a to-do lives in. `open`: a channel or group every member of the belfry may know exists. */
export type MovePlace = { kind: 'personal' } | { kind: 'conv' } | { kind: 'group'; id: string; open: boolean }
/** How a place is written in the OTHER place: named only when it is an open channel or group. */
export const placeNamed = (p: MovePlace): string | null => (p.kind === 'group' && p.open ? 'h:' + p.id : null)
export interface MoveParts {
  /** the to-do's first id (its own moved-from's when it has moved before) */
  first: string
  /** the new place's 2100: content and tags (title, due, description, imeta of the latest version, moved-from) */
  todo: { content: string; tags: string[][] }
  /** the state carried over, as 2101s in the new place after the 2100, each with ["moved","1"]: who is on it
   *  (when they can read the new place), then done */
  state: ({ action: 'assign'; who: string } | { action: 'done' })[]
  /** the old place's 2101, given the new 2100's id: e, action moved, moved-to */
  old: (newId: string) => string[][]
}
export function moveParts(t: { id: string; title: string; due?: number; description?: string; files?: string[][]; assignee?: string | null; done: boolean; movedFrom?: MovedFrom }, from: MovePlace, to: MovePlace, mayRead: (pk: string) => boolean): MoveParts {
  const first = t.movedFrom?.first ?? t.id
  const fromPlace = placeNamed(from) ?? (from.kind === 'personal' ? '' : 'private')
  const toPlace = placeNamed(to)
  const desc = (t.description ?? '').trim().slice(0, DESCRIPTION_MAX)
  return {
    first,
    todo: { content: t.title.trim().slice(0, 300), tags: [...(t.due ? [['due', String(t.due)]] : []), ...(desc ? [['description', desc]] : []), ...(t.files ?? []), ['moved-from', fromPlace, first]] },
    state: [...(t.assignee && mayRead(t.assignee) ? [{ action: 'assign' as const, who: t.assignee }] : []), ...(t.done ? [{ action: 'done' as const }] : [])],
    old: (newId) => [['e', t.id], ['action', 'moved'], ['moved-to', toPlace ?? '', toPlace ? newId : '']],
  }
}
