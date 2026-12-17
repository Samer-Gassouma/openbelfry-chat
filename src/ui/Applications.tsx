// Applications with an encrypted thread, and answers to the hosts' questions (Events canvas,
// events/apply-questions (-missing, -sending), apply-held (-sent), my-application (-menu, -withdraw,
// -states, -in), host-application (-approve-warn, -approving, -decline, -paid), guest-list-asking;
// EV-74 events/answers-*: a buyer answers after paying, in the chat). Core: core/applications.ts.
import { readByPeople } from './readline'
import { useState } from 'react'
import { askedFor, decidedWords, decideThreaded, hostsList, isHeld, myAnswers, answersOf, sendAnswers, shownAnswers, unanswered, withdrawThreaded, type AppRecord } from '../core/applications'
import { safeCheckout, eventEnd, eventLinkOf, type Ticket } from '../core/events'
import { valuesOf, type Field, type Form as QForm, type Values } from '../core/forms'
import { displayName, group, type CalEvent } from '../core/model'
import { plainError } from '../core/net'
import { useVersion } from '../core/store'
import { Conversation } from './Chat'
import { Avatar, Btn, Sheet } from './common'
import { LockIcon, PencilIcon, TicketIcon } from './icons'
import { GroupWho } from './WhoCanRead'
import { agentOwner } from '../core/access'
import { isAgent } from '../core/invite'
import { me } from '../core/sync'

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** An answer as words (options by their labels). */
export function answerWords(f: Field, v: string | undefined): string {
  if (v === undefined || !v.trim()) return ''
  if (f.render === 'radioButton' || f.render === 'checkboxes') return v.split(';').map((id) => f.options.find((o) => o.id === id)?.label).filter(Boolean).join(', ')
  return v
}

/** THE questions form (apply-questions, answers-questions): each question with Required / Optional;
 *  the button stays off and counts what is left; it locks while sending. */
export function QuestionsForm({ form, initial, lock, submit, busyWord = 'Sending…', onSubmit, extra }: { form: QForm; initial?: Values; lock: string; submit: string; busyWord?: string; onSubmit: (v: Values) => Promise<unknown>; extra?: React.ReactNode }) {
  const [v, setV] = useState<Values>(initial ?? {})
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const left = unanswered(form, { id: '', at: 0, values: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, Array.isArray(x) ? x.join(';') : x])) }).length
  const set = (id: string, x: string | string[]) => setV((o) => ({ ...o, [id]: x }))
  return (
    <form className="qform" onSubmit={async (x) => { x.preventDefault(); if (left || busy) return; setBusy(true); setErr(''); try { await onSubmit(v) } catch (y) { setErr(plainError(y)) } finally { setBusy(false) } }}>
      <p className="qf-lock"><LockIcon /> {lock}</p>
      <fieldset disabled={busy}>
        {form.fields.map((f) => {
          const cur = v[f.id]
          const id = 'q-' + f.id
          return (
            <div key={f.id} className="qf-q">
              <label htmlFor={f.render === 'shortText' || f.render === 'paragraph' ? id : undefined} className="qf-l"><b>{f.label}</b><small>{f.required ? 'Required' : 'Optional'}</small></label>
              {f.render === 'shortText' && <input id={id} className="input" value={typeof cur === 'string' ? cur : ''} maxLength={5000} onChange={(x) => set(f.id, x.target.value)} />}
              {f.render === 'paragraph' && <textarea id={id} className="input" rows={4} value={typeof cur === 'string' ? cur : ''} maxLength={5000} onChange={(x) => set(f.id, x.target.value)} />}
              {f.render === 'radioButton' && <div className="qf-opts" role="radiogroup" aria-label={f.label}>{f.options.map((o) => (
                <label key={o.id} className="qf-o"><input type="radio" name={id} checked={cur === o.id} onChange={() => set(f.id, o.id)} /><span>{o.label}</span></label>))}</div>}
              {f.render === 'checkboxes' && <div className="qf-opts" role="group" aria-label={f.label}>{f.options.map((o) => {
                const on = Array.isArray(cur) && cur.includes(o.id)
                return <label key={o.id} className="qf-o"><input type="checkbox" checked={on} onChange={() => set(f.id, on ? (cur as string[]).filter((y) => y !== o.id) : [...(Array.isArray(cur) ? cur : []), o.id])} /><span>{o.label}</span></label>
              })}</div>}
            </div>
          )
        })}
      </fieldset>
      {extra}
      {err && <p className="error" role="alert">{err}</p>}
      <button className="btn" disabled={!!left || busy} aria-busy={busy || undefined}>{busy ? busyWord : left ? `${plural(left, 'required question', 'required questions')} left` : submit}</button>
    </form>
  )
}

