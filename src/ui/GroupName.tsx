// A group's name in a list row or a header (the lead's shared rule for web, iOS and Android,
// 2026-11-18): while its name hasn't arrived, a grey bar where the name will be (aria-label
// "Loading"), never any part of its id; if it is still unknown ~5 s after start while online, the
// kind's word ("Channel", "Group", "Event", "Proposal"). Inside sentences and titles the model's
// neutral word is used instead ("this channel", model.ts).
import { useEffect, useState } from 'react'
import type { Group } from '../core/model'
import { appGroup } from '../core/appgroups'
import { Avatar } from './common'
import { PodShape, TicketIcon } from './icons'

const START = Date.now()
const WAIT = 5000
const KIND = (g: Group) => (g.isEvent ? 'Event' : g.isProposal ? 'Proposal' : g.isPod ? 'Group' : 'Channel')

export function GroupName({ g }: { g: Group }) {
  const [, tick] = useState(0)
  const unknown = !!g.unnamed
  useEffect(() => {
    if (!unknown) return
    const left = WAIT - (Date.now() - START)
    const t = setTimeout(() => tick((x) => x + 1), Math.max(0, left) + 50)
    const on = () => tick((x) => x + 1)
    addEventListener('online', on)
    return () => { clearTimeout(t); removeEventListener('online', on) }
  }, [unknown])
  if (!unknown) return <>{g.name}</>
  // an application's group (EV-94): its name comes from the application's record; until then the bar, never a word
  if (Date.now() - START > WAIT && navigator.onLine && !/^pod-(apply|hosts)-/.test(g.id)) return <>{KIND(g)}</>
  return <span className="name-skel" role="img" aria-label="Loading" />
}

/** A group's picture in a row or a header: its shape; an application's group (EV-94): the applicant's
 *  face with the application's badge (the ticket). */
export function GroupMark({ g, size = 20 }: { g: Group; size?: number }) {
  const a = appGroup(g.id)
  if (a?.kind === 'thread' && a.applicant) return <span className="app-face" style={{ width: size, height: size }}><Avatar pubkey={a.applicant} size={size} /><span className="app-badge" aria-label="Application" role="img"><TicketIcon /></span></span>
  return <PodShape members={g.members.size} size={size} />
}
