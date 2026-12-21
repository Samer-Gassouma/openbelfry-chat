// One belfry, five places (the owner's canvas, boards iOS-Home / iOS-CalGroups / iOS-Town /
// Join-Guest / Join-Apply; iOS SPEC 19.31). On a phone a bottom bar: Today · Calendar · Messages
// · Groups · Town; guests: Today · Calendar · Town. The bar shows only at a place's root: Home,
// Calendar, Groups, and a town channel (the Square and the channels of the Town drawer). Chats of
// groups, events, threads, direct messages and profiles open over it, without the bar. On a laptop
// the same places sit at the top of the left column (App.tsx).
//   Home     = what needs me today on this belfry; calm when nothing does
//   Calendar = My calendar · Invited · Discover (guests: Public events · Going); no buttons on rows
//   Groups   = My groups · Active · All
//   Town     = the town's channels, with the ☰ drawer
//   Messages = direct messages and e-mail (the bar's middle since 2026-11-22: no Create sheet; each
//              thing is made where it lives: the composer's +, Calendar's +, Groups' +)
import { InvitedList, markInvitedSeen, newInvitations } from './Cohost'
import { belfryTab } from '../core/belfryevents'
import { askVersions } from '../core/events'
import { myRole } from '../core/myrole'
import { GroupName, GroupMark } from './GroupName'
import { appGroup, appGroupPath, groupTags } from '../core/appgroups'
import { AgreementAbout } from './Charter'
import { lazy, Suspense, useEffect, useMemo, useState, type ReactNode } from 'react'
import { NAME, THEME } from '../config'
import { agentOwner } from '../core/access'
import { applyStatus, demoApplyStatus, loadApplyStatus, sendApplication, ApplyFailed, APPLY_ERRORS, type ApplyStatus } from '../core/apply'
import { guestInfo } from '../core/auth'
import { useBranding } from '../core/branding'
import { charter, charterExists, loadRemoteCharter, remoteAgreements, toAgree, isStale } from '../core/charter'
import { threads, unreadTotal, convName, notesConv, personalTodoRumors, sendPersonalTodo } from '../core/dm'
import { allDaySpan, allDayWord, isPastEvent, myState, publicEvents } from '../core/events'
import { askToJoin, reading } from '../core/guestmode'
import { isGuest } from '../core/invite'
import { allGroups, archivedGroups, calendar, channelIcon, displayName, realName, group, groups, guestJoins, messages, tasklist, personalTasks, isWorking, workingSince, doneBy, doneToday, type CalEvent, type Group, type Task , hiddenFromMe } from '../core/model'
import { CHARTER_ID, MEMBERS, NOT_CHANNELS } from '../core/places'
import { agentRequests, belfryRequests, groupRequests, requestCount, startRequests } from '../core/requests'
import { useVersion } from '../core/store'
import { me } from '../core/sync'
import { channelNewest, channelUnread, unverifiedMail } from '../core/unread'
import { addTask, joinGroup, taskAction } from '../core/actions'
import { all } from '../core/store'
import { cohostInvites, loadCohostInvites } from '../core/cohost'
import { todoOver } from './TodoField'
import { isBelfryAdmin } from '../core/people'
import { inOrder } from '../core/order'
import { Avatar, Btn, Form, fmtTime, go, isOpen, Sheet, back, useRoute, useNow, useWide, WorkRing, XL } from './common'
import { useCommunityName } from './community'
import { ActivityIcon, CalendarIcon, ChevronDownIcon, ChevronRightIcon, DocIcon, GateIcon, HexIcon, HomeIcon, MessageIcon, PeopleIcon, PlusIcon, SearchIcon, TodoIcon, TownIcon, AtIcon, ArchiveIcon, PodShape, ClockIcon, CheckCircleIcon, SunIcon, HashIcon } from './icons'
import { personActs } from '../core/activity'
import { LatestActRows } from './Activity'
import { mentions, isNew as isNewMention, preview } from './Mentions'
import { eventPath, when, NewEventSheet } from './Calendar'
import { Arms } from './Login'
import { MenuButton, NewPod } from './Chat'

// ---- which place, and whether the bar shows ------------------------------------------------

export type Place = 'home' | 'calendar' | 'messages' | 'groups' | 'town'

/** Places are the Belfry look's (the OSV look keeps its drawer); not while only reading a guest
 *  link (guest mode: the channel and Join, nothing else). */
export const placesOn = () => THEME === 'belfry' && !reading()

/** I am here as a guest (of one or more channels), not a member nor a member's agent. */
export const amGuest = () => { const r = myRole(); if (r) return r === 'guest' /* the belfry's word (whois) */; return !agentOwner(me()) && (isGuest(me()) || (!!guestInfo() && !guestInfo()!.member && !isBelfryAdmin(me()))) }

/** A channel of the town (the drawer's): not a group, an event's chat or a proposal. */
export function isTownChannel(id: string): boolean {
  if (NOT_CHANNELS.has(id)) return false
  const g = group(id)
  if (g) return !g.isPod && !g.isEvent && !g.isProposal
  return !/^(pod-|ev-|ws-|prop-)/.test(id)
}

/** The place a route is the root of (the bar shows there), else undefined. */
export function placeOf(route: string[]): Place | undefined {
  const [section = '', a, b] = route
  if (section === '' || section === 'home') return 'home'
  if (section === 'calendar') return 'calendar'
  if (section === 'groups') return 'groups'
  if (section === 'dm' && !a) return 'messages'
  if (section === 'town') return 'town'
  if (section === 'c' && a && !b && isTownChannel(a)) return 'town'
  return undefined
}

/** Where Town opens: always the belfry's main channel, never the last one open (the owner,
 *  2026-11-19: "tapping on 'Town' brings you always back to the Townhall channel"). */
/** Where Town goes: #general; a guest who can't read it (the relay shows a guest only their own channels:
 *  Xavier on belfry.brussels, 27 Nov) goes to the channel they were invited to, else the first one they're in. */
export function townPath(): string {
  if (group('general') || !amGuest()) return 'c/general'
  const mine = guestInfo()?.channel && group(guestInfo()!.channel) ? guestInfo()!.channel : myGuestChannels()[0]?.id
  return 'c/' + encodeURIComponent(mine ?? 'general')
}
/** Town tapped while already on the main channel: it scrolls to the newest message (Chat.tsx). */
export const TO_NEWEST = 'belfry-to-newest'
function tapTown(route: string[]) {
  const town = decodeURIComponent(townPath().slice(2))
  if (route[0] === 'c' && route[1] === town && route.length === 2) dispatchEvent(new CustomEvent(TO_NEWEST, { detail: town }))
  else go(townPath())
}

// ---- the bottom bar ----------------------------------------------------------------------

/** A text field has the focus, or the on-screen keyboard is up (visualViewport): the bar steps
 *  aside so it never sits on top of the keyboard, and the composer keeps the room. */
function useTyping(): boolean {
  const [typing, setTyping] = useState(false)
  useEffect(() => {
    const field = (el: EventTarget | null) => el instanceof HTMLElement && (el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && !/^(checkbox|radio|button|submit|file|range|color)$/.test((el as HTMLInputElement).type)) || el.isContentEditable)
    const vv = window.visualViewport
    const check = () => setTyping(field(document.activeElement) || (!!vv && window.innerHeight - vv.height > 120))
    const off = () => setTimeout(check, 0) // focus moving to another field: no blink
    document.addEventListener('focusin', check)
    document.addEventListener('focusout', off)
    vv?.addEventListener('resize', check)
    return () => { document.removeEventListener('focusin', check); document.removeEventListener('focusout', off); vv?.removeEventListener('resize', check) }
  }, [])
  return typing
}

