import { useEffect, useState } from 'react'
import { readReceiptsOff } from '../core/settings'
import { countedPeople, markFor, type Receipt } from '../core/receiptscore'
import type { SendFacts } from '../core/sendfacts'
import { TRY_MS } from '../core/sync'
import { copyText } from './LinkPair'
import { Avatar, SheetOrPopover, type Anchor } from './common'

// A send never stays waiting without end (UI-66): each try has 30 seconds (TRY_MS); then, or on a
// refusal, the red ! (the outbox still tries quietly, at most once a minute, unless the refusal was
// final). No connection at all is not a failure: the clock stays, it goes by itself when the
// connection is back (UI-61). Since MSG-80 / MSG-81 the state is one mark, its details from the mark.

/** The step in people's words, the same on the three apps (the lead, 2026-11-21): connecting,
 *  encrypting, uploading x of y MB, or waiting for the server (never "signer" or "relay"). */
export function peopleStep(step?: string): string | undefined {
  if (!step) return undefined
  if (step.startsWith('uploading') || step === 'encrypting') return step
  if (/^(connecting|checking the connection|signing in|waiting for the connection)$/.test(step)) return 'connecting'
  return 'waiting for the server' // signing, publishing, calling the belfry, waiting to try again
}

export { factsOf } from '../core/sendfacts'

type Phase = 'sending' | 'waiting' | 'failed'
export function phaseOf(f: SendFacts, now = Date.now()): Phase {
  if (f.final) return 'failed'
  if (f.offline) return 'waiting'
  return now - f.since < TRY_MS || (f.step?.startsWith('uploading') ?? false) ? 'sending' : 'failed'
}

const hm = (t: number) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) // as the message's own time ("10:42 AM")
function dayWord(t: number): string {
  const d = new Date(t), today = new Date(); today.setHours(0, 0, 0, 0)
  if (d.getTime() >= today.getTime()) return 'Today'
  if (d.getTime() >= today.getTime() - 86_400_000) return 'Yesterday'
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
}
const timesWord = (n: number) => (n <= 1 ? '' : n === 2 ? ', twice' : `, ${n} times`)

/** What failed, in plain words, from the last answer (never a technical word on its own). */
export function failureOf(f: SendFacts): { what: string; sentence: string } {
  const e = (f.error ?? '').toLowerCase(), n = Math.max(1, f.tries)
  if (f.final || /^(blocked|invalid|restricted|pow|error|rate-limited|auth-required|duplicate):/.test(e) || /not allowed|denied|unauthori[sz]ed/.test(e))
    return { what: 'The relay refused it', sentence: `The relay refused your message${timesWord(n)}. Nothing went out.` }
  const again = f.final ? '' : ' It keeps trying in the background.'
  if (/upload/.test(e)) return { what: 'The file server didn’t take it', sentence: `The file couldn’t be uploaded${timesWord(n)}.${again}` }
  if (/signer|bunker|nip-?46|sign(ing)? /.test(e)) return { what: 'The signer did not answer', sentence: `Your account’s signer did not answer${timesWord(n)}.${again}` }
  if (/encrypt/.test(e)) return { what: 'Encryption isn’t ready on this device', sentence: `It couldn’t be encrypted yet${timesWord(n)}.${again}` }
  if (/belfry answered|calling the belfry/.test(e)) return { what: 'The belfry did not answer in time', sentence: `The belfry did not answer${timesWord(n)}.${again}` }
  if (/no connection|connect|offline/.test(e)) return { what: 'No connection', sentence: `There was no connection to the belfry${timesWord(n)}.${again}` }
  return { what: 'The relay did not answer in time', sentence: `The relay did not answer in time${timesWord(n)}.${again}` }
}

/** Copy details: the steps, times and answers of each try, for a bug report. Never the content or a key. */
export function detailsOf(f: SendFacts, state: string): string {
  const build = document.querySelector('script[src*="index-"]')?.getAttribute('src')?.split('/').pop() ?? ''
  const iso = (t: number) => new Date(t).toISOString()
  const lines = [
    `Belfry chat · ${location.host}${build ? ` · ${build}` : ''}`,
    `${f.what}: ${state}`,
    `This try started ${iso(f.since)} · ${f.tries} failed ${f.tries === 1 ? 'try' : 'tries'} · ${navigator.onLine ? 'online' : 'offline'}`,
    ...f.log.map((l, i) => `Try ${f.tries - f.log.length + i + 1} · ${iso(l.at)} · ${l.ms} ms · ${l.steps.map(([s, ms]) => `${s} ${ms} ms`).join(', ') || 'no steps'} · ${l.result}`),
    `Copied ${iso(Date.now())}`,
  ]
  return lines.join('\n')
}

