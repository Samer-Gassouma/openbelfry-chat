// Writes vectors/dm-todos.json: to-dos in any private conversation (CH-103, docs/encrypted.md §30b),
// extending personal-todos.json. Fixed keys and dates: the same file on every run. Expected values
// from src/core/convtodos.ts, reviewed by hand; tools/vectors/check.mjs checks the web against it.
//   node tools/vectors/gen-dm-todos.mjs
import { build } from 'esbuild'
import { writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const o = path.join(root, 'tools/vectors/.convtodos.mjs')
await build({ entryPoints: [path.join(root, 'src/core/convtodos.ts')], bundle: true, platform: 'node', format: 'esm', outfile: o, logLevel: 'error' })
const C = await import(o + '?' + Date.now())
const { getPublicKey, getEventHash } = await import('nostr-tools')

const key = (b) => getPublicKey(new Uint8Array(32).fill(b))
const me = key(1), b = key(2), c = key(3), x = key(4) // x: someone outside every conversation
const T0 = 1797400000
const rumor = (pubkey, at, kind, tags, content = '') => { const r = { pubkey, created_at: at, kind, tags, content }; return { ...r, id: getEventHash(r) } }
const after = (todos, id) => { const t = todos.find((y) => y.id === id); return t ? { title: t.title, done: t.done, assignee: t.assignee, comments: t.comments.length, ...(t.due !== undefined ? { due: t.due } : {}) } : null }

/** a conversation's steps: each rumor, then the to-do's state and the header's state after it */
function steps(people, list) {
  const out = [], seen = []
  for (const [name, r, id] of list) {
    seen.push(r)
    const todos = C.convTodos(seen, people)
    out.push({ name, rumor: r, drop: C.dropWhy(r, people), after: after(todos, id), header: C.todoState(todos) })
  }
  return out
}

// ---- a 1:1 (me and b) ------------------------------------------------------------------------------------
const P1 = [me, b]
const t1 = rumor(me, T0, 2100, C.convTags(P1), 'Book the train to Ghent')
const one = steps(P1, [
  ['me adds a to-do', t1, t1.id],
  ['b assigns it to me (to = me)', rumor(b, T0 + 60, 2101, C.convTags(P1, [['e', t1.id], ['action', 'assign'], ['to', me]])), t1.id],
  ['b comments', rumor(b, T0 + 120, 2103, C.convTags(P1, [['e', t1.id]]), 'The 9:12 has seats'), t1.id],
  ['b tries to delete it: only the author deletes (nothing changes)', rumor(b, T0 + 150, 2101, C.convTags(P1, [['e', t1.id], ['action', 'delete']])), t1.id],
  ['me marks it done', rumor(me, T0 + 180, 2101, C.convTags(P1, [['e', t1.id], ['action', 'done']])), t1.id],
  ['b undoes it (any participant updates)', rumor(b, T0 + 240, 2101, C.convTags(P1, [['e', t1.id], ['action', 'undone']])), t1.id],
  ['me, its author, deletes it', rumor(me, T0 + 300, 2101, C.convTags(P1, [['e', t1.id], ['action', 'delete']])), t1.id],
])

// ---- a group conversation (me, b, c) ----------------------------------------------------------------
const P3 = [me, b, c]
const t2 = rumor(c, T0 + 1000, 2100, C.convTags(P3), 'Bring the projector')
const t3 = rumor(me, T0 + 1010, 2100, C.convTags(P3), 'Print the badges')
const t4 = rumor(b, T0 + 1400, 2100, C.convTags(P3, [['due', String(T0 + 7 * 86400)]]), 'Send the invoices')
const t5 = rumor(c, T0 + 1500, 2100, C.convTags(P3, [['due', 'friday']]), 'Water the plants')
const group = steps(P3, [
  ['c adds a to-do', t2, t2.id],
  ['me adds another', t3, t3.id],
  ['me assigns c’s to-do to b', rumor(me, T0 + 1060, 2101, C.convTags(P3, [['e', t2.id], ['action', 'assign'], ['to', b]])), t2.id],
  ['c claims it (takes it from b)', rumor(c, T0 + 1120, 2101, C.convTags(P3, [['e', t2.id], ['action', 'claim']])), t2.id],
  ['b unassigns b: not the assignee any more, nothing changes', rumor(b, T0 + 1180, 2101, C.convTags(P3, [['e', t2.id], ['action', 'unassign'], ['to', b]])), t2.id],
  ['me unassigns c', rumor(me, T0 + 1240, 2101, C.convTags(P3, [['e', t2.id], ['action', 'unassign'], ['to', c]])), t2.id],
  ['b marks the second done', rumor(b, T0 + 1300, 2101, C.convTags(P3, [['e', t3.id], ['action', 'done']])), t3.id],
  ['b adds a to-do with a due date', t4, t4.id],
  ['a due tag that isn’t a number: the to-do is kept, without a due date', t5, t5.id],
])

// ---- dropped (in the group conversation me, b, c) ---------------------------------------------------
const drop = [
  ['an author outside the conversation', rumor(x, T0 + 2000, 2100, C.convTags(P3), 'Sneaky')],
  ['to names someone outside the conversation', rumor(me, T0 + 2010, 2101, C.convTags(P3, [['e', t2.id], ['action', 'assign'], ['to', x]]))],
  ['assign without to', rumor(me, T0 + 2020, 2101, C.convTags(P3, [['e', t2.id], ['action', 'assign']]))],
  ['two to', rumor(me, T0 + 2030, 2101, C.convTags(P3, [['e', t2.id], ['action', 'assign'], ['to', b], ['to', c]]))],
  ['p missing a participant', rumor(me, T0 + 2040, 2100, C.convTags([me, b]), 'Only two of three')],
  ['p with someone outside', rumor(me, T0 + 2050, 2100, C.convTags([...P3, x]), 'One too many')],
  ['an h tag (a channel’s to-do)', rumor(me, T0 + 2060, 2100, C.convTags(P3, [['h', 'general'], ['t', '0123456789abcdef']]), 'Channel')],
  ['an unknown action', rumor(me, T0 + 2070, 2101, C.convTags(P3, [['e', t2.id], ['action', 'archive']]))],
  ['an empty title', rumor(me, T0 + 2080, 2100, C.convTags(P3), '   ')],
].map(([why, r]) => ({ why, rumor: r, drop: C.dropWhy(r, P3) }))
for (const d of drop) if (d.drop === null) throw new Error('kept: ' + d.why)

// ---- the outer silent tag, per copy ----------------------------------------------------------------
const assignB = group[2].rumor, claimC = group[3].rumor
const selfAssign = rumor(b, T0 + 3000, 2101, C.convTags(P3, [['e', t3.id], ['action', 'assign'], ['to', b]]))
const silent = [
  ['a new to-do: every copy silent', t2, [me, b, c]],
  ['an assignment to b: b’s copy is a normal one, the others silent', assignB, [me, b, c]],
  ['b assigns to b: all silent (nobody else to tell)', selfAssign, [me, b, c]],
  ['a claim: all silent', claimC, [me, b, c]],
].map(([name, r, to]) => ({ name, rumor: r, copies: Object.fromEntries(to.map((p) => [p, C.silentCopy(r, p)])) }))

const doc = {
  about: 'To-dos in any private conversation (open-belfry/server CH-103, docs/encrypted.md §30b), extending personal-todos.json (a conversation of one). Written by belfry-webapp 2026-12-16 from src/core/convtodos.ts for web, iPhone and Android. The usual 2100 (content = title) / 2101 (e, action = claim | unclaim | working | idle | done | undone | assign | unassign | delete) / 2103 (e, content = comment) as RUMORS of a people conversation (format 3: one 8572 copy per person), p = every participant of the conversation (exactly that set), no h, no t. assign / unassign carry ["to", <account>]: exactly one, a participant. A rumor is dropped when its author is not a participant, its p are not exactly the conversation’s people, it has h or t, its to is missing, repeated or outside, its action is unknown, or its title or comment is empty. Kept rumors apply in date order (the same second: by id): any participant adds, claims, assigns, unassigns and updates; claim = the claimer becomes the assignee; unclaim / unassign only clear the assignee when it is that person; only the author deletes (a delete by anyone else changes nothing). header = {open, assigned (of the open), done}. A 2100 may carry ["due", <unix seconds>] as on a channel’s to-do: one tag of digits gives the to-do its due date (shown in after as due, absent when none); anything else is ignored and the to-do kept. Outer ["silent","1"] on every copy except the copy to the person an assign gives the to-do to, when that person is not its sender. Keys: me = pubkey of 32 bytes of 0x01 (as personal-todos.json), b = 0x02…, c = 0x03…, x = 0x04… (outside). Ids are NIP-01 hashes of the rumor (no sig). drop = null means kept; a dropped rumor’s drop is a reason in words for people, apps compare only kept (null) or dropped (non-null).',
  keys: { me, b, c, x },
  one_to_one: { people: P1, steps: one },
  group: { people: P3, steps: group },
  drop: { people: P3, cases: drop },
  silent: { people: P3, cases: silent },
}
writeFileSync(path.join(root, 'vectors/dm-todos.json'), JSON.stringify(doc, null, 1) + '\n')
for (const s of [...one, ...group]) console.log((s.drop ?? 'kept').padEnd(6), s.name.padEnd(64), JSON.stringify(s.after), JSON.stringify(s.header))
console.log(drop.map((d) => d.why + ' → ' + d.drop).join('\n'))
console.log(silent.map((s) => s.name + ' ' + JSON.stringify(Object.values(s.copies))).join('\n'))
