import { useEffect, useRef, useState } from 'react'
import { Avatar } from './common'
import { all } from '../core/store'
import { me } from '../core/sync'
import { thread, type Conv } from '../core/dm'
import { displayName } from '../core/model'
import { onTyping, typingIn, watchGroup, type Place } from '../core/typing'
import { MESSAGE_KINDS } from '../core/typingcore'

// Typing indicators (canvas v110 messages/typing-*; docs/typing.md): one line under the last
// message, above the composer, 22 px, secondary colour, names semibold, three dots in turn. The
// line keeps its height when nobody types, so the feed never moves.

/** When each person's latest message in PLACE was written (seconds): a message ends their dots. */
function lastMsgIn(place: Place): (pk: string) => number {
  if ('peers' in place) {
    const conv: Conv = 'n:' + [...place.peers].sort().join(',')
    return (pk) => thread(conv).reduce((m, d) => (d.from === pk && d.at > m ? d.at : m), 0)
  }
  return (pk) => {
    let m = 0
    for (const e of all(me())) {
      if (e.pubkey !== pk || e.created_at <= m || !MESSAGE_KINDS.includes(e.kind) || !e.tags.some((t) => t[0] === 'h' && t[1] === place.h)) continue
      const root = e.tags.find((t) => t[0] === 'E')?.[1]
      if ((root ?? undefined) === place.root) m = e.created_at
    }
    return m
  }
}

/** Who types in PLACE (pubkeys), kept current; a group place is watched while shown. */
export function useTyping(place: Place | null): string[] {
  const [, tick] = useState(0)
  const h = place && 'h' in place ? place.h : ''
  useEffect(() => (h ? watchGroup(h) : undefined), [h])
  useEffect(() => onTyping(() => tick((n) => n + 1)), [])
  return place ? typingIn(place, lastMsgIn(place)) : []
}

export function TypingDots() {
  return <span className="typing-dots" aria-hidden="true"><i /><i /><i /></span>
}

// ---- "Writing, like WhatsApp" (Messages canvas v55 messages/writing-dm, -channel, -channel-several,
// -list; note n-msgf-1, READY 8 Dec, DMs, private groups and agents too): replaces the grey line.

const first = (pk: string) => displayName(pk).split(' ')[0]
/** The header's words: one: "Lina Moreau is writing…"; two: "Lina and Ben are writing…"; three or
 *  more: "3 people are writing…". */
export function writingWords(who: string[]): string {
  if (who.length === 0) return ''
  if (who.length === 1) return `${displayName(who[0])} is writing…`
  if (who.length === 2) return `${first(who[0])} and ${first(who[1])} are writing…`
  return `${who.length} people are writing…`
}
/** The Messages list's words: a person: "writing…"; a group conversation: "Ben is writing…". */
export function writingListWords(who: string[], group: boolean): string {
  if (!who.length) return ''
  if (!group) return 'writing…'
  return who.length === 1 ? `${first(who[0])} is writing…` : who.length === 2 ? `${first(who[0])} and ${first(who[1])} are writing…` : `${who.length} people are writing…`
}

/** At the end of a feed: a bubble with three moving dots where the message will appear; in a
 *  channel (or a group conversation) the writers' pictures (overlapping) and names before it. Gone
 *  when their message arrives or after 6 s of silence (typing.ts). */
export function WritingBubble({ place, faces = true }: { place: Place | null; faces?: boolean }) {
  const who = useTyping(place)
  const el = useRef<HTMLDivElement>(null)
  const on = who.length > 0
  useEffect(() => { // at the newest message: keep it in view (the feed grows by the bubble)
    const sc = el.current?.closest('.scroll')
    if (on && sc && sc.scrollHeight - sc.scrollTop - sc.clientHeight < 160) sc.scrollTop = sc.scrollHeight
  }, [on])
  if (!on) return null
  return (
    <div ref={el} className={'writing-row' + (faces ? '' : ' plain')} role="status" aria-label={who.length === 1 ? `${displayName(who[0])} is writing` : writingWords(who)}>
      {faces && <span className="writing-faces" aria-hidden="true">{who.slice(0, 3).map((pk) => <Avatar key={pk} pubkey={pk} size={28} />)}</span>}
      <span className="writing-body">
        {faces && <span className="writing-names" aria-hidden="true">{who.map((pk) => displayName(pk)).join(', ')}</span>}
        <span className="writing-bubble" aria-hidden="true"><TypingDots /></span>
      </span>
    </div>
  )
}