// ---- MSG-80 / MSG-81: the mark under my message and its details (Messages canvas v23, boards
// messages/ticks-laptop-states, ticks-laptop, ticks-laptop-dark; docs/receipts.md §1). One mark, no
// words: clock · one grey tick · two grey · two with the first blue · two blue · red !. Only the mark
// opens the details (a popover on a laptop, a sheet on a phone): the steps with their times, a wait or
// a failure in one short line on its step, no summary sentence; Tries, Try again, Discard and Copy
// details only after an error or retries.

export type Mark = 'clock' | 'one' | 'two' | 'half' | 'blue' | 'failed'
export interface StepRow { label: string; at?: number; value?: string; sub?: string; bad?: boolean; done?: boolean }
export interface PersonRow { k?: string; label: string; state: 'read' | 'opened' | 'delivered' | 'waiting'; at?: number }
/** Where a conversation's receipts come from: per author the highest values, when a value first
 *  reached a message, and whether someone ever wrote one. */
export interface ReceiptsSource { rs: Record<string, Receipt>; when: (k: string, at: number, what: 'd' | 'r', root?: string) => number | undefined; everWrote: (k: string) => boolean }

/** Delivered, Read and People for my message at AT (boards ticks-sheet-group, ticks-sheet-channel-a,
 *  ticks-sheet-dm): agents and reading guests never count; someone who never wrote a receipt is
 *  "Waiting"; a person whose receipts are off is left out of "everyone" (shows Delivered). */
export function receiptsPart(o: { where: 'channel' | 'people' | 'private-group'; at: number; root?: string; others: string[]; agents?: string[]; reading?: string[]; members?: number; src: ReceiptsSource; name: (k: string) => string }, sentRow: StepRow, arrived: StepRow): Omit<MarkInfo, 'what'> {
  const { at, root, src } = o
  const rs = src.rs
  const off = readReceiptsOff() // mine off (§5): no blue on my messages, the Read step says so
  const mark = markFor({ where: o.where, sent: 'ok', at, thread_root: root, others: o.others, agents: o.agents, reading: o.reading, members: o.members, receipts: rs, my_receipts_off: off })
  const people = countedPeople({ where: o.where, others: o.others, agents: o.agents, reading: o.reading })
  const dWhen = (k: string) => (rs[k]?.delivered ?? 0) >= at ? (src.when(k, at, 'd') ?? at) : undefined
  const rWhen = (k: string) => {
    const r = rs[k]
    if (!r || r.read === 'off') return undefined
    const v = root ? (r.threads[root] ?? 0) : r.read
    return v >= at ? (src.when(k, at, 'r', root) ?? at) : undefined
  }
  const rows: (PersonRow & { t: number })[] = people.map((k) => {
    const r = off ? undefined : rWhen(k), d = dWhen(k)
    return r !== undefined ? { k, label: o.name(k), state: 'read' as const, at: r * 1000, t: r }
      : d !== undefined ? { k, label: o.name(k), state: 'delivered' as const, at: d * 1000, t: 1e12 + d }
      : { k, label: o.name(k), state: 'waiting' as const, t: 2e12 }
  }).sort((a, b) => a.t - b.t || a.label.localeCompare(b.label))
  const everyone = people.filter((k) => rs[k]?.read !== 'off')
  const nD = rows.filter((r) => r.state !== 'waiting').length
  const nR = rows.filter((r) => r.state === 'read').length
  const one = people.length === 1 ? o.name(people[0]).split(' ')[0] : ''
  // "· waiting" and "not yet" are a group's or channel's words (§2); a conversation keeps its plain steps
  const group = o.where !== 'people' || people.length > 1
  const dTimes = rows.filter((r) => r.state !== 'waiting').map((r) => r.at!)
  const rTimes = rows.filter((r) => r.state === 'read').map((r) => r.at!)
  // "Not picked up yet": nobody has it two minutes after the belfry took it, and someone waited for
  // writes receipts (their app sends them, §2)
  const late = !nD && Date.now() / 1000 - at > 120 && people.some((k) => src.everWrote(k))
  const dStep: StepRow = { label: one ? `Delivered to ${one}` : nD ? `Delivered to ${nD} of ${people.length}` : 'Delivered', done: nD > 0,
    ...(nD ? { at: Math.min(...dTimes) } : { ...(group ? { value: 'waiting' } : {}), ...(late ? { sub: 'Not picked up yet: the phone may be off or offline' } : {}) }) }
  const readLabel = one ? `Read by ${one}` : nR ? `Read by ${nR} of ${everyone.length}` : 'Read'
  const rStep: StepRow = off ? { label: 'Read', sub: 'Read receipts are off' } : !everyone.length ? { label: 'Read' }
    : { label: readLabel, done: nR > 0, ...(nR ? { at: Math.max(...rTimes) } : nD && group ? { value: 'not yet' } : {}) }
  const title = mark === 'blue' ? 'Read' : mark === 'half' ? readLabel : mark === 'two' ? 'Delivered' : 'At the belfry'
  return { mark, title, steps: [sentRow, arrived, dStep, rStep], ...(people.length > 1 ? { people: { title: 'People', rows: rows.map(({ t: _t, ...r }) => r) } } : {}) }
}

