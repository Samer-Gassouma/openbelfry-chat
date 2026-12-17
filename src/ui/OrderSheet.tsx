// The app's own order of a ticket bought on the community's checkout page (Events canvas
// events/answers-order, -questions, -missing, -paying; code-checkout, -applied, -refusals; EV-73,
// EV-74; sales.md §18.5, §20.1): ONE ticket for this account (no quantity: several are passes for
// others, not decided), a discount code, the total; when the hosts ask something their questions
// come next, and the answers go into the order's thread BEFORE the buyer pays.
import { useEffect, useState } from 'react'
import { askedFor, forgetRecord, myAnswers, sendAnswers } from '../core/applications'
import { eventLinkOf, placesLeft, refreshEvent, type People, type Ticket } from '../core/events'
import { valuesOf, type Values } from '../core/forms'
import { BELFRY } from '../config'
import { displayName, type CalEvent } from '../core/model'
import { plainError } from '../core/net'
import { checkCode, euros, grossOf, keepOrder, keptOrder, makeOrder, normCode, offOf, OrderError, orderIs, readOrder, type CodeCheck } from '../core/orders'
import { QuestionsForm } from './Applications'
import { Btn, Sheet } from './common'
import { ExternalIcon } from './icons'

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`
const names = (l: string[]) => (l.length < 2 ? l.join('') : l.slice(0, -1).join(', ') + ' and ' + l[l.length - 1])

export function OrderSheet({ e, t, p, onClose, onChange }: { e: CalEvent; t: Ticket; p: People; onClose: () => void; /** more than one ticket: back to the list */ onChange?: () => void }) {
  const [code, setCode] = useState('')
  const [applied, setApplied] = useState<CodeCheck | null>(null)
  const [codeErr, setCodeErr] = useState('')
  const [step, setStep] = useState<'order' | 'questions'>('order')
  const [err, setErr] = useState('')
  const [outside, setOutside] = useState(false) // the belfry wants an address this account hasn't proven: the ticket page
  // the order is made and waits for a tap: the browser kept the new tab from opening, or its total isn't the one shown
  const [ready, setReady] = useState<{ pay: string; gross: number; differs: boolean } | null>(null)
  const [initial, setInitial] = useState<Values | undefined>()
  const [clientId] = useState(() => crypto.randomUUID())
  const link = eventLinkOf(e)
  const form = askedFor(e, t)
  const asked = form.fields.length
  const each = grossOf(t.price), cur = t.price?.currency ?? 'EUR'
  const left = placesLeft(t, p)
  const off = offOf(applied, each, 1)
  const total = Math.max(0, Math.round((each - off) * 100) / 100)
  const money = (x: number) => euros(x, cur)
  const hosts = [...e.hosts].map((k) => displayName(k))
  const lock = `Only the hosts${hosts.length && hosts.length <= 3 ? ', ' + names(hosts) + ',' : ''} read your answers. They go to your messages with them, encrypted end to end.`
  // the order this device made for the event before (§20.1: nothing on the event shows it): paid →
  // no second purchase, the event is asked again for the ticket; cancelled or expired → forgotten;
  // still open → the answers already sent are shown again (Pay finds the same order)
  const [kept, setKept] = useState<'reading' | 'paid' | 'none'>('reading')
  useEffect(() => {
    let on = true
    void (async () => {
      const k = await keptOrder(link).catch(() => null)
      if (!k) { if (on) setKept('none'); return }
      const o = await readOrder(k.order)
      const is = o ? orderIs(o) : 'open'
      if (is === 'over') await keepOrder(link, null)
      if (is === 'paid') refreshEvent(link)
      if (!on) return
      if (is === 'open' && k.thread && k.ticket === t.d) setInitial(valuesOf(form, myAnswers(k.thread, e.d)))
      setKept(is === 'paid' ? 'paid' : 'none')
    })()
    return () => { on = false }
  }, [link, t.d]) // eslint-disable-line react-hooks/exhaustive-deps

  const check = async (c: string) => {
    setCodeErr('')
    try { setApplied(await checkCode(t.d, c, 1, t.title)); setCode('') } catch (x) { setApplied(null); setCodeErr(plainError(x)) }
  }

  /** the order, the answers into its thread, then the checkout in a new tab (opened at the tap, so the browser lets it) */
  const pay = async (v?: Values) => {
    setErr('')
    const w = window.open('', '_blank')
    try {
      if (w) w.opener = null
      // back to the chat's own address of the event: a plain path (§20.1)
      const o = await makeOrder(t.d, applied?.code, clientId, `https://chat.${BELFRY.domain}/events/${encodeURIComponent(link)}`, { asked: asked > 0, each, off })
      await keepOrder(link, { order: o.order, ticket: t.d, thread: o.questions?.thread })
      if (v && asked && o.questions) await sendAnswers(link, o.questions, e, t.d, form, v)
      if (!o.pay) throw new Error('The checkout could not be opened. Try again.')
      forgetRecord(link)
      // the order's own total is what is paid: when it isn't the one shown, it is shown first
      const differs = Math.abs(o.total.gross - total) > 0.005
      if (w && !differs) { w.location.href = o.pay; onClose() } else { w?.close(); setReady({ pay: o.pay, gross: o.total.gross, differs }) }
    } catch (x) {
      w?.close()
      if (x instanceof OrderError && x.code === 'invalid_email' && t.checkout) { setOutside(true); return }
      throw x
    }
  }

  if (kept === 'paid') return (
    <Sheet title="You have a ticket" onClose={onClose}>
      <p className="hint">Your order for this event is paid. Your ticket shows on the event.</p>
      <button className="btn" onClick={onClose}>OK</button>
    </Sheet>
  )
  if (outside && t.checkout) return (
    <Sheet title={t.title} onClose={onClose}>
      <p className="hint">This ticket is bought on the community’s ticket page.</p>
      <a className="btn" href={t.checkout} target="_blank" rel="noopener noreferrer" onClick={onClose}>Buy <ExternalIcon /></a>
    </Sheet>
  )
  if (ready) return (
    <Sheet title="Your order is ready" onClose={onClose}>
      <p className="hint">{ready.differs ? `The total is ${money(ready.gross)}. ` : ''}You pay on the community’s checkout page.</p>
      <a className="btn" href={ready.pay} target="_blank" rel="noopener noreferrer" onClick={onClose}>Pay {money(ready.gross)} <ExternalIcon /></a>
    </Sheet>
  )
  if (step === 'questions') return (
    <Sheet title="The hosts’ questions" onClose={onClose}>
      <button type="button" className="row qf-ticket ord-back" onClick={() => setStep('order')}><span className="t"><b>{t.title} · {money(total)}</b></span><span className="link">Change</span></button>
      <QuestionsForm form={form} initial={initial} lock={lock} submit={`Pay ${money(total)} ↗`} busyWord="Opening the checkout…" onSubmit={pay} />
    </Sheet>
  )
  return (
    <Sheet title="Your order" onClose={onClose}>
      <div className="order">
        <div className="ord-row ord-ticket">
          <span className="t"><b>{t.title}</b><small>{money(each)}{left !== undefined ? ` · ${left} left` : ''}{onChange ? <> · <button type="button" className="link" onClick={onChange}>Change</button></> : null}</small></span>
        </div>
        {applied ? (
          <div className="ord-row ord-applied"><span className="t"><b>{applied.code}</b> · {applied.kind === 'percent' ? `${applied.value}% off` : `${money(applied.value)} off`}</span>
            <span className="ord-off">−{money(off)}</span>
            <button type="button" className="link" onClick={() => { setApplied(null); setCodeErr('') }}>Remove</button></div>
        ) : (
          <form className="ord-code" onSubmit={(x) => { x.preventDefault(); x.stopPropagation(); if (normCode(code)) void check(code) }}>
            <label htmlFor="ord-code">Discount code</label>
            <div className="ord-code-f"><input id="ord-code" className="input" value={code} maxLength={40} autoCapitalize="characters" autoCorrect="off" spellCheck={false} onChange={(x) => { setCode(x.target.value); setCodeErr('') }} />
              <Btn className="btn small ghost" disabled={!normCode(code)} onClick={() => check(code)}>Apply</Btn></div>
            {codeErr && <p className="error" role="alert">{codeErr}</p>}
          </form>
        )}
        <div className="ord-row ord-total"><span className="t"><b>Total</b></span><b>{money(total)}</b></div>
        <p className="hint">{asked ? `Next: ${plural(asked, 'question', 'questions')} from the hosts, then you pay on the community’s checkout page.` : `You pay on the community’s checkout page${applied ? '; the code goes with the order' : ''}.`}</p>
        {err && <p className="error" role="alert">{err}</p>}
        {asked ? <button type="button" className="btn" disabled={kept === 'reading'} onClick={() => setStep('questions')}>Next</button>
          : <Btn className="btn" disabled={kept === 'reading'} onClick={async () => { try { await pay() } catch (x) { setErr(plainError(x)) } }}>Pay {money(total)} ↗</Btn>}
      </div>
    </Sheet>
  )
}
