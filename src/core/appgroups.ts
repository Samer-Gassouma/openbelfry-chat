// The groups the belfry makes for an event's applications, as people see them (EV-94, Xavier
// 2026-12-18): "<Name>'s application to <event>", the applicant's face, the tags #applications and
// #<event>; the hosts' group: "Hosts of <event>". All of it worked out HERE from the application's
// records (mine: GET /me/applications; an event I host: GET /events/<link>/applications), kept on this
// device, and never written to the group: the relay serves a private group's name to every member of
// the belfry (encrypted.md §22), so the name on the relay stays "Application" / "Hosts".
import { BELFRY } from '../config'
import { kvGet, kvSet } from './db'
import { threadedApplications } from './access'
import { hostsList, hostsListKnown, type AppRecord } from './applications'
import { slug } from './actions'
import { calendar, displayName, groups, isAppGroupId, setAppGroupNamer, type CalEvent } from './model'
import { subscribe, touch } from './store'
import { isLocalOnly, me, signedFetch } from './sync'

export interface AppGroup {
  kind: 'thread' | 'hosts'
  /** the event: its d, and what the record said of it (the event itself may not be on this device) */
  d: string
  link: string
  title: string
  /** a thread: whose application it is, and the name the belfry gave when the profile isn't here */
  applicant?: string
  person?: string
}
type Known = Record<string, AppGroup>
let known: Known = {}
let loadedFor = ''
const KV = () => 'appgroups:' + me()
const THREAD = /^pod-apply-[a-z0-9-]{4,40}$/, HOSTS = /^pod-hosts-[a-z0-9-]{4,40}$/

const eventOf = (d: string) => calendar().find((e) => e.d === d)
const linkOf = (e: CalEvent) => e.slug || e.d

function same(a: AppGroup | undefined, b: AppGroup) { return !!a && a.kind === b.kind && a.d === b.d && a.link === b.link && a.title === b.title && a.applicant === b.applicant && a.person === b.person }
let dirty = false
function learn(id: string, g: AppGroup) {
  if (!g.d || same(known[id], g)) return
  known[id] = g
  dirty = true
}
function settle() {
  if (!dirty) return
  dirty = false
  void kvSet(KV(), known).catch(() => {})
  setAppGroupNamer(nameFor)
  touch()
}
/** A record as the belfry gives it (its `event` is {d, link, title}; an older belfry: the d alone). */
function take(raw: unknown, mine: boolean, e?: CalEvent) {
  if (!raw || typeof raw !== 'object') return
  const r = raw as Record<string, unknown>
  if (typeof r.thread !== 'string' || !THREAD.test(r.thread) || typeof r.hosts !== 'string' || !HOSTS.test(r.hosts)) return
  const ev = r.event && typeof r.event === 'object' ? (r.event as Record<string, unknown>) : undefined
  const d = e?.d ?? (typeof ev?.d === 'string' ? ev.d : typeof r.event === 'string' ? r.event : '')
  if (!d) return
  const there = e ?? eventOf(d)
  const link = there ? linkOf(there) : typeof ev?.link === 'string' ? ev.link : d
  const title = (there?.title ?? (typeof ev?.title === 'string' ? ev.title : '')).slice(0, 200)
  const person = r.person && typeof r.person === 'object' && typeof (r.person as { name?: unknown }).name === 'string' ? ((r.person as { name: string }).name).slice(0, 100) : undefined
  const applicant = mine ? me() : typeof r.pubkey === 'string' && /^[0-9a-f]{64}$/.test(r.pubkey) ? r.pubkey : known[r.thread]?.applicant
  learn(r.thread, { kind: 'thread', d, link, title, applicant, person: mine ? undefined : person ?? known[r.thread]?.person })
  learn(r.hosts, { kind: 'hosts', d, link, title })
}

