// The app's own order of event tickets (EV-73 boards events/code-checkout, -applied, -refusals,
// -combine; EV-74 answers-order, -questions, -missing, -paying; sales.md §10, §18.5, §20): the
// quantity and a discount code are checked here, the order is made signed by this account, and
// when the hosts ask something its answers go into the thread BEFORE the buyer pays on the
// community's checkout page. Never the server's text: fixed words by error code.
import { BELFRY } from '../config'
import { isLocalOnly, me, signedFetch } from './sync'
import { agentOwner, threadedApplications } from './access'
import { active } from './accounts'
import { kvGet, kvSet } from './db'
import { isGuest } from './invite'
import type { Price } from './prices'
import { requiresWords } from './events'

export interface CodeCheck { code: string; kind: 'percent' | 'amount'; value: number; tickets: number; ticketsLeft?: number; expiresAt?: number | null }
export interface Order {
  order: string; state: string
  total: { gross: number; net?: number; vat?: number }
  discount?: { code: string; tickets: number; amount: number } | null
  pay?: string // where the buyer pays: card_url, else pay_url (checked https)
  questions?: { event: string; thread: string; hosts: string } | null
}

/** Is the order made in the app (sales.md §20.1)? On a belfry with application threads, for a
 *  signed-in account with a proven e-mail address (the one it signed in with): not a guest, not an
 *  agent. Anyone else keeps the Buy link to the community's ticket page. */
export const ordersHere = () => threadedApplications() && !!me() && (isLocalOnly() || (!!active().email && !isGuest(me()) && !agentOwner(me())))

/** The order this device made for an event, kept to come back to it (nothing on the event's own answer shows it). */
export interface KeptOrder { order: string; ticket: string; thread?: string }
export const keptOrder = (link: string) => kvGet<KeptOrder | null>('order:' + link)
export const keepOrder = (link: string, k: KeptOrder | null) => kvSet('order:' + link, k)
/** an order's state, as the app needs it: paid for (no second purchase), over (forgotten), or still open */
export const orderIs = (o: Pick<Order, 'state'>): 'paid' | 'over' | 'open' => (/^(paid|active|complete|completed)$/.test(o.state) ? 'paid' : /^(cancelled|canceled|expired|refunded)$/.test(o.state) ? 'over' : 'open')

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
/** code-refusals: one line per error code */
export function codeWords(error: string, ticketTitle: string, expiresAt?: number | null): string {
  switch (error) {
    case 'unknown_code': return 'No such code for this event. Check the spelling.'
    case 'paused': return 'This code is paused.'
    case 'expired': { if (!expiresAt) return 'This code has ended.'; const d = new Date(expiresAt * 1000); return `This code ended on ${d.getDate()} ${MONTHS[d.getMonth()]}.` }
    case 'used_up': case 'code_used': return 'This code has been used up.'
    case 'not_for_ticket': return `This code isn’t for the ${ticketTitle} ticket.`
    case 'currency': return 'This code is in another currency than this ticket.'
    case 'not_combinable': return 'This order already has a reduction.'
    case 'too_many': case 'rate_limited': return 'Too many tries. Try again in an hour.'
    case 'invalid_code': return 'No such code for this event. Check the spelling.'
    default: return 'The code could not be checked. Try again.'
  }
}
const ORDER_WORDS: Record<string, string> = {
  event_over: 'This event is over.', not_on_sale: 'This ticket isn’t on sale now.', tickets_off: 'Tickets aren’t on sale now.',
  members_only: 'This ticket is for members only.', needs_application: 'The hosts approve who gets this ticket: ask for it first.',
  sold_out: 'There are no places left.', full: 'There are no places left.', already: 'You already have this ticket.',
  unknown_ticket: 'This ticket no longer exists.', too_many: 'Too many tries. Try again in an hour.',
}

export const normCode = (s: string) => s.replace(/\s+/g, '').toUpperCase()

/** one ticket's price with VAT, as the buyer pays it */
export function grossOf(p: Price | undefined): number {
  if (!p) return 0
  const a = Number(p.amount) || 0
  return p.vat && !p.vatIncluded ? Math.round(a * (1 + Number(p.vat) / 100) * 100) / 100 : a
}
/** what a code takes off `count` tickets of `each` (gross) */
export function offOf(c: CodeCheck | null, each: number, count: number): number {
  if (!c) return 0
  const n = Math.min(count, c.tickets || count)
  const off = c.kind === 'percent' ? each * n * c.value / 100 : Math.min(c.value, each) * n
  return Math.round(off * 100) / 100
}
export const euros = (n: number, currency = 'EUR') => {
  try { return new Intl.NumberFormat('en-GB', { style: 'currency', currency }).format(n) } catch { return n.toFixed(2) + ' ' + currency }
}

const json = async (r: Response) => (await r.json().catch(() => ({}))) as Record<string, unknown>
const https = (u: unknown) => { if (typeof u !== 'string') return undefined; try { const x = new URL(u); return x.protocol === 'https:' && !x.username && !x.password ? x.href : undefined } catch { return undefined } }

let demoCodes: Record<string, CodeCheck | string> = { NEIGHBOUR10: { code: 'NEIGHBOUR10', kind: 'percent', value: 10, tickets: 1 }, EARLYMILL: 'paused' }
export function demoSetCodes(m: typeof demoCodes) { demoCodes = m }

