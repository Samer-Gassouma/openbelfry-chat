// Writes vectors/todo-move.json: a to-do moved to another place (open-belfry/server CH-109,
// docs/requirements/channels.md). Fixed keys and dates: the same file on every run. Expected values
// from src/core/convtodos.ts, reviewed by hand; tools/vectors/check.mjs checks the web against it.
//   node tools/vectors/gen-todo-move.mjs
import { build } from 'esbuild'
import { writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const o = path.join(root, 'tools/vectors/.convtodosm.mjs')
await build({ entryPoints: [path.join(root, 'src/core/convtodos.ts')], bundle: true, platform: 'node', format: 'esm', outfile: o, logLevel: 'error' })
const C = await import(o + '?' + Date.now())
const { getPublicKey, getEventHash } = await import('nostr-tools')
const key = (b) => getPublicKey(new Uint8Array(32).fill(b))
const me = key(1), b = key(2), c = key(3)
const T0 = 1797500000
const rumor = (pubkey, at, kind, tags, content = '') => { const r = { pubkey, created_at: at, kind, tags, content }; return { ...r, id: getEventHash(r) } }
const after = (todos, id) => { const t = todos.find((y) => y.id === id); return t ? { title: t.title, done: t.done, assignee: t.assignee, comments: t.comments.length, ...(t.due !== undefined ? { due: t.due } : {}), ...(t.description ? { description: t.description } : {}), ...(t.moved ? { moved: t.moved } : {}), ...(t.movedFrom ? { movedFrom: t.movedFrom } : {}) } : null }
function steps(people, list) {
  const out = [], seen = []
  for (const [name, r, id] of list) { seen.push(r); out.push({ name, rumor: r, drop: C.dropWhy(r, people), after: after(C.convTodos(seen, people), id) }) }
  return out
}
const X = 'a'.repeat(64), Y = 'b'.repeat(64)

// ---- the old place: a conversation (me, b, c) ---------------------------------------------------------
const P3 = [me, b, c], tg = (more) => C.convTags(P3, more)
const t1 = rumor(me, T0, 2100, tg([['due', String(T0 + 86400)], ['description', 'The top hinge is loose.']]), 'Fix the shed door')
const moved1 = rumor(b, T0 + 300, 2101, tg([['e', t1.id], ['action', 'moved'], ['moved-to', 'h:garden', X]]))
const old = steps(P3, [
  ['me adds a to-do', t1, t1.id],
  ['b is given it', rumor(me, T0 + 60, 2101, tg([['e', t1.id], ['action', 'assign'], ['to', b]])), t1.id],
  ['c comments', rumor(c, T0 + 120, 2103, tg([['e', t1.id]]), 'Screws are in the blue box'), t1.id],
  ['a moved with no moved-to: dropped', rumor(b, T0 + 200, 2101, tg([['e', t1.id], ['action', 'moved']])), t1.id],
  ['a moved naming a place but no id: dropped', rumor(b, T0 + 210, 2101, tg([['e', t1.id], ['action', 'moved'], ['moved-to', 'h:garden', '']])), t1.id],
  ['a moved whose place is not "h:<id>" or "": dropped', rumor(b, T0 + 220, 2101, tg([['e', t1.id], ['action', 'moved'], ['moved-to', 'garden', X]])), t1.id],
  ['b (anyone who may do it) moves it to #garden: moved, read-only from now', moved1, t1.id],
  ['a comment in the same second as the move still counts', rumor(c, T0 + 300, 2103, tg([['e', t1.id]]), 'Same second'), t1.id],
  ['a comment dated after the move is ignored', rumor(c, T0 + 301, 2103, tg([['e', t1.id]]), 'Too late'), t1.id],
  ['done after the move is ignored', rumor(b, T0 + 360, 2101, tg([['e', t1.id], ['action', 'done']])), t1.id],
  ['an edit (1010) after the move is ignored', rumor(me, T0 + 420, 1010, tg([['e', t1.id], ['k', '2100']]), 'Fix the barn door'), t1.id],
  ['its author deleting it after the move is ignored', rumor(me, T0 + 480, 2101, tg([['e', t1.id], ['action', 'delete']])), t1.id],
  ['a second, later moved changes nothing (the earliest valid one wins)', rumor(c, T0 + 540, 2101, tg([['e', t1.id], ['action', 'moved'], ['moved-to', '', '']])), t1.id],
  ['an earlier-dated moved arriving late wins (and the same-second comment is now after it)', rumor(c, T0 + 250, 2101, tg([['e', t1.id], ['action', 'moved'], ['moved-to', '', '']])), t1.id],
])

// ---- the new place: a conversation (me, b) ------------------------------------------------------------
const P2 = [me, b], tg2 = (more) => C.convTags(P2, more)
const n1 = rumor(me, T0 + 1000, 2100, tg2([['due', String(T0 + 86400)], ['description', 'The top hinge is loose.'], ['moved-from', 'h:garden', Y]]), 'Fix the shed door')
const n2 = rumor(me, T0 + 2000, 2100, tg2([['moved-from', 'private', Y]]), 'From a private conversation')
const n3 = rumor(me, T0 + 2100, 2100, tg2([['moved-from', '', Y]]), 'It was a personal to-do')
const n4 = rumor(me, T0 + 2200, 2100, tg2([['moved-from', 'garden', Y]]), 'A place that is not a place: an ordinary to-do')
const n5 = rumor(me, T0 + 2300, 2100, tg2([['moved-from', 'h:garden', 'nope']]), 'A first id that is not an id: an ordinary to-do')
const neu = steps(P2, [
  ['the moved to-do arrives: the same title, due and description, moved-from #garden with its first id', n1, n1.id],
  ['the mover carries who is on it: assign with ["moved","1"] (counts as any assign; apps show no line for it)', rumor(me, T0 + 1001, 2101, tg2([['e', n1.id], ['action', 'assign'], ['to', b], ['moved', '1']])), n1.id],
  ['…and that it was done', rumor(me, T0 + 1002, 2101, tg2([['e', n1.id], ['action', 'done'], ['moved', '1']])), n1.id],
  ['life goes on in the new place: b opens it again', rumor(b, T0 + 1100, 2101, tg2([['e', n1.id], ['action', 'undone']])), n1.id],
  ['from a private conversation or private group: "private"', n2, n2.id],
  ['from a personal to-do: ""', n3, n3.id],
  ['an invalid place: kept as an ordinary to-do', n4, n4.id],
  ['an invalid first id: kept as an ordinary to-do', n5, n5.id],
])

// ---- what a move sends (moveParts) --------------------------------------------------------------------
const NEW = 'c'.repeat(64)
const todo = { id: X, title: 'Fix the shed door', due: T0 + 86400, description: 'The top hinge is loose.', files: [['imeta', 'url https://blossom.example/a1.jpg', 'm image/jpeg']], assignee: b, done: true }
const P = { personal: { kind: 'personal' }, conv: { kind: 'conv' }, open: { kind: 'group', id: 'garden', open: true }, priv: { kind: 'group', id: 'pod-crew', open: false } }
const part = (name, t, from, to, readers) => { const m = C.moveParts(t, P[from], P[to], (pk) => readers.includes(pk)); return { name, todo: t, from: P[from], to: P[to], new_place_readers: readers, first: m.first, new_2100: m.todo, state: m.state, old_2101: m.old(NEW) } }
const sends = { new_id: NEW, cases: [
  part('a conversation → an open channel: the channel is named in moved-to; the conversation is "private" in moved-from', todo, 'conv', 'open', [me, b, c]),
  part('an open channel → a conversation: moved-to is ["", ""] (the line reads "Moved"); moved-from names the channel', todo, 'open', 'conv', [me, b]),
  part('an open channel → another open channel: both named', todo, 'open', 'open', [me, b, c]),
  part('a private group → an open channel', todo, 'priv', 'open', [me, b, c]),
  part('an open channel → a private group: not named', todo, 'open', 'priv', [me, b]),
  part('a conversation → Just me: who was on it cannot read it and comes off; done is kept', todo, 'conv', 'personal', [me]),
  part('Just me → a conversation: moved-from ""', { ...todo, assignee: me, done: false }, 'personal', 'conv', [me, b]),
  part('moved a second time: moved-from keeps the FIRST id', { ...todo, id: Y, movedFrom: { place: 'private', first: X }, done: false }, 'open', 'conv', [me, b]),
  part('no due, no description, no files, nobody on it, not done', { id: X, title: 'Water the plants', files: [], assignee: null, done: false }, 'conv', 'open', [me, b, c]),
] }

const about = 'A to-do moved to another place (open-belfry/server CH-109, docs/requirements/channels.md). Written by belfry-webapp 2026-12-18 from src/core/convtodos.ts for web, iPhone and Android; wire agreed with belfry 17 Dec. No new kind. ' +
  'NEW PLACE: a kind 2100 with the latest version (content = title; due, description, imeta tags) plus ["moved-from", <place>, <first id>]: place = "h:<group id>" when the old place is a channel or group every member may know (not private), "private" for a private conversation or private group, "" for a personal to-do; first id = the old 2100\'s own moved-from id when it has one, else its id. Right after it the mover sends the state as ordinary 2101s in the new place, each with ["moved","1"]: assign (["to",x] in a conversation, ["p",x] in a channel) when that person can read the new place, then done when it was done; apps that know ["moved","1"] show no activity line for them. ' +
  'OLD PLACE: a kind 2101 ["e", <the old 2100>], ["action","moved"], ["moved-to", <place>, <new 2100 id>] with the place\'s usual tags; place and id are both "" unless the new place is a channel or group every member may know (the line then reads "Moved", with no Open). Valid from anyone who may do the to-do. The earliest valid moved wins (created_at, then lowest id); every 2101 / 2103 / 1010 naming that to-do with created_at GREATER than the move\'s is ignored there (the same second counts as before); the to-do stays, read-only. A moved with no single valid moved-to is dropped. ' +
  'ORDER: the new 2100 (and its state 2101s) first, then the old place\'s 2101, each through the outbox. ' +
  'old_place / new_place: steps in a conversation (the rule is the same in a channel: h + t tags in place of p, and assign names its person in p); each step gives the rumor, whether it is dropped, and the to-do after it. sends: what moveParts builds for each pair of places (new_id stands for the new 2100\'s id).'
const out = { about, keys: { me, b, c }, old_place: { people: P3, todo: t1.id, steps: old }, new_place: { people: P2, steps: neu }, sends }
writeFileSync(path.join(root, 'vectors/todo-move.json'), JSON.stringify(out, null, 1) + '\n')
console.log('vectors/todo-move.json:', old.length, 'old-place steps,', neu.length, 'new-place steps,', sends.cases.length, 'sends')