/** The answers as a card (my-application, host-application): Edit until the event ends (mine);
 *  "Hasn't answered N questions" with those rows marked (the hosts'). */
export function AnswersCard({ form, values, mine, onEdit, held, sent }: { form: QForm; values: Record<string, string>; mine: boolean; onEdit?: () => void; held?: boolean; sent?: boolean }) {
  const missing = new Set(unanswered(form, { id: '', at: 0, values }))
  return (
    <section className="qcard">
      <div className="qc-h"><b>{mine ? 'Your answers' : 'Answers'}</b>
        {!held && sent ? <span className="qc-st">Sent</span> : null}
        {mine && onEdit && <button type="button" className="link qc-edit" onClick={onEdit}><PencilIcon /> Edit</button>}</div>
      {/* held (no hosts' key yet): nothing about hosts or keys (Xavier, 17 Dec: not the applicant's problem); the app sends quietly */}
      {held && <p className="hint">Your application is in.</p>}
      {!mine && missing.size > 0 && <p className="qc-miss">Hasn’t answered {plural(missing.size, 'question', 'questions')}</p>}
      <dl>{form.fields.map((f) => {
        const w = answerWords(f, values[f.id])
        return <div key={f.id} className={'qc-row' + (w ? '' : ' none')}><dt>{f.label}</dt><dd>{w || (mine ? 'Not answered' : 'No answer yet')}</dd></div>
      })}</dl>
    </section>
  )
}


/** Everyone in an application thread, the person who applied first, then the hosts (agents
 *  marked): who reads it (Xavier, 17 Dec: "like a proper group message"). */
export function threadPeople(thread: string, applicant?: string): string[] {
  const g = group(thread)
  const all = [...(g?.members ?? [])]
  const first = applicant && (all.includes(applicant) || !g) ? [applicant] : []
  return [...first, ...all.filter((k) => k !== applicant)]
}
function roleWord(k: string, applicant: string | undefined, holder: boolean): string {
  if (k === applicant) return holder ? 'Has a ticket' : 'Applied'
  const o = agentOwner(k)
  if (o) return o === me() ? 'Your agent, a host' : `${displayName(o)}’s agent, a host`
  return isAgent(k) ? 'Agent, a host' : 'Host'
}
/** The faces of a thread (the event's face stack, ev-faces), the applicant first; a tap: Who can read this. */
function ThreadFaces({ keys, onOpen, label }: { keys: string[]; onOpen: () => void; label: string }) {
  return (
    <button type="button" className="thread-faces" onClick={onOpen} aria-label={`${label}: who reads this conversation`}>
      <span className="ev-faces">{keys.slice(0, 5).map((k) => <Avatar key={k} pubkey={k} size={24} />)}</span>
      {keys.length > 5 && <small>+{keys.length - 5}</small>}
    </button>
  )
}
/** Who can read this (encrypted/group-who), over the thread, with each person's part in it. */
function ThreadWho({ thread, applicant, holder, onClose }: { thread: string; applicant?: string; holder: boolean; onClose: () => void }) {
  return <div className="ev-overlay"><GroupWho id={thread} onBack={onClose} role={(k) => roleWord(k, applicant, holder)} /></div>
}

/** The application as the conversation's first item (Xavier, 17 Dec: "like a memo with its preview
 *  box that I can tap to see the answers"): the reference preview box (ref-pv), the ticket, how many
 *  answers and the first ones cut; until they arrive the same box says so. Opens the answers. */
