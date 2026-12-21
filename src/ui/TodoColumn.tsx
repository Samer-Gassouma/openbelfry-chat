// The To-dos column (Xavier 16–17 Dec, canvas "Belfry · To-dos column", boards todo-column/*): one
// component for a conversation (a DM, a group DM) and for one person or agent (from a profile).
// Header: ‹ (closes it), To-dos and the summary under it ("8 open · 3 of 11 done today"). Faces with
// each one's progress today; a face (or Nobody yet) filters. Working on now, Up next, Open, Done today.
// At the foot THE composer: "New to-do" (for the tapped face: "New to-do for Ben"), + attaches
// pictures, files, audio onto the to-do itself (CH-101). A row opens the to-do in place of the list
// (todo-column/todo): its details, pictures and files, one feed (what happened, the comments), a
// composer to comment. Anyone who may do it changes it (CH-106: 1010 edits, ✎ lines).
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { nip19 } from 'nostr-tools'
import { convName, dmTodoRumors, imetaFields, peers, sealTodoFiles, sendConvTodo, sendConvTodoWithFiles, todoConvs, todoFileUrl, type Conv } from '../core/dm'
import { BEAT_FRESH, displayName, doneBy, doneToday, group, groups, tasklist, type Task } from '../core/model'
import { isAgent } from '../core/invite'
import { addTask, assignTask, taskAction } from '../core/actions'
import { me } from '../core/sync'
import { all, useVersion } from '../core/store'
import { plainError } from '../core/net'
import { isTownChannel } from './Places'
import { DESCRIPTION_MAX, titleAndFiles, fileName, type TodoEdit } from '../core/convtodos'
import { Avatar, Btn, ConfirmSheet, Sheet, back, fmtTime, go, useNow } from './common'
import { TODO_MAX, TODO_NEAR } from './TodoField'
import { ChevronDownIcon, ChevronRightIcon, ChevronUpIcon, LinkIcon, MoreIcon, PencilIcon, PlusIcon, TodoIcon, TrashIcon } from './icons'
import { TodoStateIcon } from './Activity'
import { AttachSheet, DmRecordSheet } from './DmFiles'
import { dmTasks } from './DmTodos'
import { ArrowIcon, MoveColumn, MovedBar, MovedFoot, MovedHere } from './TodoMove'
import { movingTo } from '../core/todomove'

type T = Task & { due?: number; files?: string[][]; edits?: TodoEdit[]; description?: string }
const enc = encodeURIComponent
const first = (pk: string) => (pk === me() ? 'You' : displayName(pk).split(' ')[0])

// ---- state of a to-do -----------------------------------------------------------------------------
/** On it now: its assignee started it and hasn't stopped (an agent: its heartbeat is fresh). */
export function working(t: T, now = Date.now() / 1000): boolean {
  if (!t.assignee || t.done) return false
  if (isAgent(t.assignee)) return !!t.beat && now - t.beat < BEAT_FRESH
  const last = [...t.history].reverse().find((h) => ['working', 'idle', 'claim', 'unclaim', 'assign', 'unassign', 'done', 'undone'].includes(h.what))
  return last?.what === 'working' && last.who === t.assignee
}
const since = (t: T) => [...t.history].reverse().find((h) => h.what === 'working' && h.who === t.assignee)?.at ?? t.beat ?? t.at
/** "10:12", "yesterday", "Mon 15 Dec" */
function when(at: number): string {
  const d = new Date(at * 1000), now = new Date()
  if (d.toDateString() === now.toDateString()) return fmtTime(at)
  const y = new Date(now); y.setDate(now.getDate() - 1)
  if (d.toDateString() === y.toDateString()) return 'yesterday'
  return d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })
}
/** a due date: "Sun" within the week, else "Sat 20 Dec" */
export function dueWords(due: number): string {
  const d = new Date(due * 1000), days = (due * 1000 - Date.now()) / 86_400_000
  return days > -1 && days < 6 ? d.toLocaleDateString(undefined, { weekday: 'short' }) : d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })
}
const dueLong = (due: number) => new Date(due * 1000).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })

interface Sections { now: T[]; next: T[]; open: T[]; today: T[] }
function sections(tasks: T[]): Sections {
  const live = tasks.filter((t) => !t.done)
  return {
    now: live.filter((t) => working(t)).sort((a, b) => since(a) - since(b)),
    next: live.filter((t) => t.assignee && !working(t)).sort((a, b) => (a.due ?? Infinity) - (b.due ?? Infinity) || a.at - b.at),
    open: live.filter((t) => !t.assignee).sort((a, b) => a.at - b.at),
    today: tasks.filter((t) => t.done && doneToday(t)).sort((a, b) => (doneBy(b)?.at ?? 0) - (doneBy(a)?.at ?? 0)),
  }
}
/** "8 open · 3 of 11 done today" */
export function summary(tasks: T[]): string {
  const open = tasks.filter((t) => !t.done).length, today = tasks.filter((t) => t.done && doneToday(t)).length
  return `${open} open · ${today} of ${open + today} done today`
}
/** a person's day: done today of (done today + open on them) */
function dayOf(tasks: T[], pk: string) {
  const done = tasks.filter((t) => t.done && doneToday(t) && (doneBy(t)?.who ?? t.assignee) === pk).length
  const open = tasks.filter((t) => !t.done && t.assignee === pk).length
  return { done, total: done + open }
}

function Ring({ frac, size = 40, agent }: { frac: number; size?: number; agent?: boolean }) {
  const r = size / 2 - 2, c = 2 * Math.PI * r
  return (
    <svg className={'tc-ring' + (agent ? ' agent' : '')} width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
      <circle cx={size / 2} cy={size / 2} r={r} />
      <circle cx={size / 2} cy={size / 2} r={r} className="fill" strokeDasharray={`${(frac * c).toFixed(2)} ${c.toFixed(2)}`} transform={`rotate(-90 ${size / 2} ${size / 2})`} />
    </svg>
  )
}

/** A picture of a to-do (one imeta), opened (decrypted when it is encrypted) */
function Pic({ imeta, size, onClick, label }: { imeta: string[]; size?: number; onClick?: () => void; label?: string }) {
  const [url, setUrl] = useState('')
  const [bad, setBad] = useState(false)
  useEffect(() => { let live = true; todoFileUrl(imeta).then((u) => { if (live) setUrl(u) }, () => { if (live) setBad(true) }); return () => { live = false } }, [imeta.join('\n')])
  const st = size ? { width: size, height: size } : undefined
  const inner = url ? <img src={url} alt="" /> : <span className={'tc-pic-wait' + (bad ? ' bad' : '')} aria-hidden="true" />
  return onClick ? <button type="button" className="tc-pic" style={st} aria-label={label ?? 'Open the picture'} onClick={onClick}>{inner}</button> : <span className="tc-pic" style={st}>{inner}</span>
}
const isImage = (m: string[]) => (imetaFields(m).m ?? '').startsWith('image/')

// ---- a row ----------------------------------------------------------------------------------------
/** todo-column/taps (Xavier 17 Dec): the circle's next step: on me (unless it is), then start, then done;
 *  a done one opens again. */
