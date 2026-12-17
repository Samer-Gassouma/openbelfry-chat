// Your belfry's events (UI-75, UI-83; Local first v21 section E): "‹belfry›" at the top of Messages,
// hidden until pulled down (laptop: always there), pinned with the clock while something waits to go,
// a red ! when something was refused (boards local/belfry-list-pull, -pending, -failed); opening it
// shows the event list in plain words, Mine by default, All events one tap away, encrypted events
// marked, contents never shown (local/belfry-events, -dark, -failed, -all, -laptop); an event's steps,
// Send now / Cancel, and "Show event payload" / "Show call payload" (local/belfry-raw, -raw-open).
import { useEffect, useRef, useState } from 'react'
import { NAME } from '../config'
import { belfryEvent, belfryEvents, belfrySummary, dismissLogged, type BelfryEvent } from '../core/belfryevents'
import { cancelHeld, discardDm, dmByRid, retryDm } from '../core/dm'
import { discardRefused } from '../core/localcalls'
import { dropOutbox, outboxItems, useVersion } from '../core/store'
import { retry, sendStep } from '../core/sync'
import { useCommunityName } from './community'
import { BellIcon, CalendarIcon, CheckIcon, ChevronRightIcon, GearIcon, LockIcon, MessageIcon, PencilIcon, PeopleIcon, AtIcon, PersonMinusIcon, PersonPlusIcon, ReplyIcon, SmilePlusIcon, TodoIcon, TrashIcon, VouchIcon, GlobeIcon } from './icons'
import { back, fmtTime, go, Sheet, useWide } from './common'
import { MarkIcon, type Mark } from './Sending'

const hm = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
const dayOf = (ms: number) => {
  const d = new Date(ms), t = new Date()
  const y = new Date(t); y.setDate(t.getDate() - 1)
  return d.toDateString() === t.toDateString() ? 'Today' : d.toDateString() === y.toDateString() ? 'Yesterday' : d.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'short' })
}

/** The mark of a row: ! refused; waiting: the clock (offline, or not tried yet) or one tick (going);
 *  sent and taken: one tick; a confirmed call or anything received: none. */
function markOf(r: BelfryEvent): Mark | undefined {
  if (r.state === 'failed') return 'failed'
  if (r.state === 'waiting') return navigator.onLine && r.items?.some((id) => sendStep(id)) ? 'one' : 'clock'
  return r.dir === 'out' && !r.call ? 'one' : undefined
}
const howLine = (r: BelfryEvent) => [r.dir === 'out' ? '↑ Sent' : '↓ Received', r.how, r.sealed, r.state === 'waiting' ? 'not sent yet' : ''].filter(Boolean).join(' · ')

// ---- kinds: an icon and a label each (Xavier, 10 Dec: an icon per kind, and a filter per kind) ----

type Ico = () => React.JSX.Element
const KINDS: Record<number, [string, Ico]> = {
  0: ['Profiles', AtIcon], 9: ['Messages', MessageIcon], 1111: ['Replies', ReplyIcon], 7: ['Reactions', SmilePlusIcon],
  5: ['Deletions', TrashIcon], 9000: ['People added', PersonPlusIcon], 9001: ['People taken out', PersonMinusIcon],
  9021: ['Requests to join', PersonPlusIcon], 9022: ['Leaving', PersonMinusIcon], 9002: ['Group settings', GearIcon], 9007: ['New groups', PeopleIcon],
  1985: ['Vouches and labels', VouchIcon], 2100: ['To-dos', TodoIcon], 2101: ['To-do changes', TodoIcon],
  31922: ['Calendar', CalendarIcon], 31923: ['Calendar', CalendarIcon], 30078: ['Settings and read marks', GearIcon],
  39000: ['Group records', PeopleIcon], 39001: ['Group records', PeopleIcon], 39002: ['Group records', PeopleIcon],
  38576: ['Read receipts', CheckIcon],
}
const ENC = new Set([4, 14, 1059, 1301, 8571, 8572, 8573, 8574])
/** A row's kind group: 'call', 'enc' (encrypted), the label for known kinds, or "kind N". */
function kindOf(r: BelfryEvent): { key: string; label: string; Icon: Ico } {
  if (r.call) return { key: 'call', label: 'Calls to the belfry', Icon: GlobeIcon }
  const k = Number(/kind (\d+)/.exec(r.how)?.[1] ?? NaN)
  if (r.sealed || ENC.has(k)) return { key: 'enc', label: 'Encrypted messages', Icon: LockIcon }
  const known = KINDS[k]
  if (known) return { key: known[0], label: known[0], Icon: known[1] }
  return { key: 'k' + k, label: Number.isNaN(k) ? 'Other' : `Kind ${k}`, Icon: PencilIcon }
}