export function TabBar({ place }: { place?: Place }) {
  useVersion()
  const typing = useTyping()
  const route = useRoute()
  const guest = amGuest()
  const homeN = homeCount()
  const dmN = unreadTotal()
  // the Messages tab also tells what waits to go to the belfry (grey) and a refusal (red !), apart from unread (UI-75)
  const bt = belfryTab()
  const Tab = ({ p, label, icon: I, to, n, out, dot }: { p: Place; label: string; icon: () => JSX.Element; to: string; n?: number; out?: { waiting: number; failed: boolean }; dot?: boolean }) => (
    <button className={'tab' + (place === p ? ' on' : '')} aria-current={place === p ? 'page' : undefined} onClick={() => { if (p === 'town') tapTown(route); else if (place !== p) go(to) }}
      aria-label={out && (out.failed || out.waiting) ? `${label}${n ? `, ${n} unread` : ''}${out.waiting ? `, ${out.waiting} waiting to go` : ''}${out.failed ? ', something was refused' : ''}` : undefined}>
      <span className="tab-ico"><I />{out?.failed ? <span className="tab-n bang" aria-hidden="true">!</span> : n ? <span className="tab-n" aria-hidden="true">{n > 99 ? '99+' : n}</span> : out?.waiting ? <span className="tab-n grey" aria-hidden="true">{out.waiting}</span> : dot ? <span className="tab-dot" aria-hidden="true" /> : null}</span>
      <span>{label}</span>
    </button>
  )
  // Today · Calendar · Messages · Groups · Town (Xavier, 2026-11-22: the big + became Messages;
  // what it created is where the phones have it: + on the channel list's sections, + on Groups)
  return (
    <nav className={'tabbar' + (guest ? ' guest' : '')} aria-label="Places" hidden={typing}>
      <Tab p="home" label="Today" icon={HomeIcon} to="home" n={homeN} />
      {/* a dot until Invited is opened (events/cohost-cal-many) */}
      <Tab p="calendar" label="Calendar" icon={CalendarIcon} to="calendar" dot={invitedNew() > 0} />
      {!guest && <Tab p="messages" label="Messages" icon={MessageIcon} to="dm" n={dmN} out={bt} />}
      {!guest && <Tab p="groups" label="Groups" icon={PeopleIcon} to="groups" />}
      <Tab p="town" label="Town" icon={TownIcon} to={townPath()} />
    </nav>
  )
}

/** On a laptop: the same places at the top of the left column. */
export function SidePlaces({ place }: { place?: Place }) {
  useVersion()
  const [creating, setCreating] = useState(false)
  const guest = amGuest()
  const homeN = homeCount()
  const route = useRoute()
  const here = route[0] === 'c' ? route[1] : undefined
  const Row = ({ p, label, icon: I, to, n }: { p: Place; label: string; icon: () => JSX.Element; to: string; n?: number }) => (
    <button className={'chan side-place' + (place === p ? ' on' : '')} aria-current={place === p ? 'page' : undefined} onClick={() => { if (p === 'town') tapTown(route); else go(to) }}>
      <span className="hash"><I /></span><span className="t"><b>{label}</b></span>
      {n ? <span className="badge lime">{n > 99 ? '99+' : n}</span> : null}
    </button>
  )
  return (
    <div className="side-places" role="navigation" aria-label="Places">
      {/* Home is "Today" in the channel list (the owner, 2026-11-17), its first row */}
      <Row p="home" label="Today" icon={HomeIcon} to="home" n={homeN} />
      <Row p="calendar" label="Calendar" icon={CalendarIcon} to="calendar" n={invitedNew()} />
      {!guest && <Row p="groups" label="Groups" icon={PeopleIcon} to="groups" />}
      <Row p="town" label="Town" icon={TownIcon} to={townPath()} />
      <button className={'chan side-place' + (route[0] === 'dm' ? ' on' : '')} onClick={() => go('dm')}>
        <span className="hash"><MessageIcon /></span><span className="t"><b>Messages</b></span>
        {belfryTab().failed ? <span className="badge bang" aria-label="Something was refused">!</span> : unreadTotal() ? <span className="badge lime">{unreadTotal()}</span> : belfryTab().waiting ? <span className="badge grey" aria-label={`${belfryTab().waiting} waiting to go`}>{belfryTab().waiting}</span> : null}
      </button>
      <button className={'chan side-place' + (route[0] === 'mentions' ? ' on' : '')} onClick={() => go('mentions')}>
        <span className="hash"><AtIcon /></span><span className="t"><b>Mentions</b></span>
        {mentionsNew() ? <span className="badge lime">{mentionsNew()}</span> : null}
      </button>
      {/* Create is the + at the top of the list (TownList's header) */}
    </div>
  )
}

// ---- what needs me ------------------------------------------------------------------------

const DAY = 86400e3
/** A time short enough for a row: "18:30", or "2:00 PM" where the locale says so. */
const hm = (d: Date) => d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
const startOfDay = (d = new Date()) => new Date(d.toDateString())
const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString()

/** To-dos on me (taken by me, not done), the open ones nobody is on yet, and how many are open
 *  in my channels and groups. */
type MyTodo = { /** none: a personal to-do, "Just me" (CH-102) */ g?: Group; title: string; id: string; t: Task }
/** Where a to-do lives, in words: #channel, the group's name, or "Just me". */
const todoPlace = (x: MyTodo) => (!x.g ? 'Just me' : x.g.isPod || x.g.closed ? x.g.name || x.g.id : '#' + (x.g.name || x.g.id))
/** Where it opens: the channel's to-do, or Notes to myself (where a personal one shows as a card). */
const todoPath = (x: MyTodo) => (x.g ? `c/${encodeURIComponent(x.g.id)}/todo/${encodeURIComponent(x.id)}` : 'dm/' + encodeURIComponent(notesConv()))
/** Tick it back on. */
const todoUndone = (x: MyTodo) => (x.g ? taskAction(x.g.id, x.id, 'undone') : sendPersonalTodo(2101, [['e', x.id], ['action', 'undone']]))
/** Tick it off. */
const todoDone = (x: MyTodo) => (x.g ? taskAction(x.g.id, x.id, 'done') : sendPersonalTodo(2101, [['e', x.id], ['action', 'done']]))
function myTodos(nowMs = Date.now()): { mine: MyTodo[]; unclaimed: MyTodo[]; open: number; doneToday: MyTodo[] } {
  const mine: MyTodo[] = [], unclaimed: MyTodo[] = [], today: MyTodo[] = []
  let open = 0
  // my personal to-dos: always mine, never anyone else's
  for (const t of personalTasks(personalTodoRumors())) {
    if (!t.done) { open++; mine.push({ title: t.title, id: t.id, t }) } else if (doneToday(t, nowMs)) today.push({ title: t.title, id: t.id, t })
  }
  for (const g of groups()) {
    if (!g.members.has(me()) && !isTownChannel(g.id)) continue
    for (const t of tasklist(g.id).tasks) {
      // CH-104: done today (viewer's midnight), when it was on me or I did it
      if (t.done) { if (doneToday(t, nowMs) && (t.assignee === me() || doneBy(t)?.who === me())) today.push({ g, title: t.title, id: t.id, t }); continue }
      open++
      if (t.assignee === me()) mine.push({ g, title: t.title, id: t.id, t })
      else if (!t.assignee) unclaimed.push({ g, title: t.title, id: t.id, t })
    }
  }
  unclaimed.sort((a, b) => b.t.at - a.t.at)
  today.sort((a, b) => (doneBy(b.t)?.at ?? 0) - (doneBy(a.t)?.at ?? 0))
  return { mine, unclaimed, open, doneToday: today }
}

/** My part in an event, in words (no buttons on rows: the event screen holds the actions). */
function stateWords(e: CalEvent): string | undefined {
  const s = myState(e)
  const today = sameDay(e.start, new Date())
  if (s === 'host' || e.hosts.has(me())) return today ? 'you host · check-in today' : 'you host'
  if (s === 'ticket') return 'going'
  if (s === 'maybe') return 'maybe'
  if (s === 'applied') return 'applied'
  if (s === 'waitlist') return 'on the waitlist'
  if (e.meeting && e.invited.includes(me()) && s === 'none') return 'invited · not answered yet'
  return undefined
}
const isMine = (e: CalEvent) => { const s = myState(e); return s === 'host' || s === 'ticket' || s === 'maybe' || s === 'applied' || s === 'waitlist' || e.hosts.has(me()) }
const isInvited = (e: CalEvent) => e.meeting && e.invited.includes(me()) && myState(e) === 'none' && !e.hosts.has(me())
const upcomingEvents = () => calendar().filter((e) => e.status !== 'cancelled' && !isPastEvent(e))
/** Event invitations waiting for an answer, soonest first. */
const invitedEvents = () => upcomingEvents().filter(isInvited).sort((a, b) => +a.start - +b.start)
/** New invitations (event and co-host) not shown in Invited yet (events/cohost-cal-many): a guest has none. */
const invitedNew = () => (amGuest() ? 0 : newInvitations(invitedEvents()))
// the event in the laptop's right column (Invited, events/cohost-list-laptop): a lazy part
const EventScreenLazy = lazy(() => import('./Events').then((m) => ({ default: m.EventScreen })))