export function nextTap(t: T): { action: 'claim' | 'working' | 'done' | 'undone'; label: string } {
  if (t.done) return { action: 'undone', label: `Mark “${t.title}” as not done` }
  if (t.assignee !== me()) return { action: 'claim', label: `Put “${t.title}” on you` }
  if (!working(t)) return { action: 'working', label: `Start “${t.title}”` }
  return { action: 'done', label: `Mark “${t.title}” as done` }
}
function Row({ t, sub, face, onOpen, onTap }: { t: T; sub: string; face?: string | null; onOpen: () => void; /** the circle (taps): sends the next step */ onTap?: (action: 'claim' | 'working' | 'done' | 'undone') => Promise<unknown> }) {
  const pic = (t.files ?? []).find(isImage)
  const tap = nextTap(t)
  const icon = <TodoStateIcon state={t.done ? 'done' : working(t) ? 'on' : 'open'} />
  return (
    <div className={'tc-r' + (t.done ? ' fin' : '') + (t.pending ? ' pending' : '')}>
      {onTap ? <Btn className="tc-tap" aria-label={tap.label} onClick={() => onTap(tap.action)}>{icon}</Btn> : icon}
      <button type="button" className="tc-open" onClick={onOpen}>
        <span className="tx"><b>{t.title}</b><small>{sub}</small></span>
        {pic && <Pic imeta={pic} size={36} />}
        {!pic && (t.files ?? []).length > 0 && <span className="tc-clip" role="img" aria-label={t.files!.length === 1 ? '1 file' : `${t.files!.length} files`} title={t.files!.length === 1 ? '1 file' : `${t.files!.length} files`}>📎</span>}
        {face !== undefined && (face ? <Avatar pubkey={face} size={24} /> : <span className="mav none" title="Nobody yet" />)}
        <span className="chev" aria-hidden="true"><ChevronRightIcon /></span>
      </button>
    </div>
  )
}
/** a step on a conversation's to-do (claim, working, done, undone) */
const convStep = (conv: Conv, id: string, action: string) => sendConvTodo(conv, 2101, [['e', id], ['action', action]])
/** a row's second line in a conversation: who, and how far */
function convSub(t: T): string {
  const due = t.due && !t.done ? ` · due ${dueWords(t.due)}` : ''
  if (t.done) { const d = doneBy(t); return `${first(d?.who ?? t.author)} · done ${when(d?.at ?? t.at)}` }
  if (!t.assignee) return 'Nobody yet' + due
  if (working(t)) return `${first(t.assignee)} · on it since ${when(since(t))}` + due
  return first(t.assignee) + due
}

function Blocks({ s, row }: { s: Sections; row: (t: T) => JSX.Element }) {
  return <>
    {s.now.length > 0 && <div className="tc-blk"><div className="tc-h3">Working on now</div>{s.now.map(row)}</div>}
    {s.next.length > 0 && <div className="tc-blk"><div className="tc-h3">Up next · {s.next.length}</div>{s.next.map(row)}</div>}
    {s.open.length > 0 && <div className="tc-blk"><div className="tc-h3">Open · {s.open.length}</div>{s.open.map(row)}</div>}
    {s.today.length > 0 && <div className="tc-blk"><div className="tc-h3">Done today · {s.today.length}</div>{s.today.map(row)}</div>}
  </>
}

function Bar({ title, sub, onClose, label = 'Close the to-dos', right }: { title: string; sub?: string; onClose: () => void; label?: string; right?: JSX.Element }) {
  return (
    <div className="topbar tc-bar">
      <button className="icon-btn" aria-label={label} onClick={onClose}>‹</button>
      <h1>{title}{sub && <small>{sub}</small>}</h1>
      {right}
    </div>
  )
}

// ---- who is on them: the faces, and the filter (todo-column/group, -group-person, -group-nobody, -many) ----
/** What a tapped face (or Nobody yet) leaves in the list. */
const shownFor = (tasks: T[], sel: string | null): T[] =>
  sel === 'nobody' ? tasks.filter((t) => !t.done && !t.assignee) : sel ? tasks.filter((t) => (t.done ? (doneBy(t)?.who ?? t.assignee) === sel : t.assignee === sel)) : tasks
/** One face per person with the ring of their day (done / all), you first, then the most open;
 *  with many people only those with to-dos; Nobody yet (dashed) last, pinned. A tap filters, again clears. */
function Faces({ tasks, people, sel, onPick }: { tasks: T[]; people: string[]; sel: string | null; onPick: (sel: string | null) => void }) {
  if (tasks.length === 0) return null
  const many = people.length > 5
  const mine = (p: string) => tasks.some((t) => (t.done ? doneToday(t) && (doneBy(t)?.who ?? t.assignee) === p : t.assignee === p))
  const open = (p: string) => { const d = dayOf(tasks, p); return d.total - d.done }
  const faces = [...new Set(people)].filter((p) => !many || p === me() || mine(p))
    .sort((a, b) => (a === me() ? -1 : b === me() ? 1 : open(b) - open(a) || dayOf(tasks, b).total - dayOf(tasks, a).total))
  const nobody = tasks.filter((t) => !t.done && !t.assignee).length
  if (faces.length === 0 && nobody === 0) return null
  const pick = (k: string) => onPick(sel === k ? null : k)
  return (
    <div className="tc-ppl" role="group" aria-label="Who is on them">
      {faces.map((p) => { const d = dayOf(tasks, p); return (
        <button key={p} type="button" className={'tc-p' + (sel && sel !== p ? ' fade' : '')} aria-pressed={sel === p} title={p === me() ? 'You' : displayName(p)} aria-label={`${p === me() ? 'You' : displayName(p)}: ${d.done} of ${d.total} done today`} onClick={() => pick(p)}>
          <span className="rg"><Ring frac={d.total ? d.done / d.total : 0} agent={isAgent(p)} /><Avatar pubkey={p} size={32} /></span><span className="nm">{first(p)}</span><span className="ct">{d.done}/{d.total}</span>
        </button>) })}
      {nobody > 0 && (
        <button type="button" className={'tc-p nobody' + (sel && sel !== 'nobody' ? ' fade' : '')} aria-pressed={sel === 'nobody'} title="Nobody yet" aria-label={`Nobody yet: ${nobody} open`} onClick={() => pick('nobody')}>
          <span className="rg"><span className="av none" /></span><span className="nm">Nobody</span><span className="ct">{nobody}</span>
        </button>
      )}
    </div>
  )
}
/** The line over a filtered list: whose it shows, and Show all. */
function Showing({ tasks, sel, onClear }: { tasks: T[]; sel: string | null; onClear: () => void }) {
  if (!sel) return null
  const nobody = tasks.filter((t) => !t.done && !t.assignee).length
  const d = dayOf(tasks, sel)
  return (
    <div className="tc-showing" role="status">
      <span>{sel === 'nobody' ? `Showing Nobody yet · ${nobody} open` : `Showing ${sel === me() ? 'your' : first(sel) + '’s'} to-dos · ${d.done} of ${d.total} done`}</span>
      <button type="button" className="link" onClick={onClear}>Show all</button>
    </div>
  )
}