// ---- the row in Messages -------------------------------------------------------------------------

/** "‹belfry›" in Messages: pinned while something waits or was refused, else shown when REVEALED (the
 *  pull) or on a laptop. */
export function BelfryRow({ revealed }: { revealed: boolean }) {
  useVersion()
  const community = useCommunityName(NAME)
  const wide = useWide()
  const s = belfrySummary()
  // hidden until pulled down on a phone, even when something waits or was refused: the Messages tab's
  // marks say so (Xavier, 10 Dec); a laptop has no pull: always there
  if (!revealed && !wide) return null
  const line = s.failed.length ? <><span className="bang" aria-hidden="true">!</span> {s.failed[0].why || s.failed[0].what}</>
    : s.waiting.length ? <><MarkIcon mark="clock" />{s.waiting.length} waiting · {s.waiting[0].what}</>
    : s.last ? <>{s.last.what}{s.last.call && s.last.state === 'done' ? ' · confirmed' : ''}</> : 'Everything this device sends to the belfry'
  return (
    <button className={'chan dm-row belfry-row' + (s.failed.length ? ' bad' : '')} onClick={() => go('belfry')} aria-label={`All messages sent to the Belfry (${community})${s.waiting.length ? `, ${s.waiting.length} waiting` : ''}${s.failed.length ? ', something was refused' : ''}`}>
      <span className="belfry-face" aria-hidden="true"><BellIcon /></span>
      <span className="t"><b>All messages sent to the Belfry</b><small className="belfry-line">{line}</small></span>
      <span className="dm-meta"><time>{s.last ? fmtTime(Math.floor(s.last.at / 1000)) : ''}</time></span>
    </button>
  )
}

/** The pull at the top of Messages (touch): drag down at the top, "↓ Release to show your belfry". */
export function usePullToReveal(scroller: React.RefObject<HTMLDivElement | null>) {
  const [revealed, setRevealed] = useState(false)
  const [pull, setPull] = useState(0)
  useEffect(() => {
    const el = scroller.current
    if (!el) return
    let y0: number | null = null
    const down = (e: TouchEvent) => { y0 = el.scrollTop <= 0 ? e.touches[0].clientY : null }
    const move = (e: TouchEvent) => { if (y0 === null) return; const d = e.touches[0].clientY - y0; setPull(d > 0 ? Math.min(d, 120) : 0) }
    const up = () => { setPull((p) => { if (p >= 60) setRevealed(true); return 0 }); y0 = null }
    el.addEventListener('touchstart', down, { passive: true })
    el.addEventListener('touchmove', move, { passive: true })
    el.addEventListener('touchend', up)
    return () => { el.removeEventListener('touchstart', down); el.removeEventListener('touchmove', move); el.removeEventListener('touchend', up) }
  }, [scroller])
  return { revealed, pull, reveal: () => setRevealed(true) }
}
export function PullHint({ pull }: { pull: number }) {
  if (!pull) return null
  return <div className="pull-hint" style={{ height: pull }} aria-hidden="true">{pull >= 60 ? '↓ Release to show your belfry' : '↓ Pull to show your belfry'}</div>
}

/** The Messages tab's marks: grey = waiting to go (told apart from unread), red ! = refused. */
import { belfryTab } from '../core/belfryevents'
export { belfryTab }

// ---- the list ------------------------------------------------------------------------------------

