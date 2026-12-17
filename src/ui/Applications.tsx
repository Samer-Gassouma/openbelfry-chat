// Applications with an encrypted thread, and answers to the hosts' questions (Events canvas,
// events/apply-questions (-missing, -sending), apply-held (-sent), my-application (-menu, -withdraw,
// -states, -in), host-application (-approve-warn, -approving, -decline, -paid), guest-list-asking;
// EV-74 events/answers-*: a buyer answers after paying, in the chat). Core: core/applications.ts.
import { useState } from 'react'
import { askedFor, decideThreaded, hostsList, isHeld, myAnswers, answersOf, sendAnswers, unanswered, withdrawThreaded, type AppRecord } from '../core/applications'
import { safeCheckout, eventEnd, eventLinkOf, type Ticket } from '../core/events'
import { valuesOf, type Field, type Form as QForm, type Values } from '../core/forms'
import { displayName, type CalEvent } from '../core/model'
import { plainError } from '../core/net'
import { useVersion } from '../core/store'
import { Conversation } from './Chat'
import { Avatar, Btn, Sheet } from './common'
import { LockIcon, PencilIcon } from './icons'

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** An answer as words (options by their labels). */
export function answerWords(f: Field, v: string | undefined): string {
  if (v === undefined || !v.trim()) return ''
  if (f.render === 'radioButton' || f.render === 'checkboxes') return v.split(';').map((id) => f.options.find((o) => o.id === id)?.label).filter(Boolean).join(', ')
  return v
}

/** THE questions form (apply-questions, answers-questions): each question with Required / Optional;
 *  the button stays off and counts what is left; it locks while sending. */
export function QuestionsForm({ form, initial, lock, submit, onSubmit, extra }: { form: QForm; initial?: Values; lock: string; submit: string; onSubmit: (v: Values) => Promise<unknown>; extra?: React.ReactNode }) {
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
      <button className="btn" disabled={!!left || busy} aria-busy={busy || undefined}>{busy ? 'Sending…' : left ? `${plural(left, 'required question', 'required questions')} left` : submit}</button>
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
        {held ? <span className="qc-st held">Ready, not sent yet</span> : sent ? <span className="qc-st">Sent</span> : null}
        {mine && onEdit && <button type="button" className="link qc-edit" onClick={onEdit}><PencilIcon /> Edit</button>}</div>
      {held && <p className="hint">Your answers are ready. They’ll be sent as soon as a host opens the app.</p>}
      {!mine && missing.size > 0 && <p className="qc-miss">Hasn’t answered {plural(missing.size, 'question', 'questions')}</p>}
      <dl>{form.fields.map((f) => {
        const w = answerWords(f, values[f.id])
        return <div key={f.id} className={'qc-row' + (w ? '' : ' none')}><dt>{f.label}</dt><dd>{w || (mine ? 'Not answered' : 'No answer yet')}</dd></div>
      })}</dl>
    </section>
  )
}

const STATE: Record<string, string> = { pending: 'Waiting for the hosts', approved: 'Approved. Pay to get your place', paid: 'You’re in', in: 'You’re in', declined: 'Not this time', withdrawn: 'You withdrew' }

/** The applicant's (or a holder's) thread with the hosts, where the event's chat goes until they are
 *  in (my-application): the lock line, the answers card, the state line, the messages, the composer. */
