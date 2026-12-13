// Use another Nostr app (server docs/remote-apps.md; boards home/remote-*, Home canvas v53; Xavier's
// go to the lead, 13 Dec): the belfry signs for the member in another Nostr app (Primal, Damus…),
// by a bunker link the member pastes there or by the app's nostrconnect code pasted here. Every call
// is NIP-98 by the account's key (signedFetch). A bunker link carries a one-time secret: it lives in
// the screen's state only, never stored, logged or sent anywhere but the clipboard the member asks for.
import { BELFRY } from '../config'
import { signedFetch } from './sync'

export interface RemoteApp {
  id: string; name: string | null; url: string | null; host: string | null
  decrypt: boolean; profile: boolean | null; follows: boolean | null
  state: 'connected' | 'pending'; via: 'nostrconnect' | 'bunker'
  created: number; used: number | null; expires: number
}
export interface Preview { name: string | null; host: string | null; asks: { sign: boolean; decrypt: boolean }; known: boolean }
export type Switches = { decrypt?: boolean; profile?: boolean; follows?: boolean }

/** Fixed words for each code the API answers (never its own text). */
const WORDS: Record<string, string> = {
  guest: 'Guests can’t connect other apps.',
  agent: 'Agents can’t connect other apps.',
  no_pass: 'This account can’t connect other apps.',
  own_key: 'You hold your own key: connect other apps with your own signer.',
  unsupported: 'This belfry can’t connect other apps.',
  signer: 'Your belfry’s signer isn’t answering. Try again in a moment.',
  invalid_uri: 'Belfry can’t use this code. Show a new one in the app and try again.',
  key_taken: 'This app is already connected to another account. Use a new code from the app.',
  limit: 'You have 10 apps and links. Remove one to connect another.',
  too_many: 'Too many connections this hour. Try again later.',
  unreachable: 'The app didn’t answer. Check it’s still open, then try again.',
  relays_full: 'Your belfry can’t reach more relays just now.',
  relay: 'Your belfry’s relay isn’t answering. Try again in a moment.',
  not_found: 'This app is no longer connected.',
  invalid: 'Not done: try again.',
}
/** Board home/remote-errors (Home v54): each connect failure's title and its one way on. */
export const FAIL_HEAD: Record<string, [string, 'again' | 'apps' | 'ok']> = {
  invalid_uri: ['A code Belfry can’t use', 'again'],
  key_taken: ['Another account’s app', 'again'],
  limit: ['10 apps already', 'apps'],
  too_many: ['Too many tries', 'ok'],
  unreachable: ['No answer', 'again'],
}
export class RemoteFailed extends Error {
  constructor(public code: string) {
    super(WORDS[code] ?? (code === 'offline' ? 'No connection to the belfry. Try again.' : 'Not done: try again.'))
  }
}

async function call<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  let r: Response
  try { r = await signedFetch(`${BELFRY.api}/remote-apps${path}`, method, body) } catch { throw new RemoteFailed('offline') }
  const j = (await r.json().catch(() => ({}))) as { error?: string; code?: string } & T
  if (!r.ok) throw new RemoteFailed(String(j.error || j.code || r.status))
  return j
}

export const listApps = () => call<{ apps: RemoteApp[] }>('').then((j) => (Array.isArray(j.apps) ? j.apps : []))
export const previewCode = (uri: string) => call<Preview>('/preview', 'POST', { uri })
export const connectCode = (uri: string, decrypt: boolean) => call<{ app: RemoteApp }>('', 'POST', { uri, decrypt }).then((j) => j.app)
/** A bunker link: { url } is shown once and kept nowhere. */
export const makeLink = (name: string) => call<{ id: string; url: string; expires_at: number; app: RemoteApp }>('/bunker', 'POST', name.trim() ? { name: name.trim().slice(0, 40), decrypt: false } : { decrypt: false })
export const setSwitches = (id: string, s: Switches) => call<{ app: RemoteApp }>(`/${encodeURIComponent(id)}/permissions`, 'POST', s).then((j) => j.app)
export const disconnect = (id: string) => call<{ ok: boolean }>(`/${encodeURIComponent(id)}/disconnect`, 'POST', {})

/** The app's name as the member sees it (what the app says, or the name they gave the link). */
export const appName = (a: { name: string | null; host?: string | null }) => a.name || a.host || 'This app'
/** A switch as it applies: null (made before the switches) counts as on, as the server's list says. */
export const on = (v: boolean | null) => v !== false
/** A code pasted in: trimmed, nothing else changed (the API reads it as it is). */
export const cleanCode = (s: string) => s.trim()
export const looksLikeCode = (s: string) => /^nostrconnect:\/\/[0-9a-f]{64}\?/i.test(cleanCode(s))
/** A bunker link for the screen: the secret never shown. */
export const maskLink = (url: string) => url.replace(/^bunker:\/\/([0-9a-f]{4})[0-9a-f]+([0-9a-f]{4})/i, 'bunker://$1…$2').replace(/secret=[^&]*/, 'secret=••••••')