export function ApplicationCard({ form, values, kind, ticket, held, onOpen }: { form: QForm; values: Record<string, string> | null; kind: 'application' | 'holder'; ticket?: string; held?: boolean; onOpen: () => void }) {
  const answered = values ? form.fields.filter((f) => answerWords(f, values[f.id])) : []
  const missing = values ? unanswered(form, { id: '', at: 0, values }).length : 0
  const preview = answered.slice(0, 2).map((f) => `${f.label} ${answerWords(f, values![f.id])}`).join(' · ')
  const title = (kind === 'holder' ? 'Answers' : 'Application') + (ticket ? ` · ${ticket}` : '')
  const sub = values ? [plural(answered.length, 'answer', 'answers'), missing ? `${missing} required not answered` : ''].filter(Boolean).join(' · ')
    : held ? 'Your application is in' : form.fields.length ? 'Answers not received yet' : 'No questions asked'
  return (
    <button type="button" className="ref-pv app-pv" aria-label={`Open the ${kind === 'holder' ? 'answers' : 'application'}`} onClick={onOpen}>
      <span className="ib" aria-hidden="true"><TicketIcon /></span>
      <span className="rt"><span className="t1">{title}</span><span className="t2">{sub}</span>
        {preview && <span className="d">{preview.length > 140 ? preview.slice(0, 139) + '…' : preview}</span>}</span>
    </button>
  )
}
/** The one quiet line on reading, once, under the card (instead of one per join). */
/** Xavier, 18 Dec: who this conversation is between, in one line (the count: everyone here but the applicant). */
export const betweenWords = (hosts: number, mine: boolean) => `This is a conversation between ${mine ? 'you' : 'the applicant'} and the ${hosts === 1 ? 'host' : hosts > 1 ? hosts + ' co-hosts' : 'hosts'} of this event.`

const STATE: Record<string, string> = { pending: 'Waiting for the hosts', approved: 'Approved. Pay to get your place', paid: 'You’re in', in: 'You’re in', declined: 'Not this time', withdrawn: 'You withdrew' }

/** The applicant's (or a holder's) thread with the hosts, where the event's chat goes until they are
 *  in (my-application): who reads it (faces), the state line, then the conversation, the application first. */
export function MyApplication({ e, rec, tks, onApplyAgain, onEdit }: { e: CalEvent; rec: AppRecord; tks: Ticket[]; onApplyAgain: () => void; onEdit: () => void }) {
  useVersion()
  const [open, setOpen] = useState<'' | 'answers' | 'who'>('')
  const t = tks.find((x) => x.d === rec.ticket)
  const form = askedFor(e, t ?? null)
  const a = myAnswers(rec.thread, e.d)
  const shown = shownAnswers(rec.thread, me(), e.d, form)
  const held = isHeld(rec.thread)
  const live = Date.now() < eventEnd(e) && e.status !== 'cancelled'
  const pay = rec.state === 'approved' ? safeCheckout(rec.checkout_url) : undefined
  const people = threadPeople(rec.thread, me())
  const holder = rec.kind === 'holder'
  return (
    <div className="myapp">
      <div className="myapp-lock"><ThreadFaces keys={people} label="You and the hosts" onOpen={() => setOpen('who')} /><span><LockIcon /> {readByPeople(people)}</span></div>
      {rec.state && <div className={'myapp-state ' + rec.state}><span>{STATE[rec.state]}</span>
        {pay && <a className="btn small" href={pay} target="_blank" rel="noopener noreferrer">Pay</a>}
        {rec.state === 'withdrawn' && live && <button className="btn small ghost" onClick={onApplyAgain}>Apply again</button>}</div>}
      <div className="myapp-conv"><Conversation id={rec.thread} placeholder="Message the hosts" onAnswer={live ? onEdit : undefined}
        lead={<div className="app-lead"><ApplicationCard form={shown.form} values={shown.a?.values ?? null} kind={holder ? 'holder' : 'application'} ticket={t && !t.implicit ? t.title : undefined} held={held}
          onOpen={() => (a || shown.a || held || !form.fields.length ? setOpen('answers') : onEdit())} /><p className="hint app-rule">{betweenWords(threadPeople(rec.thread, me()).filter((k) => k !== me()).length, true)}</p></div>}
        empty={null} /></div>
      {open === 'answers' && <Sheet title={holder ? 'Your answers' : 'Your application'} onClose={() => setOpen('')}>
        <AnswersCard form={shown.form} values={shown.a?.values ?? {}} mine held={held} sent={!held && !!rec.answers_sent_at} onEdit={live ? () => { setOpen(''); onEdit() } : undefined} />
      </Sheet>}
      {open === 'who' && <ThreadWho thread={rec.thread} applicant={me()} holder={holder} onClose={() => setOpen('')} />}
    </div>
  )
}

/** ⋯ while applying (my-application-menu, -withdraw): Edit my answers · Change ticket · Withdraw, which asks first. */
export function WithdrawSheet({ e, onClose }: { e: CalEvent; onClose: () => void }) {
  const [err, setErr] = useState('')
  return (
    <Sheet title="Withdraw your application?" onClose={onClose}>
      <p className="hint">The hosts see that you withdrew. You can still write to them here, and apply again.</p>
      {err && <p className="error" role="alert">{err}</p>}
      <Btn className="btn danger" onClick={async () => { setErr(''); try { await withdrawThreaded(eventLinkOf(e)); onClose() } catch (x) { setErr(plainError(x)) } }}>Withdraw</Btn>
      <button className="btn ghost" onClick={onClose}>Keep it</button>
    </Sheet>
  )
}

