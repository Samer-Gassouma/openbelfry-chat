// Writes vectors/forms.json: the hosts' questions (collective-belfry docs/event-applications.md §11,
// NIP-101 draft: kind 30168 form, kind 1069 answers in the thread) with the lead's answers of
// 2026-12-15 (the newest 1069 replaces the earlier ones whole; "hasn't answered" = required fields
// with no answer; empty or blank text and no option ticked count as no answer). Fixed: same file on
// every run. Expected values from src/core/forms.ts, reviewed by hand.
//   node tools/vectors/gen-forms.mjs
import { build } from 'esbuild'
import { writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const o = path.join(root, 'tools/vectors/.forms.mjs')
await build({ entryPoints: [path.join(root, 'src/core/forms.ts')], bundle: true, platform: 'node', format: 'esm', outfile: o, logLevel: 'error' })
const F = await import(o + '?' + Date.now())
const so = path.join(root, 'tools/vectors/.sc.mjs')
await build({ stdin: { contents: "export { signWith, withId } from './src/core/sealedcore'", resolveDir: root, loader: 'ts' }, bundle: true, platform: 'node', format: 'esm', outfile: so, logLevel: 'error' })
const S = await import(so + '?' + Date.now())
const { getPublicKey } = await import('nostr-tools')
const h = (s) => createHash('sha256').update(s).digest()
const sk = (name) => new Uint8Array(h('belfry-vector:' + name))
const keys = Object.fromEntries(['h1', 'h2', 'p', 'q', 'other'].map((n) => [n, getPublicKey(sk(n))]))
const signed = (name, t) => S.signWith(sk(name), t, new Uint8Array(32))

const T = 1_800_000_000, EV = 'ev1', EVENT = `31923:${keys.h1}:${EV}`
const set = (o) => JSON.stringify(o)
const good = [
  ['field', 'name1', 'text', 'What will you bring?', '[]', set({ renderElement: 'shortText', required: true })],
  ['field', 'story', 'text', 'Tell us about you', '[]', set({ renderElement: 'paragraph', required: false })],
  ['field', 'diet1', 'option', 'Food', set([['veg', 'Vegetarian'], ['all', 'Anything']]), set({ renderElement: 'radioButton', required: true })],
  ['field', 'days', 'option', 'Which days?', set([['sat', 'Saturday'], ['sun', 'Sunday']]), set({ renderElement: 'checkboxes', required: true })],
  ['field', 'host1', 'text', 'Your workshop', '[]', set({ renderElement: 'paragraph', required: true, tickets: ['host-ticket'] })],
  ['field', 'prompt', 'text', 'Why this event?', '[]', set({ renderElement: 'paragraph', required: false })],
  ['field', 'nores', 'text', 'Defaults', '[]', set({})],
]
const bad = [
  ['field', 'ab', 'text', 'id too short', '[]', set({ renderElement: 'shortText' })],
  ['field', 'Upper1', 'text', 'id with capitals', '[]', set({ renderElement: 'shortText' })],
  ['field', 'mism', 'text', 'text shown as radio', '[]', set({ renderElement: 'radioButton' })],
  ['field', 'noopts', 'option', 'no options', '[]', set({ renderElement: 'radioButton' })],
  ['field', 'semi', 'option', 'an option id with ;', set([['a;b', 'A or B']]), set({ renderElement: 'checkboxes' })],
  ['field', 'dupop', 'option', 'two options, one id', set([['x', 'X'], ['x', 'Y']]), set({ renderElement: 'radioButton' })],
  ['field', 'blank', 'text', '   ', '[]', set({})],
  ['field', 'name1', 'text', 'the same id again', '[]', set({ renderElement: 'shortText' })],
  ['field', 'nosett', 'text', 'settings not JSON', '[]', 'nope'],
  ['field', 'kind1', 'date', 'an unknown type', '[]', set({})],
]
const form = (signer, at, fields, d = EV) => signed(signer, { kind: 30168, created_at: at, tags: [['d', d], ['name', 'Garden day'], ...fields], content: '' })
const events = {
  v1: form('h1', T - 1000, good.slice(0, 2)),
  v2: form('h2', T - 500, [...good, ...bad]),
  by_non_host: form('other', T - 100, [good[0]]),
  other_event: form('h1', T - 50, [good[1]], 'ev2'),
}
const hosts = [keys.h1, keys.h2]
const pick = (names, hs = hosts) => { const f = F.currentForm(names.map((n) => events[n]), EV, hs); return f && { id: f.id, author: f.author, coord: f.coord, fields: f.fields } }
const form_cases = [
  { name: 'the newest by a current host; broken fields left out', events: ['v1', 'v2', 'by_non_host', 'other_event'], hosts },
  { name: 'h2 no longer a host: h1’s v1', events: ['v1', 'v2'], hosts: [keys.h1] },
  { name: 'no form by a host', events: ['by_non_host'], hosts },
].map((c) => ({ ...c, expect: pick(c.events, c.hosts) }))
const cur = F.currentForm([events.v2], EV, hosts)
const field_tags = cur.fields.map((f) => ({ field: f, tag: F.fieldTag(f) }))

// answers
const A = (author, at, values, ticket = 'standard') => S.withId(F.answersRumor(keys[author], cur, EVENT, ticket, values, at))
const ans = {
  first: A('p', T, { name1: 'Seeds', diet1: 'veg', days: ['sun', 'sat'] }),
  second: A('p', T + 60, { name1: 'Seeds and tools', story: 'I garden.', diet1: 'all', days: ['sat'], prompt: '  To learn  ' }),
  blank: A('p', T + 120, { name1: '   ', story: '', diet1: 'nope', days: [] }),
  other_person: A('q', T + 200, { name1: 'Hello', diet1: 'veg', days: 'sat;sun' }),
  to_v1: S.withId(F.answersRumor(keys.q, F.currentForm([events.v1], EV, hosts), EVENT, 'standard', { name1: 'Earlier', story: 'Before v2' }, T - 900)),
}
const answer_rumors = Object.fromEntries(Object.entries(ans).map(([k, r]) => [k, r]))
const current = [
  { name: 'the newest replaces the earlier one whole', rumors: ['first', 'second'], author: keys.p },
  { name: 'a newer one with nothing valid still replaces', rumors: ['first', 'second', 'blank'], author: keys.p },
  { name: 'only the author’s', rumors: ['first', 'other_person'], author: keys.q },
  { name: 'none', rumors: ['other_person'], author: keys.p },
  { name: 'answers to h1’s version still count after h2 republished', rumors: ['to_v1'], author: keys.q },
].map((c) => { const a = F.currentAnswers(c.rumors.map((n) => ans[n]), c.author, EV); return { ...c, expect: a && { id: a.id, values: a.values } } })
const unanswered = [
  { name: 'first: all required answered (story and host1 aside: host1 is required, scope not applied)', rumor: 'first' },
  { name: 'second', rumor: 'second' },
  { name: 'blank text, an unknown option, no day: unanswered', rumor: 'blank' },
  { name: 'no answers at all', rumor: null },
].map((c) => { const a = c.rumor ? F.currentAnswers([ans[c.rumor]], keys.p, EV) : null; return { ...c, expect: F.unanswered(cur, a) } })

const doc = {
  about: 'Event questions: NIP-101 forms (kind 30168 per event, d = the event id; kind 1069 answers inside the encrypted thread), collective-belfry docs/event-applications.md §11, with the lead’s answers of 2026-12-15. Generated by belfry-webapp tools/vectors/gen-forms.mjs from src/core/forms.ts. Field ids: 4–8 of [a-z0-9], or "prompt". A field’s render must match its type (text: shortText | paragraph; option: radioButton | checkboxes); settings {} = shortText / radioButton, not required. Option ids: non-empty, no ";", unique. A field breaking a rule is left out; a repeated id keeps its first. Answers: every answer each time, in the form’s order; checkboxes = option ids in the form’s order joined by ";"; text trimmed, blank = no answer; an option not in the form = no answer. The newest 1069 by the participant naming the event’s form (an a of 30168:<any author>:<event id>, since a host who republishes the form changes its author) replaces the earlier ones whole (the same second: the lowest id). "Hasn’t answered" = required fields without a valid answer; the ticket scope (settings.tickets) is kept but not applied yet.',
  keys, event: EVENT, event_id: EV, form_events: events, form_cases, field_tags,
  answers_inputs: { first: { name1: 'Seeds', diet1: 'veg', days: ['sun', 'sat'] }, second: { name1: 'Seeds and tools', story: 'I garden.', diet1: 'all', days: ['sat'], prompt: '  To learn  ' }, blank: { name1: '   ', story: '', diet1: 'nope', days: [] }, other_person: { name1: 'Hello', diet1: 'veg', days: 'sat;sun' } },
  answer_rumors, current, unanswered,
}
writeFileSync(path.join(root, 'vectors/forms.json'), JSON.stringify(doc, null, 1) + '\n')
console.log('fields:', cur.fields.map((f) => f.id + ':' + f.render + (f.required ? '*' : '') + (f.tickets ? '[' + f.tickets + ']' : '')).join(' '))
console.log(form_cases.map((c) => c.name.slice(0, 30) + '=' + (c.expect ? c.expect.author.slice(0, 6) + '/' + c.expect.fields.length : null)).join(' | '))
console.log(current.map((c) => c.name.slice(0, 30) + '=' + JSON.stringify(c.expect && c.expect.values)).join(' | '))
console.log(unanswered.map((c) => c.rumor + '=' + c.expect.join(',')).join(' | '))
console.log(JSON.stringify(ans.second.tags))
