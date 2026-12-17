// To-dos in a direct conversation (CH-103, encrypted.md §30b; boards messages/dm-todos-*, Messages
// canvas): anyone in it adds, assigns, takes and ticks them. The header's line under the name: the
// to-do icon and the open count (blue when one is on me); an agent: done today / given today with a
// ring. It opens the list: pulled down under the header on a phone, a 420 column on a laptop
// (#/dm/<conv>/todos). The feed shows a card when one is made and a line for each step.
import { useState } from 'react'
import { dmTodoRumors, dmTodos, peers, sendConvTodo, type Conv } from '../core/dm'
import { BEAT_FRESH, displayName, doneBy, doneToday, personalTasks, type Task } from '../core/model'
import { isAgent } from '../core/invite'
import { me } from '../core/sync'
import { plainError } from '../core/net'
import { Avatar, Btn, ConfirmSheet, Form, Sheet, back, fmtTime, go } from './common'
import { TodoIcon } from './icons'
import { TodoStateIcon } from './Activity'
import { placeWords } from './TodoMove'

const enc = (c: Conv) => encodeURIComponent(c)
const short = (pk: string) => (pk === me() ? 'You' : displayName(pk).split(' ')[0])

/** The conversation's to-dos as the channel's rows know them (their history, heartbeats, comments),
 *  who is on each and whether it is done as the shared rule says (convtodos.ts, vectors/dm-todos.json). */
export function dmTasks(conv: Conv, withMoved = false): Task[] {
  // CH-109: a to-do moved away is out of every list and count here; its own screen and the feed still read it
  const rule = dmTodos(conv).filter((c) => withMoved || !c.moved)
  if (!rule.length) return []
  // a conversation's assign names its person in `to` (its p are the participants): the channel shape for the timeline
  const shaped = dmTodoRumors(conv).map((r) => {
    const to = r.tags.find((t) => t[0] === 'to')?.[1]
    return { ...r, sig: '', tags: [...r.tags.filter((t) => t[0] !== 'p' && t[0] !== 'to'), ...(to ? [['p', to]] : [])] }
  })
  const byId = new Map(personalTasks(shaped).map((t) => [t.id, t]))
  return rule.flatMap((c) => {
    const t = byId.get(c.id)
    if (!t) return []
    const pending = dmTodoRumors(conv).some((r) => (r.id === c.id || r.tags.some((x) => x[0] === 'e' && x[1] === c.id)) && (r as { pending?: boolean }).pending)
    return [{ ...t, title: c.title, done: c.done, assignee: c.assignee ?? undefined, pending, files: c.files, edits: c.edits, description: c.description, moved: c.moved, movedFrom: c.movedFrom, ...(c.due ? { due: c.due } : {}) } as Task & { due?: number }]
  })
}

const working = (t: Task, now = Date.now() / 1000) => !!t.assignee && !t.done && !!t.beat && now - t.beat < BEAT_FRESH
const onItSince = (t: Task) => [...t.history].reverse().find((h) => h.what === 'working' && h.who === t.assignee)?.at ?? t.beat ?? t.at
/** the row's second line: "Lina · on it since 10:12", "You · up next" (given, not started), "Open" (nobody has it) */
export function stateLine(t: Task): string {
  if (t.done) { const d = doneBy(t); return `${short(d?.who ?? t.author)} · done ${fmtTime(d?.at ?? t.at)}` }
  if (!t.assignee) return 'Open'
  if (working(t)) return `${short(t.assignee)} · on it since ${fmtTime(onItSince(t))}`
  return `${short(t.assignee)} · up next`
}

/** A one-to-one conversation with an agent: its to-dos of today, done / given (CH-105). */
export function agentToday(conv: Conv) {
  const ps = peers(conv)
  if (ps.length !== 1 || !isAgent(ps[0])) return null
  const mine = dmTasks(conv).filter((t) => t.assignee === ps[0] && (!t.done || doneToday(t)))
  return { done: mine.filter((t) => t.done).length, total: mine.length }
}

/** Header: the to-do icon and the open count (blue when one is on me), or an agent's ring "2/5"; nothing
 *  when there are none. A button: it opens the list. */