/** The answer sheet: apply (with the ticket), answer (a holder), edit (a new version of the answers). */
export function AnswerSheet({ e, rec, ticket, title, onClose }: { e: CalEvent; rec: Pick<AppRecord, 'thread' | 'hosts'> & { ticket?: string }; ticket: Ticket | null; title: string; onClose: (r?: 'sent' | 'held') => void }) {
  const form = askedFor(e, ticket)
  const a = myAnswers(rec.thread, e.d)
  return (
    <Sheet title={title} onClose={() => onClose()}>
      <QuestionsForm form={form} initial={valuesOf(form, a)} lock="Only the hosts can read your answers. Encrypted end to end." submit="Send my answers"
        onSubmit={async (v) => onClose(await sendAnswers(eventLinkOf(e), rec, e, ticket?.d ?? rec.ticket ?? '', form, v))} />
    </Sheet>
  )
}

// ---- the hosts ------------------------------------------------------------------------------------

/** A row's state for the hosts, with who decided when the belfry says ("Approved by Ada via Airtable, not paid yet"). */
const rowState = (r: AppRecord): string => { const d = decidedWords(r), w = r.state ? ROW_STATE[r.state] ?? '' : ''; return !d ? w : r.state === 'approved' ? d + ', not paid yet' : r.state === 'declined' ? d : `${w} · ${d}` }
const ROW_STATE: Record<string, string> = { approved: 'Approved, not paid yet', paid: 'In', in: 'In', declined: 'Declined', withdrawn: 'Withdrew' }
/** People › Asking (guest-list-asking): each row opens that person's thread; no buttons on rows. */
export function AskingRows({ e, tks, onOpen }: { e: CalEvent; tks: Ticket[]; onOpen: (r: AppRecord) => void }) {
  useVersion()
  const l = hostsList(eventLinkOf(e))
  if (!l) return l === undefined ? null : <p className="hint">The applications could not be loaded.</p>
  const rows = [...l.applications, ...l.holders]
  if (!rows.length) return null
  const line = (r: AppRecord) => {
    const t = tks.find((x) => x.d === r.ticket)
    const form = askedFor(e, t ?? null)
    if (!form.fields.length) return r.state ? rowState(r) || 'Asking' : 'Holds a ticket'
    const a = r.pubkey ? answersOf(r.thread, r.pubkey, e.d) : null
    const miss = a ? unanswered(form, a).length : 0
    const w = !a && !r.answers_sent_at ? 'No answers yet' : miss ? `Answers sent · ${miss} unanswered` : 'Answers sent'
    return [r.state && r.state !== 'pending' ? rowState(r) : '', w].filter(Boolean).join(' · ')
  }
  const asking = rows.filter((r) => r.state !== 'declined' && r.state !== 'withdrawn'), earlier = rows.filter((r) => r.state === 'declined' || r.state === 'withdrawn')
  const Row = ({ r }: { r: AppRecord }) => (
    <button type="button" className="row asking-row" onClick={() => onOpen(r)}>
      {r.pubkey && <Avatar pubkey={r.pubkey} size={32} />}
      <span className="t"><b>{r.person?.name || (r.pubkey ? displayName(r.pubkey) : 'Someone')}</b><small className={/unanswered/.test(line(r)) ? 'amber' : ''}>{line(r)}</small></span>
      <span className="chev" aria-hidden="true">›</span>
    </button>
  )
  return <>
    {asking.length > 0 && <section className="asking"><h3>Asking · {asking.length}</h3>{asking.map((r) => <Row key={r.thread} r={r} />)}</section>}
    {earlier.length > 0 && <section className="asking"><h3>Earlier</h3>{earlier.map((r) => <Row key={r.thread} r={r} />)}</section>}
  </>
}

/** A host opens someone's application (host-application): a group conversation's header (the
 *  applicant's face, then the hosts'; a tap: who reads it), the application as the first item,
 *  Approve · Decline (or Mark paid) above the composer. */
