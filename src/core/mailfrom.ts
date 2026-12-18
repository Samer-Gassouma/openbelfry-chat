// UI-91 (Xavier, 2026-12-18): "whenever we say in the interface that we sent you a 6-digit code, say from which
// email address it has been sent to help people find it if it arrived in their spam. If you detect @gmail.com,
// offer to open gmail (same for other popular email providers)".
// The sender: belfry.json `mail.from` (a bare address; absent when the belfry has no mail provider).
// The provider: from the address the person typed, on this device, by exact domain: nothing is looked up.
import { getBackend } from '../config'

const KEY = 'belfry-mail-from'
const ADDRESS = /^[a-z0-9._%+-]{1,64}@[a-z0-9.-]{1,180}\.[a-z]{2,24}$/
let from = ''
try { const v = localStorage.getItem(KEY) ?? ''; if (ADDRESS.test(v)) from = v } catch { /* private mode */ }
const listeners = new Set<() => void>()
let pinned = false // demo mode (tests): the sender a test gave stays
/** What belfry.json says (its whole `mail` value): a readable belfry.json without it forgets the sender. */
export function setMailFrom(mail: unknown) {
  if (pinned) return
  const v = mail && typeof mail === 'object' ? (mail as { from?: unknown }).from : undefined
  const next = typeof v === 'string' && ADDRESS.test(v.trim().toLowerCase()) ? v.trim().toLowerCase() : ''
  if (next === from) return
  from = next
  try { if (from) localStorage.setItem(KEY, from); else localStorage.removeItem(KEY) } catch { /* private mode */ }
  listeners.forEach((f) => f())
}
export const mailFrom = () => from
export const onMailFrom = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f) } }

export interface MailProvider { name: string; url: string }
const TABLE: [string, string[], (sender: string) => string][] = [
  ['Gmail', ['gmail.com', 'googlemail.com'], (s) => (s ? `https://mail.google.com/mail/u/0/#search/from%3A${encodeURIComponent(s)}` : 'https://mail.google.com/')],
  ['Outlook', ['outlook.com', 'hotmail.com', 'live.com', 'msn.com', 'hotmail.fr', 'outlook.fr', 'live.fr', 'hotmail.co.uk'], () => 'https://outlook.live.com/mail/'],
  ['Yahoo Mail', ['yahoo.com', 'ymail.com'], () => 'https://mail.yahoo.com/'],
  ['iCloud Mail', ['icloud.com', 'me.com', 'mac.com'], () => 'https://www.icloud.com/mail'],
  ['Proton Mail', ['proton.me', 'protonmail.com', 'pm.me'], () => 'https://mail.proton.me/'],
  ['Fastmail', ['fastmail.com', 'fastmail.fm'], () => 'https://app.fastmail.com/'],
]
/** The mail service of the address typed, when it is one of the fixed table (yahoo.* too: yahoo.fr, yahoo.co.uk). */
export function mailProvider(email: string, sender = from): MailProvider | null {
  const m = /^[^@\s]+@([a-z0-9.-]+)$/.exec(email.trim().toLowerCase())
  if (!m) return null
  const d = m[1]
  for (const [name, domains, url] of TABLE)
    if (domains.includes(d) || (name === 'Yahoo Mail' && /^yahoo\.[a-z]{2,3}(\.[a-z]{2})?$/.test(d))) return { name, url: url(sender) }
  return null
}
// demo mode only (tests): the sender belfry.json would give ('' = a belfry without a mail provider)
if (typeof window !== 'undefined' && getBackend() === 'demo') (window as unknown as { __demoMailFrom: (v: string) => void }).__demoMailFrom = (v) => { pinned = false; setMailFrom({ from: v }); pinned = true }
