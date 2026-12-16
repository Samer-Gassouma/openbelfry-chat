// Mail client (IMAP and SMTP): open-belfry/server docs/imap.md; boards home/mail-client-* (Home canvas).
// A member reads and sends their belfry mail in Thunderbird, Apple Mail, Outlook… Every call is one
// NIP-98 POST to /api/v1/imap with an `action`. Only where belfry.json has an `imap` block (access.ts).
//
// An app password is shown ONCE: it lives in the screen's state only, never in localStorage,
// IndexedDB, the outbox or any log (the same rule as a bunker link); nothing here keeps it.
import { BELFRY } from '../config'
import { signedFetch } from './sync'

export interface ImapServer { host: string; imap: { port: number; security: string }; smtp: { port: number; security: string }[]; username: string }
export interface ImapPassword { id: string; name: string; created: number | string | null; last_used: number | string | null; ready?: boolean }
export interface ImapStatus { available: boolean; on: boolean; address: string; username: string; server: ImapServer | null; passwords: ImapPassword[]; folders: string[] }
/** A password just made: shown once. */
export interface ImapNew { password: string; id: string; name: string; server?: ImapServer }

/** Fixed words by error code (never the server's text). */
const WORDS: Record<string, string> = {
  imap_off: 'This belfry has mail clients turned off.',
  guest: 'Mail clients are for members.',
  agent: 'Mail clients are for members.',
  not_member: 'Mail clients are for members.',
  already_on: 'It is already on.',
  not_on: 'It is off.',
  invalid: 'A name of 1 to 60 characters.',
  too_many: 'You have 10 passwords already: remove one first.',
  unknown_password: 'That password is already gone.',
  last_password: 'This is your last password: to stop, turn the mail client off.',
  unlock_needed: 'Type one of your passwords first.',
  wrong_unlock: 'That password doesn’t open your mailbox. Type one your mail clients already use.',
  imap_unavailable: 'The mail server didn’t answer. Nothing was changed. Try again in a moment.',
}
export class ImapFailed extends Error { constructor(readonly code: string) { super(WORDS[code] ?? 'That didn’t work. Try again.') } }

async function call<T>(body: Record<string, unknown>): Promise<T> {
  let res: Response
  try { res = await signedFetch(`${BELFRY.api}/imap`, 'POST', body) } catch { throw new ImapFailed('offline') }
  const j = (await res.json().catch(() => ({}))) as T & { error?: string }
  if (!res.ok) throw new ImapFailed(typeof j.error === 'string' ? j.error : 'http')
  return j
}
const str = (x: unknown) => (typeof x === 'string' ? x : '')

/** status: is it on, the address, the passwords (never their secrets), the folders. */
export async function imapStatus(): Promise<ImapStatus> {
  const j = await call<Partial<ImapStatus>>({ action: 'status' })
  return {
    available: j.available !== false, on: j.on === true, address: str(j.address), username: str(j.username) || str(j.address),
    server: j.server && typeof j.server === 'object' ? j.server : null,
    passwords: Array.isArray(j.passwords) ? j.passwords.filter((p) => p && typeof p.id === 'string').map((p) => ({ id: p.id, name: str(p.name) || 'Mail client', created: p.created ?? null, last_used: p.last_used ?? null, ready: p.ready })) : [],
    folders: Array.isArray(j.folders) ? j.folders.filter((f): f is string => typeof f === 'string') : [],
  }
}
/** Turn on: makes the mailbox and its first password (shown once). */
export const imapOn = (name: string) => call<ImapNew & { on: boolean }>({ action: 'on', name: name.trim().slice(0, 60) })
/** Turn off: the mailbox is deleted. */
export const imapOff = () => call<{ on: false }>({ action: 'off' })
/** Another password: UNLOCK is one the member already uses (it unwraps the mailbox for the new one). */
export const imapCreate = (name: string, unlock: string) => call<ImapNew>({ action: 'create', name: name.trim().slice(0, 60), unlock: unlock.trim() })
export const imapDelete = (id: string) => call<{ deleted: string }>({ action: 'delete', id })