// ---- a channel's or a group's to-dos: the same list (Xavier, 19 Dec: "the breakdown per person and filter based on that") ----
/** A new to-do in a channel for someone: sent at once; given to them once it is published (a queued
 *  one has no id yet; the same wait as a to-do of mine from Home). */
async function addGroupTodoFor(groupId: string, title: string, who: string) {
  const from = Math.floor(Date.now() / 1000) - 5
  await addTask(groupId, title)
  if (!who) return
  void (async () => {
    for (let i = 0; i < 240; i++) {
      const ev = all(me()).find((e) => e.kind === 2100 && !e.pending && e.pubkey === me() && e.content === title && e.created_at >= from && e.tags.some((t) => t[0] === 'h' && t[1] === groupId))
      if (ev) { await (who === me() ? taskAction(groupId, ev.id, 'claim') : assignTask(groupId, ev.id, who, true)); return }
      await new Promise((r) => setTimeout(r, 500))
    }
  })().catch(() => { /* it stays open, nobody on it */ })
}
/** c/<id>/todos and the To-dos tab of a channel's or a group's info: add one, the faces, the list. */
export function GroupTodos({ groupId }: { groupId: string }) {
  useVersion()
  useNow()
  const [sel, setSel] = useState<string | null>(null)
  const tasks = tasklist(groupId).tasks as T[]
  const g = group(groupId)
  const listed = tasks.filter((t) => !t.done || doneToday(t))
  // everyone on a to-do here, and its members (a channel of many: only those with to-dos show)
  const people = [me(), ...new Set([...(g ? [...g.members, ...g.admins] : []), ...listed.flatMap((t) => [t.assignee, t.done ? doneBy(t)?.who : undefined]).filter((p): p is string => !!p)])]
  const on = sel
  const forWho = on && on !== 'nobody' ? on : ''
  const path = (t: T) => `c/${enc(groupId)}/todo/${t.id}`
  const row = (t: T) => <Row key={t.id} t={t} sub={convSub(t) + (t.comments.length ? ` · ${t.comments.length} ${t.comments.length === 1 ? 'comment' : 'comments'}` : '')} face={on ? undefined : t.done ? (doneBy(t)?.who ?? t.assignee ?? null) : (t.assignee ?? null)}
    onOpen={() => go(path(t))} onTap={(a) => taskAction(groupId, t.id, a)} />
  return (
    <div className="tc-in">
      {listed.length === 0 && <div className="empty">No to-dos yet.</div>}
      {listed.length > 0 && <p className="hint pad-x todo-cap">{summary(listed)}</p>}
      <Faces tasks={listed} people={people} sel={on} onPick={setSel} />
      <Showing tasks={listed} sel={on} onClear={() => setSel(null)} />
      {on && shownFor(listed, on).length === 0 && <div className="empty">{on === 'nobody' ? 'Every to-do here has someone on it.' : 'Nothing here.'}</div>}
      <div className="tc-list"><Blocks s={sections(shownFor(listed, on))} row={row} /></div>
      {/* THE composer at the foot (todo-column/add, UI-84); no files on a channel's own to-do yet (the lead, 19 Dec) */}
      <TodoComposer files={false} placeholder={forWho ? `New to-do for ${forWho === me() ? 'you' : first(forWho)}` : g ? `New to-do in ${g.isPod ? g.name : '#' + g.name}` : 'New to-do'} onSend={async (text) => { await addGroupTodoFor(groupId, text, forWho) }} />
    </div>
  )
}

// ---- THE composer at the foot ---------------------------------------------------------------------
/** The conversation's composer, for a new to-do (or a comment): text, + for pictures, files, audio.
 *  Send (Return on a keyboard) locks it and says how far it is; it stays focused for the next one. */
export function TodoComposer({ placeholder, onSend, files: allowFiles = true, label, max = TODO_MAX, what = 'to-do' }: { placeholder: string; onSend: (text: string, files: File[], step: (s: string) => void) => Promise<void>; files?: boolean; label?: string; /** how much it holds (a to-do: 300); never cut: past it Send is off and a line says by how much (todos/new-todo-limit, todo-column/add-count, -add-too-long) */ max?: number; what?: 'to-do' | 'comment' }) {
  const [text, setText] = useState('')
  const [files, setFiles] = useState<File[]>([])
  const [previews, setPreviews] = useState<string[]>([])
  const [busy, setBusy] = useState('')
  const [err, setErr] = useState('')
  const [menu, setMenu] = useState(false)
  const [recording, setRecording] = useState(false)
  const ta = useRef<HTMLTextAreaElement>(null)
  useEffect(() => { const u = files.map((f) => (f.type.startsWith('image/') ? URL.createObjectURL(f) : '')); setPreviews(u); return () => u.forEach((x) => x && URL.revokeObjectURL(x)) }, [files])
  const n = text.trim().length, over = n - max
  useLayoutEffect(() => { const el = ta.current; if (!el) return; el.style.height = 'auto'; if (el.scrollHeight > 0) el.style.height = Math.min(el.scrollHeight + (el.offsetHeight - el.clientHeight), 160) + 'px' }, [text])
  const send = async () => {
    if (busy || !text.trim() || over > 0) return
    setErr(''); setBusy('Sending…')
    try { await onSend(text.trim(), files, setBusy); setText(''); setFiles([]) } catch (e) { setErr(plainError(e)) } finally { setBusy(''); setTimeout(() => ta.current?.focus(), 0) }
  }
  return (
    <div className={'composer tc-composer' + (over > 0 ? ' over' : '')}>
      {err && <div className="error" role="alert" style={{ margin: '0 4px 6px' }}>{err}</div>}
      {busy && <div className="hint tc-sending" role="status">{busy}</div>}
      {files.length > 0 && (
        <div className="comp-files">
          {files.map((f, i) => (
            <span key={i} className="comp-file">
              {previews[i] ? <img src={previews[i]} alt="" /> : <span className="dm-filebadge">{(f.name.split('.').pop() || 'file').slice(0, 4).toUpperCase()}</span>}
              {!busy && <button type="button" aria-label={`Remove ${f.name || 'the file'}`} onClick={() => setFiles(files.filter((_, j) => j !== i))}>×</button>}
            </span>
          ))}
        </div>
      )}
      <div className="bar">
        {allowFiles && <button type="button" className="plus" aria-label="Attach a photo, a file or audio" disabled={!!busy} onClick={() => setMenu(true)}>＋</button>}
        <textarea ref={ta} rows={1} aria-label={label ?? placeholder} placeholder={placeholder} value={text} readOnly={!!busy} aria-invalid={over > 0 || undefined}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && matchMedia('(pointer: fine)').matches) { e.preventDefault(); void send() } }} />
        <button className="send" aria-label="Send" aria-busy={!!busy || undefined} disabled={!!busy || !text.trim() || over > 0} onClick={() => void send()}>↑</button>
      </div>
      {over > 0
        ? <p className="todo-limit error" role="alert">{over === 1 ? '1 character' : `${over} characters`} too long. {what === 'to-do' ? `A to-do holds ${max}; put the rest in a comment on it.` : `A comment holds ${max}.`}</p>
        : n >= max - (TODO_MAX - TODO_NEAR) && <p className="todo-limit count" aria-live="polite">{n} of {max}</p>}
      {menu && <AttachSheet onFiles={(f) => setFiles([...files, ...f].slice(0, 10))} onRecord={() => setRecording(true)} onClose={() => setMenu(false)} />}
      {recording && <DmRecordSheet conv="" onClose={() => setRecording(false)} onSend={async (f) => { setFiles([...files, f].slice(0, 10)); setRecording(false) }} />}
    </div>
  )
}

