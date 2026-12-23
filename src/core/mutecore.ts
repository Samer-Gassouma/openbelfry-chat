// NIP-51 lists: what a mute list says and how it changes. Pure (no store, no signer), as
// outsidecore.ts is for the outside-people decisions; mute.ts reads and writes my own.
//
// Kind 10000 is the mute list: a replaceable event of mine whose ["p", <key>] tags are the people
// I mute (["t", <topic>], ["e", <event>], ["word", <word>] mute those too, and are kept as they
// are). Public p tags from older lists are still read; new mutes go only in the private list: the
// content is a JSON array of tags, NIP-44 encrypted to myself. mute.ts reads and writes it.

export const MUTE_KIND = 10000
const HEX = /^[0-9a-f]{64}$/
export type Tags = string[][]

/** The muted people in LISTS' tags: every ["p", <64 hex>] once, in order. A p tag with anything
 *  else (a short key, no key) is no mute. */
export function mutedKeys(...lists: Tags[]): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  for (const tags of lists) for (const t of tags) {
    const pk = t[0] === 'p' ? t[1] : undefined
    if (!pk || !HEX.test(pk) || seen.has(pk)) continue
    seen.add(pk)
    out.push(pk)
  }
  return out
}

/** TAGS with PK muted (on) or not. Every other tag stays as it is, in place; a p tag of PK
 *  already there (with a relay or a name after the key) is kept when muting, all of them go when
 *  unmuting. Anything that isn't a key is left alone. */
export function withMuted(tags: Tags, pk: string, on: boolean): Tags {
  if (!HEX.test(pk)) return tags
  if (on) return tags.some((t) => t[0] === 'p' && t[1] === pk) ? tags : [...tags, ['p', pk]]
  return tags.filter((t) => !(t[0] === 'p' && t[1] === pk))
}

/** A list's private part: its content is a JSON array of tags, encrypted to me. V is the
 *  decrypted value; anything that isn't an array of string arrays is no list (never thrown). */
export function privateTags(v: unknown): Tags {
  if (!Array.isArray(v)) return []
  const out: Tags = []
  for (const t of v) {
    if (!Array.isArray(t) || !t.length || !t.every((x) => typeof x === 'string')) continue
    out.push(t)
  }
  return out
}