/** The events of the next 7 days I'm part of or invited to. */
function comingUp(): CalEvent[] {
  const end = +startOfDay() + 8 * DAY
  return upcomingEvents().filter((e) => +e.start < end && (isMine(e) || isInvited(e))).sort((a, b) => +a.start - +b.start)
}

/** Channels and groups with something unread, newest first. */
function recentActivity(): Group[] {
  return groups().filter((g) => !g.isEvent && !NOT_CHANNELS.has(g.id) && channelUnread(g.id) > 0).sort((a, b) => channelNewest(b.id) - channelNewest(a.id))
}

/** The count on Home's tab: things waiting for me (requests, an agreement, my to-dos, mentions, messages). */
function homeCount(): number {
  if (amGuest()) return 0
  return requestCount() + (charter().length ? toAgree().length : 0) + myTodos().mine.length + mentionsNew() // unread messages: on Messages
}
const mentionsNew = () => mentions(99).filter((e) => isNewMention(e)).length

function shortWhen(ts: number): string {
  const d = new Date(ts * 1000)
  const now = new Date()
  if (sameDay(d, now)) return fmtTime(ts)
  if (+now - +d < 6 * DAY) return d.toLocaleDateString([], { weekday: 'short' })
  return d.toLocaleDateString([], { day: 'numeric', month: 'short' })
}
const lastLine = (id: string) => {
  const hide = unverifiedMail(id) // CH-96: never an unverified sender's words
  const m = messages(id).filter((x) => !hide.has(x.ev.id)).at(-1)
  return m ? { text: `${m.ev.pubkey === me() ? 'You' : displayName(m.ev.pubkey)}: ${preview(m.text) || (m.media.length ? 'Photo' : '')}`, at: m.ev.created_at } : undefined
}

/** The belfry's name at the top of a place (with its logo); on Home and Calendar, a button.
 *  Home has ☰ there instead (LEFT), the same as a channel's: the drawer holds the belfry's name. */
function PlaceHead({ title, sub, right, left }: { title: string; sub?: string; right?: ReactNode; left?: ReactNode }) {
  const community = useCommunityName(NAME)
  const brand = useBranding()
  return (
    <div className="place-head">
      <div className="place-top">
        {left ?? <span className="place-belfry">{brand.logo ? <img className="brand-logo" src={brand.logo} alt="" /> : <Arms size={20} />}<span>{community}</span></span>}
        {right}
      </div>
      <h1 className="place-title">{title}</h1>
      {sub && <div className="place-sub">{sub}</div>}
    </div>
  )
}

/** Home's title: the date, "Tuesday, 17 November" (the owner, 2026-11-17: not "Today"). */
export const homeTitle = (d = new Date()) => d.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' })

function DayChip({ d }: { d: Date }) {
  const today = sameDay(d, new Date())
  return (
    <div className={'day-chip' + (today ? ' today' : '')}>
      <small>{today ? 'Today' : d.toLocaleDateString([], { weekday: 'short' })}</small>
      <b>{d.getDate()}</b>
    </div>
  )
}

function EventLine({ e }: { e: CalEvent }) {
  const s = stateWords(e)
  const what = e.meeting ? (e.links.length && !e.location ? 'online meeting' : 'meeting') : e.location
  return (
    <button className="home-row" onClick={() => go(eventPath(e))}>
      <DayChip d={e.start} />
      <span className="t"><b>{e.title}</b><small>{[e.allDay ? allDayWord(e) : hm(e.start), what, s].filter(Boolean).join(' · ')}</small></span>
      <ChevronRightIcon />
    </button>
  )
}

function ActivityRow({ g }: { g: Group }) {
  const n = channelUnread(g.id)
  const last = lastLine(g.id)
  return (
    <button className="home-row activity" onClick={() => go('c/' + encodeURIComponent(g.id))}>
      <span className="row-ico">{g.isPod ? <GroupMark g={g} /> : channelIcon(g)}</span>
      <span className="t"><b><GroupName g={g} /></b><small>{last?.text ?? g.about}</small></span>
      <span className="row-end">{last && <small>{shortWhen(last.at)}</small>}{n > 0 && <span className="badge unread-n">{n > 99 ? '99+' : n}</span>}</span>
    </button>
  )
}

/** #/home (and the app's start): what needs me today. One layout, always (the owner,
 *  2026-11-17: no "all caught up"): the date, the To-dos / Mentions / Messages tiles (a shortcut
 *  even at zero), what waits for me when something does, then what's coming. Guests get their
 *  own (GuestHome). */
export function HomeScreen() {
  useVersion()
  useEffect(() => { startRequests() }, [])
  if (amGuest()) return <GuestHome />
  const asks = requestCount()
  const askNames = [...belfryRequests().map((p) => p.name), ...(isBelfryAdmin(me()) ? agentRequests().map((a) => `${a.name}, an agent`) : []), ...groupRequests().flatMap(({ list }) => list.map((a) => displayName(a.pubkey)))]
  const rules = charter()
  const fresh = rules.length ? toAgree() : []
  const todos = myTodos()
  const men = mentions(99).filter((e) => isNewMention(e))
  const menWhere = [...new Set(men.map((e) => displayName(e.pubkey)))].slice(0, 2).concat([...new Set(men.map((e) => group(e.tags.find((t) => t[0] === 'h')?.[1] ?? '')?.name).filter(Boolean) as string[])].slice(0, 1))
  const dms = threads().filter((t) => t.unread)
  const dmCount = unreadTotal()
  const dmNames = dms.slice(0, 2).map((t) => convName(t.conv).split(/[ @]/)[0])
  const soon = comingUp()
  const next = soon.length ? undefined : upcomingEvents().filter((e) => isMine(e)).sort((a, b) => +a.start - +b.start)[0]
  const act = recentActivity()
  const search = <button className="icon-btn round" aria-label="Search" onClick={() => go('search')}><SearchIcon /></button>
  return (
    <div className="screen place home">
      <div className="scroll">
        <PlaceHead title={homeTitle()} left={<MenuButton />} right={search} />
        <div className="home-tiles">
          <button className={'tile' + (todos.mine.length ? '' : ' zero')} onClick={() => go('todos')}><span className="tile-ico c-todo"><TodoIcon /></span><b>{todos.mine.length || ''}</b><span>To-dos</span><small>{todos.mine.length ? `on you · ${todos.open} open` : todos.open ? `${todos.open} open` : 'Nothing new'}</small></button>
          <button className={'tile' + (men.length ? '' : ' zero')} onClick={() => go('mentions')}><span className="tile-ico c-ev"><AtIcon /></span><b>{men.length || ''}</b><span>Mentions</span><small>{men.length ? menWhere.join(', ') : 'Nothing new'}</small></button>
          <button className={'tile' + (dmCount ? '' : ' zero')} onClick={() => go('dm')}><span className="tile-ico c-msg"><MessageIcon /></span><b>{dmCount || ''}</b><span>Messages</span><small>{dmCount ? dmNames.join(', ') + (dms.length > 2 ? ` +${dms.length - 2}` : '') : 'Nothing new'}</small></button>
        </div>
        {asks > 0 && (
          <div className="home-card">
            <button className="home-row" onClick={() => go('requests')}>
              <span className="row-ico"><PeopleIcon /></span>
              <span className="t"><b>{asks} asking to join</b><small>{askNames.slice(0, 3).join(' · ') || 'Requests waiting for you'}</small></span>
              <span className="badge lime">{asks}</span><ChevronRightIcon />
            </button>
          </div>
        )}
        {fresh.length > 0 && (
          <div className="home-card">
            <button className="home-row" onClick={() => go('charter')}>
              <span className="row-ico"><DocIcon /></span>
              <span className="t"><b>{fresh.length === 1 ? '1 new agreement to read' : `${fresh.length} new agreements to read`}</b><small>Charter: {fresh[0].title}</small>{fresh.length === 1 && fresh[0].about && <AgreementAbout text={fresh[0].about} more={false} />}</span>
              <ChevronRightIcon />
            </button>
          </div>
        )}
        {act.length > 0 && <>
          <div className="place-section"><h3>Recent activity</h3><button className="link" onClick={() => go(townPath())}>Town</button></div>
          <div className="home-card">{act.slice(0, 8).map((g) => <ActivityRow key={g.id} g={g} />)}</div>
        </>}
        {soon.length > 0 && <>
          <div className="place-section"><h3>Coming up</h3><button className="link" onClick={() => go('calendar')}>Calendar</button></div>
          <div className="home-card">{soon.slice(0, 5).map((e) => <EventLine key={e.coord} e={e} />)}</div>
        </>}
        {next && <>
          <div className="place-section"><h3>Next on your calendar</h3><button className="link" onClick={() => go('calendar')}>Calendar</button></div>
          <div className="home-card"><EventLine e={next} /></div>
        </>}
      </div>
    </div>
  )
}

