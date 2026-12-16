// To-dos in any private conversation (CH-103, collective-belfry docs/encrypted.md §30b): the usual
// 2100 / 2101 / 2103 as rumors of a people conversation (one 8572 copy per person), p = every
// participant, no h. Personal to-dos (§30, CH-102) are the case of a conversation of one. Pure:
// no store, no network; checked by vectors/dm-todos.json and vectors/personal-todos.json.

export const TODO = 2100, TODO_ACTION = 2101, TODO_COMMENT = 2103
const HEX = /^[0-9a-f]{64}$/
const ACTIONS = new Set(['claim', 'unclaim', 'working', 'idle', 'done', 'undone', 'assign', 'unassign', 'delete'])

export interface TodoRumor { id: string; pubkey: string; created_at: number; kind: number; tags: string[][]; content: string }
export interface ConvTodo { id: string; title: string; author: string; at: number; done: boolean; assignee: string | null; comments: { author: string; text: string; at: number }[]; /** the 2100's ["due", <unix seconds>], when it has one valid tag */ due?: number }

const vals = (r: { tags: string[][] }, k: string) => r.tags.filter((t) => t[0] === k).map((t) => t[1])
const one = (r: { tags: string[][] }, k: string) => { const v = vals(r, k); return v.length === 1 ? v[0] : undefined }

/** Why a rumor found in the conversation of PEOPLE (every participant, me included) is dropped, or
 *  null to keep it: a to-do kind; no h, no t; its p exactly the conversation's people; its author
 *  one of them; a 2101's action known, e naming one to-do; assign / unassign: one `to`, a participant. */
export function dropWhy(r: TodoRumor, people: string[]): string | null {
  if (r.kind !== TODO && r.kind !== TODO_ACTION && r.kind !== TODO_COMMENT) return 'not a to-do kind'
  if (vals(r, 'h').length || vals(r, 't').length) return 'an h or t tag: a channel’s to-do'
  const want = [...new Set(people)].sort(), ps = [...new Set(vals(r, 'p'))].sort()
  if (ps.length !== want.length || ps.some((p, i) => p !== want[i])) return 'its p are not the conversation’s people'
  if (!want.includes(r.pubkey)) return 'its author is not a participant'
  if (r.kind === TODO) return r.content.trim() ? null : 'no title'
  const e = one(r, 'e')
  if (!e || !HEX.test(e)) return 'no single e'
  if (r.kind === TODO_COMMENT) return r.content.trim() ? null : 'an empty comment'
  const a = one(r, 'action')
  if (!a || !ACTIONS.has(a)) return 'an unknown action'
  if (a === 'assign' || a === 'unassign') {
    const to = vals(r, 'to')
    if (to.length !== 1) return 'assign / unassign without one to'
    if (!want.includes(to[0])) return 'to names someone outside the conversation'
  }
  return null
}

/** The conversation's to-dos from its rumors (any order): kept rumors only, in date order (the same
 *  second: by id). Any participant adds, claims, assigns and updates; only the author deletes. */
export function convTodos(rumors: TodoRumor[], people: string[]): ConvTodo[] {
  const kept = rumors.filter((r) => dropWhy(r, people) === null).sort((a, b) => a.created_at - b.created_at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  const todos = new Map<string, ConvTodo>()
  for (const r of kept) {
    if (r.kind === TODO) {
      if (todos.has(r.id)) continue
      const d = one(r, 'due') // a due date as on a channel's to-do: one tag of unix seconds, else none (the to-do is kept)
      todos.set(r.id, { id: r.id, title: r.content.trim().slice(0, 300), author: r.pubkey, at: r.created_at, done: false, assignee: null, comments: [], ...(d && /^[1-9][0-9]{0,11}$/.test(d) ? { due: Number(d) } : {}) })
      continue
    }
    const t = todos.get(one(r, 'e')!)
    if (!t) continue
    if (r.kind === TODO_COMMENT) { t.comments.push({ author: r.pubkey, text: r.content.slice(0, 2000), at: r.created_at }); continue }
    const a = one(r, 'action')!, to = one(r, 'to')
    if (a === 'claim') t.assignee = r.pubkey
    else if (a === 'unclaim') { if (t.assignee === r.pubkey) t.assignee = null }
    else if (a === 'assign') t.assignee = to!
    else if (a === 'unassign') { if (t.assignee === to) t.assignee = null }
    else if (a === 'done') t.done = true
    else if (a === 'undone') t.done = false
    else if (a === 'delete') { if (r.pubkey === t.author) todos.delete(t.id) }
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
 *  my own copy always; a to-do's (2100–2103) every copy but an assignment's to someone else (§30b); any
 *  other kind (a message) only mine. What dm.ts puts on each outer copy. */
export function copyIsSilent(r: { pubkey: string; kind: number; tags: string[][] }, recipient: string, me: string): boolean {
  if (recipient === me) return true
  return r.kind >= TODO && r.kind <= TODO_COMMENT && silentCopy(r, recipient)
}

/** The tags of a to-do rumor in the conversation of PEOPLE: p = every participant, then the rest. */
export const convTags = (people: string[], more: string[][] = []) => [...[...new Set(people)].sort().map((p) => ['p', p]), ...more]
