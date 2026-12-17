// CH-109: moving a to-do (boards todo-column/todo-move, -move-confirm, -move-moving, -moved-old,
// -moved-old-private, -moved-new). "Move to" is its own column in the to-do's place: where it is now,
// Just me, then the channels, groups and conversations I can write in, searchable. Leaving an encrypted
// conversation asks first. The old place keeps a bar "Moved to #garden by Lina · 11:02" with Open (or just
// "Moved by Lina" when the new place is not everyone's to know); the new place's feed starts with
// "Lina moved this here from …".
import { useState } from 'react'
import { convName, peers, type Conv } from '../core/dm'
import { displayName, group, type Task } from '../core/model'
import { me } from '../core/sync'
import { useVersion } from '../core/store'
import { plainError } from '../core/net'
import { cancelMove, moveAsks, movePlaces, moveTodo, movingTo, sameWhere, type Movable, type Where } from '../core/todomove'
import { Avatar, Btn, ConfirmSheet, fmtTime, go } from './common'
import { HashIcon, SearchIcon } from './icons'

const enc = encodeURIComponent
export const ArrowIcon = () => <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6" /></svg>
const groupWords = (id: string) => { const g = group(id); return g ? (g.isPod || g.closed ? g.name || id : '#' + (g.name || id)) : '' }
/** A place as the wire names it ("h:<id>") in words: "#garden", a group's name; '' when this device doesn't know it. */
export const placeWords = (place: string) => (place.startsWith('h:') ? groupWords(place.slice(2)) : '')
const convWords = (c: Conv) => (peers(c).length > 1 ? convName(c) : displayName(peers(c)[0] ?? ''))
const whereWords = (w: Where) => (w.k === 'me' ? 'Just me' : w.k === 'conv' ? convWords(w.conv) : groupWords(w.id))
const firstName = (pk: string) => (pk === me() ? 'You' : displayName(pk).split(' ')[0])

/** The old place's bar under the title: moved (with Open when the new place is named and I can read it), or on its way. */
export function MovedBar({ t }: { t: Task }) {
  useVersion()
  const going = movingTo(t.id)
  if (!t.moved && going) return (
    <div className="tm-bar" role="status"><ArrowIcon /><span>Moving to <b>{groupWords(going)}</b>…</span>
      <Btn className="btn small ghost" onClick={async () => { await cancelMove(t.id) }}>Cancel</Btn></div>
  )
  if (!t.moved) return null
  const gid = t.moved.place.startsWith('h:') ? t.moved.place.slice(2) : '', g = gid ? group(gid) : undefined
  const name = gid ? groupWords(gid) : ''
  return (
    <div className="tm-bar" role="status"><ArrowIcon />
      <span>{name ? <>Moved to <b>{name}</b> by {firstName(t.moved.by)}</> : <>Moved by {firstName(t.moved.by)}</>} · {fmtTime(t.moved.at)}</span>
      {g && g.members.has(me()) && t.moved.id && <button type="button" className="btn small primary" onClick={() => go(`c/${enc(gid)}/todo/${enc(t.moved!.id)}`)}>Open</button>}
    </div>
  )
}
/** In place of the composer in the old place. */
export const MovedFoot = () => <p className="tm-foot">Moved: no new comments here.</p>
/** The new place's first feed line. */
export function MovedHere({ t }: { t: Task }) {
  if (!t.movedFrom) return null
  const from = t.movedFrom.place === '' ? 'your own to-dos' : placeWords(t.movedFrom.place) || 'a private conversation'
  return (
    <div className="tm-here"><span className="tm-dot" aria-hidden="true" /><span><b>{firstName(t.author)}</b> moved this here from {t.movedFrom.place === '' && t.author !== me() ? 'their own to-dos' : from}<small>{fmtTime(t.at)}</small></span>
      <p>Its earlier comments stay where they were.</p></div>
  )
}