// ---- a conversation's column ----------------------------------------------------------------------
/** #/dm/<conv>/todos (and /todos/<id>): beside the conversation on a laptop, its own screen on a phone. */
export function ConvTodosColumn({ conv, todo }: { conv: Conv; todo?: string }) {
  useVersion()
  useNow()
  const [sel, setSel] = useState<string | null>(null) // a face (pubkey) or 'nobody'
  const tasks = dmTasks(conv) as T[]
  const listPath = 'dm/' + enc(conv) + '/todos'
  // CH-109: a to-do moved away is out of the list; its own screen still opens (a link, the feed)
  if (todo) { const t = (dmTasks(conv, true) as T[]).find((x) => x.id === todo); if (t) return <TodoScreen key={t.id} conv={conv} t={t} onBack={() => back(listPath)} /> }
  const people = [me(), ...peers(conv)]
  const shown = shownFor(tasks, sel)
  const nobody = tasks.filter((t) => !t.done && !t.assignee).length
  const close = () => back('dm/' + enc(conv))
  const forWho = sel && sel !== 'nobody' ? sel : ''
  const place = peers(conv).length > 1 ? convName(conv) : ''
  const row = (t: T) => <Row key={t.id} t={t} sub={convSub(t)} face={sel ? undefined : t.done ? (doneBy(t)?.who ?? t.assignee ?? null) : (t.assignee ?? null)} onOpen={() => go(listPath + '/' + enc(t.id))} onTap={(a) => convStep(conv, t.id, a)} />
  return (
    <div className="screen tcol" aria-label="To-dos">
      <Bar title="To-dos" sub={tasks.length ? summary(tasks) : [place || displayName(peers(conv)[0] ?? ''), place ? 'and you' : ''].filter(Boolean).join(' ')} onClose={close} />
      <Faces tasks={tasks} people={people} sel={sel} onPick={setSel} />
      <div className="scroll tc-sc">
        <Showing tasks={tasks} sel={sel} onClear={() => setSel(null)} />
        {tasks.length === 0
          ? <div className="tc-emp"><b>No to-dos yet</b>Write one below, or from + in the conversation.</div>
          : <Blocks s={sections(shown)} row={row} />}
      </div>
      <TodoComposer placeholder={forWho ? `New to-do for ${forWho === me() ? 'you' : first(forWho)}` : 'New to-do'}
        onSend={async (text, files, step) => { await sendConvTodoWithFiles(conv, text, files, forWho, step) }} />
    </div>
  )
}

// ---- one person's column (from a profile) ---------------------------------------------------------
type Where = { t: T; where: string; open: () => void; step: (a: 'claim' | 'working' | 'done' | 'undone') => Promise<unknown> }
/** What I can see of PK's to-dos: on them (open) or done by them today, in my conversations with them
 *  and in my channels and groups. */
export function personTodos(pk: string): Where[] {
  const out: Where[] = []
  const theirs = (t: T) => (t.done ? doneToday(t) && (doneBy(t)?.who ?? t.assignee) === pk : t.assignee === pk)
  for (const c of todoConvs()) {
    if (pk !== me() && !peers(c).includes(pk)) continue
    const one = peers(c).length === 1
    for (const t of dmTasks(c) as T[]) if (theirs(t)) out.push({ t, where: one ? (pk === me() ? `DM with ${displayName(peers(c)[0])}` : 'DM with you') : convName(c), open: () => go('dm/' + enc(c) + '/todos/' + enc(t.id)), step: (a) => convStep(c, t.id, a) })
  }
  for (const g of groups()) {
    if (!g.members.has(me()) && !isTownChannel(g.id)) continue
    for (const t of tasklist(g.id).tasks as T[]) if (theirs(t)) out.push({ t, where: g.isPod || g.closed ? g.name || g.id : '#' + (g.name || g.id), open: () => go(`c/${enc(g.id)}/todo/${enc(t.id)}`), step: (a) => taskAction(g.id, t.id, a) })
  }
  return out
}
function personSub(x: Where): string {
  const { t } = x
  if (t.done) return `${x.where} · done ${when(doneBy(t)?.at ?? t.at)}`
  if (working(t)) return `${x.where} · on it since ${when(since(t))}`
  return x.where + (t.due ? ` · due ${dueWords(t.due)}` : '')
}

/** u/<id>/todos (beside the profile's place on a laptop: …/u/<id>/todos): one person's or agent's to-dos,
 *  only what I can see; New to-do for them goes in my DM with them, already on them. */
export function PersonTodosColumn({ id, backTo }: { id: string; backTo: string }) {
  useVersion()
  useNow()
  const pk = pubOf(id)
  if (!pk) return <div className="screen"><Bar title="To-dos" onClose={() => back(backTo)} label="Back" /><div className="empty">This link doesn't point to a person.</div></div>
  const list = personTodos(pk)
  const byId = new Map(list.map((x) => [x.t.id, x]))
  const tasks = list.map((x) => x.t)
  const d = dayOf(tasks, pk)
  const agent = isAgent(pk)
  const row = (t: T) => { const x = byId.get(t.id)!; return <Row key={t.id} t={t} sub={personSub(x)} onOpen={x.open} onTap={x.step} /> }
  return (
    <div className="screen tcol" aria-label="To-dos">
      <Bar title="To-dos" sub={displayName(pk)} onClose={() => back(backTo)} label="Back" />
      <div className="tc-hd">
        <span className="rg"><Ring frac={d.total ? d.done / d.total : 0} size={48} agent={agent} /><Avatar pubkey={pk} size={40} /></span>
        <span><b>{displayName(pk)}</b><small>{d.done} of {d.total} done today{pk === me() ? '' : ' · only what you can see'}</small></span>
      </div>
      <div className="scroll tc-sc">
        {tasks.length === 0 ? <div className="tc-emp"><b>No to-dos</b>{pk === me() ? 'Nothing is on you.' : `Nothing is on ${first(pk)} where you can see.`}</div> : <Blocks s={sections(tasks)} row={row} />}
      </div>
      {pk !== me() && <TodoComposer placeholder={agent ? 'New to-do' : `New to-do for ${first(pk)}`}
        onSend={async (text, files, step) => { await sendConvTodoWithFiles('n:' + pk, text, files, pk, step) }} />}
    </div>
  )
}
function pubOf(id: string): string | undefined {
  if (/^[0-9a-f]{64}$/.test(id)) return id
  try { const d = nip19.decode(id); return d.type === 'npub' ? (d.data as string) : undefined } catch { return undefined }
}

