// Invitations in Calendar's Invited filter (Events canvas v24, Xavier 15 Dec; core/cohost.ts):
// - events/cohost-cal-many, -cal-laptop: no line on top of Calendar; the Invited filter shows the
//   number of NEW invitations (event invitations and co-host invitations together), the laptop's
//   side list shows it next to Calendar, the phone's tab bar a dot; opening Invited clears it.
// - events/cohost-list, -list-swipe, -list-undo, -list-open, -list-laptop: Invited lists "To
//   co-host" first, then the event invitations, each soonest first; one row per event (date chip,
//   title, who invited, when), no buttons on rows (UI-78); the row opens the event with its
//   banner; on touch a co-host row swipes (right = Accept, left = Decline, Undo for 8 s); a laptop
//   shows the selected row's event in the right column.
import { clearCohostFailed, cohostError, cohostFailed, cohostInvites, swipeInvite, type CohostInvite } from '../core/cohost'
import { displayName, eventLink, type CalEvent } from '../core/model'
import { touch } from '../core/store'
import { me } from '../core/sync'
import { Avatar } from './common'
import { ChevronRightIcon } from './icons'
import { Swipe } from './Requests'

/** The inviter's picture (https only), else their initial. */
function Face({ x, size }: { x: CohostInvite; size: number }) {
  const name = (x.by?.name || '').trim()
  const pic = x.by?.picture && /^https:\/\//.test(x.by.picture) ? x.by.picture : ''
  return (
    <span className="avatar cohost-face" style={{ width: size, height: size, fontSize: size * 0.42 }} aria-hidden="true">
      {pic ? <img src={pic} alt="" loading="lazy" /> : (name[0] ?? '?').toUpperCase()}
    </span>
  )
}

/** "2 h ago", "yesterday", "Fri", "3 Dec": when an invitation was sent (ms, s or an ISO time). */
export function sentWords(at: string | number | null | undefined, now = Date.now()): string {
  const t = typeof at === 'number' ? (at < 1e12 ? at * 1000 : at) : typeof at === 'string' ? Date.parse(at) : NaN
  if (!isFinite(t)) return ''
  const s = Math.max(0, (now - t) / 1000)
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))} min ago`
  if (s < 86400) return `${Math.round(s / 3600)} h ago`
  const d = new Date(t), today = new Date(now); today.setHours(0, 0, 0, 0)
  if (+today - +d < 86400_000) return 'yesterday'
  if (s < 6 * 86400) return d.toLocaleDateString([], { weekday: 'short' })
  return d.toLocaleDateString([], { day: 'numeric', month: 'short' })
}

const DateChip = ({ d }: { d: Date | null }) => (
  <span className="date-chip" aria-hidden="true"><small>{d ? d.toLocaleDateString([], { month: 'short' }) : ''}</small><b>{d ? d.getDate() : '?'}</b></span>
)
const startOf = (x: CohostInvite) => { const d = x.start ? new Date(x.start) : null; return d && !isNaN(+d) ? d : null }

// ---- new invitations (the number on Invited, the side list's Calendar, the tab bar's dot) --------

const SEEN = 'belfry-invited-seen'
const seen = (): Set<string> => { try { const v = JSON.parse(localStorage.getItem(SEEN + ':' + me()) ?? '[]'); return new Set(Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []) } catch { return new Set() } }
const keysOf = (events: CalEvent[]) => [...cohostInvites().map((x) => 'c:' + x.id), ...events.map((e) => 'e:' + e.coord)]
/** How many invitations (co-host and event) this device has not shown in Invited yet. */
export function newInvitations(events: CalEvent[]): number { const s = seen(); return keysOf(events).filter((k) => !s.has(k)).length }
/** Invited was opened: what it lists is not new any more. */
export function markInvitedSeen(events: CalEvent[]) {
  const s = seen(), keys = keysOf(events)
  if (keys.every((k) => s.has(k))) return
  try { localStorage.setItem(SEEN + ':' + me(), JSON.stringify([...new Set([...s, ...keys])].slice(-300))) } catch { /* private mode */ }
  touch()
}

// ---- the rows ---------------------------------------------------------------------------------

function CohostRow({ x, onOpen, on }: { x: CohostInvite; onOpen: () => void; on?: boolean }) {
  const why = cohostFailed(x.d)
  return (
    <Swipe enabled onAccept={() => swipeInvite(x, true)} onDecline={() => swipeInvite(x, false)}>
      <div className={'rq cohost-row' + (on ? ' on' : '')}>
        <button type="button" className="rq-hd" onClick={onOpen} aria-label={`${x.title}, ${(x.by?.name || 'a host').trim()} invited you to co-host. Open the event`}>
          <DateChip d={startOf(x)} />
          <span className="rt"><span className="t1">{x.title}</span><span className="t2 cohost-by"><Face x={x} size={18} />{[(x.by?.name || '').trim() || 'A host', sentWords(x.at)].filter(Boolean).join(' · ')}</span></span>
          <ChevronRightIcon />
        </button>
        {why && <div className="fl" role="alert">{cohostError(why)} <button type="button" className="link" onClick={() => clearCohostFailed(x.d)}>OK</button></div>}
      </div>
    </Swipe>
  )
}

function EventInviteRow({ e, onOpen, on }: { e: CalEvent; onOpen: () => void; on?: boolean }) {
  return (
    <div className={'rq cohost-row' + (on ? ' on' : '')}>
      <button type="button" className="rq-hd" onClick={onOpen} aria-label={`${e.title}, ${displayName(e.creator)} invited you. Open the event`}>
        <DateChip d={e.start} />
        <span className="rt"><span className="t1">{e.title}</span><span className="t2 cohost-by"><Avatar pubkey={e.creator} size={18} />{[displayName(e.creator), sentWords(e.ev.created_at)].filter(Boolean).join(' · ')}</span></span>
        <ChevronRightIcon />
      </button>
    </div>
  )
}

/** Invited: "To co-host · N", then "Invited · M"; OPEN gets the event's link. */
export function InvitedList({ events, open, selected }: { events: CalEvent[]; open: (link: string) => void; selected?: string }) {
  const co = cohostInvites()
  if (!co.length && !events.length) return <div className="empty">No invitations waiting.</div>
  return (
    <>
      {co.length > 0 && <>
        <div className="place-section"><h3>To co-host · {co.length}</h3></div>
        <div className="rq-list invited-list">{co.map((x) => <CohostRow key={x.id} x={x} onOpen={() => open(x.link)} on={selected === x.link} />)}</div>
      </>}
      {events.length > 0 && <>
        <div className="place-section"><h3>Invited · {events.length}</h3></div>
        <div className="rq-list invited-list">{events.map((e) => <EventInviteRow key={e.coord} e={e} onOpen={() => open(eventLink(e))} on={selected === eventLink(e)} />)}</div>
      </>}
    </>
  )
}