export function MyApplication({ e, rec, tks, onApplyAgain, onEdit }: { e: CalEvent; rec: AppRecord; tks: Ticket[]; onApplyAgain: () => void; onEdit: () => void }) {
  useVersion()
  const t = tks.find((x) => x.d === rec.ticket)
  const form = askedFor(e, t ?? null)
  const a = myAnswers(rec.thread, e.d)
  const held = isHeld(rec.thread)
  const open = Date.now() < eventEnd(e) && e.status !== 'cancelled'
  const pay = rec.state === 'approved' ? safeCheckout(rec.checkout_url) : undefined
  return (
    <div className="myapp">
      <p className="myapp-lock"><LockIcon /> {rec.kind === 'holder' ? 'Your answers' : 'Your application'}{t && !t.implicit ? ` · ${t.title}` : ''} · only you and the hosts</p>
      {form.fields.length > 0 && (a || held ? <AnswersCard form={form} values={a?.values ?? {}} mine held={held} sent={!held && !!rec.answers_sent_at} onEdit={open ? onEdit : undefined} />
        : <div className="qcard"><p>The hosts would like a few answers.</p><button className="btn small" onClick={onEdit}>Answer the hosts’ questions</button></div>)}
      {rec.state && <div className={'myapp-state ' + rec.state}><span>{STATE[rec.state]}</span>
        {pay && <a className="btn small" href={pay} target="_blank" rel="noopener noreferrer">Pay</a>}
        {rec.state === 'withdrawn' && open && <button className="btn small ghost" onClick={onApplyAgain}>Apply again</button>}</div>}
      <div className="myapp-conv"><Conversation id={rec.thread} placeholder="Message the hosts" empty={<p className="hint myapp-empty">Only you and the hosts read this conversation.</p>} /></div>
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
    if (!form.fields.length) return r.state ? ROW_STATE[r.state] ?? 'Asking' : 'Holds a ticket'
    const a = r.pubkey ? answersOf(r.thread, r.pubkey, e.d) : null
    const miss = a ? unanswered(form, a).length : 0
    const w = !a && !r.answers_sent_at ? 'No answers yet' : miss ? `Answers sent · ${miss} unanswered` : 'Answers sent'
    return [r.state && r.state !== 'pending' ? ROW_STATE[r.state] : '', w].filter(Boolean).join(' · ')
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

/** A host opens someone's application (host-application): the state and ticket line, the answers
 *  card, Approve · Decline (or Mark paid) above the composer. */
export function HostApplication({ e, rec, tks, onClose }: { e: CalEvent; rec: AppRecord; tks: Ticket[]; onClose: () => void }) {
  useVersion()
  const [ask, setAsk] = useState<'' | 'warn' | 'decline'>('')
  const [err, setErr] = useState('')
  const link = eventLinkOf(e)
  const t = tks.find((x) => x.d === rec.ticket)
  const form = askedFor(e, t ?? null)
  const a = rec.pubkey ? answersOf(rec.thread, rec.pubkey, e.d) : null
  const miss = unanswered(form, a).length
  const name = rec.person?.name || (rec.pubkey ? displayName(rec.pubkey) : 'Someone')
  const first = name.split(' ')[0]
  const go = async (action: 'approve' | 'decline', paid?: boolean) => { setErr(''); try { await decideThreaded(e, link, rec, action, paid); setAsk('') } catch (x) { setErr(plainError(x)) } }
  return (
    <div className="screen hostapp" aria-label={`${name}’s application`}>
      <div className="topbar">
        <button className="icon-btn" aria-label="Back" onClick={onClose}>‹</button>
        <h1><span className="nowrap">{name} <LockIcon /></span><small>{e.title}</small></h1>
      </div>
      <div className="scroll hostapp-top">
        <p className="hostapp-line">{rec.kind === 'holder' ? 'Holds a ticket' : rec.state ? STATE_HOST[rec.state] : ''}{t && !t.implicit ? ` · ${t.title}` : ''}{rec.waitlist ? ' · Waitlist' : ''}</p>
        {form.fields.length > 0 && <AnswersCard form={form} values={a?.values ?? {}} mine={false} />}
        {err && <p className="error" role="alert">{err}</p>}
        {rec.kind === 'application' && rec.state === 'pending' && <div className="hostapp-bar">
          <Btn className="btn" onClick={() => (miss ? setAsk('warn') : go('approve'))}>Approve</Btn>
          <button className="btn ghost" onClick={() => setAsk('decline')}>Decline</button>
        </div>}
        {rec.kind === 'application' && rec.state === 'approved' && t?.priced && <div className="hostapp-bar"><Btn className="btn" onClick={() => go('approve', true)}>Mark paid</Btn></div>}
      </div>
      <div className="myapp-conv"><Conversation id={rec.thread} placeholder={`Message ${first}`} empty={<p className="hint myapp-empty">Only {first} and the hosts read this conversation.</p>} /></div>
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