/** A profile's To-dos card (todo-column/phone-profile): at most 3 rows (working on now first, then on
 *  it, then done lately), then All to-dos with the day's count. Nothing when there are none. */
export function ProfileTodos({ pk, to, always = false }: { pk: string; to: string; /** an agent: the section even when empty */ always?: boolean }) {
  const list = personTodos(pk)
  if (!list.length && always) return (
    <section className="card profile-todos" aria-labelledby="profile-todos-h">
      <div className="hint card-title" id="profile-todos-h">To-dos</div>
      <div className="sm2 la-empty">Nothing on it right now</div>
    </section>
  )
  if (!list.length) return null
  const s = sections(list.map((x) => x.t))
  const byId = new Map(list.map((x) => [x.t.id, x]))
  const pickd: { t: T; head: string }[] = [...s.now.map((t) => ({ t, head: 'Working on now' })), ...s.next.map((t) => ({ t, head: 'On it' })), ...s.today.map((t) => ({ t, head: 'Done lately' }))].slice(0, 3)
  const d = dayOf(list.map((x) => x.t), pk)
  let last = ''
  return (
    <section className="card profile-todos" aria-labelledby="profile-todos-h">
      <div className="hint card-title" id="profile-todos-h">To-dos</div>
      {pickd.map(({ t, head }) => {
        const x = byId.get(t.id)!
        const h = head !== last ? head : ''
        last = head
        const line = t.done ? `${x.where} · today ${fmtTime(doneBy(t)?.at ?? t.at)}` : working(t) ? `${x.where} · working on it · since ${when(since(t))}` : `${x.where} · up next`
        return <div key={t.id}>{h && <div className="pt-sub">{h}</div>}
          <button type="button" className={'row pt-row' + (t.done ? ' done' : '')} onClick={x.open}><TodoStateIcon state={t.done ? 'done' : working(t) ? 'on' : 'open'} /><span className="t"><b>{t.title}</b><small>{line}</small></span><ChevronRightIcon /></button></div>
      })}
      <button type="button" className="row pt-row pt-all" onClick={() => go(to)}><TodoIcon /><span className="t"><b>All to-dos</b><small>{d.done} of {d.total} done today</small></span><ChevronRightIcon /></button>
    </section>
  )
}

// ---- one to-do (todo-column/todo) -----------------------------------------------------------------
/** what a version of the to-do carried: its pictures and files, by rumor (the 2100 and each 1010), in order */
function versions(conv: Conv, id: string) {
  return dmTodoRumors(conv).filter((r) => (r.kind === 2100 && r.id === id) || (r.kind === 1010 && r.tags.some((x) => x[0] === 'e' && x[1] === id)))
    .sort((a, b) => a.created_at - b.created_at || (a.id < b.id ? -1 : 1))
}
const filesOfVersion = (r: { tags: string[][] }) => r.tags.filter((x) => x[0] === 'imeta')
function countWords(l: string[][]): string {
  const pics = l.filter(isImage).length, other = l.length - pics
  const p = pics ? (pics === 1 ? 'a picture' : `${pics} pictures`) : '', f = other ? (other === 1 ? 'a file' : `${other} files`) : ''
  return [p, f].filter(Boolean).join(' and ')
}
/** a ✎ line's words for an edit (CH-106): "renamed it", "changed the due date to Saturday", "added 3 pictures and a file" */
export function editWords(e: TodoEdit, before?: string[][], after?: string[][]): string[] {
  const out: string[] = []
  if (e.changed.includes('title')) out.push('renamed it')
  if (e.changed.includes('description')) out.push(e.cleared ? 'removed the description' : 'changed the description')
  if (e.changed.includes('due')) out.push(e.due ? `changed the due date to ${dueLong(e.due)}` : 'removed the due date')
  if (e.changed.includes('files')) {
    const url = (m: string[]) => imetaFields(m).url
    const was = new Set((before ?? []).map(url)), now = new Set((after ?? []).map(url))
    const added = (after ?? []).filter((m) => !was.has(url(m))), removed = (before ?? []).filter((m) => !now.has(url(m)))
    if (added.length) out.push('added ' + countWords(added))
    if (removed.length) out.push('removed ' + countWords(removed))
    if (!added.length && !removed.length) out.push('changed its pictures and files')
  }
  return out
}
/** each kept edit of T with the files before and after it (for its words) */
export function editsOf(conv: Conv, t: T): { e: TodoEdit; before: string[][]; after: string[][]; title: string }[] {
  const vs = versions(conv, t.id)
  return (t.edits ?? []).map((e) => {
    const i = vs.findIndex((r) => r.kind === 1010 && r.pubkey === e.who && r.created_at === e.at)
    return { e, before: i > 0 ? filesOfVersion(vs[i - 1]) : [], after: i >= 0 ? filesOfVersion(vs[i]) : [], title: i >= 0 ? titleAndFiles(vs[i]).title : t.title }
  })
}

/** a field in place (todo-desc-edit): Cancel and Save; Save locks and shows Saving… */
function InPlace({ label, value, max, single, onCancel, onSave }: { label: string; value: string; max: number; single?: boolean; onCancel: () => void; onSave: (v: string) => Promise<unknown> }) {
  const [v, setV] = useState(value)
  const [saving, setSaving] = useState(false)
  const [err, setErr] = useState('')
  const save = async () => { if (saving) return; if (single && !v.trim()) return; setSaving(true); setErr(''); try { await onSave(v.trim()) } catch (e) { setErr(plainError(e)); setSaving(false) } }
  const keys = (e: React.KeyboardEvent) => { if (e.key === 'Escape') onCancel(); else if (e.key === 'Enter' && (single || e.metaKey || e.ctrlKey)) { e.preventDefault(); void save() } }
  return (
    <div className={'tc-inplace' + (single ? ' one' : '')}>
      {single ? <input aria-label={label} value={v} maxLength={max} autoFocus disabled={saving} onChange={(e) => setV(e.target.value)} onKeyDown={keys} />
        : <textarea aria-label={label} value={v} maxLength={max} autoFocus rows={4} disabled={saving} onChange={(e) => setV(e.target.value)} onKeyDown={keys} />}
      {err && <p className="error" role="alert">{err}</p>}
      <div className="tc-ipb"><button type="button" className="cx" onClick={onCancel} disabled={saving}>Cancel</button><button type="button" className="sv" onClick={() => void save()} disabled={saving || (single && !v.trim())}>{saving ? 'Saving…' : 'Save'}</button></div>
    </div>
  )
}

