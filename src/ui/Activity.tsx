// Activity lines in a channel's feed (UI-45) folded into runs (CH-85) and with reactions (CH-86); the
// one rule of the three apps (core/activity.ts). Boards channels/activity-laptop, activity-laptop-react,
// activity-folded, activity-expanded, activity-react-folded (Channels canvas v30, approved 30 Nov).
// A line: its icon, "<first name> made a to-do: <title>", the time; a tap opens the item; hovering
// shows the actions bar (quick reactions, ☺+, Open, Reply); its chips are a message's chips (a tap
// toggles mine, a hold or hover says who). A run: the caret at its start (› folded, ⌄ open; a tap
// on the line does the same), "Dev made 27 to-dos", the time of its last line; folded, the chips
// of its lines added up, read-only; opened, each line in place with its own chips.
import { useState } from 'react'
import { react, topEmojis } from '../core/actions'
import { personActs, type Activity, type PersonAct } from '../core/activity'
import { lineParts, runParts } from '../core/activitycore'
import { calendar, displayName, eventLink, group, proposals, reactions, tasklist, type Reaction } from '../core/model'
import { me } from '../core/sync'
import { Avatar, fmtTime, go } from './common'
import { EmojiSheet, ReactionChips, type Chip } from './Reactions'
import { CalendarIcon, CheckCircleIcon, ChevronRightIcon, MessageIcon, ReplyIcon, SmilePlusIcon } from './icons'

const first = (pk: string) => { const n = displayName(pk); return n.endsWith('’s agent') || n.endsWith("'s agent") ? n : n.split(' ')[0] }
const chipsOf = (rx: Reaction[]): Chip[] => rx.map((r) => ({ emoji: r.emoji, who: r.at, mine: !!r.mine }))

/** Where a line's tap goes: the to-do, the event, the proposal. */
export function openActivity(groupId: string, a: Activity) {
  if ('todo' in a.item) return go(`c/${encodeURIComponent(groupId)}/todo/${a.item.todo}`)
  if ('event' in a.item) { const c = (a.item as { event: string }).event; const ev = calendar().find((e) => e.coord === c); if (ev) go('events/' + encodeURIComponent(eventLink(ev))); return }
  const c = (a.item as { proposal: string }).proposal
  const p = proposals().find((x) => x.coord === c)
  if (p) go('c/' + encodeURIComponent(p.groupId))
}
const openWord = (a: Activity) => ('todo' in a.item ? 'Open the to-do' : 'event' in a.item ? 'Open the event' : 'Open the proposal')

/** The words of one line after the name (core/activitycore: the shared words). */
export function activityWords(a: Activity): React.ReactNode {
  const to = a.verb === 'gave' ? (a.to === me() ? 'you' : first(a.to ?? '')) : undefined
  const [x, y] = lineParts(a.verb, to)
  return <>{x}<i>{a.title}</i>{y}</>
}
/** The words of a folded run after the name: "made <b>27 to-dos</b>". */
export function runWords(a: Activity, n: number): React.ReactNode {
  const [x, b, y] = runParts(a.verb, n)
  return <>{x}<b className="n">{b}</b>{y}</>
}

/** A to-do step's state (channels/activity-folded): an empty ring when made (or given, taken), a green
 *  tick when done, an orange part-ring while someone is on it. One icon for channels and conversations. */
export function TodoStateIcon({ state }: { state: 'open' | 'done' | 'on' }) {
  return (
    <svg viewBox="0 0 18 18" className={'todo-st ' + state} aria-hidden="true">
      {state === 'done' ? <><circle cx="9" cy="9" r="8" /><path d="m5.5 9.2 2.4 2.4 4.6-5" /></>
        : state === 'on' ? <><circle cx="9" cy="9" r="7" className="bg" /><circle cx="9" cy="9" r="7" className="arc" strokeDasharray="26 44" /></>
        : <circle cx="9" cy="9" r="7" />}
    </svg>
  )
}
const Ico = ({ a }: { a: Activity }) => <span className={'act-ico ' + a.verb} aria-hidden="true">{'todo' in a.item ? <TodoStateIcon state={a.verb === 'done' ? 'done' : 'open'} /> : 'event' in a.item ? '📅' : '🗳'}</span>

