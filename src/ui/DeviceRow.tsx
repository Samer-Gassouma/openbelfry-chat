// One device row for every list of my devices (rule UI-67, Xavier 30 Nov: "reuse the same code for
// consistency so that it's also fixed everywhere at once. Only show last seen / active"; boards
// encrypted/devices, devices-agent, who-can-read, group-who, notes-self-who, who-agent, laptop-who;
// note n-enc-ui67): Me › Devices (format 3 and 1) and Who can read this (people and groups). One name
// function and one data source (GET /api/me/sessions, by the device's key); one second line, sign-in
// date/time and last seen; a short id suffix when two devices share a title; the red trash on every
// device but this one; no detail screen behind a click.
import { deviceName, whenOf, type SessionRow } from '../core/sealedcore'
export { deviceName }
import { BotIcon, LaptopIcon, PhoneIcon, TrashIcon } from './icons'

const phoneLike = (name: string) => /iphone|android|pixel|galaxy|phone|mobile|ipad|tablet/i.test(name)

const hm = (d: Date) => `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`
const dm = (d: Date) => `${d.getDate()} ${d.toLocaleString('en-GB', { month: 'short' })}`
const longTime = (d: Date) => d.toLocaleString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: 'numeric', minute: '2-digit' })
const atOf = (v: unknown) => { const s = whenOf(v); return Number.isFinite(s) && s > 0 ? new Date(s * 1000) : undefined }
/** A stable short suffix of a device/session id, e.g. "#a1b2". */
export function deviceSuffix(id?: string | null): string {
  const s = (id ?? '').trim()
  return s ? `#${s.slice(-4)}` : ''
}
/** Titles that appear more than once in one device list. */
export function duplicateTitles(titles: string[]): Set<string> {
  const seen = new Set<string>(), repeated = new Set<string>()
  for (const t of titles) { if (seen.has(t)) repeated.add(t); else seen.add(t) }
  return repeated
}
/** The second line, word for word (n-enc-ui67): "Active now" (5 minutes), "Active 12 minutes ago" /
 *  "Active 2 hours ago" (today), "Active yesterday at 9:05", "Active 26 Nov at 23:35", "Never used";
 *  "No longer signed in" without a session. TITLE: the date and time, for the hover. */
export function seenLine(r: SessionRow | undefined, here: boolean, now = Date.now()): { text: string; title?: string } {
  if (here) return { text: 'Active now' }
  if (!r) return { text: 'No longer signed in' }
  const s = whenOf(r.last_activity)
  if (!Number.isFinite(s) || s <= 0) return { text: 'Never used' }
  const t = new Date(s * 1000), ago = Math.max(0, now - t.getTime())
  const title = longTime(t)
  if (ago < 5 * 60_000) return { text: 'Active now', title }
  const today = new Date(now); today.setHours(0, 0, 0, 0)
  if (t.getTime() >= today.getTime()) {
    const min = Math.round(ago / 60_000)
    if (min < 60) return { text: `Active ${min} minutes ago`, title }
    const h = Math.floor(min / 60)
    return { text: `Active ${h} ${h === 1 ? 'hour' : 'hours'} ago`, title }
  }
  if (t.getTime() >= today.getTime() - 86_400_000) return { text: `Active yesterday at ${hm(t)}`, title }
  return { text: `Active ${dm(t)} at ${hm(t)}`, title }
}
/** The row's second line: "Signed in 20 Dec, 12:31 · Active 27 minutes ago" when the session has a
 *  sign-in time, else just the seen line (as the API may not return created_at). */
export function deviceLine(r: SessionRow | undefined, here: boolean, now = Date.now()): { text: string; title?: string } {
  const seen = seenLine(r, here, now)
  const signed = atOf(r?.created_at)
  if (!signed) return seen
  const title = `Signed in ${longTime(signed)}${seen.title ? ` · ${seen.title}` : ''}`
  return { text: `Signed in ${dm(signed)}, ${hm(signed)} · ${seen.text}`, title }
}

/** One of my devices (KEY: its device key; ROW: its session, when there is one). */
export function DeviceRow({ row, here, id, suffix, onRemove, extra, loading }: { row: SessionRow | undefined; here: boolean; /** its device/session key, for the short suffix */ id?: string | null; /** show the id suffix: this title appears more than once */ suffix?: boolean; /** the sessions not read yet: no name or line guessed */ loading?: boolean; onRemove?: (name: string) => void; /** in place of the seen line (format 1: a device added automatically) */ extra?: React.ReactNode }) {
  const name = loading ? '…' : deviceName(row), line = loading ? { text: '' } : deviceLine(row, here)
  const tag = !loading && suffix ? deviceSuffix(id) : ''
  return (
    <div className="home-row seal-dev dev-row">
      <span className="row-ico" aria-hidden="true">{phoneLike(name) ? <PhoneIcon /> : <LaptopIcon />}</span>
      <span className="t"><b>{name}{here && <> <span className="seal-here">This device</span></>}{tag && <> <span className="seal-dev-id">{tag}</span></>}</b><small title={line.title}>{extra ?? line.text}</small></span>
      {!here && !loading && onRemove && <button type="button" className="icon-btn danger who-trash" aria-label={`Remove ${name}`} onClick={() => onRemove(name)}><TrashIcon /></button>}
    </div>
  )
}

/** My agent among my devices (it may read my encrypted conversations; n-enc-ui67, the lead): never
 *  "Active …": "Your agent · access given 2 Oct", no chip; its trash. */
export function AgentDeviceRow({ name, since, onRemove }: { name: string; /** when access was given (s) */ since?: number; onRemove: () => void }) {
  const d = since ? new Date(since * 1000) : undefined
  return (
    <div className="home-row seal-dev dev-row">
      <span className="row-ico" aria-hidden="true"><BotIcon /></span>
      <span className="t"><b>{name}</b><small title={d?.toLocaleString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', hour: 'numeric', minute: '2-digit' })}>Your agent{d ? ` · access given ${dm(d)}` : ''}</small></span>
      <button type="button" className="icon-btn danger who-trash" aria-label={`Remove ${name}’s access`} onClick={onRemove}><TrashIcon /></button>
    </div>
  )
}