function TodoScreen({ conv, t, onBack }: { conv: Conv; t: T; onBack: () => void }) {
  const [open, setOpen] = useState(false)
  const [more, setMore] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [sheet, setSheet] = useState<'' | 'status' | 'who' | 'due' | 'add'>('')
  const [viewing, setViewing] = useState(-1)
  const [fileMenu, setFileMenu] = useState<string[] | null>(null)
  const [busy, setBusy] = useState('')
  const [err, setErr] = useState('')
  const [recording, setRecording] = useState(false)
  const [moving, setMoving] = useState(false)
  const [copied, setCopied] = useState(false)
  /** CH-109: moved away (or on its way): readable, nothing more */
  const ro = !!t.moved || !!movingTo(t.id)
  const files = t.files ?? []
  const pics = files.filter(isImage), others = files.filter((m) => !isImage(m))
  const act = (action: string, more2: string[][] = []) => sendConvTodo(conv, 2101, [['e', t.id], ['action', action], ...more2])
  /** CH-106: the whole new version (1010): title, due, description (CH-108), imeta: what is not changed is kept */
  const edit = (v: { due?: number | null; files?: string[][]; title?: string; description?: string }) => {
    const due = v.due === undefined ? t.due : v.due ?? undefined
    const desc = (v.description ?? t.description ?? '').trim().slice(0, DESCRIPTION_MAX)
    return sendConvTodo(conv, 1010, [['e', t.id], ['k', '2100'], ...(due ? [['due', String(due)]] : []), ...(desc ? [['description', desc]] : []), ...(v.files ?? files)], v.title ?? t.title)
  }
  const [editing, setEditing] = useState<'' | 'title' | 'description'>('')
  const run = async (label: string, f: () => Promise<unknown>) => { setErr(''); setBusy(label); try { await f() } catch (e) { setErr(plainError(e)) } finally { setBusy('') } }
  const addFiles = (fs: File[]) => run('Adding…', async () => {
    // the files go on the to-do: sealed and uploaded as for a new one, then a 1010 with the old and new imeta
    const more2 = await sealTodoFiles(fs, setBusy)
    await edit({ files: [...files, ...more2] })
  })
  const status = working(t) ? 'Working on it' : t.done ? 'Done' : t.assignee ? 'Up next' : 'Open'
  const sumLine = [t.assignee ? (t.assignee === me() ? 'You' : displayName(t.assignee).split(' ')[0]) : 'Nobody yet', working(t) ? 'working on it' : t.done ? 'done' : t.assignee ? 'up next' : '', t.due ? `due ${dueWords(t.due)}` : ''].filter(Boolean).join(' · ')
  const vs = editsOf(conv, t)
  type Item = { at: number; key: string; node: JSX.Element }
  const feed: Item[] = []
  const name = (pk: string) => (pk === me() ? 'You' : displayName(pk))
  for (const h of t.history) {
    const w = h.what === 'created' ? 'made it' : h.what === 'claim' ? 'took it' : h.what === 'assign' && h.text ? (h.text === h.who ? 'took it' : <>gave it to <b>{name(h.text)}</b></>)
      : h.what === 'unassign' || h.what === 'unclaim' ? 'left it to nobody' : h.what === 'working' ? 'started it' : h.what === 'done' ? 'marked it done' : h.what === 'undone' ? 'opened it again' : null
    if (w) feed.push({ at: h.at, key: `h${h.at}${h.what}${h.who}`, node: <div className="tc-ev"><TodoStateIcon state={h.what === 'done' ? 'done' : h.what === 'working' ? 'on' : 'open'} /><span><b>{name(h.who)} {w}</b><small>{when(h.at)}</small></span></div> })
  }
  if (t.movedFrom) { const i = feed.findIndex((x) => x.key.startsWith(`h${t.at}created`)); if (i >= 0) feed.splice(i, 1) }
  else if (!t.history.some((h) => h.what === 'created')) feed.push({ at: t.at, key: 'made', node: <div className="tc-ev"><TodoStateIcon state="open" /><span><b>{name(t.author)} made it</b><small>{when(t.at)}</small></span></div> })
  for (const { e, before, after } of vs) for (const w of editWords(e, before, after)) feed.push({ at: e.at, key: `e${e.at}${e.who}${w}`, node: <div className="tc-ev edit"><PencilIcon /><span><b>{name(e.who)} {w}</b><small>{when(e.at)}</small></span></div> })
  t.comments.forEach((c, i) => feed.push({ at: c.at, key: 'c' + i, node: <div className="tc-cm"><Avatar pubkey={c.author} size={28} /><span><b>{name(c.author)}</b><small>{when(c.at)}</small>{c.text && <p>{c.text}</p>}{c.files?.length ? <TodoExtras files={c.files} /> : null}</span></div> }))
  feed.sort((a, b) => a.at - b.at)
  const place = peers(conv).length > 1 ? convName(conv) : `DM with ${displayName(peers(conv)[0] ?? '')}`
  if (moving && !ro) return <MoveColumn from={{ k: 'conv', conv }} t={t} onBack={() => setMoving(false)} onMoved={(path) => { setMoving(false); if (path) go(path) }} />
  return (
    <div className="screen tcol tc-todo" aria-label="To-do">
      <Bar title="To-do" sub={place} onClose={onBack} label="Back to the to-dos"
        right={ro ? <span className="icon-btn" aria-hidden="true" /> : <button className="icon-btn" aria-label="More" aria-expanded={more} onClick={() => setMore(!more)}><MoreIcon /></button>} />
      {more && !ro && <div className="tc-menu" role="menu">
        <button role="menuitem" onClick={() => { setMore(false); setMoving(true) }}><ArrowIcon /> Move to…</button>
        <button role="menuitem" onClick={() => { void navigator.clipboard?.writeText(`${location.origin}${location.pathname}#/dm/${enc(conv)}/todos/${enc(t.id)}`).then(() => { setCopied(true); setTimeout(() => { setCopied(false); setMore(false) }, 1200) }, () => setMore(false)) }}><LinkIcon /> {copied ? 'Link copied' : 'Copy link'}</button>
        {t.author === me() && <button role="menuitem" className="danger" onClick={() => { setMore(false); setDeleting(true) }}><TrashIcon /> Delete</button>}
      </div>}
      <div className="scroll tc-sc">
        <div className="tc-t1">
          {ro ? <span className={'tc-check' + (t.done ? ' on' : '')}><TodoStateIcon state={t.done ? 'done' : working(t) ? 'on' : 'open'} /></span>
            : <Btn className={'tc-check' + (t.done ? ' on' : '')} aria-label={t.done ? `Mark “${t.title}” as not done` : `Mark “${t.title}” as done`} aria-pressed={t.done} onClick={() => act(t.done ? 'undone' : 'done')}>
            <TodoStateIcon state={t.done ? 'done' : working(t) ? 'on' : 'open'} />
          </Btn>}
          {ro ? <div className="tc-title"><h2>{t.title}</h2></div> : editing !== 'title' && <button type="button" className="tc-title" aria-label={`Rename “${t.title}”`} onClick={() => setEditing('title')}><h2>{t.title}</h2></button>}
        </div>
        <MovedBar t={t} />
        {editing === 'title' && !ro && <InPlace label="Title" value={t.title} max={300} single onCancel={() => setEditing('')} onSave={async (v) => { if (v && v !== t.title) await edit({ title: v }); setEditing('') }} />}
        {ro ? <div className="tc-sum">{t.assignee ? <Avatar pubkey={t.assignee} size={22} /> : <span className="mav none" />}<span>{sumLine}</span></div>
          : <button type="button" className={'tc-sum' + (open ? ' in' : '')} aria-expanded={open} onClick={() => setOpen(!open)}>
          {t.assignee ? <Avatar pubkey={t.assignee} size={22} /> : <span className="mav none" />}<span>{sumLine}</span>{open ? <ChevronUpIcon /> : <ChevronDownIcon />}
        </button>}
        {open && !ro && <div className="tc-kv">
          <button type="button" onClick={() => setSheet('status')}><span>Status</span><b>{status}</b><ChevronRightIcon /></button>
          <button type="button" onClick={() => setSheet('who')}><span>On it</span><b>{t.assignee ? <><Avatar pubkey={t.assignee} size={20} />{displayName(t.assignee)}</> : 'Nobody yet'}</b><ChevronRightIcon /></button>
          <button type="button" onClick={() => setSheet('due')}><span>Due</span><b>{t.due ? dueLong(t.due) : 'No due date'}</b><ChevronRightIcon /></button>
          <button type="button" onClick={() => setMoving(true)}><span>In</span><b>{place}</b><ChevronRightIcon /></button>
        </div>}
        {/* CH-108 (todo-column/todo-desc-edit): anyone who may do it edits it in place */}
        {ro ? (t.description ? <div className="tc-desc"><span>{t.description}</span></div> : null)
          : editing === 'description' ? <InPlace label="Description" value={t.description ?? ''} max={DESCRIPTION_MAX} onCancel={() => setEditing('')} onSave={async (v) => { if (v !== (t.description ?? '')) await edit({ description: v }); setEditing('') }} />
          : t.description ? <button type="button" className="tc-desc" aria-label="Edit the description" onClick={() => setEditing('description')}><span>{t.description}</span><PencilIcon /></button>
          : <button type="button" className="tc-desc ph" onClick={() => setEditing('description')}><PencilIcon /> Add a description</button>}
        {pics.length > 0 && <div className="tc-grid">
          {pics.map((m, i) => <Pic key={imetaFields(m).url} imeta={m} onClick={() => setViewing(i)} label={`Open picture ${i + 1} of ${pics.length}`} />)}
          {!ro && <button type="button" className="tc-pic tc-add" onClick={() => setSheet('add')} aria-label="Add a picture or a file"><PlusIcon /><span>Add</span></button>}
        </div>}
        {others.map((m) => { const f = imetaFields(m); const nm = fileName(m); return (
          <div key={f.url} className="tc-file"><span className="tfi">{(nm.split('.').pop() || 'file').slice(0, 4).toUpperCase()}</span>
            <span className="tfn"><b>{nm}</b><span>{(f.m ?? '').split('/').pop()?.toUpperCase()}{f.size ? ` · ${Math.max(1, Math.round(Number(f.size) / 1000))} KB` : ''}</span></span>
            {!ro && <button type="button" className="icon-btn" aria-label={`More for ${nm}`} onClick={() => setFileMenu(m)}><MoreIcon /></button>}</div>) })}
        {!pics.length && !ro && <button type="button" className="tc-ph" onClick={() => setSheet('add')}><PlusIcon /> Add a picture or a file</button>}
        {busy && <p className="hint" role="status">{busy}</p>}
        {err && <p className="error" role="alert">{err}</p>}
        <div className="tc-feed">{t.movedFrom && <MovedHere t={t} />}{feed.map((x) => <div key={x.key}>{x.node}</div>)}</div>
      </div>
      {ro ? <MovedFoot /> : <TodoComposer placeholder="Comment" files={false} max={2000} what="comment" onSend={async (text) => { await sendConvTodo(conv, 2103, [['e', t.id]], text) }} />}
      {sheet === 'add' && <AttachSheet onFiles={(fs) => void addFiles(fs)} onRecord={() => setRecording(true)} onClose={() => setSheet('')} />}
      {recording && <DmRecordSheet conv="" onClose={() => setRecording(false)} onSend={async (f) => { setRecording(false); await addFiles([f]) }} />}
      {sheet === 'status' && <Sheet title="Status" onClose={() => setSheet('')}>
        <div className="act-group">
          <Btn className="act" onClick={async () => { if (t.done) await act('undone'); else if (working(t)) await act('idle'); setSheet('') }}><span>{t.assignee ? 'Up next' : 'Open'}<small>Not started</small></span></Btn>
          <Btn className="act" onClick={async () => { if (t.done) await act('undone'); if (t.assignee !== me()) await act('claim'); await act('working'); setSheet('') }}><span>Working on it<small>{t.assignee && t.assignee !== me() ? `You take it from ${displayName(t.assignee)}` : 'You are on it now'}</small></span></Btn>
          <Btn className="act" onClick={async () => { await act('done'); setSheet('') }}><span>Done</span></Btn>
        </div>
      </Sheet>}
      {sheet === 'who' && <Sheet title="Who is on it" onClose={() => setSheet('')}>
        <div className="dmt-pick">
          {[me(), ...peers(conv)].map((p) => <Btn key={p} className={'dmt-pick-row' + (t.assignee === p ? ' on' : '')} onClick={async () => { if (p === me()) await act('claim'); else await act('assign', [['to', p]]); setSheet('') }}>
            <Avatar pubkey={p} size={28} /><span className="t"><b>{p === me() ? `Me · ${displayName(p)}` : displayName(p)}</b></span>{t.assignee === p && <span aria-hidden="true">✓</span>}</Btn>)}
          <Btn className={'dmt-pick-row' + (!t.assignee ? ' on' : '')} onClick={async () => { if (t.assignee) await act('unassign', [['to', t.assignee]]); setSheet('') }}><span className="dmt-nobody" aria-hidden="true">–</span><span className="t"><b>Nobody</b><small>Anyone of you can take it</small></span>{!t.assignee && <span aria-hidden="true">✓</span>}</Btn>
        </div>
      </Sheet>}
      {sheet === 'due' && <DueSheet due={t.due} onClose={() => setSheet('')} onSave={async (d) => { await edit({ due: d }); setSheet('') }} />}
      {fileMenu && <Sheet title={imetaFields(fileMenu).alt || 'File'} onClose={() => setFileMenu(null)}>
        <div className="act-group">
          <button className="act" onClick={() => { const m = fileMenu; setFileMenu(null); void todoFileUrl(m).then((u) => { const a = document.createElement('a'); a.href = u; a.target = '_blank'; a.download = imetaFields(m).alt || 'file'; a.click() }, (e) => setErr(plainError(e))) }}><span>Open</span></button>
          {typeof navigator.share === 'function' && <button className="act" onClick={() => { const m = fileMenu; setFileMenu(null); void todoFileUrl(m).then(async (u) => { const b = await (await fetch(u)).blob(); await navigator.share({ files: [new File([b], imetaFields(m).alt || 'file', { type: b.type })] }) }).catch(() => {}) }}><span>Share</span></button>}
          <Btn className="act danger" onClick={async () => { const m = fileMenu; setFileMenu(null); await run('Removing…', () => edit({ files: files.filter((x) => x !== m) })) }}><span>Remove from the to-do</span></Btn>
        </div>
      </Sheet>}
      {viewing >= 0 && pics[viewing] && <PhotoView title={t.title} pics={pics} i={viewing} onIndex={setViewing} onClose={() => setViewing(-1)}
        onRemove={async (m) => { await edit({ files: files.filter((x) => x !== m) }); setViewing(-1) }} />}
      {deleting && <ConfirmSheet title="Delete this to-do?" danger confirmLabel="Delete" onClose={() => setDeleting(false)} onConfirm={async () => { await act('delete'); setDeleting(false); onBack() }}><p>It goes for everyone in this conversation.</p></ConfirmSheet>}
    </div>
  )
}