/** One activity line. ONREPLY: the channel's composer with an @mention of its author (no thread). */
export function ActivityLine({ a, groupId, onReply, inRun = false, disabled = false }: { a: Activity; groupId: string; onReply: (pk: string) => void; inRun?: boolean; disabled?: boolean }) {
  const rx = reactions(groupId).get(a.id) ?? []
  const [picking, setPicking] = useState(false)
  // an opened run's to-do rows say who it is for (channels/activity-expanded)
  const forWho = inRun && 'todo' in a.item ? tasklist(groupId).tasks.find((t) => t.id === (a.item as { todo: string }).todo)?.assignee : undefined
  const toggle = (emoji: string) => { if (disabled) return; const r = rx.find((x) => x.emoji === emoji); void react(groupId, { id: a.id, pubkey: a.who, kind: a.kind }, emoji, r?.mine) }
  return (
    <div className={'act-line' + (inRun ? ' in-run' : '')} id={'m-' + a.id}>
      <div className="act-row">
        {!inRun && <Ico a={a} />}
        <button type="button" className="act-tx" onClick={() => openActivity(groupId, a)}>
          {inRun ? <><i>{a.title}</i>{forWho && <span className="act-for"> for {forWho === me() ? 'you' : <><Avatar pubkey={forWho} size={16} /> {first(forWho)}</>}</span>}</> : <><b>{first(a.who)}</b> {activityWords(a)}</>}
        </button>
        <time>{fmtTime(a.at)}</time>
        {!disabled && <div className="act-tools" role="toolbar" aria-label="Actions on this line">
          {topEmojis(3).map((e) => <button key={e} type="button" aria-label={`React with ${e}`} onClick={() => toggle(e)}>{e}</button>)}
          <button type="button" aria-label="Add a reaction" title="Add a reaction" onClick={() => setPicking(true)}><SmilePlusIcon /></button>
          <button type="button" aria-label={openWord(a)} title={openWord(a)} onClick={() => openActivity(groupId, a)}><ChevronRightIcon /></button>
          <button type="button" aria-label="Reply" title="Reply" onClick={() => onReply(a.who)}><ReplyIcon /></button>
        </div>}
      </div>
      <ReactionChips chips={chipsOf(rx)} onToggle={toggle} disabled={disabled} />
      {picking && <EmojiSheet onClose={() => setPicking(false)} isOn={(e) => rx.some((r) => r.emoji === e && !!r.mine)} onPick={(e) => toggle(e)} />}
    </div>
  )
}

/** The reactions of several lines added up by emoji (a folded run's chips, read-only; each person once). */
function summed(groupId: string, ids: string[]): Chip[] {
  const by = new Map<string, Map<string, number>>()
  const rx = reactions(groupId)
  for (const id of ids) for (const r of rx.get(id) ?? []) {
    const m = by.get(r.emoji) ?? new Map<string, number>()
    for (const [pk, at] of r.at) if ((m.get(pk) ?? 0) < at) m.set(pk, at) // by person (who-reacted names them): the count is the people
    by.set(r.emoji, m)
  }
  return [...by].map(([emoji, who]) => ({ emoji, who, mine: false })).sort((a, b) => b.who.size - a.who.size)
}

/** A run of four or more activity lines by one author and verb. */
export function ActivityRun({ lines, groupId, open, onToggle, onReply }: { lines: Activity[]; groupId: string; open: boolean; onToggle: () => void; onReply: (pk: string) => void }) {
  const a = lines[0], last = lines[lines.length - 1]
  const chips = summed(groupId, lines.map((l) => l.id))
  return (
    <div className={'act-run' + (open ? ' open' : '')}>
      <div className="act-row lead">
        <button type="button" className="act-caret" aria-expanded={open} aria-label={open ? 'Fold these lines' : 'Show the lines'} onClick={onToggle}><ChevronRightIcon /></button>
        <Ico a={a} />
        <button type="button" className="act-tx" onClick={onToggle}><b>{first(a.who)}</b> {runWords(a, lines.length)}</button>
        <time>{fmtTime(last.at)}</time>
      </div>
      {!open && chips.length > 0 && <div className="act-sum"><ReactionChips chips={chips} onToggle={() => {}} disabled /></div>}
      {open && <div className="act-lines">{lines.map((l) => <ActivityLine key={l.id} a={l} groupId={groupId} onReply={onReply} inRun />)}</div>}
    </div>
  )
}

