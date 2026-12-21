// My mute list (NIP-51 kind 10000): the people I mute, hidden in every channel and conversation.
// One replaceable event of mine, read from the log (sync.ts asks the community relay for it) and
// written through the outbox like any other action. mutecore.ts is the pure part.
//
// A p tag is a muted person; t / e / word tags mute a topic, an event, a word, and are kept as
// they are. The content (a private list, encrypted to me) is kept as it is too: this build reads
// and writes the public p tags only.
import { all, current, dropOutbox, nowS, outboxItems } from './store'
import { enqueue, me } from './sync'
import { MUTE_KIND, mutedKeys, withMuted } from './mutecore'

const HEX = /^[0-9a-f]{64}$/

/** The newest mute list of mine (published, or waiting in the outbox and shown as if it were). */
function myList() {
  const mine = me()
  if (!mine) return undefined
  return current(all(mine).filter((e) => e.kind === MUTE_KIND && e.pubkey === mine))[0]
}

// All the views ask this per event (a channel's messages, a conversation's), so the set is kept
// for as long as the log holds the same list (all() is cached until something changes).
let cachedList: unknown
let cachedKeys = new Set<string>()
function mutedSet(): Set<string> {
  const list = all(me())
  if (list !== cachedList) {
    cachedList = list
    const mine = me()
    const e = current(list.filter((x) => x.kind === MUTE_KIND && x.pubkey === mine))[0]
    cachedKeys = new Set(e ? mutedKeys(e.tags) : [])
  }
  return cachedKeys
}

/** Everyone on my mute list, in its order. */
export function mutedPeople(): string[] {
  mutedSet()
  return [...cachedKeys]
}

/** Do I mute PK? Never me: my own messages always show. */
export function muted(pk: string): boolean {
  return !!pk && pk !== me() && mutedSet().has(pk)
}

/** Mute or unmute PK: my newest list with their p tag added (or every one of theirs removed),
 *  its other tags and its content kept. One list at a time: an older one still queued is dropped
 *  so it can't replace this at the relay (as my settings do). A guest has no list to write. */
export async function setMuted(pk: string, on: boolean): Promise<void> {
  const mine = me()
  if (!HEX.test(pk) || !mine || pk === mine) return
  const e = myList()
  const before = e?.tags ?? []
  if (before.some((t) => t[0] === 'p' && t[1] === pk) === on) return // already so
  const tags = withMuted(before, pk, on)
  const at = Math.max(nowS(), (e?.created_at ?? 0) + 1)
  for (const o of outboxItems()) if (o.kind === MUTE_KIND && o.status === 'queued' && !o.tries) await dropOutbox(o.localId)
  try {
    await enqueue('main', { kind: MUTE_KIND, content: e?.content ?? '', tags, created_at: at })
  } catch { /* a guest (nothing is sent before joining): no list to write */ }
}

/** Mute PK, or unmute them when they are muted. */
export async function toggleMuted(pk: string): Promise<void> {
  await setMuted(pk, !muted(pk))
}
