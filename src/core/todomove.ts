// CH-109: moving a to-do to another place (boards todo-column/todo-menu … todo-moved-new; the rules:
// convtodos.ts, vectors/todo-move.json). The new place gets a 2100 with ["moved-from", …] and the state
// (who is on it, done) as 2101s tagged ["moved","1"]; then the old place gets a 2101 "moved" with
// ["moved-to", …]. Always in that order, each through the outbox. Into a channel or group the new 2100's id
// is only known once the outbox signed and sent it: the move is kept here ("Moving…" in the old place) and
// finished when it is out, also after a reload or once the relay is back.
import { enqueue, me, onOutbox } from './sync'
import { kvGet, kvSet } from './db'
import { all, dropOutbox, outboxItem, touch } from './store'
import { allGroups, group, listIdFor, tasklist, type Task } from './model'
import { dmTodos, isNotes, peers, personalTodoRumors, sendConvTodo, sendPersonalTodo, threads, type Conv } from './dm'
import { convTodos, moveParts, type MovePlace } from './convtodos'
import { isPrivateGroup } from './enc/runtime'
import { isGuest } from './invite'

export type Where = { k: 'me' } | { k: 'conv'; conv: Conv } | { k: 'group'; id: string }
export type Movable = Task & { due?: number; description?: string; files?: string[][] }
const same = (a: Where, b: Where) => a.k === b.k && (a.k === 'me' || (a.k === 'conv' && a.conv === (b as { conv: Conv }).conv) || (a.k === 'group' && a.id === (b as { id: string }).id))
export const sameWhere = same
const placeOf = (w: Where): MovePlace => (w.k === 'me' ? { kind: 'personal' } : w.k === 'conv' ? { kind: 'conv' } : { kind: 'group', id: w.id, open: !isPrivateGroup(w.id) && !group(w.id)?.closed })
const readers = (w: Where): ((pk: string) => boolean) => (w.k === 'me' ? (pk) => pk === me() : w.k === 'conv' ? (pk) => pk === me() || peers(w.conv).includes(pk) : (pk) => !!group(w.id)?.members.has(pk))
const taskTags = (id: string) => [['t', listIdFor(id)], ['h', id]]

/** Where I can move a to-do to: Just me, the channels and groups I write in, my people conversations. */
export function movePlaces(): { channels: string[]; groups: string[]; convs: Conv[] } {
  const mine = allGroups().filter((g) => g.members.has(me()) && !g.archived && !g.isEvent && !/^pod-(apply|hosts)-/.test(g.id) && !isGuest(me()))
  const name = (id: string) => (group(id)?.name || id).toLowerCase()
  const by = (a: { id: string }, b: { id: string }) => name(a.id).localeCompare(name(b.id))
  return {
    channels: mine.filter((g) => !g.isPod && !g.closed).sort(by).map((g) => g.id),
    groups: mine.filter((g) => g.isPod || g.closed).sort(by).map((g) => g.id),
    convs: threads().map((t) => t.conv).filter((c) => c.startsWith('n:') && !isNotes(c) && peers(c).length > 0),
  }
}
/** Leaving an encrypted place for one with other readers asks first (never for Just me). */
export function moveAsks(from: Where, to: Where): boolean {
  if (to.k === 'me' || same(from, to)) return false
  return from.k === 'me' || from.k === 'conv' || isPrivateGroup(from.id)
}

// ---- moves into a channel or group that wait for the new 2100 to be out --------------------------------
interface Waiting { first: string; old: string; from: Where; to: string; localId: string; state: ({ action: 'assign'; who: string } | { action: 'done' })[]; oldTags: string[][]; at: number }
let waiting: Waiting[] = []
let loaded: Promise<void> | null = null
const KEY = () => 'todo-moves:' + me()
const load = () => (loaded ??= kvGet<Waiting[]>(KEY()).then((l) => { if (Array.isArray(l)) waiting = l; if (waiting.length) { touch(); void finishMoves() } }, () => {}))
const keep = () => kvSet(KEY(), waiting)
/** This to-do is on its way to another place from here (its new copy not out yet): where to. */
export function movingTo(oldId: string): string | null { void load(); return waiting.find((w) => w.old === oldId)?.to ?? null }
/** Until the new copy is accepted the move can be taken back: nothing was said in the old place yet. */
export async function cancelMove(oldId: string): Promise<boolean> {
  const w = waiting.find((x) => x.old === oldId)
  if (!w) return false
  const it = outboxItem(w.localId)
  if (!it) return false
  await dropOutbox(w.localId)
  waiting = waiting.filter((x) => x !== w); await keep(); touch()
  return true
}
const newIn = (gid: string, first: string) => tasklist(gid).tasks.find((t) => t.movedFrom?.first === first && t.author === me() && !t.pending)
const sendOld = (from: Where, tags: string[][]) => (from.k === 'me' ? sendPersonalTodo(2101, tags) : from.k === 'conv' ? sendConvTodo(from.conv, 2101, tags) : enqueue('groups', { kind: 2101, tags: [...tags, ...taskTags(from.id)] }))
let finishing = false
/** Finish the moves whose new 2100 is out: its state 2101s, then the old place's "moved". */
export async function finishMoves(): Promise<void> {
  if (finishing || !waiting.length) return
  finishing = true
  try {
    for (const w of [...waiting]) {
      const t = newIn(w.to, w.first)
      if (!t) { if (!outboxItem(w.localId) && Date.now() - w.at > 60000) { waiting = waiting.filter((x) => x !== w); await keep(); touch() } continue } // refused for good, or dropped: it stays where it was
      for (const s of w.state) await enqueue('groups', { kind: 2101, tags: [['e', t.id], ['action', s.action], ...(s.action === 'assign' ? [['p', s.who]] : []), ['moved', '1'], ...taskTags(w.to)] })
      await sendOld(w.from, w.oldTags.map((x) => (x[0] === 'moved-to' && x[1] ? [x[0], x[1], t.id] : x)))
      waiting = waiting.filter((x) => x !== w); await keep(); touch()
    }
  } finally { finishing = false }
}
onOutbox((item) => { if (waiting.some((w) => w.localId === item.localId)) setTimeout(() => void finishMoves(), 300) }, (item) => {
  if (!waiting.some((w) => w.localId === item.localId)) return
  waiting = waiting.filter((w) => w.localId !== item.localId); void keep(); touch()
})