export function TodoHeadLine({ conv }: { conv: Conv }) {
  const tasks = dmTasks(conv)
  const open = tasks.filter((t) => !t.done)
  const ag = agentToday(conv)
  if (!tasks.length) return null
  const openList = () => go('dm/' + enc(conv) + '/todos')
  if (ag && ag.total) {
    const f = ag.done / ag.total
    return (
      <button type="button" className="dmt-head agent" aria-label={`To-dos: ${ag.done} of ${ag.total} done today`} onClick={(e) => { e.stopPropagation(); openList() }}>
        <svg className="dmt-ring" viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="8" /><circle cx="10" cy="10" r="8" className="fill" strokeDasharray={`${(f * 50.27).toFixed(2)} 50.27`} /></svg>
        <span>{ag.done}/{ag.total}</span>
      </button>
    )
  }
  if (!open.length) return null
  const onMe = open.some((t) => t.assignee === me())
  const others = peers(conv)
  return (
    <button type="button" className={'dmt-head' + (onMe ? ' on-me' : '')} aria-label={`To-dos: ${open.length} open${onMe ? ', one on you' : ''}`} onClick={(e) => { e.stopPropagation(); openList() }}>
      {others.length > 1 && others.map((p) => {
        const n = open.filter((t) => t.assignee === p).length
        return <span key={p} className="dmt-face"><Avatar pubkey={p} size={20} />{n > 0 && <span className="dmt-badge" aria-label={`${n} to-dos on them`}>{n}</span>}</span>
      })}
      <TodoIcon /><span>{open.length}</span>
    </button>
  )
}

/** Who's on it: Me, each person, Nobody, as one segmented choice while they fit (4 with Nobody), else a list. */
function WhoPick({ conv, value, onChange }: { conv: Conv; value: string; onChange: (v: string) => void }) {
  const people = [me(), ...peers(conv)]
  const opts = [...people.map((p) => ({ v: p, label: p === me() ? 'Me' : displayName(p).split(' ')[0], p })), { v: '', label: 'Nobody', p: '' }]
  if (opts.length > 4) return (
    <div className="dmt-pick" role="radiogroup" aria-label="Who's on it">
      {opts.map((o) => <button key={o.v || 'none'} type="button" role="radio" aria-checked={value === o.v} className={'dmt-pick-row' + (value === o.v ? ' on' : '')} onClick={() => onChange(o.v)}>
        {o.p ? <Avatar pubkey={o.p} size={28} /> : <span className="dmt-nobody" aria-hidden="true">–</span>}<span className="t"><b>{o.p ? (o.p === me() ? `Me · ${displayName(o.p)}` : displayName(o.p)) : 'Nobody'}</b>{!o.p && <small>Anyone of you can take it</small>}</span>{value === o.v && <span aria-hidden="true">✓</span>}</button>)}
    </div>
  )
  return (
    <div className="seg dmt-seg" role="radiogroup" aria-label="Who's on it">
      {opts.map((o) => <button key={o.v || 'none'} type="button" role="radio" aria-checked={value === o.v} className={value === o.v ? 'on' : ''} onClick={() => onChange(o.v)}>
        {o.p && <Avatar pubkey={o.p} size={20} />}<span className="l">{o.label}</span></button>)}
    </div>
  )
}

const dueSecs = (d: string) => { if (!d) return undefined; const t = new Date(d + 'T12:00:00'); return Number.isNaN(+t) ? undefined : Math.floor(+t / 1000) }

/** New to-do (the composer's + › To-do, or Add a to-do): its title, Who's on it, Due (optional). */
export function NewDmTodoSheet({ conv, onClose }: { conv: Conv; onClose: () => void }) {
  const [title, setTitle] = useState('')
  const [who, setWho] = useState('')
  const [due, setDue] = useState('')
  const [err, setErr] = useState('')
  return (
    <Sheet title="New to-do" onClose={onClose}>
      <Form onSubmit={async () => {
        const t = title.trim()
        if (!t) return
        setErr('')
        try {
          const d = dueSecs(due)
          const id = await sendConvTodo(conv, 2100, d ? [['due', String(d)]] : [], t)
          if (who === me()) await sendConvTodo(conv, 2101, [['e', id], ['action', 'claim']])
          else if (who) await sendConvTodo(conv, 2101, [['e', id], ['action', 'assign'], ['to', who]])
          onClose()
        } catch (e) { setErr(plainError(e)) }
      }}>{(busy) => <>
        <input className="input" aria-label="Title" placeholder="What needs doing?" value={title} maxLength={300} autoFocus readOnly={busy} onChange={(e) => setTitle(e.target.value)} />
        <div className="field"><span>Who's on it</span><WhoPick conv={conv} value={who} onChange={setWho} /></div>
        <label className="field"><span>Due</span><input className="input" type="date" aria-label="Due" value={due} onChange={(e) => setDue(e.target.value)} /></label>
        {err && <p className="error" role="alert">{err}</p>}
        <button className="btn" disabled={busy || !title.trim()}>{busy ? 'Adding…' : 'Add'}</button>
      </>}</Form>
    </Sheet>
  )
}

