// The app's own order of a ticket bought on the community's checkout page (Events canvas
// events/answers-order, -questions, -missing, -paying; code-checkout, -applied, -refusals; EV-73,
// EV-74; sales.md §18.5, §20): how many, a discount code, the total; when the hosts ask something
// their questions come next, and the answers go into the thread BEFORE the buyer pays.
import { useState } from 'react'
import { askedFor, forgetRecord, sendAnswers } from '../core/applications'
import { eventLinkOf, placesLeft, type People, type Ticket } from '../core/events'
import type { Values } from '../core/forms'
import { displayName, eventUrl, type CalEvent } from '../core/model'
import { plainError } from '../core/net'
import { checkCode, euros, grossOf, makeOrder, normCode, offOf, type CodeCheck } from '../core/orders'
import { QuestionsForm } from './Applications'
import { Btn, Sheet } from './common'
import { ExternalIcon } from './icons'

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`
const names = (l: string[]) => (l.length < 2 ? l.join('') : l.slice(0, -1).join(', ') + ' and ' + l[l.length - 1])

export function OrderSheet({ e, t, p, onClose, onChange }: { e: CalEvent; t: Ticket; p: People; onClose: () => void; /** more than one ticket: back to the list */ onChange?: () => void }) {
  const [n, setN] = useState(1)
  const [code, setCode] = useState('')
  const [applied, setApplied] = useState<CodeCheck | null>(null)
  const [codeErr, setCodeErr] = useState('')
  const [step, setStep] = useState<'order' | 'questions'>('order')
  const [err, setErr] = useState('')
  const [blocked, setBlocked] = useState('') // the checkout's address when the browser kept the new tab from opening
  const [clientId] = useState(() => crypto.randomUUID())
  const link = eventLinkOf(e)
  const form = askedFor(e, t)
  const asked = form.fields.length
  const each = grossOf(t.price), cur = t.price?.currency ?? 'EUR'
  const left = placesLeft(t, p)
  const max = Math.max(1, Math.min(10, left ?? 10))
  const off = offOf(applied, each, n)
  const total = Math.max(0, Math.round((each * n - off) * 100) / 100)
  const money = (x: number) => euros(x, cur)
  const hosts = [...e.hosts].map((k) => displayName(k))
  const lock = `Only the hosts${hosts.length && hosts.length <= 3 ? ', ' + names(hosts) + ',' : ''} read your answers. They go to your messages with them, encrypted end to end.`

  const check = async (c: string, count: number) => {
    setCodeErr('')
    try { setApplied(await checkCode(t.d, c, count, t.title)); setCode('') } catch (x) { setApplied(null); setCodeErr(plainError(x)) }
  }
  // the count changes what a code takes off: asked again
  const count = (k: number) => { const v = Math.max(1, Math.min(max, k)); setN(v); if (applied && v !== n) void check(applied.code, v) }

  /** the order, the answers into its thread, then the checkout in a new tab (opened at the tap, so the browser lets it) */
  const pay = async (v?: Values) => {
    setErr('')
    const w = window.open('', '_blank')
    try {
      if (w) w.opener = null
      const o = await makeOrder(t.d, n, applied?.code, clientId, eventUrl(e), { asked: asked > 0, each, off })
      if (v && asked && o.questions) await sendAnswers(link, o.questions, e, t.d, form, v)
      if (!o.pay) throw new Error('The checkout could not be opened. Try again.')
      forgetRecord(link)
      if (w) { w.location.href = o.pay; onClose() } else setBlocked(o.pay)
    } catch (x) { w?.close(); throw x }
  }

  if (blocked) return (
    <Sheet title="Your order is ready" onClose={onClose}>
      <p className="hint">You pay on the community’s checkout page.</p>
      <a className="btn" href={blocked} target="_blank" rel="noopener noreferrer" onClick={onClose}>Pay {money(total)} <ExternalIcon /></a>
    </Sheet>
  )
  if (step === 'questions') return (
    <Sheet title="The hosts’ questions" onClose={onClose}>
      <button type="button" className="row qf-ticket ord-back" onClick={() => setStep('order')}><span className="t"><b>{t.title} × {n} · {money(total)}</b></span><span className="link">Change</span></button>
      <QuestionsForm form={form} lock={lock} submit={`Pay ${money(total)} ↗`} busyWord="Opening the checkout…" onSubmit={pay} />
    </Sheet>
  )
  return (
    <Sheet title="Your order" onClose={onClose}>
      <div className="order">
        <div className="ord-row ord-ticket">
          <span className="t"><b>{t.title}</b><small>{money(each)} each{left !== undefined ? ` · ${left} left` : ''}{onChange ? <> · <button type="button" className="link" onClick={onChange}>Change</button></> : null}</small></span>
          <span className="ord-step" role="group" aria-label="How many">
            <button type="button" className="icon-btn" aria-label="One less" disabled={n <= 1} onClick={() => count(n - 1)}>−</button>
            <b aria-live="polite">{n}</b>
            <button type="button" className="icon-btn" aria-label="One more" disabled={n >= max} onClick={() => count(n + 1)}>+</button>
          </span>
        </div>
        {applied ? (
          <div className="ord-row ord-applied"><span className="t"><b>{applied.code}</b> · {applied.kind === 'percent' ? `${applied.value}% off` : `${money(applied.value)} off`}{applied.tickets < n ? ` ${plural(applied.tickets, 'ticket', 'tickets')}` : ''}</span>
            <span className="ord-off">−{money(off)}</span>
            <button type="button" className="link" onClick={() => { setApplied(null); setCodeErr('') }}>Remove</button></div>
        ) : (
          <form className="ord-code" onSubmit={(x) => { x.preventDefault(); x.stopPropagation(); if (normCode(code)) void check(code, n) }}>
            <label htmlFor="ord-code">Discount code</label>
            <div className="ord-code-f"><input id="ord-code" className="input" value={code} maxLength={40} autoCapitalize="characters" autoCorrect="off" spellCheck={false} onChange={(x) => { setCode(x.target.value); setCodeErr('') }} />
              <Btn className="btn small ghost" disabled={!normCode(code)} onClick={() => check(code, n)}>Apply</Btn></div>
            {codeErr && <p className="error" role="alert">{codeErr}</p>}
          </form>
        )}
        <div className="ord-row ord-total"><span className="t"><b>Total</b></span><b>{money(total)}</b></div>
        <p className="hint">{asked ? `Next: ${plural(asked, 'question', 'questions')} from the hosts, then you pay on the community’s checkout page.` : `You pay on the community’s checkout page${applied ? '; the code goes with the order' : ''}.`}</p>
        {err && <p className="error" role="alert">{err}</p>}
        {asked ? <button type="button" className="btn" onClick={() => setStep('questions')}>Next</button>
          : <Btn className="btn" onClick={async () => { try { await pay() } catch (x) { setErr(plainError(x)) } }}>Pay {money(total)} ↗</Btn>}
      </div>
    </Sheet>
  )
}