export async function checkCode(ticket: string, code: string, count: number, ticketTitle: string): Promise<CodeCheck> {
  const c = normCode(code)
  if (isLocalOnly()) {
    const x = demoCodes[c]
    if (!x) throw new Error(codeWords('unknown_code', ticketTitle))
    if (typeof x === 'string') throw new Error(codeWords(x, ticketTitle))
    return { ...x, tickets: count }
  }
  const r = await signedFetch(`${BELFRY.api}/codes/check`, 'POST', { ticket, code: c, count })
  const j = await json(r)
  if (!r.ok) throw new Error(codeWords(String(j.error), ticketTitle, typeof j.expires_at === 'number' ? j.expires_at : null))
  const kind = j.kind === 'amount' ? 'amount' : 'percent'
  return { code: c, kind, value: Number(j.value) || 0, tickets: Number(j.tickets) || count, ticketsLeft: typeof j.tickets_left === 'number' ? j.tickets_left : undefined, expiresAt: typeof j.expires_at === 'number' ? j.expires_at : null }
}

export let demoOrders: Order[] = []
let demoGross: number | null = null
/** Demo mode only (tests): the order's total as the belfry would count it, when it differs from the preview. */
export function demoSetOrderGross(n: number | null) { demoGross = n }
/** Demo mode only (tests): an order's state as the belfry would report it. */
export function demoSetOrderState(order: string, state: string) { demoOrders = demoOrders.map((o) => (o.order === order ? { ...o, state } : o)) }

/** Why an order was refused, for the one case the sheet handles itself: `invalid_email` (an account
 *  without a proven address: it buys on the checkout page). */
export class OrderError extends Error { constructor(public code: string, words: string) { super(words); this.name = 'OrderError' } }

function orderOf(j: Record<string, unknown>): Order {
  const t = (j.total ?? {}) as Record<string, unknown>
  const q = j.questions as Record<string, unknown> | undefined
  const d = j.discount as Record<string, unknown> | undefined
  return {
    order: String(j.order ?? ''), state: String(j.state ?? ''),
    total: { gross: Number(t.gross) || 0, net: Number(t.net) || undefined, vat: Number(t.vat) || undefined },
    discount: d ? { code: String(d.code), tickets: Number(d.tickets) || 0, amount: Number(d.amount) || 0 } : null,
    pay: https(j.card_url) ?? https(j.pay_url),
    questions: q && typeof q.thread === 'string' && typeof q.hosts === 'string' && /^pod-apply-/.test(q.thread) && /^pod-hosts-/.test(q.hosts) ? { event: String(q.event ?? ''), thread: q.thread, hosts: q.hosts } : null,
  }
}

/** GET /checkout/<order>, by the account that made it: its state and a current payment page. */
export async function readOrder(order: string): Promise<Order | null> {
  if (isLocalOnly()) return demoOrders.find((o) => o.order === order) ?? null
  try {
    const r = await signedFetch(`${BELFRY.api}/checkout/${encodeURIComponent(order)}`, 'GET')
    if (!r.ok) return null
    const o = orderOf(await json(r))
    return o.order ? o : null
  } catch { return null }
}

/** POST /checkout for ONE ticket for this account (sales.md §20.1: no quantity; name and e-mail are
 *  the account's own), signed by it. An order already open for the same ticket and code comes back
 *  with a current payment page; a replay of the same client_id is the FIRST answer as it was, so the
 *  order is read again after it. */
export async function makeOrder(ticket: string, code: string | undefined, clientId: string, returnUrl: string, opts: { asked?: boolean; each?: number; off?: number } = {}): Promise<Order> {
  if (isLocalOnly()) {
    const ev = ticket.split(':')[0]
    const gross = demoGross ?? Math.round(((opts.each ?? 0) - (opts.off ?? 0)) * 100) / 100
    const o: Order = { order: 'o_demo' + clientId.slice(0, 6), state: 'pending', total: { gross }, discount: code ? { code, tickets: 1, amount: opts.off ?? 0 } : null, pay: 'https://checkout.example.org/demo', questions: opts.asked ? { event: ev, thread: `pod-apply-demo-${ev}`, hosts: `pod-hosts-demo-${ev}` } : null }
    demoOrders = [...demoOrders.filter((x) => x.order !== o.order), o]
    return o
  }
  const r = await signedFetch(`${BELFRY.api}/checkout`, 'POST', { ticket, ...(code ? { code: normCode(code) } : {}), pay: 'card', return_url: returnUrl, client_id: clientId })
  const j = await json(r)
  if (!r.ok) {
    const e = String(j.error)
    if (e === 'invalid_email') throw new OrderError(e, 'This ticket is bought on the community’s ticket page.')
    if (e === 'requires') throw new OrderError(e, requiresWords(j)) // EV-95: it needs a ticket to another event
    if (e in ORDER_WORDS) throw new OrderError(e, ORDER_WORDS[e])
    if (['unknown_code', 'paused', 'expired', 'used_up', 'not_for_ticket', 'currency', 'not_combinable', 'code_used'].includes(e)) throw new OrderError(e, codeWords(e, '', typeof j.expires_at === 'number' ? j.expires_at : null))
    throw new OrderError(e, 'Your order did not go through. Try again.')
  }
  const o = orderOf(j)
  if (!o.order) throw new OrderError('bad_answer', 'Your order did not go through. Try again.')
  if (r.headers.get('X-Belfry-Replayed') === '1') { const now = await readOrder(o.order); if (now) return { ...now, questions: now.questions ?? o.questions } }
  return o
}