/** The latest version of a channel's to-do as its events say (the web's channel rows keep the title only). */
export function groupVersion(gid: string, id: string): { due?: number; description?: string; files: string[][] } {
  const evs = all(me()).filter((e) => (e.id === id && e.kind === 2100) || (e.kind === 1010 && e.tags.some((t) => t[0] === 'e' && t[1] === id) && e.tags.some((t) => t[0] === 'h' && t[1] === gid)))
  if (!evs.some((e) => e.id === id)) return { files: [] }
  // read by the shared rule: as a conversation of its authors (convtodos reads title, due, description, imeta of the latest version)
  const people = [...new Set(evs.map((e) => e.pubkey))]
  const moved = tasklist(gid).moved.find((t) => t.id === id)?.moved
  const shaped = evs.filter((e) => !moved || e.created_at <= moved.at).map((e) => ({ id: e.id, pubkey: e.pubkey, created_at: e.created_at, kind: e.kind, content: e.content, tags: [...people.map((p) => ['p', p]), ...e.tags.filter((t) => t[0] !== 'p' && t[0] !== 'h' && t[0] !== 't')] }))
  const t = convTodos(shaped, people).find((x) => x.id === id)
  return t ? { due: t.due, description: t.description, files: t.files } : { files: [] }
}

/** Move T from FROM to TO. Resolves with where it is (or will be) in its new place: the path to open,
 *  when this device can already show it there. */
export async function moveTodo(from: Where, t: Movable, to: Where): Promise<{ path: string | null }> {
  const r = await moveTodo1(from, t, to)
  if (r.path || to.k !== 'group') return r
  // into a channel or group: it opens there once its new copy is out (a few seconds); else it shows as moving in the old place
  const first = t.movedFrom?.first ?? t.id
  for (let i = 0; i < 16; i++) {
    const n = newIn(to.id, first)
    if (n) return { path: `c/${encodeURIComponent(to.id)}/todo/${encodeURIComponent(n.id)}` }
    await new Promise((res) => setTimeout(res, 250))
  }
  return r
}
async function moveTodo1(from: Where, t: Movable, to: Where): Promise<{ path: string | null }> {
  await load()
  if (same(from, to)) throw new Error('It is already there.')
  if (t.moved) throw new Error('This to-do was moved already.')
  if (movingTo(t.id)) throw new Error('This to-do is already on its way.')
  const m = moveParts({ id: t.id, title: t.title, due: t.due, description: t.description, files: t.files, assignee: t.assignee ?? null, done: t.done, movedFrom: t.movedFrom }, placeOf(from), placeOf(to), readers(to))
  if (to.k === 'group') {
    // a copy of mine already there (an earlier try): go on from it
    const had = newIn(to.id, m.first)
    const localId = had ? '' : await enqueue('groups', { kind: 2100, content: m.todo.content, tags: [...taskTags(to.id), ...m.todo.tags] })
    waiting.push({ first: m.first, old: t.id, from, to: to.id, localId, state: had ? [] : m.state, oldTags: m.old('0'.repeat(64)), at: Date.now() })
    await keep(); touch()
    void finishMoves()
    return { path: null }
  }
  const conv = to.k === 'conv' ? to.conv : null
  const send = (kind: 2100 | 2101, tags: string[][], content = '') => (conv ? sendConvTodo(conv, kind, tags, content) : sendPersonalTodo(kind, tags, content))
  const mineThere = conv ? dmTodos(conv).find((x) => x.movedFrom?.first === m.first && x.author === me() && !x.moved)?.id
    : convTodos(personalTodoRumors().map((r) => ({ ...r })), [me()]).find((x) => x.movedFrom?.first === m.first && !x.moved)?.id
  let id = mineThere
  if (!id) {
    id = await send(2100, m.todo.tags, m.todo.content)
    for (const s of m.state) await send(2101, [['e', id], ['action', s.action], ...(s.action === 'assign' ? [['to', s.who]] : []), ['moved', '1']])
  }
  await sendOld(from, m.old(id))
  return { path: conv ? `dm/${encodeURIComponent(conv)}/todos/${encodeURIComponent(id)}` : null }
}