// ---- a guest's Home ---------------------------------------------------------------------

const untilWords = (until?: number) => until ? new Date(until * 1000).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'long' }) : ''

/** Channels I'm in as a guest. */
export const myGuestChannels = () => allGroups().filter((g) => !g.archived && (guestJoins(g.id).some((j) => j.pubkey === me() && !j.member) || guestInfo()?.channel === g.id) && !g.isEvent && g.id !== CHARTER_ID)
/** Open to everyone, read-only for guests: the charter and #issues / #requests, each only if it exists. */
const OPEN_IDS = ['issues', 'requests']

function GuestHome() {
  useVersion()
  const community = useCommunityName(NAME)
  useEffect(() => { void loadApplyStatus(); void loadRemoteCharter().catch(() => {}) }, [])
  const st = applyStatus()
  const name = realName(me()) || 'guest'
  const mine = myGuestChannels()
  const rules = remoteAgreements() ?? (charter().length ? charter() : [])
  const open = OPEN_IDS.map((id) => group(id)).filter((g): g is Group => !!g && !mine.some((m) => m.id === g.id))
  return (
    <div className="screen place home guest-home">
      <div className="scroll">
        <PlaceHead title={homeTitle()} sub={`Welcome, ${name} · ${st?.until ? `guest until ${untilWords(st.until)}` : 'guest'}`} left={<MenuButton />} />
        <ApplyCard st={st} community={community} />
        {mine.length > 0 && <>
          <div className="place-section"><h3>You were invited to</h3></div>
          <div className="home-card">{mine.map((g) => <ActivityRow key={g.id} g={g} />)}</div>
        </>}
        {threads().length > 0 && (
          <div className="home-card"><button className="home-row" onClick={() => go('dm')}><span className="row-ico"><MessageIcon /></span><span className="t"><b>Messages</b><small>{unreadTotal() ? `${unreadTotal()} unread` : 'Direct messages and e-mail'}</small></span><ChevronRightIcon /></button></div>
        )}
        {(rules.length > 0 || open.length > 0) && <>
          <div className="place-section"><h3>Open to everyone</h3></div>
          <div className="home-card">
            {rules.length > 0 && (
              <button className="home-row" onClick={() => go('charter')}>
                <span className="row-ico"><DocIcon /></span>
                <span className="t"><b>Charter</b><small>How we do things here · {rules.length === 1 ? '1 rule' : `${rules.length} rules`}</small></span>
                <ChevronRightIcon />
              </button>
            )}
            {open.map((g) => <ActivityRow key={g.id} g={g} />)}
          </div>
        </>}
      </div>
    </div>
  )
}

/** The guest's one big action, then (once sent) the request's state in plain words. */
function ApplyCard({ st, community }: { st: ApplyStatus | null; community: string }) {
  const app = st?.application
  if (app && app.state === 'declined') return (
    <div className="home-card apply-card"><div className="pad-card"><b>Your request to become a member</b><p className="hint">Not this time. You stay a guest{st?.until ? ` until ${untilWords(st.until)}` : ''}.</p></div></div>
  )
  if (app && (app.state === 'new' || app.state === 'pending')) {
    const need = app.needed || 0
    return (
      <div className="home-card apply-card">
        <div className="pad-card">
          <div className="hint">Your request to become a member</div>
          {st?.accept === 'vouches' && need > 0
            ? <><b className="apply-count">{Math.min(app.vouches, need)} of {need} vouches</b>
                <div className="progress" role="progressbar" aria-valuemin={0} aria-valuemax={need} aria-valuenow={Math.min(app.vouches, need)}><span style={{ width: `${Math.min(100, (100 * app.vouches) / need)}%` }} /></div>
                {app.vouchedBy.map((v) => <div key={v.pubkey} className="vouched"><Avatar pubkey={v.pubkey} size={24} /> {v.name || displayName(v.pubkey)} vouched for you</div>)}
                <p className="hint">Any member can vouch; a steward can also say yes. You stay a guest meanwhile, and your guest access doesn't end while the request is open.</p></>
            : <><b className="apply-count">Waiting for a steward</b><p className="hint">A steward answers your request. You stay a guest meanwhile, and your guest access doesn't end while the request is open.</p></>}
        </div>
      </div>
    )
  }
  return (
    <div className="home-card apply-card">
      <div className="pad-card">
        <b>Become a member of {community}</b>
        <p className="hint">Members see the whole town: the Townsquare, its events and groups.{st?.accept === 'vouches' ? ' Vouches from members or a steward’s yes make you one.' : ' A steward’s yes makes you one.'}</p>
        <button className="btn" onClick={() => go('apply')}>Apply to become a member</button>
      </div>
    </div>
  )
}

/** #/apply: the guest's request (board Join-Apply 1): the belfry's question, the saved e-mail,
 *  the charter ticked one by one (when there is one); Send waits for all of them. */
export function ApplyScreen() {
  useVersion()
  const community = useCommunityName(NAME)
  const [answer, setAnswer] = useState(() => { try { return localStorage.getItem('belfry-apply-draft') ?? '' } catch { return '' } })
  const [ticked, setTicked] = useState<Set<string>>(new Set())
  const [showRules, setShowRules] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => { void loadRemoteCharter().catch(() => {}); void loadApplyStatus() }, [])
  useEffect(() => { try { localStorage.setItem('belfry-apply-draft', answer) } catch { /* private mode */ } }, [answer])
  const rules = remoteAgreements() ?? []
  const saved = !!guestInfo()?.saved || allGroups().some((g) => guestJoins(g.id).some((j) => j.pubkey === me() && !j.unsaved))
  const st = applyStatus()
  const sent = !!st?.application && st.application.state !== 'declined'
  const allTicked = rules.every((r) => ticked.has(r.id))
  return (
    <div className="screen">
      <div className="topbar">
        <button className="icon-btn" aria-label="Back" onClick={() => back('home')}>‹</button>
        <h1>Become a member</h1>
      </div>
      <div className="scroll pad">
        {sent ? <><p>Your request is with {community}’s members and stewards.</p><button className="btn" onClick={() => go('home')}>Back to Home</button></> : (
          <Form onSubmit={async (e) => {
            e.preventDefault()
            setError('')
            try { await sendApplication(answer, [...ticked]); try { localStorage.removeItem('belfry-apply-draft') } catch { /* */ } go('home') } catch (x) { setError(x instanceof ApplyFailed ? x.message : APPLY_ERRORS.failed) }
          }}>
            <p className="hint apply-intro"><Arms size={14} /> {community} asks one question.{st?.accept === 'vouches' ? ' Members vouching, or a steward’s yes, makes you a member.' : ' A steward’s yes makes you a member.'}</p>
            <label className="field"><span>What brings you to {community}?</span>
              <textarea className="input" rows={5} maxLength={2000} value={answer} onChange={(e) => setAnswer(e.target.value)} /></label>
            <div className="card row" style={{ justifyContent: 'space-between' }}>
              <span><span className="hint" style={{ fontSize: 13 }}>E-mail</span><br />{saved ? 'Saved on your account' : 'Not saved yet'}</span>
              {saved ? <span className="saved-mark">✓ Saved</span> : <button type="button" className="btn small" onClick={() => askToJoin()}>Save it</button>}
            </div>
            {rules.length > 0 && (
              <button type="button" className="card row charter-pick" style={{ width: '100%', textAlign: 'left', justifyContent: 'space-between' }} onClick={() => setShowRules(true)}>
                <span><DocIcon /> <b>Our charter</b><br /><small className="hint">{ticked.size} of {rules.length} agreements ticked</small></span>
                {allTicked ? <span className="saved-mark">✓</span> : <ChevronRightIcon />}
              </button>
            )}
            <p className="hint">Your name and answer are shown to members; your e-mail only to stewards.</p>
            {error && <div className="error" role="alert">{error}</div>}
            <button className="btn" disabled={!answer.trim() || !saved || !allTicked}>Send request</button>
          </Form>
        )}
      </div>
      {showRules && (
        <Sheet title="Our charter" onClose={() => setShowRules(false)}>
          <p className="hint">Tick each one you agree to.</p>
          <div className="charter-list">
            {rules.map((r) => (
              <button key={r.id} type="button" className={'rule' + (ticked.has(r.id) ? ' on' : '')} role="checkbox" aria-checked={ticked.has(r.id)}
                onClick={() => setTicked((s) => { const n = new Set(s); if (n.has(r.id)) n.delete(r.id); else n.add(r.id); return n })}>
                <CheckCircleIcon on={ticked.has(r.id)} />
                <span className="t"><b>{r.title}</b>{r.about && <AgreementAbout text={r.about} />}</span>
              </button>
            ))}
          </div>
          <button className="btn" disabled={!allTicked} onClick={() => setShowRules(false)}>{allTicked ? 'Done' : `${ticked.size} of ${rules.length} agreed`}</button>
        </Sheet>
      )}
    </div>
  )
}