export function HostApplication({ e, rec, tks, onClose }: { e: CalEvent; rec: AppRecord; tks: Ticket[]; onClose: () => void }) {
  useVersion()
  const [ask, setAsk] = useState<'' | 'warn' | 'decline' | 'answers' | 'who'>('')
  const [err, setErr] = useState('')
  const link = eventLinkOf(e)
  const t = tks.find((x) => x.d === rec.ticket)
  const form = askedFor(e, t ?? null)
  const a = rec.pubkey ? answersOf(rec.thread, rec.pubkey, e.d) : null
  const shown = rec.pubkey ? shownAnswers(rec.thread, rec.pubkey, e.d, form) : { a: null, form }
  const miss = unanswered(form, a).length
  const name = rec.person?.name || (rec.pubkey ? displayName(rec.pubkey) : 'Someone')
  const first = name.split(' ')[0]
  const holder = rec.kind === 'holder'
  const people = threadPeople(rec.thread, rec.pubkey)
  const go = async (action: 'approve' | 'decline', paid?: boolean) => { setErr(''); try { await decideThreaded(e, link, rec, action, paid); setAsk('') } catch (x) { setErr(plainError(x)) } }
  const line = [holder ? 'Holds a ticket' : rec.state ? decidedWords(rec) || STATE_HOST[rec.state] : '', t && !t.implicit ? t.title : '', rec.waitlist ? 'Waitlist' : ''].filter(Boolean).join(' · ')
  const bar = (err || (rec.kind === 'application' && (rec.state === 'pending' || (rec.state === 'approved' && t?.priced)))) ? <div className="hostapp-bar">
    {err && <p className="error" role="alert">{err}</p>}
    {rec.kind === 'application' && rec.state === 'pending' && <>
      <Btn className="btn" onClick={() => (miss ? setAsk('warn') : go('approve'))}>Approve</Btn>
      <button className="btn ghost" onClick={() => setAsk('decline')}>Decline</button></>}
    {rec.kind === 'application' && rec.state === 'approved' && t?.priced && <Btn className="btn" onClick={() => go('approve', true)}>Mark paid</Btn>}
  </div> : null
  return (
    <div className="screen hostapp" aria-label={`${name}’s application`}>
      <div className="topbar">
        <button className="icon-btn" aria-label="Back" onClick={onClose}>‹</button>
        <button type="button" className="hostapp-head" onClick={() => setAsk('who')} aria-label={`${name} and the hosts: who reads this conversation`}>
          <span className="ev-faces">{people.slice(0, 5).map((k) => <Avatar key={k} pubkey={k} size={28} />)}</span>
          <span className="t"><b>{name} <LockIcon /></b><small>{line || e.title}</small></span>
        </button>
      </div>
      <Conversation id={rec.thread} placeholder={`Message ${first}`} bar={bar} empty={null}
        lead={<div className="app-lead"><ApplicationCard form={shown.form} values={shown.a?.values ?? null} kind={holder ? 'holder' : 'application'} ticket={t && !t.implicit ? t.title : undefined} onOpen={() => setAsk('answers')} />
          <p className="hint app-rule">{betweenWords(people.filter((k) => k !== rec.pubkey).length, false)}</p></div>} />
      {ask === 'answers' && <Sheet title={`${first}’s ${holder ? 'answers' : 'application'}`} onClose={() => setAsk('')}>
        <p className="hint">{line}{line ? ' · ' : ''}{e.title}</p>
        <AnswersCard form={shown.form} values={shown.a?.values ?? {}} mine={false} />
        {!shown.a && form.fields.length > 0 && <p className="hint">Answers not received yet.</p>}
      </Sheet>}
      {ask === 'who' && <ThreadWho thread={rec.thread} applicant={rec.pubkey} holder={holder} onClose={() => setAsk('')} />}
      {ask === 'warn' && <Sheet title={`${first} hasn’t answered ${plural(miss, 'required question', 'required questions')}`} onClose={() => setAsk('')}>
        <p className="hint">You can approve anyway, or ask {first} here first.</p>
        <Btn className="btn" onClick={() => go('approve')}>Approve anyway</Btn>
        <button className="btn ghost" onClick={() => setAsk('')}>Cancel</button>
      </Sheet>}
      {ask === 'decline' && <Sheet title={`Decline ${first}?`} onClose={() => setAsk('')}>
        <p className="hint">{first} gets one e-mail, without a reason. You can both still write here.</p>
        <Btn className="btn danger" onClick={() => go('decline')}>Decline</Btn>
        <button className="btn ghost" onClick={() => setAsk('')}>Cancel</button>
      </Sheet>}
    </div>
  )
}
const STATE_HOST: Record<string, string> = { pending: 'Asking', approved: 'Approved, not paid yet', paid: 'In', in: 'In', declined: 'Declined', withdrawn: 'Withdrew' }