export interface MarkInfo {
  mark: Mark
  title: string
  /** "Message to Lina Moreau · Today" */
  what: string
  steps: StepRow[]
  people?: { title: 'People' | 'Recipients'; rows: PersonRow[] }
  /** failed or retried: the tries row, the buttons and Copy details */
  facts?: SendFacts
  manual?: number
  /** a count of tries that isn't the outbox's (an e-mail's sends) */
  tries?: number
  onRetry?: () => void
  onDiscard?: () => void
  discardWarn?: string
  details?: string
  /** show Tries, the buttons and Copy details though the mark is not ! (an e-mail the belfry has not confirmed) */
  actions?: boolean
}

const MARK_WORDS: Record<Mark, string> = { clock: 'Not sent yet', one: 'At the belfry', two: 'Delivered', half: 'Read by some', blue: 'Read', failed: 'Not sent' }

export function MarkIcon({ mark }: { mark: Mark }) {
  if (mark === 'failed') return <span className="bang" aria-hidden="true">!</span>
  if (mark === 'clock') return <svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6.2" /><path d="M8 4.6V8l2.4 1.5" /></svg>
  if (mark === 'one') return <svg viewBox="0 0 16 12" aria-hidden="true"><path d="M2 6.6l3.1 3L13.5 1.8" /></svg>
  return <svg viewBox="0 0 20 12" aria-hidden="true"><path className={mark === 'half' || mark === 'blue' ? 'b1' : undefined} d="M1.2 6.6l3.1 3L12.7 1.8" /><path className={mark === 'blue' ? 'b1' : undefined} d="M8.6 9.1l.5.5L17.5 1.8" /></svg>
}

/** The pending / failed part of a send, from its facts: the mark, and the "Arrived at the belfry" step
 *  with what it waits for or why it failed. */
export function sendPart(f: SendFacts, now = Date.now()): { mark: 'clock' | 'failed'; step: StepRow } {
  const phase = phaseOf(f, now)
  const last = f.log.at(-1)?.at
  if (phase === 'failed') {
    const { what } = failureOf(f)
    const label = /relay refused/i.test(what) ? 'Refused by the belfry' : /did not answer in time/i.test(what) ? 'No answer from the belfry' : what
    const words = (f.error ?? '').replace(/^timeout: /, '').trim()
    return { mark: 'failed', step: { label, sub: words ? words[0].toUpperCase() + words.slice(1) : undefined, value: last ? hm(last) : undefined, bad: true } }
  }
  if (phase === 'waiting') return { mark: 'clock', step: { label: 'Arrived at the belfry', sub: `No connection since ${hm(last ?? f.since)}`, value: 'waiting' } }
  const said = peopleStep(f.step)
  const sub = f.tries > 0 && f.error ? `${failureOf({ ...f, final: false }).what} · trying again` : said && said !== 'waiting for the server' ? said[0].toUpperCase() + said.slice(1) : undefined
  return { mark: 'clock', step: { label: 'Arrived at the belfry', sub, value: 'waiting' } }
}

/** "Today", "Yesterday", "27 Nov": the details' "Message to … · Today". */
export const dayOf = (ms: number) => dayWord(ms)
export const timeOf = (ms: number) => hm(ms)

export type MarkQuick = { mark: Mark; label?: string; facts?: SendFacts }

/** The mark as a button (after the time); a click opens the details beside it. Re-renders while a
 *  clock can still turn into a ! (30 seconds a try). When QUICK is given, the full details sheet is
 *  computed lazily only when clicked — skipping per-member receipt sorting during list renders. */