// ---- what is asked of the belfry -------------------------------------------------------------------
let mineAt = 0, asking = false
const askedList = new Map<string, number>() // link → when its hosts' list was last read for this
async function askMine() {
  if (asking || Date.now() - mineAt < 5 * 60e3) return
  asking = true; mineAt = Date.now()
  try {
    const r = await signedFetch(`${BELFRY.api}/me/applications`, 'GET')
    if (!r.ok) return
    const j = (await r.json().catch(() => ({}))) as { applications?: unknown }
    for (const x of Array.isArray(j.applications) ? j.applications : []) take(x, true)
    settle()
  } catch { /* offline: what this device kept */ } finally { asking = false }
}
/** Read again what is known, and ask for what isn't: only while a group of these kinds has no name here. */
function look() {
  const k = me()
  if (!k) return
  if (loadedFor !== k) {
    loadedFor = k; known = {}; mineAt = 0; askedList.clear()
    setAppGroupNamer(nameFor)
    void kvGet<Known>(KV()).then((v) => { if (v && typeof v === 'object' && loadedFor === k) { for (const [id, g] of Object.entries(v)) if (g && typeof g === 'object' && typeof g.d === 'string' && !known[id]) { known[id] = g; dirty = true } settle() } }).catch(() => {})
  }
  const mineGroups = groups().filter((g) => isAppGroupId(g.id) && (g.members.has(k) || g.admins.has(k)))
  // the hosts' lists already read (an event opened, the guest list): everything they say, for nothing
  const hosting = calendar().filter((e) => e.isNew && !e.meeting && e.hosts.has(k))
  const unknown = mineGroups.some((g) => !known[g.id])
  for (const e of hosting) {
    const link = linkOf(e)
    const fresh = unknown && threadedApplications() && Date.now() - (askedList.get(link) ?? 0) > 10 * 60e3
    if (fresh) askedList.set(link, Date.now())
    if (fresh && !isLocalOnly()) hostsList(link) // asks; its answer touches the store, and this runs again
    const l = hostsListKnown(link)
    if (l) for (const r of [...l.applications, ...l.holders, ...(l.earlier as AppRecord[])]) take(r, false, e)
  }
  if (unknown && !isLocalOnly() && threadedApplications()) void askMine()
  // the hosts' group this device asked the belfry for (applications.ts ensureHostsGroup keeps it)
  for (const e of hosting) if (!Object.values(known).some((g) => g.kind === 'hosts' && g.d === e.d)) {
    void kvGet<string>('hosts-group:' + e.d).then((id) => { if (id && HOSTS.test(id) && !known[id]) { learn(id, { kind: 'hosts', d: e.d, link: linkOf(e), title: e.title }); settle() } }).catch(() => {})
  }
  settle()
}
let t: ReturnType<typeof setTimeout> | null = null
let started = false
/** Once, at the app's start. */
export function startAppGroups() {
  if (started) return
  started = true
  setAppGroupNamer(nameFor)
  subscribe(() => { t ??= setTimeout(() => { t = null; look() }, 400) })
  look()
}

// ---- what people see ----------------------------------------------------------------------------------
/** What this device knows of an application's group (a thread or a hosts' group); undefined: not yet. */
export function appGroup(id: string): AppGroup | undefined {
  const g = known[id]
  if (!g) return undefined
  const e = eventOf(g.d)
  return e ? { ...g, link: linkOf(e), title: e.title } : g
}
const possessive = (n: string) => n + '’s'
function nameFor(id: string): string | undefined {
  const g = appGroup(id)
  if (!g) return undefined
  const ev = g.title || 'an event'
  if (g.kind === 'hosts') return `Hosts of ${ev}`
  if (g.applicant && g.applicant === me()) return `Your application to ${ev}`
  const who = g.applicant ? displayName(g.applicant) : ''
  const name = (g.person || who || 'Someone').trim()
  return `${possessive(name)} application to ${ev}`
}
/** The tags of a group, lowercase, without #: an application's group carries `applications` and its
 *  event's (the event's address, else its title as an address); other groups have none today. */
export function groupTags(id: string): string[] {
  const g = appGroup(id)
  if (!g || g.kind !== 'thread') return []
  const e = eventOf(g.d)
  const tag = (e?.slug || (g.title.trim() ? slug(g.title) : '')).toLowerCase()
  return tag && tag !== 'applications' ? ['applications', tag] : ['applications']
}
/** Where an application's group opens: the application's own screen for a host, the event (its chat is
 *  the thread) for the applicant; undefined: an ordinary group, or not known yet. */
export function appGroupPath(id: string): string | undefined {
  const g = appGroup(id)
  if (!g || g.kind !== 'thread' || !g.link) return undefined
  const base = 'events/' + encodeURIComponent(g.link)
  return g.applicant === me() ? base : base + '/app/' + id
}
/** Demo / tests. */
export function demoAppGroups() { look(); return known }