export function BelfryEventsScreen({ id }: { id?: string }) {
  useVersion()
  const community = useCommunityName(NAME)
  const wide = useWide()
  const [which, setWhich] = useState<'mine' | 'all' | 'waiting' | 'failed'>('mine')
  const [kind, setKind] = useState('')
  const s = belfrySummary()
  const base = which === 'waiting' ? s.waiting : which === 'failed' ? s.failed : belfryEvents(which)
  // the kinds in what is shown, with how many each (most first)
  const kinds = new Map<string, { label: string; n: number }>()
  for (const r of base) { const k = kindOf(r); const x = kinds.get(k.key); if (x) x.n++; else kinds.set(k.key, { label: k.label, n: 1 }) }
  const kindList = [...kinds.entries()].sort((a, b) => b[1].n - a[1].n)
  const rows = kind && kinds.has(kind) ? base.filter((r) => kindOf(r).key === kind) : base
  const sel = id ? belfryEvent(decodeURIComponent(id)) ?? s.failed.find((r) => r.id === decodeURIComponent(id)) : undefined
  const open = (r: BelfryEvent) => go('belfry/' + encodeURIComponent(r.id))
  const days: [string, BelfryEvent[]][] = []
  for (const r of rows) { const d = dayOf(r.at); const last = days.at(-1); if (last && last[0] === d) last[1].push(r); else days.push([d, [r]]) }
  const list = (
    <div className="screen belfry-events">
      <div className="topbar">
        <button className="icon-btn" aria-label="Back" onClick={() => back('dm')}>‹</button>
        <h1>All messages sent to the Belfry<small>{community}</small></h1>
      </div>
      <div className="scroll">
        <p className="hint pad-x belfry-intro">Every event this {wide ? 'computer' : 'phone'} sent to your belfry or received from it, in plain words. Tap one for its steps and payload.</p>
        <div className="chips pad-x" role="tablist">
          <button type="button" role="tab" className={'chip' + (which === 'mine' ? ' on' : '')} aria-selected={which === 'mine'} onClick={() => setWhich('mine')}>Mine</button>
          <button type="button" role="tab" className={'chip' + (which === 'all' ? ' on' : '')} aria-selected={which === 'all'} onClick={() => setWhich('all')}>All events</button>
          {s.failed.length > 0 ? <button type="button" role="tab" className={'chip bad' + (which === 'failed' ? ' on' : '')} aria-selected={which === 'failed'} onClick={() => setWhich('failed')}>Failed <u>{s.failed.length}</u></button>
            : s.waiting.length > 0 && <button type="button" role="tab" className={'chip' + (which === 'waiting' ? ' on' : '')} aria-selected={which === 'waiting'} onClick={() => setWhich('waiting')}>Waiting <u>{s.waiting.length}</u></button>}
        </div>
        {kindList.length > 1 && <div className="chips pad-x kind-chips" role="tablist" aria-label="Kinds">
          {kindList.map(([k, x]) => <button key={k} type="button" role="tab" className={'chip' + (kind === k ? ' on' : '')} aria-selected={kind === k} onClick={() => setKind(kind === k ? '' : k)}>{x.label} <u>{x.n}</u></button>)}
        </div>}
        {!rows.length && <div className="empty">{which === 'failed' ? 'Nothing was refused.' : which === 'waiting' ? 'Nothing waits to go.' : 'Nothing yet.'}</div>}
        {days.map(([d, list]) => (
          <div key={d}>
            <div className="section-title"><span className="lbl">{d}</span></div>
            <div className="lg-list">{list.map((r) => {
              const m = markOf(r)
              const k = kindOf(r)
              return (
                <button key={r.id} type="button" className={'lg' + (sel?.id === r.id ? ' on' : '')} onClick={() => open(r)}>
                  <span className="di" title={k.label} aria-hidden="true"><k.Icon /></span>
                  <span className="rt"><span className="t1">{r.what}</span><span className={'t2' + (r.state === 'failed' ? ' r' : '')}>{r.state === 'failed' ? `Refused: ${r.why || 'the belfry said no'}` : howLine(r)}</span></span>
                  <span className="tm">{hm(r.at)}<span className={'mk ' + (m ?? 'none')}>{m && <MarkIcon mark={m} />}</span></span>
                </button>
              )
            })}</div>
          </div>
        ))}
      </div>
    </div>
  )
  // a wide screen: the list is one column; the event opens as the next column, on a click (App.tsx: BelfryEventPane)
  if (wide) return list
  return <>{list}{sel && <Sheet title={titleOf(sel)} hideTitle onClose={() => back('belfry')}><EventDetail r={sel} onDone={() => back('belfry')} /></Sheet>}</>
}

// ---- one event --------------------------------------------------------------------------------

/** A wide screen: the event's steps and payload as the column right of the list (✕ closes it). */
export function BelfryEventPane({ id }: { id: string }) {
  useVersion()
  const key = (() => { try { return decodeURIComponent(id) } catch { return id } })()
  const r = belfryEvent(key) ?? belfrySummary().failed.find((x) => x.id === key)
  return (
    <div className="screen belfry-pane">
      <div className="topbar"><h1>{r ? titleOf(r) : 'Event'}</h1><button className="icon-btn" aria-label="Close" title="Close" onClick={() => back('belfry')}>✕</button></div>
      <div className="scroll">{r ? <EventDetail r={r} onDone={() => back('belfry')} /> : <div className="empty">This event isn’t here any more.</div>}</div>
    </div>
  )
}

const titleOf = (r: BelfryEvent) => (r.state === 'failed' ? 'Refused' : r.state === 'waiting' ? 'Not sent yet' : r.dir === 'in' ? 'Received' : r.call ? 'Confirmed' : 'At the belfry')