export function MarkButton({ info: make, quick }: { /** a function: worked out again when a clock's 30 seconds run out */ info: MarkInfo | (() => MarkInfo); quick?: () => MarkQuick }) {
  const [anchor, setAnchor] = useState<Anchor | null | undefined>(undefined)
  const [, tick] = useState(0)
  const full = anchor !== undefined || !quick ? (typeof make === 'function' ? make() : make) : undefined
  const q = full ? { mark: full.mark, label: full.mark === 'half' || full.mark === 'blue' ? full.title : MARK_WORDS[full.mark], facts: full.facts } : quick!()
  useEffect(() => {
    if (q.mark !== 'clock' || !q.facts) return
    const left = TRY_MS - (Date.now() - q.facts.since)
    if (left < 0) return
    const t = setTimeout(() => tick((n) => n + 1), left + 100)
    return () => clearTimeout(t)
  }, [q.mark, q.facts?.since])
  const label = q.label ?? MARK_WORDS[q.mark]
  return <>
    <button type="button" className={'mk ' + q.mark} aria-label={`${label}. Show details`} title={label}
      onClick={(e) => { e.stopPropagation(); const el = e.currentTarget; setAnchor({ rect: () => el.getBoundingClientRect(), el }) }}><MarkIcon mark={q.mark} /></button>
    {anchor !== undefined && full && <SheetOrPopover title={full.title} hideTitle anchor={anchor} onClose={() => setAnchor(undefined)}>
      <SendDetails info={full} onClose={() => setAnchor(undefined)} />
    </SheetOrPopover>}
  </>
}

const PERSON_WORDS = { read: 'Read', opened: 'Opened', delivered: 'Delivered', waiting: 'Waiting' } as const

export function SendDetails({ info, onClose }: { info: MarkInfo; onClose: () => void }) {
  const f = info.facts
  const tries = info.tries ?? (f ? Math.max(1, f.tries + (info.mark === 'clock' ? 1 : 0)) : 0) // a try under way counts
  const manual = Math.min(info.manual ?? 0, tries)
  const showTries = info.actions || info.mark === 'failed' || (info.mark === 'clock' && !!f && f.tries > 0)
  return (
    <div className="dsh" role="dialog" aria-label={info.title}>
      <div className="top"><span className={'mk big ' + info.mark}><MarkIcon mark={info.mark} /></span><h2>{info.title}</h2></div>
      <div className="what">{info.what}</div>
      <div className="grp2">
        {info.steps.map((s, i) => (
          <div key={i} className={'sr' + (s.done || s.bad ? '' : ' no') + (s.bad ? ' bad' : '')}>
            <span className={'si' + (s.bad ? ' r' : '')}>{s.bad ? <span className="bang" aria-hidden="true">!</span> : s.done ? <StepIcon i={i} mark={info.mark} last={i === info.steps.length - 1} /> : <span className="tkpd" />}</span>
            <span className="sl">{s.label}{s.sub && <span className="sub">{s.sub}</span>}</span>
            <span className="sv">{s.value ?? (s.at ? hm(s.at) : '')}</span>
          </div>
        ))}
      </div>
      {info.people && info.people.rows.length > 0 && <>
        <div className="kh">{info.people.title}</div>
        <div className="grp2">
          {info.people.rows.map((p, i) => (
            <div key={i} className="sr person">
              {p.k ? <Avatar pubkey={p.k} size={28} /> : <span className="av-txt" aria-hidden="true">{p.label.slice(0, 1).toUpperCase()}</span>}
              <span className="sl">{p.label}</span>
              <span className="sv">{PERSON_WORDS[p.state]}{p.at ? ' ' + hm(p.at) : ''}</span>
              {p.state !== 'waiting' && <span className={'si' + (p.state === 'read' || p.state === 'opened' ? ' b' : '')}><MarkIcon mark="two" /></span>}
            </div>
          ))}
        </div>
      </>}
      {showTries && tries > 0 && <div className="grp2"><div className="sr"><span className="si"><MarkIcon mark="clock" /></span><span className="sl">Tries</span>
        <span className="sv">{tries}{manual > 0 ? ` · ${tries - manual} by itself, ${manual} by you` : ''}</span></div></div>}
      {showTries && (info.onRetry || info.onDiscard) && <div className="bt">
        {info.onRetry && <button type="button" className="pri" onClick={() => { onClose(); info.onRetry!() }}>Try again</button>}
        {info.onDiscard && <button type="button" className="dan" onClick={() => { onClose(); info.onDiscard!() }}>Discard</button>}
      </div>}
      {showTries && info.discardWarn && <p className="warn">{info.discardWarn}</p>}
      {showTries && (info.details || f) && <CopyLink text={info.details ?? detailsOf(f!, info.title.toLowerCase())} />}
    </div>
  )
}

function StepIcon({ i, mark, last }: { i: number; mark: Mark; last: boolean }) {
  if (i === 0) return <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 13h3l7-7-3-3-7 7z" /></svg>
  if (i === 1) return <MarkIcon mark="one" />
  return <MarkIcon mark={last && (mark === 'half' || mark === 'blue') ? mark : 'two'} />
}

function CopyLink({ text }: { text: string }) {
  const [done, setDone] = useState(false)
  return <button type="button" className="cp" onClick={async () => { await copyText(text); setDone(true); setTimeout(() => setDone(false), 1500) }}>{done ? 'Copied' : 'Copy details'}</button>
}