// ---- Calendar ----------------------------------------------------------------------------

type CalTab = 'mine' | 'invited' | 'discover' | 'public' | 'going'
const weekStart = (d: Date) => { const x = startOfDay(d); const wd = (x.getDay() + 6) % 7; x.setDate(x.getDate() - wd); return x }

function hue(id: string) { let h = 0; for (const c of id) h = (h * 31 + c.charCodeAt(0)) % 360; return h }

function CalRow({ e }: { e: CalEvent }) {
  const s = stateWords(e)
  const ch = e.channels.map((c) => group(c)?.name).filter(Boolean)[0]
  const where = e.meeting && e.links.length && !e.location ? 'Online meeting' : e.location
  return (
    <button className={'cal-row' + (isOpen(eventPath(e)) ? ' sel' : '')} aria-current={isOpen(eventPath(e)) ? 'page' : undefined} onClick={() => go(eventPath(e))}>
      <span className="cal-time">{e.allDay && allDaySpan(e) ? <><b>{allDaySpan(e)![0]}</b><small>→ {allDaySpan(e)![1]}</small></> : <><b>{e.allDay ? 'All day' : hm(e.start)}</b>{!e.allDay && e.end && <small>{hm(e.end)}</small>}</>}</span>
      <span className="cal-bar" style={{ background: `hsl(${hue(e.channels[0] ?? e.groupId)} 55% 45%)` }} />
      <span className="t"><b>{e.status === 'cancelled' && <span className="badge cancel">Cancelled</span>} {e.title}</b><small>{[where, ch, s ?? (e.visibility === 'public' ? 'open to all' : '')].filter(Boolean).join(' · ')}</small></span>
      <ChevronRightIcon />
    </button>
  )
}

/** #/calendar: My calendar (hosting, going, maybe, applied) · Invited · Discover; a guest's:
 *  Public events · Going. A week strip on top; tap a day to see only that day. */