/** A run of four or more joins (by anyone): "5 people joined", up to three faces. CHILDREN: the join lines, shown opened. */
export function JoinRun({ who, at, open, onToggle, children }: { who: string[]; at: number; open: boolean; onToggle: () => void; children: React.ReactNode }) {
  return (
    <div className={'act-run join-run' + (open ? ' open' : '')}>
      <div className="act-row lead">
        <button type="button" className="act-caret" aria-expanded={open} aria-label={open ? 'Fold these lines' : 'Show the lines'} onClick={onToggle}><ChevronRightIcon /></button>
        <span className="act-faces" aria-hidden="true">{[...new Set(who)].slice(0, 3).map((pk) => <Avatar key={pk} pubkey={pk} size={20} />)}</span>
        <button type="button" className="act-tx" onClick={onToggle}><b className="n">{runParts(null, who.length)[1]}</b>{runParts(null, who.length)[2]}</button>
        <time>{fmtTime(at)}</time>
      </div>
      {open && <div className="act-lines">{children}</div>}
    </div>
  )
}

/** Today: the time; yesterday: "Yesterday"; else "Sat 19 Dec". */
function whenWords(at: number) {
  const d = new Date(at * 1000), t = new Date()
  if (d.toDateString() === t.toDateString()) return fmtTime(at)
  if (d.toDateString() === new Date(+t - 86400e3).toDateString()) return 'Yesterday'
  return d.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })
}
// ---- Latest activity (Xavier 21 Dec): a person's last actions, each opening its place ------------
const placeName = (id: string) => { const g = group(id); return g ? (g.isPod || g.closed ? g.name || id : '#' + (g.name || id)) : id }
export function openPersonAct(a: PersonAct) {
  if (a.route.startsWith('ev:')) { const c = a.route.slice(3); const ev = calendar().find((e) => e.coord === c); if (ev) go('events/' + encodeURIComponent(eventLink(ev))); return }
  go(a.route)
}
/** One action as a pointer (Xavier 21 Dec, "like a notification center"): "<name> replied" over "thread in #x";
 *  what it says stays out (a hover shows it); the kind of thing and its place go underneath. */
const pointer = (a: PersonAct): string => {
  switch (a.verb) {
    case 'posted': return 'posted'
    case 'replied': return 'replied'
    case 'made': return 'added'
    case 'took': return 'took'
    case 'gave': return `assigned ${a.to === me() ? 'you' : first(a.to ?? '')}`
    case 'done': return 'completed'
    case 'going': return 'is going'
    case 'maybe': return 'might go'
    case 'voted': return 'voted'
  }
}
const kindWord = (a: PersonAct) => (a.verb === 'posted' ? 'message' : a.verb === 'replied' ? 'thread' : a.verb === 'going' || a.verb === 'maybe' ? 'event' : a.verb === 'voted' ? 'proposal' : 'to-do')
const actIcon = (a: PersonAct) => a.verb === 'posted' ? <MessageIcon /> : a.verb === 'replied' ? <ReplyIcon />
  : a.verb === 'going' || a.verb === 'maybe' ? <CalendarIcon /> : a.verb === 'voted' ? <CheckCircleIcon />
  : <TodoStateIcon state={a.verb === 'done' ? 'done' : 'open'} />

/** Latest actions as rows: the face of who did it, "<name> <what>", then the kind's icon, "<kind> in
 *  <place> · <when>". PK: one person's (a profile), null: everyone's (the Home widget). */
export function LatestActRows({ pk, n = 5, empty }: { pk: string | null; n?: number; empty?: string }) {
  const list = personActs(pk, n)
  if (!list.length) return empty ? <div className="sm2 la-empty">{empty}</div> : null
  return <>{list.map((a) => (
    <button key={a.id} type="button" className="la-row" onClick={() => openPersonAct(a)} title={a.title}>
      <Avatar pubkey={a.who} size={28} />
      <span className="t"><span className="la-w"><b>{a.who === me() ? 'You' : first(a.who)}</b> {pointer(a)}</span>
        <small><span className="la-k" aria-hidden="true">{actIcon(a)}</span>{kindWord(a)} in {placeName(a.groupId)} · {whenWords(a.at)}</small></span>
    </button>))}</>
}

/** "Latest activity" on a profile: its last 5 actions; none = no section (an agent: an empty line). */
export function ProfileActivity({ pk, always = false }: { pk: string; always?: boolean }) {
  const has = personActs(pk, 5).length > 0
  if (!has && !always) return null
  return (
    <section className="card profile-acts-sec" aria-labelledby="profile-la-h">
      <div className="hint card-title" id="profile-la-h">Latest activity</div>
      <LatestActRows pk={pk} empty="Nothing yet" />
    </section>
  )
}