function DueSheet({ due, onClose, onSave }: { due?: number; onClose: () => void; onSave: (d: number | null) => Promise<void> }) {
  const iso = (s: number) => { const d = new Date(s * 1000); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }
  const [v, setV] = useState(due ? iso(due) : '')
  const secs = (s: string) => { const t = new Date(s + 'T12:00:00'); return Number.isNaN(+t) ? null : Math.floor(+t / 1000) }
  return (
    <Sheet title="Due" onClose={onClose}>
      <label className="field"><span>Due</span><input className="input" type="date" aria-label="Due" value={v} onChange={(e) => setV(e.target.value)} /></label>
      <div className="row-btns two">
        <Btn className="btn" disabled={!v || secs(v) === (due ?? null)} onClick={() => onSave(secs(v))}>Save</Btn>
        {due ? <Btn className="btn ghost" onClick={() => onSave(null)}>No due date</Btn> : <button className="btn ghost" onClick={onClose}>Cancel</button>}
      </div>
    </Sheet>
  )
}

/** A picture full screen (todo-column/todo-photo): ‹, its place in the row, the next with the arrows
 *  (or a swipe); the bin removes it from the to-do (asked first, then Removing…). */
function PhotoView({ title, pics, i, onIndex, onClose, onRemove }: { title: string; pics: string[][]; i: number; onIndex: (i: number) => void; onClose: () => void; onRemove: (m: string[]) => Promise<void> }) {
  const [asking, setAsking] = useState(false)
  const x0 = useRef<number | null>(null)
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); if (e.key === 'ArrowRight' && i < pics.length - 1) onIndex(i + 1); if (e.key === 'ArrowLeft' && i > 0) onIndex(i - 1) }
    addEventListener('keydown', k); return () => removeEventListener('keydown', k)
  }, [i, pics.length])
  return (
    <div className="tc-view" role="dialog" aria-label={`Picture ${i + 1} of ${pics.length}`}
      onPointerDown={(e) => { x0.current = e.clientX }} onPointerUp={(e) => { if (x0.current === null) return; const dx = e.clientX - x0.current; x0.current = null; if (dx < -50 && i < pics.length - 1) onIndex(i + 1); if (dx > 50 && i > 0) onIndex(i - 1) }}>
      <div className="tc-vbar">
        <button className="icon-btn" aria-label="Close the picture" onClick={onClose}>‹</button>
        <h1>{title}<small>{i + 1} of {pics.length}</small></h1>
        <button className="icon-btn" aria-label="Remove the picture" onClick={() => setAsking(true)}><TrashIcon /></button>
      </div>
      <div className="tc-vimg"><Pic key={i} imeta={pics[i]} /></div>
      {pics.length > 1 && <div className="tc-dots" aria-hidden="true">{pics.map((_, j) => <i key={j} className={j === i ? 'on' : ''} />)}</div>}
      {asking && <ConfirmSheet title="Remove this picture?" danger confirmLabel="Remove" onClose={() => setAsking(false)} onConfirm={async () => { await onRemove(pics[i]); setAsking(false) }}><p>It goes from the to-do for everyone in this conversation.</p></ConfirmSheet>}
    </div>
  )
}