export function CalendarPlace() {
  useVersion()
  const guest = amGuest()
  // the filter stays for the session: ‹ from an event opened in Invited comes back to Invited (events/cohost-list-open)
  const [tab, setTabState] = useState<CalTab>(() => { try { const t = sessionStorage.getItem('belfry-cal-tab') as CalTab | null; return t && (guest ? ['public', 'going'] : ['mine', 'invited', 'discover']).includes(t) ? t : guest ? 'public' : 'mine' } catch { return guest ? 'public' : 'mine' } })
  const setTab = (t: CalTab) => { setTabState(t); try { sessionStorage.setItem('belfry-cal-tab', t) } catch { /* private mode */ } }
  const [week, setWeek] = useState(() => weekStart(new Date()))
  const [day, setDay] = useState<Date | null>(null)
  const [creating, setCreating] = useState(false)
  const pub = guest ? publicEvents() : []
  const all = useMemo(() => {
    const local = upcomingEvents()
    const byCoord = new Map(local.map((e) => [e.coord, e]))
    for (const e of pub) if (!byCoord.has(e.coord) && e.status !== 'cancelled' && !isPastEvent(e)) byCoord.set(e.coord, e)
    const out = [...byCoord.values()].sort((a, b) => +a.start - +b.start)
    askVersions(out.filter((e) => !e.remote).map((e) => e.d)) // (rule B: every version of what is listed)
    return out
  }, [calendar(), pub]) // eslint-disable-line react-hooks/exhaustive-deps
  const invited = all.filter(isInvited)
  // Invited (events/cohost-list): "To co-host" then the event invitations; opening it clears the number
  const wide = useWide()
  // from 1100 px the column framework (Stage.tsx): the event opens as the next column, by its own route; 900–1100 px keeps the two halves
  const split = wide && !useWide(XL)
  const [sel, setSel] = useState('')
  const hereLink = (() => { const m = /^#\/events\/([^/]+)/.exec(location.hash); try { return m ? decodeURIComponent(m[1]) : '' } catch { return '' } })()
  const newN = invitedNew()
  useEffect(() => { if (tab === 'invited') markInvitedSeen(invitedEvents()) }, [tab, newN])
  const mineChannels = new Set(myGuestChannels().map((g) => g.id))
  const list = all.filter((e) => tab === 'mine' ? isMine(e) : tab === 'invited' ? isInvited(e) : tab === 'discover' ? !isMine(e) && !isInvited(e)
    : tab === 'going' ? isMine(e) : e.visibility === 'public' || e.channels.some((c) => mineChannels.has(c)) || mineChannels.has(e.groupId))
  const shown = day ? list.filter((e) => sameDay(e.start, day)) : list
  const days = Array.from({ length: 7 }, (_, i) => new Date(+week + i * DAY + 3600e3))
  const dot = (d: Date) => list.some((e) => sameDay(e.start, d)) ? (all.some((e) => sameDay(e.start, d) && isInvited(e)) ? 'ring' : 'dot') : ''
  // sections: Today, This week, Next week, Later (or the picked day)
  const today = startOfDay()
  const wkEnd = +weekStart(new Date()) + 7 * DAY
  const sections: [string, CalEvent[]][] = day ? [[day.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' }), shown]] : [
    ['Today', shown.filter((e) => sameDay(e.start, new Date()) || (+e.start < +today && +(e.end ?? e.start) >= +today))],
    ['This week', shown.filter((e) => +e.start >= +today + DAY && +e.start < wkEnd)],
    ['Next week', shown.filter((e) => +e.start >= wkEnd && +e.start < wkEnd + 7 * DAY)],
    ['Later', shown.filter((e) => +e.start >= wkEnd + 7 * DAY)],
  ]
  const empty = { mine: 'Nothing on your calendar yet.', invited: 'No invitations waiting.', discover: 'No other events coming up.', public: 'No public events coming up.', going: 'You’re not going to anything yet.' }[tab]
  const inviting = tab === 'invited' && !guest
  const openInvite = (link: string) => (split ? setSel(link) : go('events/' + encodeURIComponent(link)))
  const body = (
      <div className="scroll">
        <PlaceHead title="Calendar" right={!guest ? <button className="icon-btn round" aria-label="New event" onClick={() => setCreating(true)}><PlusIcon /></button> : undefined} />
        <div className="seg" role="tablist">
          {(guest ? [['public', 'Public events'], ['going', 'Going']] as [CalTab, string][] : [['mine', 'My calendar'], ['invited', 'Invited'], ['discover', 'Discover']] as [CalTab, string][]).map(([k, l]) => (
            <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => { setTab(k); setDay(null) }}>{l}{k === 'invited' && newN > 0 && tab !== 'invited' && <span className="seg-n">{newN}</span>}</button>
          ))}
        </div>
        {inviting ? <InvitedList events={invitedEvents()} open={openInvite} selected={split ? sel : wide ? hereLink : undefined} /> : <>
        <div className="week">
          <div className="week-head">
            <b>{days[3].toLocaleDateString([], { month: 'long', year: 'numeric' })}</b>
            <span>
              <button className="icon-btn" aria-label="Previous week" onClick={() => { setWeek(new Date(+week - 7 * DAY)); setDay(null) }}>‹</button>
              <button className="icon-btn" aria-label="Next week" onClick={() => { setWeek(new Date(+week + 7 * DAY)); setDay(null) }}>›</button>
            </span>
          </div>
          <div className="week-days">
            {days.map((d) => (
              <button key={+d} className={'wd' + (sameDay(d, new Date()) ? ' today' : '') + (day && sameDay(d, day) ? ' on' : '')} aria-pressed={!!day && sameDay(d, day)} onClick={() => setDay(day && sameDay(d, day) ? null : d)}>
                <small>{d.toLocaleDateString([], { weekday: 'short' })}</small><b>{d.getDate()}</b><i className={dot(d)} aria-hidden="true" />
              </button>
            ))}
          </div>
        </div>
        {shown.length === 0 && <div className="empty">{day ? 'Nothing that day.' : empty}</div>}
        {sections.filter(([, l]) => l.length).map(([title, l]) => (
          <div key={title}>
            <div className="place-section"><h3>{title}</h3>{title === 'Today' && <span className="hint">{new Date().toLocaleDateString([], { weekday: 'long', day: 'numeric' })}</span>}</div>
            <div className="home-card">{l.map((e) => <CalRow key={e.coord} e={e} />)}</div>
          </div>
        ))}
        </>}
        <div className="place-more"><button className="link" onClick={() => go('events')}>All events, past ones too</button></div>
      </div>
  )
  const sheet = creating && <NewEventSheet onClose={() => setCreating(false)} />
  // a laptop, Invited: the list in the middle, the selected row's event on the right (events/cohost-list-laptop)
  if (split && inviting) return (
    <div className="screen place calendar dir-split">
      <div className="dir-main">{body}</div>
      <div className="dir-side" aria-live="polite">{sel ? <Suspense fallback={<div className="screen" />}><EventScreenLazy key={sel} link={sel} /></Suspense> : <div className="empty">Pick an invitation.</div>}</div>
      {sheet}
    </div>
  )
  return <div className="screen place calendar">{body}{sheet}</div>
}

// ---- Groups ------------------------------------------------------------------------------

type GroupTab = 'mine' | 'all'

function GroupRow({ g }: { g: Group }) {
  const mine = g.members.has(me()) || g.admins.has(me())
  const n = mine ? channelUnread(g.id) : 0
  const last = lastLine(g.id)
  const parent = g.parent ? group(g.parent)?.name ?? g.parent : undefined
  const applied = g.applications.some((a) => a.pubkey === me())
  const sub = [parent, `${g.members.size} ${g.members.size === 1 ? 'member' : 'members'}`, g.inviteOnly ? 'private' : !mine && g.closed ? (applied ? 'request sent' : 'by application') : ''].filter(Boolean).join(' · ')
  return (
    <div className="group-row">
      <button className={'home-row' + (isOpen('c/' + encodeURIComponent(g.id)) ? ' sel' : '')} aria-current={isOpen('c/' + encodeURIComponent(g.id)) ? 'page' : undefined} onClick={() => go(appGroupPath(g.id) ?? 'c/' + encodeURIComponent(g.id) + (mine ? '' : '/group'))}>
        <span className={'row-ico round' + (appGroup(g.id)?.kind === 'thread' ? ' face' : '')}><GroupMark g={g} size={appGroup(g.id)?.kind === 'thread' ? 36 : 20} /></span>
        <span className="t"><b><GroupName g={g} /></b>{last && <small>{last.text}</small>}<small className="faint">{sub}</small></span>
        <span className="row-end">{last && <small>{shortWhen(last.at)}</small>}{n > 0 && <span className="badge unread-n">{n > 99 ? '99+' : n}</span>}</span>
      </button>
      {!mine && !g.closed && <Btn className="btn small join-btn" onClick={() => joinGroup(g.id)}>Join</Btn>}
    </div>
  )
}

/** #/groups: filter chips (EV-94, Xavier 18 Dec: "turn All and My groups as chips like tags so they can be
 *  used like filters, no need for 'active'"): All · My groups (one of the two; My groups first shown), then
 *  the tags in use among the groups listed (an application's group: #applications and #<its event>). Tags
 *  add up: a group must carry every tag picked. One row that scrolls sideways. Newest activity first. */
export function GroupsScreen() {
  useVersion()
  const [tab, setTab] = useState<GroupTab>('mine')
  const [picked, setPicked] = useState<string[]>([])
  const [creating, setCreating] = useState(false)
  const pods = groups().filter((g) => g.isPod && !hiddenFromMe(g))
  const mine = pods.filter((g) => g.members.has(me()) || g.admins.has(me()))
  const recent = (g: Group) => lastLine(g.id)?.at ?? g.lastActivity
  const scope = tab === 'mine' ? mine : pods
  // the tags in use among the groups listed: #applications first, then by how many groups carry each
  const count = new Map<string, number>()
  for (const g of scope) for (const t of groupTags(g.id)) count.set(t, (count.get(t) ?? 0) + 1)
  const tags = [...count.keys()].sort((a, b) => (a === 'applications' ? -1 : b === 'applications' ? 1 : (count.get(b) ?? 0) - (count.get(a) ?? 0) || a.localeCompare(b)))
  const on = picked.filter((t) => count.has(t))
  const list = scope.filter((g) => { const ts = groupTags(g.id); return on.every((t) => ts.includes(t)) }).sort((a, b) => recent(b) - recent(a))
  const toggle = (t: string) => setPicked((p) => (p.includes(t) ? p.filter((x) => x !== t) : [...p, t]))
  const arch = archivedGroups().filter((g) => g.isPod).length
  const empty = on.length ? 'No group carries all of these tags.' : { mine: 'You’re not in any group yet. All shows every group here.', all: 'No groups yet. Make the first one with ＋.' }[tab]
  return (
    <div className="screen place groups">
      <div className="scroll">
        <PlaceHead title="Groups" right={<button className="icon-btn round" aria-label="New group" onClick={() => setCreating(true)}><PlusIcon /></button>} />
        <div className="chips group-filters" role="group" aria-label="Filter the groups">
          {([['all', 'All'], ['mine', 'My groups']] as [GroupTab, string][]).map(([k, l]) => (
            <button key={k} type="button" className={'chip' + (tab === k ? ' on' : '')} aria-pressed={tab === k} onClick={() => setTab(k)}>{l}</button>
          ))}
          {tags.map((t) => <button key={t} type="button" className={'chip tag' + (on.includes(t) ? ' on' : '')} aria-pressed={on.includes(t)} onClick={() => toggle(t)}>#{t}</button>)}
        </div>
        {list.length === 0 ? <div className="empty">{empty}</div> : <div className="home-card">{list.map((g) => <GroupRow key={g.id} g={g} />)}</div>}
        {arch > 0 && (
          <div className="home-card">
            <button className="home-row" onClick={() => go('archived')}><span className="row-ico"><ArchiveIcon /></span><span className="t"><b>Archived</b></span><span className="row-end"><small>{arch}</small></span><ChevronRightIcon /></button>
          </div>
        )}
      </div>
      {creating && <NewPod onClose={() => setCreating(false)} />}
    </div>
  )
}

// ---- #/todos: the to-dos on me, then the open ones nobody is on yet (board todos/my-todos) ------

export function TodosScreen() {
  useVersion()
  const now = useNow()
  const { mine, unclaimed, doneToday: today } = myTodos(now * 1000)
  const doneRow = (x: MyTodo) => {
    const d = doneBy(x.t)
    const line = [todoPlace(x), d ? `${d.who === me() ? 'you' : displayName(d.who)}, ${fmtTime(d.at)}` : ''].filter(Boolean).join(' · ')
    return (
      <div key={x.t.id} className="home-row todo-row done">
        <Btn className="check done" aria-label={`Mark “${x.t.title}” as not done`} onClick={() => todoUndone(x)}>✓</Btn>
        <button className="todo-open" onClick={() => go(todoPath(x))}>
          <span className="t"><b>{x.t.title}</b><small>{line}</small></span><ChevronRightIcon />
        </button>
      </div>
    )
  }
  const row = (x: MyTodo) => {
    const { t } = x
    const busy = isWorking(t, now)
    const where = todoPlace(x)
    const line = [where, busy ? `working on it · ${Math.max(1, Math.round((now - (workingSince(t) ?? now)) / 60))} min` : '', t.comments.length ? `${t.comments.length} ${t.comments.length === 1 ? 'comment' : 'comments'}` : ''].filter(Boolean).join(' · ')
    return (
      <div key={t.id} className="home-row todo-row">
        <Btn className={'check' + (t.assignee ? ' claimed' : '') + (busy ? ' working' : '')} aria-label={`Mark “${t.title}” as done`} onClick={() => todoDone(x)}>
          {busy ? <WorkRing since={workingSince(t) ?? now} now={now} /> : ''}
        </Btn>
        <button className="todo-open" onClick={() => go(todoPath(x))}>
          <span className="t"><b>{t.title}</b><small>{line}</small></span><ChevronRightIcon />
        </button>
      </div>
    )
  }
  return (
    <div className="screen">
      <div className="topbar"><button className="icon-btn" aria-label="Back" onClick={() => back('home')}>‹</button><h1>To-dos</h1></div>
      <div className="scroll todos-screen">
        {mine.length === 0 && unclaimed.length === 0 && today.length === 0 && <div className="empty">Nothing to do. To-dos from your channels and groups show up here.</div>}
        {mine.length > 0 && <>
          <div className="place-section"><h3>On you</h3></div>
          <div className="home-card">{mine.map(row)}</div>
        </>}
        {unclaimed.length > 0 && <>
          <div className="place-section"><h3>Open · nobody on it yet</h3></div>
          <div className="home-card">{unclaimed.map(row)}</div>
        </>}
        {(mine.length > 0 || unclaimed.length > 0) && <p className="hint todos-foot">Open to-dos in the channels and groups you are in. Tap the ring to tick one off; tap the row to open it.</p>}
        {today.length > 0 && <>
          <div className="place-section todo-done-today"><h3>Done today</h3></div>
          <div className="home-card">{today.map(doneRow)}</div>
        </>}
      </div>
    </div>
  )
}

/** Members (and their requests) in the drawer and its screen. */
export const membersName = () => MEMBERS

// demo hooks (window.demoApplyStatus)
export { demoApplyStatus }

// ---- Today on the wallpaper (branding/wide-today, -today-0…3, -today-dark, -today-add, -today-todo) ----
// From 1100 px, when there is room right of the columns: Today's cards float over the drawing, frosted,
// 330 wide, right-aligned. Each opens its place as a new column (from the left: Stage.tsx tapIn).

const RECENT_KEY = 'belfry-recent'
type Recent = { k: 'c' | 'g' | 'dm'; id: string; at: number }
const recents = (): Recent[] => { try { const r = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]'); return Array.isArray(r) ? r.filter((x) => x && typeof x.id === 'string' && (x.k === 'c' || x.k === 'g' || x.k === 'dm')) : [] } catch { return [] } }
/** What I opened last (Recent): channels, groups, conversations; this device only. */
export function noteRecent(route: string[]) {
  const [s, a] = route
  if (!a) return
  let r: Recent | undefined
  if (s === 'dm' && a !== 'requests' && a !== 'unlock') r = { k: 'dm', id: a, at: Date.now() }
  else if (s === 'c') { const id = decodeURIComponent(a); const g = group(id); if (g && !g.isEvent && !NOT_CHANNELS.has(id)) r = { k: g.isPod || g.closed ? 'g' : 'c', id, at: Date.now() } }
  if (!r) return
  const list = [r, ...recents().filter((x) => !(x.k === r!.k && x.id === r!.id))].slice(0, 12)
  try { localStorage.setItem(RECENT_KEY, JSON.stringify(list)) } catch { /* private mode */ }
}

const greeting = (d = new Date()) => (d.getHours() < 12 ? 'Good morning' : d.getHours() < 18 ? 'Good afternoon' : 'Good evening')
const dayHead = (d = new Date()) => 'Today · ' + d.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })

/** Where a to-do from Today goes (the lead, 15 Dec: no personal to-do on the wire yet): the last
 *  channel or group I added one in, else the town's channel; "in #x" under the field changes it. */
const TODO_WHERE = 'belfry-todo-where'
const todoPlaces = () => inOrder(groups().filter((g) => !g.isEvent && !g.archived && !NOT_CHANNELS.has(g.id) && (g.members.has(me()) || g.admins.has(me()) || isTownChannel(g.id))))
/** "Just me" in the picker (CH-102): a personal to-do, the default; the remembered channel comes next. */
const JUST_ME = ':me'
/** Add a to-do, mine: sent at once; claimed once it is published (a queued one has no id yet). */
async function addMyTodo(groupId: string, title: string) {
  try { localStorage.setItem(TODO_WHERE, groupId) } catch { /* private mode */ }
  const since = Math.floor(Date.now() / 1000) - 5
  await addTask(groupId, title)
  for (let i = 0; i < 240; i++) {
    const ev = all(me()).find((e) => e.kind === 2100 && !e.pending && e.pubkey === me() && e.content === title && e.created_at >= since && e.tags.some((t) => t[0] === 'h' && t[1] === groupId))
    if (ev) { await taskAction(groupId, ev.id, 'claim'); return }
    await new Promise((r) => setTimeout(r, 500))
  }
}

/** Xavier 21 Dec: a to-do from Today goes, by default, to the channel or group open beside it, else
 *  the town's channel (Townsquare); a visible picker changes it: the places I was last active in,
 *  "Just me" (Notes to myself), then every other place I can add to. */
function myLastIn(): Map<string, number> {
  const out = new Map<string, number>()
  for (const e of all(me())) {
    if (e.pubkey !== me()) continue
    const h = e.tags.find((t) => t[0] === 'h')?.[1]
    if (h && (out.get(h) ?? 0) < e.created_at) out.set(h, e.created_at)
  }
  return out
}
function TodoAdd({ onDone, here }: { onDone: () => void; /** the channel or group open beside Today */ here?: string }) {
  const [title, setTitle] = useState('')
  const all_ = todoPlaces()
  const start = (here && all_.some((g) => g.id === here) ? here : undefined) ?? all_.find((g) => g.id === 'general')?.id ?? all_.find((g) => isTownChannel(g.id))?.id ?? JUST_ME
  const [where, setWhere] = useState(start)
  useEffect(() => { setWhere(start) }, [start]) // another place opened beside Today: it becomes the default
  const last = myLastIn()
  const recent = all_.filter((g) => last.has(g.id) || g.id === start).sort((a, b) => (a.id === start ? -1 : b.id === start ? 1 : (last.get(b.id) ?? 0) - (last.get(a.id) ?? 0))).slice(0, 6)
  const rest = all_.filter((g) => !recent.includes(g))
  const label = (g: (typeof all_)[number]) => (isTownChannel(g.id) || !(g.isPod || g.closed) ? '#' : '') + (g.name || g.id)
  return (
    <form className="wd-add" onSubmit={(e) => { e.preventDefault(); const t = title.trim(); if (!t || todoOver(t) || !where) return; if (where === JUST_ME) void sendPersonalTodo(2100, [], t); else void addMyTodo(where, t); setTitle('') }}>
      <span className="tdin"><i aria-hidden="true" /><input autoFocus value={title} onChange={(e) => setTitle(e.target.value)} placeholder="A new to-do" aria-label="A new to-do"
        onKeyDown={(e) => { if (e.key === 'Escape') onDone() }} onBlur={(e) => { if (!title.trim() && !e.currentTarget.form?.contains(e.relatedTarget as Node)) onDone() }} /></span>
      <p className="tdh">
        <select className="wd-pick" value={where} onChange={(e) => setWhere(e.target.value)} aria-label="Where the to-do goes">
          {recent.length > 0 && <optgroup label="Recent">{recent.map((g) => <option key={g.id} value={g.id}>{label(g)}</option>)}</optgroup>}
          <option value={JUST_ME}>Just me</option>
          {rest.length > 0 && <optgroup label="All channels and groups">{rest.map((g) => <option key={g.id} value={g.id}>{label(g)}</option>)}</optgroup>}
        </select>
        <span className="wd-say">{where === JUST_ME ? 'Only you see it.' : 'Yours; open it to assign it.'}</span>
      </p>
    </form>
  )
}

/** Folded widgets, remembered on this device (WEB-35, branding/today-fold). */
const FOLD_KEY = 'belfry-wg-folded'
const foldedSet = (): Set<string> => { try { return new Set(JSON.parse(localStorage.getItem(FOLD_KEY) ?? '[]') as string[]) } catch { return new Set() } }
function useFold(k: string): [boolean, () => void] {
  const [on, set] = useState(() => foldedSet().has(k))
  return [on, () => { const f = foldedSet(); if (on) f.delete(k); else f.add(k); try { localStorage.setItem(FOLD_KEY, JSON.stringify([...f])) } catch { /* private mode */ } set(!on) }]
}

/** A card of Today. Its header (or chevron) folds it to one line: SUM (the next event, a count). */
function Wg({ k, icon, title, add, sum, children }: { k: string; icon: ReactNode; title: string; add?: ReactNode; sum?: string; children: ReactNode }) {
  const [folded, toggle] = useFold(k)
  return (
    <section className={'wg' + (folded ? ' fold' : '')} data-wg={k}>
      <h3 className="wh2">
        <button type="button" className="wfold" aria-expanded={!folded} onClick={toggle} title={folded ? 'Unfold' : 'Fold'}>{icon}<span>{title}</span>{folded && sum && <span className="sum">{sum}</span>}</button>
        {!folded && add}
        <button type="button" className="chev" aria-label={folded ? `Unfold ${title}` : `Fold ${title}`} aria-expanded={!folded} onClick={toggle}><ChevronRightIcon /></button>
      </h3>
      {!folded && children}
    </section>
  )
}

/** Today's cards (no buttons on rows: a row opens its place). Members only. */
export function TodayWidgets() {
  useVersion()
  useNow(60_000)
  useEffect(() => { startRequests(); void loadCohostInvites() }, [])
  const route = useRoute()
  const [adding, setAdding] = useState(false)
  const name = (realName(me()) || displayName(me())).split(' ')[0]
  const asks = [...belfryRequests().map((p) => ({ k: 'b' + p.name, who: p.name, words: 'asks to join', go: 'requests', pk: undefined as string | undefined })),
    ...groupRequests().flatMap(({ g, list }) => list.map((a) => ({ k: g.id + a.pubkey, who: displayName(a.pubkey), words: `asks to join ${g.name || g.id}`, go: 'c/' + encodeURIComponent(g.id), pk: a.pubkey as string | undefined })))]
  const co = cohostInvites()
  const waiting = asks.length + co.length
  const todos = myTodos().mine
  const next = upcomingEvents().filter((e) => isMine(e)).sort((a, b) => +a.start - +b.start).slice(0, 2)
  const unreadCh = recentActivity().slice(0, 4)
  const unreadDm = threads().filter((t) => t.unread).slice(0, 4)
  const recent = recents().filter((r) => r.k === 'dm' || !!group(r.id)).slice(0, 4)
  const here = route.join('/')
  return (
    <div className="wgs">
      <Wg k="today" icon={<SunIcon />} title={dayHead()} sum={waiting ? String(waiting) : undefined}><div className="big">{greeting()}{name ? `, ${name}` : ''}</div>{waiting > 0 && <div className="sm2">{waiting === 1 ? '1 thing needs you' : `${waiting} things need you`}</div>}</Wg>
      {next.length > 0 && <Wg k="next" icon={<CalendarIcon />} title="Next" sum={next[0].start.toLocaleDateString([], { weekday: 'short' }) + ' · ' + next[0].title}>{next.map((e) => (
        <button key={e.coord} className={'ev2' + (here === eventPath(e) ? ' sel' : '')} onClick={() => go(eventPath(e))}>
          <span className="dc"><small>{e.start.toLocaleDateString([], { weekday: 'short' }).toUpperCase()}</small>{e.start.getDate()}</span>
          <span className="t"><b>{e.title}</b><small>{[e.allDay ? allDayWord(e) : hm(e.start), e.location, stateWords(e)].filter(Boolean).join(' · ')}</small></span>
        </button>))}</Wg>}
      <Wg k="todos" icon={<TodoIcon />} title={todos.length ? `To-dos for you · ${todos.length}` : 'To-dos for you'}
        add={<button type="button" className={'add' + (adding ? ' on' : '')} aria-label="Add a to-do" aria-pressed={adding} onClick={() => setAdding((x) => !x)}><PlusIcon /></button>}>
        {adding && <TodoAdd onDone={() => setAdding(false)} here={route[0] === 'c' && route[1] ? decodeURIComponent(route[1]) : undefined} />}
        {todos.slice(0, 5).map((t) => { const to = todoPath(t); return (
          <button key={t.id} className={'td' + (here === to && t.g ? ' sel' : '')} onClick={() => go(to)}><i aria-hidden="true" /><span>{t.title}</span><small className="tdw">{todoPlace(t)}</small></button>) })}
        {!todos.length && !adding && <div className="sm2">Nothing on you</div>}
      </Wg>
      {waiting > 0 && <Wg k="wait" icon={<PeopleIcon />} title="Waiting for you" sum={String(waiting)}>
        {asks.slice(0, 3).map((a) => <button key={a.k} className="row3" onClick={() => go(a.go)}>{a.pk ? <Avatar pubkey={a.pk} size={26} /> : <span className="av">{a.who.slice(0, 1).toUpperCase()}</span>}<span><b>{a.who}</b> {a.words}</span></button>)}
        {co.slice(0, 3).map((x) => <button key={x.id} className="row3" onClick={() => go('events/' + encodeURIComponent(x.link))}><span className="av">{(x.by?.name || '?').slice(0, 1).toUpperCase()}</span><span><b>{x.by?.name || 'A host'}</b> invites you to co-host {x.title}</span></button>)}
      </Wg>}
      {(unreadCh.length > 0 || unreadDm.length > 0) && <Wg k="unread" icon={<MessageIcon />} title="Unread" sum={String(unreadCh.reduce((n, g) => n + Math.min(99, channelUnread(g.id)), 0) + unreadDm.reduce((n, t) => n + Math.min(99, t.unread), 0))}>
        {unreadCh.map((g) => <button key={g.id} className="row3" onClick={() => go('c/' + encodeURIComponent(g.id))}><b>{g.isPod || g.closed ? '' : '#'}{g.name || g.id}</b><span className="cnt">{Math.min(99, channelUnread(g.id))}</span></button>)}
        {unreadDm.map((t) => <button key={t.conv} className="row3" onClick={() => go('dm/' + encodeURIComponent(t.conv))}><b>{convName(t.conv)}</b><span className="cnt">{Math.min(99, t.unread)}</span></button>)}
      </Wg>}
      {recent.length > 0 && <Wg k="recent" icon={<ClockIcon />} title="Recent" sum={String(recent.length)}>
        {recent.map((r) => { const g = r.k === 'dm' ? undefined : group(r.id); return (
          <button key={r.k + r.id} className="row3" onClick={() => go((r.k === 'dm' ? 'dm/' : 'c/') + encodeURIComponent(r.id))}>
            {r.k === 'dm' ? <span className="ri"><MessageIcon /></span> : <span className="ri">{r.k === 'g' ? <PeopleIcon /> : <HashIcon />}</span>}
            <b>{r.k === 'dm' ? convName(r.id) : g?.name || r.id}</b><small className="rs">{r.k === 'dm' ? 'message' : r.k === 'g' ? 'group' : 'channel'}</small>
          </button>) })}
      </Wg>}
      {/* Xavier 21 Dec: what everyone is doing, the last 5 (UI-62: never a conversation, never a place I can't read), each opening its place */}
      {personActs(null, 5).length > 0 && <Wg k="latest" icon={<ActivityIcon />} title="Latest activity" sum={String(personActs(null, 5).length)}>
        <LatestActRows pk={null} />
      </Wg>}
    </div>
  )
}