/** The Move to column. FROM: where the to-do is now; onMoved: with the path of its new place when this device can open it. */
export function MoveColumn({ from, t, onBack, onMoved }: { from: Where; t: Movable; onBack: () => void; onMoved: (path: string | null) => void }) {
  useVersion()
  const [q, setQ] = useState('')
  const [ask, setAsk] = useState<Where | null>(null)
  const [busy, setBusy] = useState<Where | null>(null)
  const [err, setErr] = useState('')
  const p = movePlaces()
  const hit = (s: string) => !q.trim() || s.toLowerCase().includes(q.trim().toLowerCase())
  const run = async (to: Where) => {
    setAsk(null); setErr(''); setBusy(to)
    try { const r = await moveTodo(from, t, to); onMoved(r.path) } catch (e) { setErr(plainError(e)); setBusy(null) }
  }
  const pick = (to: Where) => { if (busy || sameWhere(from, to)) return; if (moveAsks(from, to)) setAsk(to); else void run(to) }
  const row = (to: Where, face: JSX.Element, title: string, sub: string) => {
    const cur = sameWhere(from, to), moving = !!busy && sameWhere(busy, to)
    return (
      <button key={to.k + ('id' in to ? to.id : 'conv' in to ? to.conv : '')} type="button" className={'tm-row' + (cur ? ' cur' : '')} disabled={!!busy || cur} aria-current={cur || undefined} aria-busy={moving || undefined} onClick={() => pick(to)}>
        <span className="tm-face">{face}</span>
        <span className="t"><b>{title}</b><small className={moving ? 'moving' : ''}>{moving ? 'Moving…' : sub}</small></span>
        {cur && <span className="tm-check" aria-hidden="true">✓</span>}{moving && <span className="spinner tm-spin" aria-hidden="true" />}
      </button>
    )
  }
  const people = (n: number) => `${n} ${n === 1 ? 'person' : 'people'}`
  const groupRow = (id: string, kind: 'Channel' | 'Group') => { const g = group(id); return row({ k: 'group', id }, kind === 'Channel' ? <span className="tm-hash"><HashIcon /></span> : <Avatar pubkey={[...(g?.members ?? [])].find((m) => m !== me()) ?? me()} size={32} />, groupWords(id), `${kind} · ${people(g?.members.size ?? 0)}`) }
  const convRow = (c: Conv) => row({ k: 'conv', conv: c }, <Avatar pubkey={peers(c)[0]} size={32} />, convWords(c), peers(c).length > 1 ? `Conversation · ${people(peers(c).length + 1)}` : 'Your DM')
  const now = from.k === 'me' ? null : from.k === 'conv' ? convRow(from.conv) : groupRow(from.id, group(from.id)?.isPod || group(from.id)?.closed ? 'Group' : 'Channel')
  const channels = p.channels.filter((id) => !(from.k === 'group' && from.id === id) && hit(groupWords(id)))
  const groups = p.groups.filter((id) => !(from.k === 'group' && from.id === id) && hit(groupWords(id)))
  const convs = p.convs.filter((c) => !(from.k === 'conv' && from.conv === c) && hit(convWords(c)))
  return (
    <div className="screen tcol tm" aria-label="Move to">
      <div className="topbar"><button className="icon-btn" aria-label="Back to the to-do" onClick={onBack} disabled={!!busy}>‹</button><h1>Move to<small>{t.title}</small></h1></div>
      <div className="scroll tc-sc">
        <label className="tm-search"><SearchIcon /><input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search conversations and channels" aria-label="Search conversations and channels" /></label>
        {err && <p className="error" role="alert">{err}</p>}
        {now && !q.trim() && <><h3 className="tm-h">Now in</h3>{now}</>}
        {from.k !== 'me' && hit('Just me') && <div className="tm-me">{row({ k: 'me' }, <Avatar pubkey={me()} size={32} />, 'Just me', 'A personal to-do, only you see it')}</div>}
        {channels.length > 0 && <><h3 className="tm-h">Channels</h3>{channels.map((id) => groupRow(id, 'Channel'))}</>}
        {groups.length > 0 && <><h3 className="tm-h">Groups</h3>{groups.map((id) => groupRow(id, 'Group'))}</>}
        {convs.length > 0 && <><h3 className="tm-h">Conversations</h3>{convs.map(convRow)}</>}
        {q.trim() && !channels.length && !groups.length && !convs.length && !hit('Just me') && <p className="hint tm-none">Nothing matches “{q.trim()}”.</p>}
        <p className="hint tm-hint">It stays the same to-do: who is on it, its files and due date come along. Its comments stay here; new ones go to the new place.</p>
      </div>
      {ask && <ConfirmSheet title={`Move to ${whereWords(ask)}?`} confirmLabel="Move" onClose={() => setAsk(null)} onConfirm={() => run(ask)}>
        <p>This to-do will leave this encrypted conversation. People in {whereWords(ask)} will be able to read it.</p>
      </ConfirmSheet>}
    </div>
  )
}
