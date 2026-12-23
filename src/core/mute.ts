// My mute list (NIP-51 kind 10000): the people I mute, hidden in every channel and conversation.
// One replaceable event of mine, read from the log (sync.ts asks the community relay for it) and
// written through the outbox like any other action. mutecore.ts is the pure part.
//
// The people I mute are private: their ["p", <key>] tags are a JSON array in the content, NIP-44
// encrypted to my own key through the signer (as belfry:read and belfry:settings), so nobody else
// on the relay can read whom I muted. Older lists or other clients may still have public p tags
// (and t / e / word tags mute a topic, an event, a word): those public tags are kept as they are
// and read together with the private p tags.
import { all, current, dropOutbox, nowS, outboxItems, touch } from './store'
import type { Ev } from './store'
import { currentSigner, enqueue, me } from './sync'
import { MUTE_KIND, mutedKeys, privateTags, withMuted, type Tags } from './mutecore'

const HEX = /^[0-9a-f]{64}$/

/** The newest mute list of mine (published, or waiting in the outbox and shown as if it were). */
function myList() {
  const mine = me()
  if (!mine) return undefined
  return current(all(mine).filter((e) => e.kind === MUTE_KIND && e.pubkey === mine))[0]
}

// The private tags are decrypted once per list copy (id + content) through the signer. The views
// ask muted() per event, so decryption is kicked off on the first read and touch() redraws when
// the private tags arrive.
const privateCache = new Map<string, Tags>()
const privatePending = new Map<string, Promise<Tags>>()
let privateVer = 0

const privateKey = (mine: string, e: { id: string; content: string }) => `${mine}:${e.id}:${e.content}`

function loadPrivate(mine: string, e: Ev): Promise<Tags> {
  const key = privateKey(mine, e)
  const hit = privateCache.get(key)
  if (hit) return Promise.resolve(hit)
  const pending = privatePending.get(key)
  if (pending) return pending
  const p = (async () => {
    let tags: Tags = []
    if (e.content) {
      try {
        tags = privateTags(JSON.parse(await currentSigner().decrypt(mine, e.content)))
      } catch { /* not encrypted to me, or not a NIP-51 private list */ }
    }
    privateCache.set(key, tags)
    privatePending.delete(key)
    privateVer++
    touch()
    return tags
  })()
  privatePending.set(key, p)
  return p
}

function privateTagsNow(mine: string, e: Ev): Tags | undefined {
  const key = privateKey(mine, e)
  const hit = privateCache.get(key)
  if (hit) return hit
  if (!privatePending.has(key)) void loadPrivate(mine, e)
  return undefined
}

// All the views ask this per event (a channel's messages, a conversation's), so the set is kept
// for as long as the log holds the same list and its private tags have been read.
let cachedList: unknown
let cachedEv: Ev | undefined
let cachedVer = -1
let cachedKeys = new Set<string>()
function mutedSet(): Set<string> {
  const list = all(me())
  const mine = me()
  const e = current(list.filter((x) => x.kind === MUTE_KIND && x.pubkey === mine))[0]
  if (list === cachedList && e === cachedEv && privateVer === cachedVer) return cachedKeys
  cachedList = list
  cachedEv = e
  cachedVer = privateVer
  const priv = e ? privateTagsNow(mine, e) : undefined
  cachedKeys = new Set(e ? mutedKeys(e.tags, priv ?? []) : [])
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

/** Mute or unmute PK: my newest list keeps its public tags as they are (a muted person is never
 *  added to them) and its private p tags gain (or lose) PK, encrypted to me in its content. One
 *  list at a time: an older one still queued is dropped so it can't replace this at the relay (as
 *  my settings do). A guest has no list to write. */
export async function setMuted(pk: string, on: boolean): Promise<void> {
  const mine = me()
  if (!HEX.test(pk) || !mine || pk === mine) return
  const e = myList()
  const before = e?.tags ?? []
  const beforePrivate = e ? await loadPrivate(mine, e) : []
  const publicMuted = before.some((t) => t[0] === 'p' && t[1] === pk)
  const privateMuted = beforePrivate.some((t) => t[0] === 'p' && t[1] === pk)
  if ((publicMuted || privateMuted) === on) return // already so
  const privateNext = withMuted(beforePrivate, pk, on)
  // Keep existing public tags untouched when muting; unmuting also clears a legacy public p tag.
  const tags = on ? before : withMuted(before, pk, false)
  let content: string
  try {
    content = await currentSigner().encrypt(mine, JSON.stringify(privateNext))
  } catch { return }
  const at = Math.max(nowS(), (e?.created_at ?? 0) + 1)
  for (const o of outboxItems()) if (o.kind === MUTE_KIND && o.status === 'queued' && !o.tries) await dropOutbox(o.localId)
  try {
    await enqueue('main', { kind: MUTE_KIND, content, tags, created_at: at })
    // The list just queued already knows its private tags: read it without another decrypt.
    const written = myList()
    if (written && written.content === content) {
      privateCache.set(privateKey(mine, written), privateNext)
      privateVer++
      touch()
    }
  } catch { /* a guest (nothing is sent before joining): no list to write */ }
}

/** Mute PK, or unmute them when they are muted. */
export async function toggleMuted(pk: string): Promise<void> {
  await setMuted(pk, !muted(pk))
}