/** The feed: a card when a to-do is made, then a line for each step (made, on it, given, done), as in
 *  channels (CH-85). Several made by one person within a minute fold into one line ("made 5 to-dos"). */
export function dmTodoFeed(conv: Conv): { at: number; key: string; node: JSX.Element }[] {
  const tasks = dmTasks(conv, true)
  if (!tasks.length) return []
  const out: { at: number; key: string; node: JSX.Element }[] = []
  const made = [...tasks].sort((a, b) => a.at - b.at)
  for (let i = 0; i < made.length;) {
    const first = made[i]
    let j = i + 1
    while (j < made.length && made[j].author === first.author && made[j].at - first.at <= 60) j++
    const run = made.slice(i, j)
    if (run.length > 2) out.push({ at: first.at, key: 'm' + first.id, node: <FoldedLine who={first.author} tasks={run} /> })
    else for (const t of run) out.push({ at: t.at, key: 'm' + t.id, node: <DmTodoCard conv={conv} t={t} /> })
    i = j
  }
  for (const t of tasks) for (const h of t.history) {
    const name = h.who === me() ? 'You' : displayName(h.who)
    const what = h.what === 'done' ? <>{name} marked <b>{t.title}</b> done</>
      : h.what === 'working' ? <>{name} {h.who === me() ? 'are' : 'is'} on <b>{t.title}</b></>
      : h.what === 'claim' && h.who !== t.author ? <>{name} took <b>{t.title}</b></>
      : h.what === 'moved' ? <>{name} moved <b>{t.title}</b>{t.moved?.place ? <> to {placeWords(t.moved.place)}</> : null}</>
      : h.what === 'assign' && h.text && h.at > t.at + 60 ? <>{name} gave <b>{t.title}</b> to {h.text === me() ? 'you' : displayName(h.text)}</>
      : null
    if (what) out.push({ at: h.at, key: `${t.id}-${h.what}-${h.at}-${h.who}`, node: <div className={'dmt-line' + (h.what === 'working' && working(t) ? ' now' : '')}><TodoStateIcon state={h.what === 'done' ? 'done' : h.what === 'working' ? 'on' : 'open'} /><span>{what}</span>{h.what === 'working' && working(t) && <span className="dmt-now">NOW</span>}<time>{fmtTime(h.at)}</time></div> })
  }
  return out
}

function FoldedLine({ who, tasks }: { who: string; tasks: Task[] }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="dmt-line fold">
      <TodoStateIcon state="open" /><button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? '⌄' : '›'} {who === me() ? 'You' : displayName(who)} made {tasks.length} to-dos</button><time>{fmtTime(tasks[0].at)}</time>
      {open && <ul>{tasks.map((t) => <li key={t.id}>{t.title}</li>)}</ul>}
    </div>
  )
}

/** A to-do made in the conversation: its ring ticks it off (or back), its title, who is on it. */
function DmTodoCard({ conv, t }: { conv: Conv; t: Task }) {
  const toggle = () => sendConvTodo(conv, 2101, [['e', t.id], ['action', t.done ? 'undone' : 'done']])
  const due = (t as Task & { due?: number }).due
  return (
    <div className="dmt-made">
      <div className="dmt-line"><TodoStateIcon state="open" /><span>{t.author === me() ? 'You' : displayName(t.author)} {t.movedFrom ? 'moved a to-do here' : 'made a to-do'}</span><time>{fmtTime(t.at)}</time></div>
      <div className={'ptodo' + (t.done ? ' done' : '') + (t.pending ? ' pending' : '')}>
        <Btn className={'check' + (t.done ? ' on' : '')} disabled={!!t.moved} aria-label={t.done ? `Mark “${t.title}” as not done` : `Mark “${t.title}” as done`} aria-pressed={t.done} onClick={toggle}>{t.done ? '✓' : ''}</Btn>
        <span className="t"><b>{t.title}</b><small>{t.moved ? 'Moved' : stateLine(t)}{due && !t.moved ? ` · due ${new Date(due * 1000).toLocaleDateString(undefined, { weekday: 'short' })}` : ''}</small></span>
      </div>
    </div>
  )
}
