// What the channel header knows (channelFacts), and the one line under it, which shows only when
// something must catch the eye (SummaryLine). The pulled-down menu is in ChannelMenu.tsx.
import { openApplications } from '../core/requests'
import { isPictureMedia } from '../core/pictures'
import type { ReactNode } from 'react'
import { runsGroup, belfryAdminKeys, accessInfo } from '../core/access'
import { todoParts, todoPartsText, todoTotalText, ANNOUNCE, plainRefs, group, groups, pinned, proposalFor, tasklist, taskTally, messages, type Group, type Message, type Proposal, type ProposalStatus, hiddenFromMe } from '../core/model'
import { touch, useVersion } from '../core/store'
import { me } from '../core/sync'
import { fmtDay, go } from './common'
import { openEvent, stateLabel, upcoming } from './Calendar'
import { TopicsBar } from './Topics'
import { CalendarIcon, ChevronDownIcon, ChevronRightIcon, ChevronUpIcon, DocIcon, PushPinIcon as PinIcon, PodShape, TodoIcon } from './icons'

const HIDDEN = 'belfry-pins-hidden'
export const hiddenPins = (): string[] => { try { return JSON.parse(localStorage.getItem(HIDDEN) ?? '[]') } catch { return [] } }
export const hidePin = (id: string) => { try { localStorage.setItem(HIDDEN, JSON.stringify([...new Set([...hiddenPins(), id])].slice(-200))) } catch { /* private mode */ } touch() }

/** Who may pin in GROUP: its admins and the community's. */
export const mayPin = (g?: Group) => (pubkey: string) => !!g && (g.admins.has(pubkey) || belfryAdminKeys().includes(pubkey) || !!accessInfo()?.admins.includes(pubkey))

const OPEN_STATUS: ProposalStatus[] = ['draft', 'feedback', 'voting']
const plain = (m: Message) => plainRefs(m.text || (m.media.length ? 'A photo or file' : '')).replace(/[*_`>]/g, '').replace(/(^|\s)#(?=\s|$)/g, '$1').split('\n')[0]
const at = (e: { allDay: boolean; start: Date }) => (e.allDay ? '' : ' ' + e.start.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }))

export function channelFacts(id: string) {
  const g = group(id)
  const subs = groups().filter((x) => x.parent === id)
  const pods = subs.filter((x) => x.isPod && !hiddenFromMe(x))
  const proposals = subs.filter((x) => x.isProposal).map((x) => proposalFor(x.id)).filter((p): p is Proposal => !!p && OPEN_STATUS.includes(p.status))
  const events = upcoming(id)
  const pins = pinned(id, mayPin(g))
  const allTasks = tasklist(id).tasks
  const todos = allTasks.filter((t) => !t.done)
  const tally = taskTally(allTasks)
  const members = g ? [...g.members] : []
  const media = [...new Map(messages(id).flatMap((m) => m.media).map((x) => [x.url, x])).values()].reverse()
  const photos = media.filter(isPictureMedia)
  const files = media.length - photos.length - media.filter((m) => m.mime.startsWith('video/')).length
  const own = g?.isProposal ? proposalFor(id) : undefined
  const needsVote = (p: Proposal) => p.status === 'voting' && !!p.poll && p.poll.version === p.version && !p.poll.votes.get(me())
  return { g, pods, proposals, events, pins, todos, allTasks, tally, members, photos, files, own, needsVote }
}

/** The one line. `topic`: the feed is filtered on it, which the line says first of all. */
/** The line under the header, only when something must catch the eye (the owner, 2026-11-17):
 *  a topic filter in force (with Show all), a vote I haven't cast, people asking to join a group I
 *  run, an event I haven't answered within 7 days, a pinned message I haven't hidden, to-dos on
 *  me, to-dos nobody took. Otherwise nothing: the counts live in the subtitle (ChannelMenu.tsx). */
export function SummaryLine({ id, open, onToggle, topic, onTopic, pull }: { id: string; open: boolean; onToggle: () => void; topic?: string; onTopic: (t?: string) => void; pull?: object }) {
  useVersion()
  const f = channelFacts(id)
  const g = f.g
  const hidden = hiddenPins()
  const pin = f.pins.find((m) => !hidden.includes(m.ev.id))
  const unanswered = f.events.find((e) => !stateLabel(e) && e.status !== 'cancelled')
  const toVote = f.proposals.find(f.needsVote)
  const parts = todoParts(f.allTasks)

  let icon: ReactNode = null
  let text: ReactNode = null
  let pill: ReactNode = null
  const say = (i: ReactNode, t: ReactNode, p: ReactNode = null) => { icon = i; text = t; pill = p }
  const ask = (label: string, onClick: () => void) => <button className="line-pill ask" onClick={onClick}>{label}</button>

  if (topic) {
    say(<span className="line-hash">#</span>, <>Showing <b>{topic === ANNOUNCE ? 'announcements' : '#' + topic}</b> only</>, ask('Show all', () => onTopic(undefined)))
  } else if (g?.isProposal && f.own && f.needsVote(f.own)) {
    say(<DocIcon />, <><b>Voting</b> · version {f.own.version}</>, ask('Vote', onToggle))
  } else if (g?.isPod && runsGroup(g) && openApplications(g).length > 0) {
    const k = openApplications(g).length
    say(<PodShape members={g.members.size} size={18} />, <b>{k} {k === 1 ? 'person asks' : 'people ask'} to join</b>, ask('Review', () => go(`c/${encodeURIComponent(id)}/members`)))
  } else if (toVote) {
    say(<DocIcon />, <b>{toVote.title}</b>, ask('Vote', () => go('c/' + encodeURIComponent(toVote.groupId))))
  } else if (unanswered && +unanswered.start - Date.now() < 7 * 86400e3) {
    say(<CalendarIcon />, <><b>{fmtDay(unanswered.start)}{at(unanswered)}</b> · {unanswered.title}</>, ask('RSVP', () => openEvent(unanswered)))
  } else if (pin) {
    say(<PinIcon />, plain(pin))
  }
  // the channel's to-dos in parts (board channels/header-todos): under any line above (a vote first)
  const todoLine = !topic && parts.total > 0 && (
    <button className="chan-line todo-line" onClick={() => go(`c/${encodeURIComponent(id)}/todos`)}
      aria-label={`Open the to-dos: ${todoTotalText(parts)}, ${todoPartsText(parts)}`}>
      <span className="line-ico"><TodoIcon /></span>
      <span className="line-text"><b>{todoTotalText(parts)}</b><span className="todo-parts">{todoPartsText(parts)}</span></span>
      <span className="line-chev" aria-hidden="true"><ChevronRightIcon /></span>
    </button>
  )
  if (!text) return todoLine || null
  return (
    <>
    <div className={'chan-line' + (open ? ' open' : '')} {...pull}>
      <button className="line-main" onClick={onToggle} aria-expanded={open}>
        <span className="line-ico">{icon}</span>
        <span className="line-text">{text}</span>
      </button>
      {pill}
      <button className="line-more" onClick={onToggle} aria-label={open ? 'Close the channel menu' : 'Open the channel menu'}>
        <span className="line-chev">{open ? <ChevronUpIcon /> : <ChevronDownIcon />}</span>
      </button>
    </div>
    {todoLine}
    </>
  )
}