/** Cancel: what the screen showed goes back (the message, the decision, the new value). */
async function cancel(r: BelfryEvent) {
  if (r.id.startsWith('dm:')) {
    const rid = r.id.slice(3)
    if (!(await cancelHeld(rid))) await discardDm(rid)
    return
  }
  for (const id of r.items ?? []) await dropOutbox(id)
  if (r.id.startsWith('log:')) { if (r.key === 'username') await discardRefused(); dismissLogged(r.id) }
}
async function sendNow(r: BelfryEvent) {
  if (r.id.startsWith('dm:')) { const d = dmByRid(r.id.slice(3)); if (d) await retryDm(d); return }
  for (const id of r.items ?? []) if (outboxItems().some((o) => o.localId === id)) await retry(id)
}

export function EventDetail({ r, onDone }: { r: BelfryEvent; onDone?: () => void }) {
  const [raw, setRaw] = useState(false)
  const [copied, setCopied] = useState(false)
  const m = markOf(r) ?? 'one'
  const p = r.payload()
  const text = p.call ? `${p.call.method} ${p.call.path}\n${JSON.stringify(p.call.body, null, 2)}` : JSON.stringify(p.event, null, 2)
    + (r.answer ? `\n\nThe belfry answered: ${r.answer}` : '') // its own words: here only, never on the row (the lead, 10 Dec)
  const steps: { label: string; at?: number; done?: boolean; bad?: boolean; sub?: string }[] = r.dir === 'in'
    ? [{ label: 'Received from the belfry', at: r.at, done: true }]
    : [{ label: `Recorded on this ${matchMedia('(min-width: 900px)').matches ? 'computer' : 'phone'}`, at: r.at, done: true },
      r.state === 'failed' ? { label: 'Refused by the belfry', bad: true, sub: r.why } : { label: r.call ? 'Accepted by the belfry' : 'Taken by the belfry', done: r.state === 'done' }]
  const fix = r.state === 'failed' && r.key === 'username'
  const ref = useRef<HTMLDivElement>(null)
  return (
    <div className="dsh belfry-raw" role="dialog" aria-label={titleOf(r)} ref={ref}>
      <div className="top"><span className={'mk big ' + m}><MarkIcon mark={m} /></span><h2>{titleOf(r)}</h2></div>
      <div className="what">{r.what} · {r.call ? 'call to the belfry' : r.how}{r.sealed ? ` · ${r.sealed}` : ''} · {dayOf(r.at) === 'Today' ? '' : dayOf(r.at) + ' '}{hm(r.at)}</div>
      {r.state === 'failed' && r.why && <p className="belfry-why">Refused: {r.why}</p>}
      <div className="grp2">{steps.map((s, i) => (
        <div key={i} className={'sr' + (s.done || s.bad ? '' : ' no') + (s.bad ? ' bad' : '')}>
          <span className={'si' + (s.bad ? ' r' : '')}>{s.bad ? <span className="bang" aria-hidden="true">!</span> : s.done ? <MarkIcon mark="one" /> : <span className="tkpd" />}</span>
          <span className="sl">{s.label}{s.sub && <span className="sub">{s.sub}</span>}</span>
          <span className="sv">{s.at ? hm(s.at) : ''}</span>
        </div>))}</div>
      {raw ? <>
        <div className="rawh">{r.call ? 'Call payload' : 'Event payload'}<span><button type="button" className="link" onClick={() => setRaw(false)}>Hide</button> · <button type="button" className="link" onClick={() => { void navigator.clipboard?.writeText(text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500) }) }}>{copied ? 'Copied' : 'Copy'}</button></span></div>
        <pre className="json">{text}</pre>
        {r.call && <p className="hint">A call to the belfry, not an event yet.</p>}
        {r.sealed && <p className="hint">Encrypted: what it says is never shown here.</p>}
      </> : <button type="button" className="link raw-link" onClick={() => setRaw(true)}><ChevronRightIcon /> {r.call ? 'Show call payload' : 'Show event payload'}</button>}
      {(r.state === 'waiting' || r.state === 'failed') && r.dir === 'out' && <div className="bt">
        {fix ? <button type="button" className="pri" onClick={() => go('me')}>Edit username</button>
          : r.state === 'waiting' && <button type="button" className="pri" onClick={() => void sendNow(r)}>Send now</button>}
        <button type="button" className="dan" onClick={() => { void cancel(r).then(() => onDone?.()) }}>Cancel</button>
      </div>}
    </div>
  )
}