/** a conversation's ✎ lines for the feed (CH-106), one per changed field: "Ana changed the due date of
 *  Fix the shed door to Saturday", "Lina renamed a to-do to Buy 40 tea lights" */
export function convEditLines(conv: Conv, tasks: T[]): { at: number; key: string; node: JSX.Element }[] {
  const out: { at: number; key: string; node: JSX.Element }[] = []
  for (const t of tasks) for (const { e, before, after, title } of editsOf(conv, t)) {
    const who = e.who === me() ? 'You' : displayName(e.who)
    const b = <b>{title}</b> // the to-do as that version named it
    for (const w of editWords(e, before, after)) {
      const m = /^(changed the due date) (to .*)$/.exec(w) ?? /^(added|removed) (.*)$/.exec(w)
      const words = w === 'renamed it' ? <>renamed a to-do to {b}</> : w === 'removed the due date' ? <>removed the due date of {b}</>
        : w === 'changed the description' || w === 'removed the description' ? <>{w} of {b}</>
        : m && m[1] === 'changed the due date' ? <>changed the due date of {b} {m[2]}</> : m ? <>{m[1]} {m[2]} {m[1] === 'added' ? 'to' : 'from'} {b}</> : <>{w.replace(/ it$/, '')} {b}</>
      out.push({ at: e.at, key: `${t.id}-edit-${e.at}-${e.who}-${w}`, node: <div className="dmt-line edit"><PencilIcon /><span>{who} {words}</span><time>{fmtTime(e.at)}</time></div> })
    }
  }
  return out
}

/** CH-109: what a to-do carries beyond its title, read-only (a channel's to-do screen: a to-do must not
 *  lose what it shows by being moved): its due date, its description, its pictures and files. */
export function TodoExtras({ due, description, files }: { due?: number; description?: string; files: string[][] }) {
  const pics = files.filter(isImage), others = files.filter((m) => !isImage(m))
  const open = (m: string[]) => void todoFileUrl(m).then((u) => { const a = document.createElement('a'); a.href = u; a.target = '_blank'; a.rel = 'noopener'; a.download = imetaFields(m).alt || 'file'; a.click() }, () => {})
  if (!due && !description && !files.length) return null
  return (
    <div className="tc-extras">
      {due ? <p className="tc-due">Due {dueLong(due)}</p> : null}
      {description ? <div className="tc-desc"><span>{description}</span></div> : null}
      {pics.length > 0 && <div className="tc-grid">{pics.map((m, i) => <Pic key={imetaFields(m).url} imeta={m} onClick={() => open(m)} label={`Open picture ${i + 1} of ${pics.length}`} />)}</div>}
      {others.map((m) => { const f = imetaFields(m); const nm = fileName(m); return (
        <button key={f.url} type="button" className="tc-file" onClick={() => open(m)} aria-label={`Open ${nm}`}><span className="tfi">{(nm.split('.').pop() || 'file').slice(0, 4).toUpperCase()}</span>
          <span className="tfn"><b>{nm}</b><span>{(f.m ?? '').split('/').pop()?.toUpperCase()}{f.size ? ` · ${Math.max(1, Math.round(Number(f.size) / 1000))} KB` : ''}</span></span></button>) })}
    </div>
  )
}
