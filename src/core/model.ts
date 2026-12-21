import { metadataPinned, relaySelf } from './relayself'
import { carried, textAndFiles, titleAndFiles, movedFromOf, movedToOf, type Moved, type MovedFrom } from './convtodos'
import { roleOf } from './myrole'
import { clearInGroup } from './enc/core'
import { encryptedMedia } from './dmfiles'
import { sha256 } from '@noble/hashes/sha256'
import { bytesToHex } from '@noble/hashes/utils'
import { nip19 } from 'nostr-tools'
import { BELFRY, LABEL_NS, getBackend, OWN, PRIMARY } from '../config'
import { addEvents, all, heldEvent, tag, type Ev } from './store'
import { isLocalOnly, me, queryComplete, setWriteGuard, groupWrapReady, setPrivateVerdict } from './sync'
import { plainName, plainOf } from './refs'
import { agentOwner, belfryAdminKeys, belfryGroupsKey, isAdmin as isAdminNow, encryptedFormat, encSeen, agentGivenName } from './access'
import { NOT_CHANNELS, placeName } from './places'
import { isKeyedGroup } from './enc/threadengine'
import { muted } from './mute'

// Derived views over the event log, backed by a single-pass per-log index so every view lookup is O(1) amortized.

const byTime = (a: Ev, b: Ev) => a.created_at - b.created_at || (a.id < b.id ? -1 : 1)

/** One result per state of the event log. Views ask for profiles(), groups(), etc. many times per
 *  render: computed once, until the log changes (all() then returns a new list). */
function perLog<T>(compute: (list: Ev[]) => T): () => T {
  let key: Ev[] | undefined
  let val: T
  return () => {
    const list = all(me())
    if (list !== key) { val = compute(list); key = list }
    return val
  }
}

function perLogMap<K, V>(compute: (key: K, list: Ev[]) => V): (key: K) => V {
  let listKey: Ev[] | undefined
  const map = new Map<K, V>()
  return (key: K) => {
    const list = all(me())
    if (list !== listKey) { map.clear(); listKey = list }
    if (map.has(key)) return map.get(key)!
    const val = compute(key, list)
    map.set(key, val)
    return val
  }
}

function pushMap<K, V>(m: Map<K, V[]>, k: K, v: V) {
  let a = m.get(k)
  if (!a) m.set(k, (a = []))
  a.push(v)
}

function computeDeleted(list: Ev[], authors?: Map<string, string>) {
  const out = new Set<string>()
  const auth = authors ?? new Map(list.map((e) => [e.id, e.pubkey]))
  for (const e of list) {
    // kind 9005: a moderator removed it (the relay only takes those from moderators)
    if (e.kind === 9005) for (const t of e.tags) if (t[0] === 'e' && t[1]) out.add(t[1])
    if (e.kind !== 5) continue
    for (const t of e.tags) {
      if (t[0] === 'e' && auth.get(t[1]) === e.pubkey) out.add(t[1])
      if (t[0] === 'a' && t[1]?.split(':')[1] === e.pubkey) out.add(t[1])
    }
  }
  return out
}

const logIndex = perLog((list) => {
  const byId = new Map<string, Ev>()
  const authors = new Map<string, string>()
  const byGroup = new Map<string, Ev[]>()
  const tasksByList = new Map<string, Ev[]>()
  const editsList: Ev[] = []
  const webByGroup = new Map<string, Ev[]>()
  const inboxByGroup = new Map<string, Ev[]>()
  const inboxLegacy: Ev[] = []
  const dropsByGroup = new Map<string, Ev[]>()
  const pinsByGroup = new Map<string, Ev[]>()
  const topicsByGroup = new Map<string, Ev[]>()
  const labelsByGroup = new Map<string, Ev[]>()
  const meta39000 = new Map<string, string>()
  const proposals30023: Ev[] = []
  const propStatusByGroup = new Map<string, Ev[]>()
  const pollsByGroup = new Map<string, Ev[]>()
  const votesByPoll = new Map<string, Ev[]>()
  const guestInvitesByGroup = new Map<string, Ev[]>()
  const guestGroupsByPubkey = new Map<string, Set<string>>()

  for (const e of list) {
    byId.set(e.id, e)
    authors.set(e.id, e.pubkey)
    const k = e.kind
    const h = tag(e, 'h')
    if (h) pushMap(byGroup, h, e)
    if (k === EDIT_KIND) editsList.push(e)
    else if (k >= 2100 && k <= 2103) {
      const t = tag(e, 't')
      if (t) pushMap(tasksByList, t, e)
    } else if (k === 39000) {
      const d = tag(e, 'd')
      if (d) meta39000.set(d, e.pubkey)
    } else if (k === 30078) {
      const d = tag(e, 'd') ?? ''
      if (d.startsWith(WEB_D) && h && d === WEB_D + h) pushMap(webByGroup, h, e)
      else if (d.startsWith(INBOX_D + ':')) pushMap(inboxByGroup, d.slice(INBOX_D.length + 1), e)
      else if (d === INBOX_D) inboxLegacy.push(e)
      else if (d.startsWith('drop:') && h) pushMap(dropsByGroup, h, e)
    } else if (k === 1985 && h) {
      const ns = tag(e, 'L')
      if (ns === PIN_NS) pushMap(pinsByGroup, h, e)
      else if (ns === TOPIC_NS) pushMap(topicsByGroup, h, e)
      else if (ns === LABEL_NS) pushMap(labelsByGroup, h, e)
      else if (ns === PROPOSAL_NS) pushMap(propStatusByGroup, h, e)
    } else if (k === 30023 && e.tags.some((t) => t[0] === 't' && t[1] === 'proposal')) {
      proposals30023.push(e)
    } else if (k === 1068 && h) {
      pushMap(pollsByGroup, h, e)
    } else if (k === 1018) {
      const pe = tag(e, 'e')
      if (pe) pushMap(votesByPoll, pe, e)
    }
    if (k === 9000 && h && tag(e, 'invited-by') && tag(e, 'reading') !== '1') {
      pushMap(guestInvitesByGroup, h, e)
      const p = tag(e, 'p')
      if (p) {
        let s = guestGroupsByPubkey.get(p)
        if (!s) guestGroupsByPubkey.set(p, (s = new Set()))
        s.add(h)
      }
    }
  }
  const del = computeDeleted(list, authors)
  const editsMap = new Map<string, Ev>()
  for (const e of editsList) {
    if (del.has(e.id)) continue
    const id = tag(e, 'e')
    if (!id || authors.get(id) !== e.pubkey) continue
    const had = editsMap.get(id)
    if (!had || had.created_at < e.created_at || (had.created_at === e.created_at && had.id < e.id)) editsMap.set(id, e)
  }
  return {
    list, byId, deleted: del, edits: editsMap, editsList, byGroup, tasksByList,
    webByGroup, inboxByGroup, inboxLegacy, dropsByGroup, pinsByGroup, topicsByGroup,
    labelsByGroup, meta39000, proposals30023, propStatusByGroup, pollsByGroup, votesByPoll,
    guestInvitesByGroup, guestGroupsByPubkey,
  }
})

export function deleted(list: Ev[]) {
  const idx = logIndex()
  return list === idx.list ? idx.deleted : computeDeleted(list)
}

/** O(1) groups that have a guest-invite 9000 for PUBKEY (for fast isGuest/isAgent checks). */
export const guestGroupsOf = (pubkey: string): Set<string> | undefined => logIndex().guestGroupsByPubkey.get(pubkey)

// ---- profiles ---------------------------------------------------------------

export interface Profile { name?: string; picture?: string; nip05?: string }

export const profiles: () => Map<string, Profile> = perLog((list) => {
  const out = new Map<string, Profile & { at: number; id?: string }>()
  const guests: [string, string][] = []
  for (const e of list) {
    // a guest's name, from the event that put them in a channel (guests.py), until a profile
    if (e.kind === 9000 && tag(e, 'name')) { const p = tag(e, 'p'); if (p) guests.push([p, tag(e, 'name')!.slice(0, 100)]) }
    if (e.kind !== 0) continue
    const prev = out.get(e.pubkey)
    // the newest wins; two in the same second: my queued one, else the lowest id (NIP-01, as relays
    // keep it), so every device and every view agrees on one profile
    if (prev && (prev.at > e.created_at || (prev.at === e.created_at && !e.pending && (prev.id ?? '') <= e.id))) continue
    try {
      const p = JSON.parse(e.content)
      out.set(e.pubkey, { name: p.display_name || p.name, picture: p.picture, nip05: p.nip05, at: e.created_at, id: e.pending ? '' : e.id })
    } catch { /* bad profile json */ }
  }
  for (const [pk, name] of guests) if (!out.get(pk)?.name) out.set(pk, { ...out.get(pk), name, at: out.get(pk)?.at ?? 0 })
  return out
})

/** The name other people know someone by (never "You"): for e-mail From lines and signatures. */
export function realName(pubkey: string, ps = profiles()) {
  const p = ps.get(pubkey)
  return p?.name || p?.nip05?.split('@')[0] || ''
}

/** Keys a 9000 marks as an agent (`agent` 1): an agent with no name reads "An agent". */
const agentKeys: () => Set<string> = perLog((list) => new Set(list.filter((e) => e.kind === 9000 && tag(e, 'agent') === '1').map((e) => tag(e, 'p')).filter((p): p is string => !!p)))
export const looksLikeAgent = (pubkey: string) => !!agentOwner(pubkey) || agentKeys().has(pubkey)

// Never a shortened npub (to-do bbd452d5, 2026-11-19): a name not known is asked for (names.ts:
// kind 0 on both relays) and reads "Somebody" for a person, "An agent" for an agent meanwhile;
// screens that show a name on its own show a grey bar while it is being asked (PersonName).
let missing: (pubkey: string) => void = () => {}
export const onMissingName = (f: (pubkey: string) => void) => { missing = f }
export const FALLBACK_PERSON = 'Somebody'
export const FALLBACK_AGENT = 'An agent'
export const fallbackName = (pubkey: string) => (looksLikeAgent(pubkey) ? FALLBACK_AGENT : FALLBACK_PERSON)

export function displayName(pubkey: string, ps = profiles()) {
  if (pubkey === me()) return 'You'
  const given = agentGivenName(pubkey) // an agent's name, as its owner chose it
  if (given) return given
  const p = ps.get(pubkey)
  const n = p?.name || p?.nip05?.split('@')[0]
  if (n) return n
  // a reading guest (a 9000 tagged reading, never named): "Guest" until they save (cards/contribute-save)
  if (allGroups().some((g) => g.reading.has(pubkey))) return 'Guest'
  missing(pubkey)
  return fallbackName(pubkey)
}

// ---- groups (NIP-29) --------------------------------------------------------

export interface Group {
  id: string
  /** The name to show: on-brand for the default places while their own name is the default (places.ts). */
  name: string
  /** The group's own name as the relay has it (what an edit writes back). */
  rawName: string
  /** no name known yet: NAME is a neutral word ("this channel"), never something to save */
  unnamed?: boolean
  about: string
  picture?: string
  createdAt: number
  lastActivity: number
  members: Set<string>
  /** guests who only opened a link so far (guest mode, guests.py): reading, not counted as members */
  reading: Set<string>
  isEvent: boolean
  /** A group (a working group; ids `pod-…`, the protocol's old word): a channel with a parent
   *  (where it was posted), its own members, events and sub-groups. */
  isPod: boolean
  /** A proposal: a channel holding one NIP-23 text (versioned), a status and a vote. */
  isProposal: boolean
  /** For a pod or proposal: the channel or pod it lives in ('general' when unknown). */
  parent?: string
  /** NIP-29 `closed`: joining takes an application (9021) that an admin admits (9000). */
  closed: boolean
  /** The question applicants answer (our `prompt` tag on the group's 9002). */
  prompt?: string
  /** How many members vouching admits an applicant (our `vouches` tag on the 9002, 1–5;
   *  0: its admins accept). Belfry's vouches.py does the admitting. */
  vouches: number
  /** Private: `closed` + `private` on the 9007 / 9002 (docs/one-shape.md, 2026-11-22): only the
   *  people its admins add get in. No Apply, no card, not listed to others; a 9021 isn't shown. */
  inviteOnly: boolean
  admins: Set<string>
  /** The server's own sets (Belfry's mail.group_admins, webthreads.py): the p keys of the relay's
   *  latest 39001 (undefined until one arrived) and the admins by role. ADMINS adds the 9007
   *  creator on top, for the screens before the 39001 arrives; settings the server reads count
   *  only these. */
  adminList?: string[]
  roleAdmins: Set<string>
  /** Who decides its requests to join (MOD-9, ONB-89): its creator (the first 9007's author, or its
   *  `by` when the groups key made it) and its admins by role (latest 9000/9001). Never the 39001
   *  nor the belfry's admins as such: the server answers 403 not_allowed to them. */
  stewards: Set<string>
  /** its creator (first 9007's author, or its `by`), when known */
  creator?: string
  /** Open applications to a closed group: the latest 9021 of someone not admitted nor declined. */
  applications: Application[]
  pending: boolean
  /** Archived (our `archived` tag on the group's 9002: "1", and "0" to unarchive; the latest 9002
   *  that says anything about it wins): out of every list, read only, until it is unarchived.
   *  Never for `general`, events or proposals. The relay enforces none of it. */
  archived: boolean
  /** Its own metadata is here (a 9007, 9002 or 39000): the group exists, or did. */
  known: boolean
}

export interface Application { pubkey: string; answer: string; at: number; ev: Ev }

export type ChannelType = 'channel' | 'event' | 'pod' | 'proposal'
export const channelType = (g?: Group): ChannelType => (g?.isEvent ? 'event' : g?.isPod ? 'pod' : g?.isProposal ? 'proposal' : 'channel')
/** A pod's shape has as many sides as it has members: a triangle up to 3, a square for 4, … the
 *  more people, the closer to a circle (PodShape in icons.tsx draws it; this is the text form). */
export const podSides = (members: number) => Math.max(3, Math.min(members, 12))
const POD_GLYPH: Record<number, string> = { 3: '△', 4: '□', 5: '⬠', 6: '⬡' }
/** A public channel (its page on the web is on, visibility public) shows a globe, not a hash. */
export const isPublicChannel = (g?: Group) => { const w = webPage(g); return !!w?.on && w.visibility === 'public' }
export const channelIcon = (g?: Group) => (g?.isEvent ? '📅' : g?.isPod ? (POD_GLYPH[podSides(g.members.size)] ?? '○') : g?.isProposal ? '📝' : isPublicChannel(g) ? '🌐' : '#')
// ---- channel references: a channel picked after "#" in the composer is written as
// nostr:naddr1… (NIP-19/27: kind 39000, the group's metadata, by the relay's key, d = group id),
// shown as a "#name" chip that opens the channel. A "#word" typed by hand stays a topic.
export const NADDR = /nostr:(naddr1[02-9ac-hj-np-z]{20,400})/g
/** "nostr:naddr1…" for a channel, or undefined when its metadata hasn't been seen. */
export function channelRef(id: string): string | undefined {
  const pubkey = logIndex().meta39000.get(id)
  if (!pubkey) return undefined
  return 'nostr:' + nip19.naddrEncode({ kind: 39000, pubkey, identifier: id, relays: [BELFRY.groupsRelay] })
}
/** The group id an naddr points to, if it is a NIP-29 group's metadata. */
export function channelOfNaddr(naddr: string): string | undefined {
  try { const d = nip19.decode(naddr); return d.type === 'naddr' && d.data.kind === 39000 ? d.data.identifier : undefined } catch { return undefined }
}
/** Text for one-line previews: mentions as "@…", each reference to something of this belfry (a
 *  channel, event, to-do, message, person, drop box…) as its name, never its address (refs.ts). */
export function plainRefs(text: string, npub = '@…'): string {
  return plainOf(text, (r) => plainName(r, me()), OWN, npub)
}
export const isPodId = (id: string) => id.startsWith('pod-')
export const isProposalId = (id: string) => id.startsWith('prop-')
/** The pod a chat post announces (its `pod` tag), if any. */
// ---- who really made it: the cards server signs for the claimer (Xavier, 23 Nov) --------------
// The groups key signs a card's group or topic (9007, 9002, the "New group" post in general, the
// first line) and names the person in ["by", <pubkey>]. Honoured only on events whose author is
// exactly the groups key (belfry.json groups_key). Groups claimed before the server wrote `by`: the
// ["p", …] of the group's kind 9 tagged ["card", "1"] by the groups key.
let claimers: { list: Ev[]; map: Map<string, string> } = { list: [], map: new Map() }
function claimerOf(group: string): string | undefined {
  const list = all(me())
  if (claimers.list !== list) {
    const gk = belfryGroupsKey(), map = new Map<string, string>()
    if (gk) for (const e of list) if (e.kind === 9 && e.pubkey === gk && e.tags.some((t) => t[0] === 'card' && t[1] === '1')) {
      const h = e.tags.find((t) => t[0] === 'h')?.[1], p = e.tags.find((t) => t[0] === 'p' && /^[0-9a-f]{64}$/.test(t[1] ?? ''))?.[1]
      if (h && p && !map.has(h)) map.set(h, p)
    }
    claimers = { list, map }
  }
  return claimers.map.get(group)
}
/** A decision a host made from Airtable (docs/airtable.md §4): the groups key's 9000 / 9001 with
 *  ["by", <host>] and ["via", "airtable"]. The apps say "<Name> via Airtable". Honoured only on the
 *  groups key's own events, like `by`. */
export function viaAirtable(e: { pubkey: string; kind: number; tags: string[][] }): boolean {
  const gk = belfryGroupsKey()
  return !!gk && e.pubkey === gk && (e.kind === 9000 || e.kind === 9001) && e.tags.some((t) => t[0] === 'via' && t[1] === 'airtable') && e.tags.some((t) => t[0] === 'by' && /^[0-9a-f]{64}$/.test(t[1] ?? ''))
}
/** E's real author: the person behind an event the groups key signed for them (["by"], or the
 *  card's claimer); anyone else's events are their own. */
export function authorOf(e: { pubkey: string; kind: number; tags: string[][] }): string {
  const gk = belfryGroupsKey()
  if (!gk || e.pubkey !== gk) return e.pubkey
  const by = e.tags.find((t) => t[0] === 'by' && /^[0-9a-f]{64}$/.test(t[1] ?? ''))?.[1]
  if (by) return by
  const group = e.tags.find((t) => t[0] === 'pod')?.[1] ?? e.tags.find((t) => t[0] === 'h')?.[1]
  return (group && claimerOf(group)) || e.pubkey
}

/** The topic a town-square post announces (the cards server: ["t","new-topic"], ["channel", <hashtag>]). */
export const newTopicOf = (e: Ev) => e.kind === 9 && e.tags.some((t) => t[0] === 't' && t[1] === 'new-topic') ? tag(e, 'channel') : undefined
export const podOf = (e: Ev) => {
  const v = tag(e, 'pod')
  return v && isPodId(v) ? v : undefined
}
/** The proposal a chat post announces (its `proposal` tag), if any. */
export const proposalOf = (e: Ev) => {
  const v = tag(e, 'proposal')
  return v && isProposalId(v) ? v : undefined
}

/** Can this group be archived at all? Channels and groups; not `general`, events or proposals. */
export const archivable = (id: string) => id !== 'general' && !id.startsWith('ws-') && !id.startsWith('ev-') && !isProposalId(id)

interface GroupSets { live: Group[]; archived: Group[]; every: Group[]; byId: Map<string, Group>; gone: Map<string, Group> }
// ---- the groups the belfry makes for an event's applications (EV-94) --------------------------------
// `pod-apply-…` (a participant's thread) and `pod-hosts-…` (the hosts' group) carry the same name for
// everyone on the relay ("Application", "Hosts"): their real name ("Lina's application to Garden day",
// "Hosts of Garden day") is worked out on this device from the application's record (core/appgroups.ts)
// and never written to the group. Until the record is known the name is unknown (the grey bar), never
// the relay's word.
export const isAppGroupId = (id: string) => id.startsWith('pod-apply-') || id.startsWith('pod-hosts-')
let appNamer: ((id: string) => string | undefined) | undefined
let appNames = 0
const appNamed = new WeakMap<object, number>()
/** core/appgroups.ts gives the names; call again (same function) when what it knows changed. */
export function setAppGroupNamer(f: (id: string) => string | undefined) { appNamer = f; appNames++ }
const groupSets = (): GroupSets => {
  const s = rawGroupSets()
  if (appNamed.get(s) !== appNames) {
    appNamed.set(s, appNames)
    for (const g of s.byId.values()) {
      if (!isAppGroupId(g.id)) continue
      const n = appNamer?.(g.id)
      if (n) { g.name = n; delete g.unnamed } else { g.name = 'this group'; g.unnamed = true }
    }
  }
  return s
}
const rawGroupSets: () => GroupSets = perLog((list) => {
  const map = new Map<string, Group & { metaAt: Record<string, number> }>()
  const applied = new Map<string, Ev>() // group id + pubkey → latest 9021
  const decided = new Map<string, number>() // group id + pubkey → latest 9000 / 9001
  const made = new Map<string, string>() // group id → its creator (first 9007)
  const listed = new Map<string, string[]>() // group id → the relay's latest 39001
  const byRole = new Map<string, boolean>() // group id + pubkey → admin by role
  const get = (id: string, at: number) => {
    let g = map.get(id)
    if (!g) {
      g = { id, name: id, rawName: id, about: '', createdAt: at, lastActivity: at, members: new Set(), reading: new Set(), isEvent: id.startsWith('ws-') || id.startsWith('ev-'), isPod: isPodId(id), isProposal: isProposalId(id), closed: false, vouches: 0, inviteOnly: false, admins: new Set(), roleAdmins: new Set(), stewards: new Set(), applications: [], pending: false, archived: false, known: false, metaAt: {} }
      map.set(id, g)
    }
    return g
  }
  const relayKey = relaySelf() // group metadata only by the groups relay's own key (NIP-11 self), once known
  // An event's hosts (docs/checkin.md §1, EV-14, 26 Nov): exactly its creator (the first 9007's author, or its
  // `by` when the groups key made it) and its co-hosts by role (the latest 9000/9001 per key is a 9000 with
  // ["p", key, "admin"]). The relay's 39001 (its owner, the community's admins) counts for nothing in an event.
  const sorted = [...list].sort(byTime)
  const evHosts = new Map<string, Set<string>>()
  {
    const creator = new Map<string, string>(), role = new Map<string, boolean>()
    for (const e of sorted) {
      const h = tag(e, 'h')
      if (!h || !isEventGroupId(h)) continue
      if (e.kind === 9007 && !creator.has(h)) creator.set(h, authorOf(e))
      const p = tag(e, 'p')
      if (p && e.kind === 9000 && e.tags.some((t) => t[0] === 'p' && t[1] === p && t[2] === 'admin')) role.set(h + p, true)
      else if (p && (e.kind === 9001 || tag(e, 'role') === 'member')) role.set(h + p, false)
    }
    for (const [h, c] of creator) evHosts.set(h, new Set([c]))
    for (const [k, on] of role) if (on) { const h = k.slice(0, -64); evHosts.set(h, new Set([...(evHosts.get(h) ?? []), k.slice(-64)])) }
  }
  const gk = belfryGroupsKey()
  // an event's name, access and settings change only by its hosts (the belfry's /group-meta: the groups key)
  const metaOf = (e: { kind: number; pubkey: string; tags: string[][] }, id: string) => e.kind === 9007 || e.kind === 39000 ||
    (e.kind === 9002 && (!isEventGroupId(id) || !evHosts.has(id) || (!!gk && e.pubkey === gk) || evHosts.get(id)!.has(authorOf(e))))
  for (const e of sorted) {
    if (relayKey && e.kind >= 39000 && e.kind <= 39003 && e.pubkey !== relayKey) continue
    const id = e.kind >= 39000 && e.kind <= 39003 ? tag(e, 'd') : tag(e, 'h')
    if (!id) continue
    const g = get(id, e.created_at)
    if (e.kind === 9007) {
      g.createdAt = Math.min(g.createdAt, e.created_at)
      g.pending ||= !!e.pending
    }
    const meta = metaOf(e, id)
    if (meta) {
      for (const k of ['name', 'about', 'picture'] as const) {
        const v = tag(e, k)
        if (v === undefined || (g.metaAt[k] ?? 0) > e.created_at) continue
        g[k] = v
        g.metaAt[k] = e.created_at
      }
    }
    if (meta) {
      g.known = true
      // archived or not: the latest of them that says so ("1" / "0"); an edit without the tag changes nothing
      const arch = tag(e, 'archived')
      if (arch !== undefined && archivable(id) && (g.metaAt.archived ?? 0) <= e.created_at) { g.archived = arch === '1'; g.metaAt.archived = e.created_at }
      const access = e.tags.some((t) => t[0] === 'closed') ? true : e.tags.some((t) => t[0] === 'open') ? false : undefined
      if (access !== undefined && (g.metaAt.closed ?? 0) <= e.created_at) { g.closed = access; g.inviteOnly = access && e.tags.some((t) => t[0] === 'private'); g.metaAt.closed = e.created_at }
      const prompt = tag(e, 'prompt')
      if (prompt !== undefined && (g.metaAt.prompt ?? 0) <= e.created_at) { g.prompt = prompt; g.metaAt.prompt = e.created_at }
      // the vouches rule goes with the access tags: an edit that says open / closed without it means "admins accept"
      if ((access !== undefined || tag(e, 'vouches') !== undefined) && (g.metaAt.vouches ?? 0) <= e.created_at) {
        const n = Number(tag(e, 'vouches') ?? 0)
        g.vouches = access === false ? 0 : Number.isInteger(n) ? Math.max(0, Math.min(n, 5)) : 0
        g.metaAt.vouches = e.created_at
      }
    }
    if (e.kind === 9007) made.set(id, made.get(id) ?? authorOf(e)) // its creator administers it (Belfry's relay patch); a card's claimer (authorOf)
    if (e.kind === 39001) listed.set(id, e.tags.filter((t) => t[0] === 'p' && t[1]).map((t) => t[1]))
    if (e.kind === 39002) g.members = new Set(e.tags.filter((t) => t[0] === 'p').map((t) => t[1]))
    // admitted (9000 put-user) or removed / declined (9001 remove-user) by an admin
    if (e.kind === 9000 || e.kind === 9001) {
      const p = tag(e, 'p')
      if (p) { if (e.kind === 9000) g.members.add(p); else g.members.delete(p); decided.set(id + p, e.created_at) }
      // guest mode (guests.py): a 9000 tagged `reading` is someone who opened a guest link and
      // has not joined; a later 9000 without it (they joined), a `saved` / `member` label or a
      // 9001 ends that
      if (p && e.kind === 9000 && tag(e, 'reading') === '1') g.reading.add(p)
      else if (p) g.reading.delete(p)
      // an admin by role (co-hosts, POST /group-roles; docs/checkin.md): put in with ["p", k, "admin"];
      // a 9000 tagged ["role", "member"] or a 9001 ends it (a ticket's 9000 does not). The relay's
      // 39001 never lists them: zooid has no per-group admins.
      if (p && e.kind === 9000 && e.tags.some((t) => t[0] === 'p' && t[1] === p && t[2] === 'admin')) byRole.set(id + p, true)
      else if (p && (e.kind === 9001 || tag(e, 'role') === 'member')) byRole.set(id + p, false)
    }
    if (e.kind === 1985 && tag(e, 'L') === 'belfry/guest' && e.tags.some((t) => t[0] === 'l' && (t[1] === 'saved' || t[1] === 'member'))) {
      const p = tag(e, 'p')
      if (p) g.reading.delete(p)
    }
    if (e.kind === 9) {
      g.lastActivity = Math.max(g.lastActivity, e.created_at)
      g.members.add(e.pubkey)
    }
    // join / leave (NIP-29 9021 / 9022): counted here too, whether or not the relay folds them in
    if (e.kind === 9021) {
      if (!g.closed && !e.tags.some((t) => t[0] === 'waitlist' || t[0] === 'ticket')) g.members.add(e.pubkey)
      else applied.set(id + e.pubkey, e)
    }
    if (e.kind === 9022) applied.delete(id + e.pubkey)
    if (e.kind === 9022) g.members.delete(e.pubkey)
  }
  // a pod lives where it was announced: the first post carrying its `pod` tag
  for (const e of sorted) {
    const pod = e.kind === 9 ? podOf(e) ?? proposalOf(e) : undefined
    const h = tag(e, 'h')
    const g = pod ? map.get(pod) : undefined
    if (g && h && h !== pod && !g.parent) g.parent = h
  }
  for (const g of map.values()) if ((g.isPod || g.isProposal) && !g.parent) g.parent = 'general'
  for (const g of map.values()) {
    const c = made.get(g.id)
    if (c) { g.admins.add(c); g.stewards.add(c); g.creator = c }
    if (!g.isEvent) for (const k of listed.get(g.id) ?? []) g.admins.add(k) // (an event: its hosts only, EV-14)
    if (listed.has(g.id)) g.adminList = listed.get(g.id)
  }
  for (const [k, on] of byRole) if (on) { const g = map.get(k.slice(0, -64)); g?.admins.add(k.slice(-64)); g?.roleAdmins.add(k.slice(-64)); g?.stewards.add(k.slice(-64)) }
  for (const [k, e] of applied) {
    const g = map.get(k.slice(0, -64))
    if (!g || g.inviteOnly || g.members.has(e.pubkey) || (decided.get(k) ?? 0) >= e.created_at) continue
    g.applications.push({ pubkey: e.pubkey, answer: e.content, at: e.created_at, ev: e })
  }
  // … and until then they are in no member list or count (the relay's 39002 has their key)
  const self = me()
  for (const g of map.values()) for (const p of g.reading) if (p !== self) g.members.delete(p)
  // deleted: a 9008 for it (the relay then drops everything of the group but that 9008), unless the
  // group was made again since (a 9007 after it: the relay takes one for an id that is free again)
  const goneAt = new Map<string, number>(), madeAt = new Map<string, number>()
  for (const e of list) {
    const h = e.kind === 9008 || e.kind === 9007 ? tag(e, 'h') : undefined
    if (!h) continue
    const m = e.kind === 9008 ? goneAt : madeAt
    m.set(h, Math.max(m.get(h) ?? 0, e.created_at))
  }
  const gone = new Map<string, Group>()
  for (const [id, at] of goneAt) { const g = map.get(id); if (g && !((madeAt.get(id) ?? 0) > at)) gone.set(id, g) }
  // the on-brand names of the default places (display only; rawName is what the relay has)
  for (const g of map.values()) { g.rawName = g.name; g.name = placeName(g.id, g.name) ?? g.name }
  // never an id as a name (Xavier, 2026-11-18: "Don't put the ugly slug here. Just use the name of
  // the event"): a group whose metadata hasn't come yet takes its event's or proposal's title, else
  // a neutral word; it re-renders with its own name as soon as the 39000 / 9002 arrives
  const titles = new Map<string, { title: string; at: number }>()
  for (const e of list) {
    if (e.kind !== 31922 && e.kind !== 31923 && !(e.kind === 30023 && e.tags.some((t) => t[0] === 't' && t[1] === 'proposal'))) continue
    const title = tag(e, 'title')?.trim()
    if (!title) continue
    const d = tag(e, 'd') ?? ''
    for (const gid of [tag(e, 'h'), e.kind === 30023 ? undefined : 'ev-' + d, e.kind === 30023 ? undefined : 'ws-' + d.replace(/^session-/, '')]) {
      if (gid && (titles.get(gid)?.at ?? -1) <= e.created_at) titles.set(gid, { title, at: e.created_at })
    }
  }
  for (const g of map.values()) {
    if (g.metaAt.name !== undefined || g.name !== g.id) continue // named (its id can be its name: "alpha")
    const t = titles.get(g.id)?.title.slice(0, 120)
    g.name = t ?? (g.isEvent ? 'this event' : g.isProposal ? 'this proposal' : g.isPod ? 'this group' : 'this channel')
    if (!t) g.unnamed = true
  }
  const kept = [...map.values()].filter((g) => !gone.has(g.id))
  // the charter (19.32) and the requests to join (`joining`) are groups of the relay, never a channel
  // or a group in any list (they stay reachable by id: group())
  const every = kept.filter((g) => !NOT_CHANNELS.has(g.id))
    .sort((a, b) => (a.id === 'general' ? -1 : b.id === 'general' ? 1 : b.lastActivity - a.lastActivity))
  return { every, live: every.filter((g) => !g.archived), archived: every.filter((g) => g.archived), byId: new Map(kept.map((g) => [g.id, g])), gone }
})

/** The groups people work in: every channel, group, event chat and proposal that is neither
 *  deleted nor archived. Every list is made of these (the channel list, pickers, counts). */
export const groups = (): Group[] => groupSets().live
/** The archived ones (readable from their card, a link or the Archived screen; never listed). */
export const archivedGroups = (): Group[] => groupSets().archived
/** Live and archived together: for looking things up (who is a guest where, an event's channel). */
export const allGroups = (): Group[] => groupSets().every
/** A deleted group, as this device still remembers it (its name for the card). */
export const deletedGroup = (id: string): Group | undefined => groupSets().gone.get(id)

/** Vouches for requests to join a group (NIP-32 kind 1985, `L belfry/vouch`, `l vouch|withdrawn`,
 *  `e` = the 9021, `p` = the applicant, `h` = the group): request id → author → latest value. */
export const VOUCH_NS = 'belfry/vouch'
const vouchLabels: () => Map<string, Map<string, { v: string; at: number }>> = perLog((list) => {
  const out = new Map<string, Map<string, { v: string; at: number }>>()
  for (const e of list) {
    if (e.kind !== 1985 || tag(e, 'L') !== VOUCH_NS) continue
    const req = tag(e, 'e'), v = tag(e, 'l')
    if (!req || !v) continue
    const m = out.get(req) ?? new Map()
    const was = m.get(e.pubkey)
    if (!was || was.at <= e.created_at) m.set(e.pubkey, { v, at: e.created_at })
    out.set(req, m)
  }
  return out
})
/** Who vouches for application A in group G now: members of G, never the applicant. (Belfry also
 *  leaves out guests and agents when it counts: isCounted filters those where the chat knows.) */
export function vouchesFor(g: Group, a: Application, isCounted: (pk: string) => boolean = () => true): string[] {
  const m = vouchLabels().get(a.ev.id)
  if (!m) return []
  return [...m].filter(([pk, x]) => x.v === 'vouch' && pk !== a.pubkey && g.members.has(pk) && isCounted(pk)).map(([pk]) => pk)
}

/** An announcement: a message tagged `t announcement` (NIP-24) by one of its channel's admins.
 *  Any member can tag one; only the admins' count (here and in Belfry's e-mails to followers). */
export const ANNOUNCE = 'announcement'
export const isAnnouncement = (m: Message, g?: Group) => m.topics.includes(ANNOUNCE) && !!g?.admins.has(m.ev.pubkey)

/** A drop box link: anyone with it uploads to this channel (NIP-78 kind 30078, `d` drop:<token>,
 *  NIP-40 `expiration`, `login` when uploaders must be signed in). Belfry serves the page. */
export interface DropLink { token: string; groupId: string; expires: number; login: boolean; author: string; ev: Ev }
export function dropLinks(groupId: string): DropLink[] {
  const idx = logIndex()
  const list = idx.dropsByGroup.get(groupId)
  if (!list?.length) return []
  const del = idx.deleted
  const now = Date.now() / 1000
  const out: DropLink[] = []
  for (const e of list) {
    const d = tag(e, 'd') ?? ''
    if (del.has(e.id) || del.has(`30078:${e.pubkey}:${d}`)) continue
    const expires = Number(tag(e, 'expiration') ?? 0)
    if (!(expires > now)) continue
    out.push({ token: d.slice(5), groupId, expires, login: e.tags.some((t) => t[0] === 'login'), author: e.pubkey, ev: e })
  }
  return out.sort((a, b) => b.ev.created_at - a.ev.created_at)
}

/** A group by id, archived or not (never a deleted one). */
export const group = (id: string): Group | undefined => groupSets().byId.get(id)

// nothing is posted or changed in an archived group (the relay would take it: this is the app's
// own rule, whatever screen asks): only unarchiving it, leaving it, or deleting it
// the review's P1.2 (sync.ts): a group write on format 3 is encrypted when its group is private here
// (its metadata, or a key of it already seen: enc/runtime adds that), and waits while the group isn't known
// (re-read P1-a) a key of the group seen on this device: encrypted whatever the format says; until
// enc/runtime has loaded what it saw (setEncryptedHere), a device that ever saw format 3 holds
let encryptedHere: ((h: string) => boolean) | undefined
export const setEncryptedHere = (f: (h: string) => boolean) => { encryptedHere = f }
const privateMeta = (h: string) => { const g = group(h); return !!(g?.isPod && g.closed && g.inviteOnly) }
const anyPrivate39000 = (h: string) => all(me()).some((e) => e.kind === 39000 && tag(e, 'd') === h && e.tags.some((t) => t[0] === 'private'))
/** Whether writing in group H is encrypted ('enc'), must wait ('hold'), or is plain (undefined). */
export function groupWriteMode(h: string): 'enc' | 'hold' | undefined {
  if (!h) return undefined
  const f = encryptedFormat(), seen = encSeen()
  if (!encryptedHere) return f === 3 || seen ? 'hold' : undefined // runtime not loaded yet
  // the relay's own key unknown (NIP-11 self unread): metadata can't be trusted to say "not private", so a group
  // that any 39000 marks private, or that has a key here, waits (the lead, 26 Nov)
  if (f === 3 && !metadataPinned() && (encryptedHere(h) || anyPrivate39000(h))) return 'hold' // (format 3 only: on format 1 group writes are clear anyway)
  if (encryptedHere(h)) return 'enc'
  if (f === 3) return privateMeta(h) ? 'enc' : group(h)?.known ? undefined : 'hold'
  if (f === undefined && seen) return privateMeta(h) || !group(h)?.known ? 'hold' : undefined
  return undefined
}
/** A private group, encrypted or waiting to be: P1.4's rule, the guest rule, no typing. */
export const privateNow = (h: string) => groupWriteMode(h) === 'enc' || (groupWriteMode(h) === 'hold' && privateMeta(h))
/** The review's P1.4 (a ruling): events, meetings, proposals and tickets can't be made from a private group yet. */
export const noExtrasHere = (h: string) => privateNow(h)
export const NO_EXTRAS = 'Not available in private groups yet.'
setPrivateVerdict((h, t) => {
  if (!h || clearInGroup({ ...t, pubkey: me() }, belfryGroupsKey())) return undefined
  return groupWriteMode(h)
})
setWriteGuard((t) => {
  const of = (k: string) => t.tags.find((x) => x[0] === k)?.[1]
  const h = of('h')
  // a private group on format 3 (docs/encrypted.md): nothing goes there unencrypted. A guest's
  // session can't take part yet (the lead, 2026-11-23); a session where encryption doesn't run can't post
  if (h && privateNow(h) && ![9021, 9022].includes(t.kind) && !(t.kind === 30078 && (of('d') ?? '').startsWith('seen:'))) {
    // ENC-61: guests take part in event threads and hosts groups (their own keys, no device lists)
    if (!isKeyedGroup(h) && allGroups().some((x) => guestJoins(x.id).some((j) => j.pubkey === me() && !j.member))) return 'Guests can’t take part in private groups yet.'
    if (!groupWrapReady()) return 'This device can’t post in private groups yet.'
  }
  if (!h || !group(h)?.archived) return undefined
  if (t.kind === 9002 && t.tags.some((x) => x[0] === 'archived' && x[1] === '0')) return undefined
  if (t.kind === 9022 || t.kind === 9008) return undefined
  if (t.kind === 30078 && (of('d') ?? '').startsWith('seen:')) return undefined
  return 'This group is archived: nothing can be posted or changed in it.'
})

// ---- messages -----------------------------------------------------------------

export interface Media { url: string; mime: string; name?: string; w?: number; h?: number; size?: number }
export interface Message { ev: Ev; text: string; media: Media[]; topics: string[]; /** when its author last edited it (kind 1010) */ edited?: number }

// ---- topics: hashtags (NIP-24 `t` tags, lowercase) and a channel's pinned ones -------------

export const HASHTAG = /(^|[^\p{L}\p{N}_&/])#([\p{L}\p{N}_][\p{L}\p{N}_-]{0,48})/gu
export const normTopic = (t: string) => t.toLowerCase().replace(/^#/, '')
export const hashtags = (text: string) => [...new Set([...text.matchAll(HASHTAG)].map((m) => normTopic(m[2])))]
export const TOPIC_NS = '#t'

/** A channel's pinned topics: the latest NIP-32 label event in the group with namespace `#t`
 *  (its `l` tags are the topics, in order). Any member may pin or unpin. */
export const topics: (groupId: string) => string[] = perLogMap((groupId) => {
  let latest: Ev | undefined
  for (const e of logIndex().topicsByGroup.get(groupId) ?? []) {
    if (!latest || byTime(latest, e) < 0) latest = e
  }
  return latest ? latest.tags.filter((t) => t[0] === 'l' && t[2] === TOPIC_NS).map((t) => normTopic(t[1])) : []
})

export function parseMedia(e: Ev): Message {
  const media: Media[] = []
  for (const t of e.tags) {
    if (t[0] !== 'imeta' || t.includes('purpose preview')) continue // (a link preview's picture: shown in its box, docs/link-previews-v2.md)
    const f = Object.fromEntries(t.slice(1).map((p) => [p.slice(0, p.indexOf(' ')), p.slice(p.indexOf(' ') + 1)]))
    if (!f.url || !/^(https?:|idb:)/.test(f.url)) continue
    const [w, h] = (f.dim ?? '').split('x').map(Number)
    media.push({ url: f.url, mime: f.m ?? '', name: f.alt, w: w || undefined, h: h || undefined, size: Number(f.size) || undefined })
    // §23: encrypted (a private group): what opens it, for the viewer (dmfiles.encryptedMedia)
    if (f['decryption-key']) encryptedMedia.set(f.url, [['encryption-algorithm', f['encryption-algorithm'] ?? ''], ['decryption-key', f['decryption-key']], ['decryption-nonce', f['decryption-nonce'] ?? ''], ['x', f.x ?? ''], ['ox', f.ox ?? ''], ['file-type', f.m ?? '']])
  }
  let text = e.content
  for (const m of media) text = text.split(m.url).join('')
  return { ev: e, text: text.trim(), media, topics: [...new Set(e.tags.filter((t) => t[0] === 't' && t[1]).map((t) => normTopic(t[1])))] }
}

// ---- edits: kind 1010 in the group, `e` = the message; content and tags are the new version.
// Only the author's own edit counts, the latest wins. The message keeps its id (reactions,
// threads and links hang off it); other clients simply show the first version.

export const EDIT_KIND = 1010

function parsedEvents(evs: Ev[], keep: (e: Ev) => boolean): Message[] {
  const { deleted: del, edits: ed } = logIndex()
  return evs.filter((e) => keep(e) && !del.has(e.id)).sort(byTime).map((e) => {
    const x = ed.get(e.id)
    return x && x.pubkey === e.pubkey ? { ...parseMedia(x), ev: e, edited: x.created_at } : parseMedia(e)
  })
}

export const messages: (groupId: string) => Message[] = perLogMap((groupId) =>
  parsedEvents(logIndex().byGroup.get(groupId) ?? [], (e) => e.kind === 9 && !muted(e.pubkey)),
)

// ---- threads (NIP-22: kind 1111 in the group, `E` = the message it hangs off) -----------
// A thread is a side conversation about one message, like Discord's. It exists once someone
// replies; replies never show in the channel itself.

export const rootOf = (e: Ev) => e.tags.find((t) => t[0] === 'E')?.[1]

const repliesByKey: (k: string) => Message[] = perLogMap((k) => {
  const i = k.indexOf('\0')
  const groupId = k.slice(0, i), rootId = k.slice(i + 1)
  return parsedEvents(logIndex().byGroup.get(groupId) ?? [], (e) => e.kind === 1111 && rootOf(e) === rootId && !muted(e.pubkey))
})
export const threadReplies = (groupId: string, rootId: string): Message[] => repliesByKey(groupId + '\0' + rootId)

export interface ThreadInfo { count: number; last: number; who: string[] }

/** Per message id in GROUP: how many replies its thread has, the latest time, who wrote. */
export const threadsOf: (groupId: string) => Map<string, ThreadInfo> = perLogMap((groupId) => {
  const idx = logIndex()
  const del = idx.deleted
  const out = new Map<string, ThreadInfo>()
  for (const e of idx.byGroup.get(groupId) ?? []) {
    if (e.kind !== 1111 || del.has(e.id) || muted(e.pubkey)) continue
    const root = rootOf(e)
    if (!root) continue
    const t = out.get(root) ?? { count: 0, last: 0, who: [] }
    t.count++
    t.last = Math.max(t.last, e.created_at)
    if (!t.who.includes(e.pubkey)) t.who.push(e.pubkey)
    out.set(root, t)
  }
  return out
})

// ---- shared inboxes: mail from anyone to <channel>@<domain> lands as e-mail cards ---------
// The setting is the group admins' latest NIP-78 event, d = belfry:inbox:<channel> and h = the
// channel (docs/mail.md, belfry-sh 73a414f). Until 2026-11-21 the d was belfry:inbox alone: a 30078
// is addressable by kind + author + d, so one admin's setting for a channel replaced theirs for
// every other (OSV's #hello lost its inbox when #sponsors got one). Read: the new d, or the old one
// whose h is the channel; written: the new d only. A card's state and who has it are NIP-32
// labels (namespace belfry/inbox) on the card, latest wins.

export const INBOX_D = 'belfry:inbox'
export const inboxD = (groupId: string) => `${INBOX_D}:${groupId}`
export const INBOX_NS = 'belfry/inbox'

/** Is the inbox setting decided here: the channel's 39001 (who its admins are) arrived. */
export const inboxKnown = (g: Group | undefined) => !!g?.adminList

export function isInbox(g: Group | undefined): boolean {
  if (!g?.adminList) return false
  const idx = logIndex()
  const perG = idx.inboxByGroup.get(g.id)
  if (!perG?.length && !idx.inboxLegacy.length) return false
  const admins = new Set([...g.adminList, ...g.roleAdmins])
  const latest = new Map<string, Ev>()
  for (const src of [perG, idx.inboxLegacy]) {
    if (!src) continue
    for (const e of src) {
      if (!admins.has(e.pubkey)) continue
      const d = tag(e, 'd')
      const k = e.pubkey + ' ' + d
      const was = latest.get(k)
      if (!was || byTime(was, e) < 0) latest.set(k, e)
    }
  }
  const own = [...latest.values()].filter((e) => tag(e, 'd') === inboxD(g.id) || e.tags.some((t) => t[0] === 'h' && t[1] === g.id)).sort(byTime)
  try { return !!own.length && !!JSON.parse(own.at(-1)!.content || '{}').on } catch { return false }
}

// ---- a channel's public page on the web (<domain>/<slug>, Belfry's webthreads.py) ---------
// The admins' latest NIP-78 event, d = belfry:web:<channel>, t = belfry-web: anyone opens a thread
// there (it lands here as an e-mail card). The channel's visibility (Xavier, 2026-11-11: one
// general setting, public or members only) rides in the same event: "public" lists every thread
// on the page, "members" shows someone from outside only their own. Older events said "list".
export const WEB_D = 'belfry:web:'
export type ChannelVisibility = 'public' | 'members'
// "posts": a channel that takes one type of post only (#proposals, #events: Xavier, 2026-11-11);
// its admins pick it in the channel's settings (#issues, 2026-11-13). "thread": every post has a
// title and talk goes in its thread (a forum, GitHub-issues style); "request": the web's #requests.
export const POST_TYPES = ['thread', 'event', 'proposal', 'request'] as const
export type PostType = typeof POST_TYPES[number]
// "periods": when it was public, [from, to | null] in seconds (#issues, 2026-11-13: moving a channel
// never changes who could read what was posted before; the page shows only what was posted while
// public). A setting from before periods that says public counts as public since ever.
export type Period = [number, number | null]
export interface WebPage { on: boolean; slug: string; visibility: ChannelVisibility; posts?: PostType; periods?: Period[] }

/** When channel G was public (its page on and public), oldest first. */
export function publicPeriods(g: Group | undefined): Period[] {
  const w = webPage(g)
  if (!w) return []
  if (w.periods) return w.periods
  return w.on && w.visibility === 'public' ? [[0, null]] : []
}
// paths of the belfry's own: a channel can't take them (webthreads.RESERVED)
export const WEB_RESERVED = new Set(('api admin apply apps bridge calendar chat check claim console connect door drop events feedback follow git groups hooks internal ' +
  'market me mentions people photos programme shop signin skills static steward theme tokens vote wallet welcome invite brand ' +
  'changelog monitor privacy terms refunds rules help').split(' '))
export const slugify = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40)

/** The left part of a channel's e-mail address (Xavier, 2026-11-12): its plain slug, bugs@ rather
 *  than bugs-c3e5@, when no other channel answers to it; the server resolves it the same way
 *  (mail.channel_by_slug) and keeps taking the full id. */
export function mailLocal(g: Group): string {
  const plain = (x: Group) => [x.id.replace(/-[0-9a-z]{3,8}$/, ''), slugify(x.rawName)]
  const want = slugify(g.rawName) || g.id.replace(/-[0-9a-z]{3,8}$/, '')
  if (!want || want === g.id) return g.id
  if (!madeByAdmin(g)) return g.id // a plain alias for an admin's channel only (#issues 2026-11-15; mail.channel_by_slug)
  return allGroups().filter((x) => plain(x).includes(want)).length === 1 ? want : g.id
}

/** Did a belfry admin (or the belfry's own key) make G? Not known (no 9007 here): yes, as before. */
function madeByAdmin(g: Group): boolean {
  const idx = logIndex()
  const make = (idx.byGroup.get(g.id) ?? []).filter((e) => e.kind === 9007).sort(byTime)[0]
  if (!make) return true
  const relayKey = idx.meta39000.get(g.id)
  return make.pubkey === relayKey || belfryAdminKeys().includes(make.pubkey) || (make.pubkey === me() && isAdminNow())
}

export function webPage(g: Group | undefined): WebPage | undefined {
  if (!g) return undefined
  const idx = logIndex()
  const cand = idx.webByGroup.get(g.id)
  if (!cand?.length) return undefined
  // who counts, as Belfry's webthreads.py: the channel's latest 39001, the belfry's admins
  // (belfry.json admins) and the groups key (it set up the default channels: #proposals, #events)
  const gk = belfryGroupsKey() || idx.meta39000.get(g.id)
  const admins = belfryAdminKeys()
  const ok = (pk: string) => !!g.adminList?.includes(pk) || admins.includes(pk) || pk === gk
  const own = cand.filter((e) => ok(e.pubkey)).sort(byTime)
  try {
    const c = own.length ? JSON.parse(own.at(-1)!.content || '{}') : null
    return c ? { on: !!c.on, slug: String(c.slug || ''), visibility: c.visibility === 'members' || (!c.visibility && c.list === 'own') ? 'members' : 'public', ...((POST_TYPES as readonly string[]).includes(c.posts) ? { posts: c.posts as PostType } : {}), ...(Array.isArray(c.periods) ? { periods: cleanPeriods(c.periods) } : {}) } : undefined
  } catch { return undefined }
}

function cleanPeriods(raw: unknown[]): Period[] {
  return raw.filter((p): p is [number, number | null] => Array.isArray(p) && Number.isFinite(p[0]) && (p[1] === null || Number.isFinite(p[1])))
    .map(([a, b]) => [Math.floor(a), b === null ? null : Math.floor(b)] as Period).sort((x, y) => x[0] - y[0]).slice(-100)
}

export type CardStatus = 'open' | 'waiting' | 'closed'
export interface CardState { status: CardStatus; assignee?: string; answered: number; /** CH-92: since when they have it (s), and who gave it to them */ since?: number; by?: string }

// ---- reactions (NIP-25, kind 7 in the group: e = the message, content = the emoji) -----

export interface Reaction { emoji: string; who: Set<string>; mine?: Ev; /** pubkey → when (seconds) */ at: Map<string, number> }

/** Per message id: its reactions, most given first; `mine` is your reaction event (to undo it). */
export const reactions: (groupId: string) => Map<string, Reaction[]> = perLogMap((groupId) => {
  const idx = logIndex()
  const del = idx.deleted
  const self = me()
  const byMsg = new Map<string, Map<string, Reaction>>()
  for (const e of (idx.byGroup.get(groupId) ?? []).filter((x) => x.kind === 7 && !del.has(x.id)).sort(byTime)) {
    const target = e.tags.filter((t) => t[0] === 'e').at(-1)?.[1]
    const emoji = (e.content || '+').trim() === '+' ? '👍' : e.content.trim()
    if (!target || !emoji || emoji.length > 16) continue
    const m = byMsg.get(target) ?? new Map<string, Reaction>()
    const r = m.get(emoji) ?? { emoji, who: new Set<string>(), at: new Map<string, number>() }
    r.who.add(e.pubkey)
    r.at.set(e.pubkey, e.created_at)
    if (e.pubkey === self) r.mine = e
    m.set(emoji, r)
    byMsg.set(target, m)
  }
  return new Map([...byMsg].map(([id, m]) => [id, [...m.values()].sort((a, b) => b.who.size - a.who.size)]))
})

// ---- member labels (NIP-32, one kind 1985 per member, latest wins) ------------

export const memberLabels: (groupId: string) => Map<string, string[]> = perLogMap((groupId) => {
  const latest = new Map<string, Ev>()
  for (const e of logIndex().labelsByGroup.get(groupId) ?? []) {
    const p = tag(e, 'p')
    if (!p) continue
    const prev = latest.get(p)
    if (!prev || byTime(prev, e) < 0) latest.set(p, e)
  }
  const out = new Map<string, string[]>()
  for (const [p, e] of latest) out.set(p, e.tags.filter((t) => t[0] === 'l' && t[2] === LABEL_NS).map((t) => t[1]))
  return out
})

// ---- tasklist (tasklist.sh protocol, kinds 2100-2103) --------------------------

const listIdCache = new Map<string, string>()
export function listIdFor(groupId: string) {
  let id = listIdCache.get(groupId)
  if (!id) listIdCache.set(groupId, (id = bytesToHex(sha256('osv-village:' + groupId)).slice(0, 16)))
  return id
}

export interface Task {
  id: string
  title: string
  author: string
  assignee?: string
  done: boolean
  pending: boolean
  comments: { author: string; text: string; at: number; /** the 2103 itself: its pictures, mentions, preview */ ev?: Ev; /** a conversation's comment: its own pictures and files (CH-111) */ files?: string[][] }[]
  /** CH-111: its pictures and files, the imeta tags of its latest version */
  files?: string[][]
  /** The message it was made from ("Turn into a to-do"), its `q` tag. */
  source?: string
  /** When its assignee last said "working on it now" (a 2101 `working` heartbeat), unix seconds. */
  beat?: number
  /** When it was made (unix seconds). */
  at: number
  /** What happened to it, oldest first: shown as lines in the thread of the message it came from.
   *  Heartbeats count once per working stretch (a gap over BEAT_FRESH starts a new one). */
  history: TaskStep[]
  /** CH-109: moved away from here (read-only from then on). */
  moved?: Moved
  /** CH-109: it came from another place. */
  movedFrom?: MovedFrom
}

export interface TaskStep { at: number; who: string; what: 'created' | 'edited' | 'claim' | 'unclaim' | 'assign' | 'unassign' | 'working' | 'idle' | 'done' | 'undone' | 'comment' | 'moved'; text?: string }

/** A to-do is being worked on right now: its assignee's heartbeat is under 5 minutes old (agents
 *  send one every 2 minutes while busy, `idle` when they stop). One to-do per person at a time. */
export const BEAT_FRESH = 300
// browser tests only (?backend=demo): read a channel's to-dos
if (typeof window !== 'undefined' && getBackend() === 'demo') (window as unknown as { __demoTasks: typeof tasklist }).__demoTasks = (g) => tasklist(g)
export const isWorking = (t: Task, now = Date.now() / 1000) => !t.done && !!t.beat && now - t.beat < BEAT_FRESH
/** When the current working stretch began (its first heartbeat), for the ring that fills with the minutes. */
export const workingSince = (t: Task) => [...t.history].reverse().find((h) => h.what === 'working' && h.who === t.assignee)?.at ?? t.beat

/** The tasklist.sh events of one list (2100–2103) → its to-dos, as they stand: a channel's (tasklist) or my own
 *  personal ones (personalTasks, CH-102). Edits (1010) are the channel's own step, after this. */
function reduceTasks(raw: Ev[]): { name?: string; tasks: Map<string, Task> } {
  const evs = raw.slice().sort(byTime)
  const tasks = new Map<string, Task>()
  let name: string | undefined
  const beats = new Map<string, { task: string; at: number }>() // per person: their latest heartbeat
  for (const e of evs) {
    if (e.kind === 2100) {
      // CH-111: its files are its imeta; their addresses are not part of the title
      const { title, files } = titleAndFiles(e)
      if (title) tasks.set(e.id, { id: e.id, title, ...(files.length ? { files } : {}), author: e.pubkey, done: false, pending: !!e.pending, comments: [], source: tag(e, 'q'), at: e.created_at, history: [{ at: e.created_at, who: e.pubkey, what: 'created' }], ...(movedFromOf(e) ? { movedFrom: movedFromOf(e) } : {}) })
    } else if (e.kind === 2102) {
      name = e.content.slice(0, 48)
    } else {
      const t = tasks.get(tag(e, 'e') ?? '')
      if (!t) continue
      // CH-109: once moved, nothing dated after the move counts here (the same second counts as before)
      if (t.moved && e.created_at > t.moved.at) continue
      const lines = t.history.length
      if (e.kind === 2103) { const c = textAndFiles(e); t.comments.push({ author: e.pubkey, text: c.text.slice(0, 2000), at: e.created_at, ev: e, ...(c.files.length ? { files: c.files } : {}) }); t.history.push({ at: e.created_at, who: e.pubkey, what: 'comment', text: e.content.slice(0, 2000) }) }
      const a = tag(e, 'action')
      if (a === 'working') {
        // one line per working stretch: not after another beat of the same person within BEAT_FRESH
        const lastBeat = [...t.history].reverse().find((h) => h.who === e.pubkey && (h.what === 'working' || h.what === 'idle' || h.what === 'done'))
        const prevAt = (t as Task & { _beat?: number })._beat
        if (!(lastBeat?.what === 'working' && prevAt && e.created_at - prevAt < BEAT_FRESH)) t.history.push({ at: e.created_at, who: e.pubkey, what: 'working' });
        (t as Task & { _beat?: number })._beat = e.created_at
      } else if (a === 'claim' || a === 'unclaim' || a === 'idle' || a === 'done' || a === 'undone') t.history.push({ at: e.created_at, who: e.pubkey, what: a })
      if (a === 'claim') t.assignee = e.pubkey
      if (a === 'unclaim' && t.assignee === e.pubkey) t.assignee = undefined
      // giving it to someone, taking someone off it (SPEC 19.40, Android 2026-11-18): ["p", <key>]
      const p = tag(e, 'p')
      if ((a === 'assign' || a === 'unassign') && p && /^[0-9a-f]{64}$/.test(p)) {
        t.history.push({ at: e.created_at, who: e.pubkey, what: a, text: p })
        if (a === 'assign') t.assignee = p
        else if (t.assignee === p) t.assignee = undefined
      }
      if (a === 'done') t.done = true
      if (a === 'undone') t.done = false
      if (a === 'delete' && e.pubkey === t.author) tasks.delete(t.id)
      if (a === 'working') beats.set(e.pubkey, { task: t.id, at: e.created_at })
      if (a === 'idle' && beats.get(e.pubkey)?.task === t.id) beats.delete(e.pubkey)
      if (a === 'moved' && e.kind === 2101 && !t.moved) { const to = movedToOf(e); if (to) { t.moved = { by: e.pubkey, at: e.created_at, ...to }; t.history.push({ at: e.created_at, who: e.pubkey, what: 'moved' }) } }
      // the state the mover carried over (assign, done with ["moved","1"]): it counts, without a line of its own
      if (e.kind === 2101 && carried(e)) t.history.length = lines
    }
  }
  for (const [p, b] of beats) { const t = tasks.get(b.task); if (t && t.assignee === p) t.beat = b.at }
  return { name, tasks }
}

/** My personal to-dos (CH-102, encrypted.md §30): the same kinds in Notes to myself (dm.ts keeps the rumors). */
export function personalTasks(rumors: (Omit<Ev, 'sig' | 'pending'> & { pending?: boolean })[]): Task[] {
  return [...reduceTasks(rumors as unknown as Ev[]).tasks.values()]
}

/** A channel's to-dos. `tasks`: the ones that live here; `moved`: the ones moved away (CH-109: read-only, out of every list and count). */
export const tasklist: (groupId: string) => { name?: string; tasks: Task[]; moved: Task[] } = perLogMap((groupId) => {
  const idx = logIndex()
  const raw = idx.tasksByList.get(listIdFor(groupId))
  if (!raw?.length) return { name: undefined, tasks: [], moved: [] }
  const { name, tasks } = reduceTasks(raw)
  // edits (kind 1010, e = the to-do; the latest wins, as for messages): the title and the timeline (CH-87);
  // CH-106: by anyone who may do it (anyone writing in the channel), not only its author
  if (tasks.size && idx.editsList.length) {
    const del = idx.deleted
    for (const e of idx.editsList.filter((x) => !del.has(x.id) && tasks.has(tag(x, 'e') ?? '')).sort(byTime)) {
      const t = tasks.get(tag(e, 'e') ?? '')
      const { title, files } = titleAndFiles(e)
      if (!t || !title || (t.moved && e.created_at > t.moved.at)) continue
      t.title = title
      if (files.length) t.files = files; else delete t.files
      t.history.push({ at: e.created_at, who: e.pubkey, what: 'edited' })
    }
    for (const t of tasks.values()) t.history.sort((a, b) => a.at - b.at)
  }
  for (const t of tasks.values()) delete (t as Task & { _beat?: number })._beat
  const list = [...tasks.values()]
  return { name, tasks: list.filter((t) => !t.moved), moved: list.filter((t) => t.moved) }
})

/** The badge: done / total among the latest 20 to-dos (by when they were made). */
export function taskTally(tasks: Task[]): { done: number; total: number } {
  const recent = [...tasks].sort((a, b) => b.at - a.at).slice(0, 20)
  return { done: recent.filter((t) => t.done).length, total: recent.length }
}

// ---- pinned messages: a NIP-32 label in the group (namespace belfry/pin, `l` pinned | unpinned,
// `e` = the message), by someone who may administer the channel (MAY says who). The latest label
// per message wins. A pinned message is the channel's standing notice (its PSA).

export const PIN_NS = 'belfry/pin'

export function pinned(groupId: string, may: (pubkey: string) => boolean): Message[] {
  const pins = logIndex().pinsByGroup.get(groupId)
  if (!pins?.length) return []
  const state = new Map<string, { on: boolean; at: number }>()
  for (const e of pins) {
    if (!may(e.pubkey)) continue
    const id = tag(e, 'e')
    const l = e.tags.find((t) => t[0] === 'l')?.[1]
    if (!id || (l !== 'pinned' && l !== 'unpinned')) continue
    const had = state.get(id)
    if (!had || had.at <= e.created_at) state.set(id, { on: l === 'pinned', at: e.created_at })
  }
  if (!state.size) return []
  return messages(groupId).filter((m) => state.get(m.ev.id)?.on).sort((a, b) => state.get(b.ev.id)!.at - state.get(a.ev.id)!.at)
}

// ---- calendar (NIP-52) ----------------------------------------------------------
// An event (Belfry events, PROTOCOL.md): a NIP-52 event on the community relay with `d` =
// <year>-<6 of [a-z0-9]>, its own NIP-29 group ev-<d> (its chat; the hosts are its admins), and
// cards in any channels: messages that carry its URL (https://<domain>/events/<link>) or its
// `a` tag. Co-hosts edit it (rule B): among the versions with that `d` signed by a host, the
// newest wins; its coordinate stays the creator's. Events made before (session-<x> ↔ ws-<x>)
// keep working: one author, the group named by the `h` tag.

export type Rsvp = 'accepted' | 'tentative' | 'declined'
export type Visibility = 'members' | 'link' | 'public'

export interface CalEvent {
  coord: string // kind:creator:d
  /** EV-95: the event this one is part of, as its coordinate (the `a` tag marked "parent", else a plain `a` tag to a calendar event) */
  parent?: string
  d: string
  ev: Ev
  title: string
  description: string
  location?: string
  allDay: boolean
  start: Date
  end?: Date
  /** The time zone it was set in (NIP-52 start_tzid). */
  tz?: string
  groupId: string
  /** Online meeting links (NIP-52 `r` tags: video calls, documents): "Join online". */
  links: string[]
  /** The event's own outside site (["website", url]: Event form canvas, the lead's tag, 24 Nov). */
  website?: string
  /** The channels its card was sent in (not its own chat); may be empty. */
  channels: string[]
  rsvps: Map<string, Rsvp>
  /** Each person's RSVP event (for "Still going?"). */
  rsvpEvents: Map<string, Ev>
  /** A Belfry event (ev-<d> group, public page), not an older session. */
  isNew: boolean
  creator: string
  hosts: Set<string>
  cover?: string
  visibility: Visibility
  slug?: string
  status: 'scheduled' | 'cancelled'
  statusReason?: string
  /** Every version seen, oldest first (for "Still going?" after a change). */
  versions: Ev[]
  /** Read from the belfry's API (a guest: the community relay is not theirs). */
  remote?: boolean
  /** A meeting (Xavier, 2026-11-12): a members-only event made from a channel's ＋ menu with a
   *  topic, the people invited, a time, a length and a place. Its `t` tag is `meeting`. */
  meeting: boolean
  /** The people invited to a meeting: its `p` tags marked `invited`. */
  invited: string[]
  /** The channel it was made from (`channel` tag), for meetings. */
  from?: string
}

export const isEventKind = (k: number) => k === 31922 || k === 31923
/** An event's id: 6 of a–z, 0–9 (since 2026-11-18, Belfry ba5024b); older ones have the year before them. */
export const EVENT_D = /^(\d{4}-)?[a-z0-9]{6}$/
/** An event's group (ev-<d>, older ws-<…>). */
export const isEventGroupId = (id: string) => id.startsWith('ev-') || id.startsWith('ws-')
export const EVENT_STATUS_NS = 'belfry/event-status'
export const eventLink = (e: Pick<CalEvent, 'd' | 'slug'>) => e.slug || e.d
export const eventUrl = (e: Pick<CalEvent, 'd' | 'slug'>) => `https://${PRIMARY}/events/${eventLink(e)}`
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
let evLinksCache: { key: string; re: RegExp } = { key: '', re: /(?!) / }
/** https://<own domain>/events/<link> in a text: the links, at most three, in order. */
export function eventLinksIn(text: string): string[] {
  if (!text || !text.includes('/events/')) return []
  const key = OWN.join('|')
  if (evLinksCache.key !== key) {
    evLinksCache = { key, re: new RegExp(`https://${OWN.length === 1 ? escapeRe(OWN[0]) : `(?:${OWN.map(escapeRe).join('|')})`}/events/([a-z0-9][a-z0-9-]{1,38}[a-z0-9])(?![a-z0-9-])`, 'g') }
  }
  return [...new Set([...text.matchAll(evLinksCache.re)].map((m) => m[1]))].slice(0, 3)
}

/** The event a chat post links to (its `a` tag), if any. */
export const eventCoordOf = (e: Ev) => {
  const a = tag(e, 'a')
  return a && isEventKind(Number(a.split(':')[0])) ? a : undefined
}
/** Every event coordinate a message's `a` tags name (up to three). */
export const eventCoordsOf = (e: Ev) =>
  [...new Set(e.tags.filter((t) => t[0] === 'a' && isEventKind(Number((t[1] ?? '').split(':')[0]))).map((t) => t[1]))].slice(0, 3)

// an event group's admins (39001), asked once when an event has versions by others and the list never came
const askedAdmins = new Set<string>()
let wantedAdmins: string[] = []
let wantTimer: ReturnType<typeof setTimeout> | undefined
function wantAdmins(groupId: string) {
  if (askedAdmins.has(groupId) || isLocalOnly()) return
  askedAdmins.add(groupId); wantedAdmins.push(groupId)
  if (!wantTimer) wantTimer = setTimeout(() => {
    wantTimer = undefined
    const ids = wantedAdmins.splice(0, 200)
    // (on a signed-in socket: a REQ before AUTH is CLOSED, and that's no answer; asked again later)
    void queryComplete('groups', [{ kinds: [9007, 9000, 9001], '#h': ids, limit: 3000 }], 6000, false, true) // (an event's hosts: its creator and co-hosts by role, EV-14).then((got) => { if (got) { if (got.length) addEvents(got) } else { ids.forEach((i) => askedAdmins.delete(i)); setTimeout(() => ids.forEach(wantAdmins), 5000) } })
  }, 200)
}

interface CalendarIndex { list: CalEvent[]; byCoord: Map<string, CalEvent>; byLink: Map<string, CalEvent>; byGroup: Map<string, CalEvent> }
const calendarIndex: () => CalendarIndex = perLog((list) => {
  const del = deleted(list)
  const gs = groupSets().byId
  const creators = new Map<string, string>() // group id → its creator (first 9007)
  const ev9007 = list.filter((e) => e.kind === 9007).sort(byTime)
  for (const e of ev9007) { const h = tag(e, 'h'); if (h && !creators.has(h)) creators.set(h, authorOf(e)) }
  // versions: by d for Belfry events (any host may write one), by coordinate for the older ones
  const byKey = new Map<string, Ev[]>()
  const rsvps = new Map<string, Map<string, { s: Rsvp; at: number; ev: Ev }>>()
  const statusLabels = new Map<string, Ev[]>()
  for (const e of list) {
    if (e.kind === 31922 || e.kind === 31923) {
      const d = tag(e, 'd')
      if (!d) continue
      const key = EVENT_D.test(d) ? 'd:' + d : `${e.kind}:${e.pubkey}:${d}`
      pushMap(byKey, key, e)
    } else if (e.kind === 31925) {
      const a = tag(e, 'a')
      const s = tag(e, 'status') as Rsvp | undefined
      if (!a || !s) continue
      const m = rsvps.get(a) ?? new Map()
      const prev = m.get(e.pubkey)
      if (!prev || prev.at <= e.created_at) m.set(e.pubkey, { s, at: e.created_at, ev: e })
      rsvps.set(a, m)
    } else if (e.kind === 1985 && tag(e, 'L') === EVENT_STATUS_NS) {
      const h = tag(e, 'h')
      if (h) pushMap(statusLabels, h, e)
    }
  }
  const out: CalEvent[] = []
  for (const [key, versions] of byKey) {
    const sorted = [...versions].sort(byTime)
    let e = sorted.at(-1)!
    let creator = e.pubkey
    let hosts = new Set([e.pubkey])
    const d = tag(e, 'd')!
    const isNew = key.startsWith('d:')
    const groupId = isNew ? 'ev-' + d : tag(e, 'h') || 'ws-' + d.replace(/^session-/, '')
    if (isNew) {
      creator = creators.get(groupId) ?? sorted[0].pubkey
      hosts = new Set([creator, ...(gs.get(groupId)?.admins ?? [])])
      // versions by others: ask for the group's 9007 and role events once (who its co-hosts are), then they're judged
      if (sorted.some((v) => v.pubkey !== creator)) wantAdmins(groupId) // (once per group: its role events)
      const mine = sorted.filter((v) => hosts.has(v.pubkey))
      if (!mine.length) continue
      e = mine.at(-1)!
    }
    const kind = isNew ? (sorted.find((v) => v.pubkey === creator)?.kind ?? e.kind) : e.kind
    const coord = `${kind}:${creator}:${d}`
    if (del.has(coord)) continue
    const allDay = e.kind === 31922
    const parse = (v?: string) => (!v ? undefined : allDay ? new Date(v + 'T00:00:00') : new Date(Number(v) * 1000))
    const start = parse(tag(e, 'start'))
    if (!start || isNaN(+start)) continue
    let status: CalEvent['status'] = tag(e, 'status') === 'cancelled' ? 'cancelled' : 'scheduled'
    let statusReason: string | undefined
    const labels = (statusLabels.get(groupId) ?? []).filter((x) => hosts.has(x.pubkey)).sort(byTime)
    const last = labels.at(-1)
    if (last && (last.created_at >= e.created_at || status === 'scheduled')) {
      status = last.tags.some((t) => t[0] === 'l' && t[1] === 'cancelled') ? 'cancelled' : 'scheduled'
    }
    // the line to the guests: the latest cancellation label's
    if (status === 'cancelled') statusReason = labels.filter((x) => x.tags.some((t) => t[0] === 'l' && t[1] === 'cancelled')).at(-1)?.content || undefined
    const vis = tag(e, 'visibility')
    const m = rsvps.get(coord) ?? new Map()
    out.push({
      coord, d, ev: e, versions: sorted.filter((v) => hosts.has(v.pubkey)),
      title: tag(e, 'title') || tag(e, 'name') || 'Untitled',
      description: e.content,
      location: tag(e, 'location'),
      links: e.tags.filter((t) => t[0] === 'r' && /^https:\/\//.test(t[1] ?? '')).map((t) => t[1]),
      website: e.tags.find((t) => t[0] === 'website' && /^https:\/\//.test(t[1] ?? ''))?.[1],
      allDay, start, end: parse(tag(e, 'end')), tz: tag(e, 'start_tzid'),
      groupId, channels: [], isNew, creator, hosts,
      cover: tag(e, 'image') || undefined,
      visibility: vis === 'public' || vis === 'link' ? vis : 'members',
      slug: tag(e, 'slug') || undefined,
      parent: parentOf(e, coord),
      status, statusReason,
      meeting: e.tags.some((t) => t[0] === 't' && t[1] === 'meeting'),
      invited: [...new Set(e.tags.filter((t) => t[0] === 'p' && t[3] === 'invited' && /^[0-9a-f]{64}$/.test(t[1] ?? '')).map((t) => t[1]))],
      from: tag(e, 'channel') || undefined,
      rsvps: new Map([...m.entries()].map(([p, v]) => [p, v.s])),
      rsvpEvents: new Map([...m.entries()].map(([p, v]) => [p, v.ev])),
    })
  }
  out.sort((a, b) => +a.start - +b.start)
  // the channels showing each event's card: messages with its `a` tag or its URL, not deleted
  const byLink = new Map<string, CalEvent>()
  const byCoord = new Map<string, CalEvent>()
  const byGroup = new Map<string, CalEvent>()
  for (const x of out) {
    byCoord.set(x.coord, x)
    if (!byLink.has(x.d)) byLink.set(x.d, x)
    if (x.slug && !byLink.has(x.slug)) byLink.set(x.slug, x)
    if (!byGroup.has(x.groupId)) byGroup.set(x.groupId, x)
  }
  for (const e of list) {
    if (e.kind !== 9 || del.has(e.id)) continue
    const h = tag(e, 'h')
    if (!h) continue
    const found = new Set<CalEvent>()
    for (const c of eventCoordsOf(e)) { const x = byCoord.get(c); if (x) found.add(x) }
    for (const l of eventLinksIn(e.content)) { const x = byLink.get(l); if (x) found.add(x) }
    for (const x of found) if (x.groupId !== h && !x.channels.includes(h)) x.channels.push(h)
  }
  return { list: out, byCoord, byLink, byGroup }
})
export const calendar = (): CalEvent[] => calendarIndex().list
/** EV-95: an event's parent from its tags: ["a", coord, "", "parent"], else the first plain `a` to a calendar event (never itself). */
const CAL_COORD = /^3192[23]:[0-9a-f]{64}:.+/
export function parentOf(e: { tags: string[][] }, own: string): string | undefined {
  const as = e.tags.filter((t) => t[0] === 'a' && CAL_COORD.test(t[1] ?? '') && t[1] !== own)
  return (as.find((t) => t[3] === 'parent') ?? as.find((t) => !t[3]))?.[1]
}
/** The events that are part of E, by date. */
export const childrenOf = (e: Pick<CalEvent, 'coord'>): CalEvent[] => calendar().filter((c) => c.parent === e.coord && c.status !== 'cancelled').sort((a, b) => +a.start - +b.start)
export const eventByCoord = (coord: string) => calendarIndex().byCoord.get(coord)
export const eventByLinkLocal = (link: string) => calendarIndex().byLink.get(link)
/** A group's name to show, never its id (a group not loaded yet: a neutral word). */
export const nameOf = (id: string): string => group(id)?.name ?? placeName(id, '') // (#general not readable here: still "Townsquare")
  ?? (id.startsWith('ev-') || id.startsWith('ws-') ? 'this event' : isProposalId(id) ? 'this proposal' : isPodId(id) ? 'this group' : 'this channel')

/** A channel reference's name (a "#…" in a text): its name, else the kind's word, never its id
 *  (vectors/channel-refs.json: "Unknown: #channel"). */
export const refName = (id: string): string => {
  const g = group(id)
  if (g && !g.unnamed) return g.name
  return id.startsWith('ev-') || id.startsWith('ws-') ? 'event' : isProposalId(id) ? 'proposal' : isPodId(id) ? 'group' : 'channel'
}

export const eventOfGroup = (groupId: string) => calendarIndex().byGroup.get(groupId)

// ---- proposals ----------------------------------------------------------------------------
// The text: a NIP-23 long-form event (kind 30023, `t` proposal, `h` its chat, `version` N), on
// the community relay; only its author edits it. The status: the latest NIP-32 label (namespace
// below) in its chat by the author or an admin. The vote: a NIP-88 poll (1068) in its chat,
// answered with 1018 responses (latest per member counts).

export type ProposalStatus = 'draft' | 'feedback' | 'voting' | 'passed' | 'rejected' | 'closed'
export const PROPOSAL_NS = 'belfry/proposal-status'
export const STATUS_LABEL: Record<ProposalStatus, string> = {
  draft: 'Draft', feedback: 'Open for feedback', voting: 'Open for votes', passed: 'Passed', rejected: 'Rejected', closed: 'Closed',
}
export const STATUSES = Object.keys(STATUS_LABEL) as ProposalStatus[]
export const VOTE_OPTIONS = [['yes', 'Yes'], ['no', 'No'], ['abstain', 'Abstain']] as const

export interface Proposal {
  coord: string
  d: string
  ev: Ev
  author: string
  groupId: string
  title: string
  summary: string
  text: string
  version: number
  status: ProposalStatus
  /** A new version of the website (an nsite ref): live once a belfry admin marks it Passed. */
  website?: string
  /** Its scope (its ["path", …] tags): only these parts of the site; empty = the whole site. */
  paths: string[]
  /** The latest poll on it, with its version and each member's latest answer. */
  poll?: { ev: Ev; version: number; votes: Map<string, string> }
}

const proposalIndex = perLog(() => {
  const idx = logIndex()
  const del = idx.deleted
  const latest = new Map<string, Ev>()
  for (const e of idx.proposals30023) {
    const coord = `30023:${e.pubkey}:${tag(e, 'd')}`
    const prev = latest.get(coord)
    if (!prev || byTime(prev, e) < 0) latest.set(coord, e)
  }
  const gs = groupSets().byId
  const out: Proposal[] = []
  const byGroup = new Map<string, Proposal>()
  for (const [coord, e] of latest) {
    if (del.has(coord)) continue
    const groupId = tag(e, 'h') ?? ''
    const g = gs.get(groupId)
    const parent = g?.parent ? gs.get(g.parent) : undefined
    const may = (pk: string) => pk === e.pubkey || !!g?.admins.has(pk) || !!parent?.admins.has(pk)
    let status = (tag(e, 'status') as ProposalStatus) || 'draft'
    let statusAt = 0
    for (const x of idx.propStatusByGroup.get(groupId) ?? []) {
      if (!may(x.pubkey) || x.created_at < statusAt) continue
      const l = x.tags.find((t) => t[0] === 'l' && t[2] === PROPOSAL_NS)?.[1] as ProposalStatus | undefined
      if (l && l in STATUS_LABEL) { status = l; statusAt = x.created_at }
    }
    let poll: Proposal['poll']
    for (const x of idx.pollsByGroup.get(groupId) ?? []) {
      if (tag(x, 'a') === coord && (!poll || byTime(poll.ev, x) < 0))
        poll = { ev: x, version: Number(tag(x, 'version')) || 1, votes: new Map() }
    }
    if (poll) {
      const at = new Map<string, number>()
      for (const x of idx.votesByPoll.get(poll.ev.id) ?? []) {
        if ((at.get(x.pubkey) ?? -1) > x.created_at) continue
        const r = tag(x, 'response')
        if (r) { poll.votes.set(x.pubkey, r); at.set(x.pubkey, x.created_at) }
      }
    }
    const p: Proposal = {
      coord, d: tag(e, 'd')!, ev: e, author: e.pubkey, groupId,
      title: tag(e, 'title') || 'Untitled proposal', summary: tag(e, 'summary') ?? '', text: e.content,
      version: Number(tag(e, 'version')) || 1, status, poll, website: tag(e, 'website') || undefined,
      paths: e.tags.filter((t) => t[0] === 'path' && t[1]).map((t) => t[1]),
    }
    out.push(p)
    if (!byGroup.has(groupId)) byGroup.set(groupId, p)
  }
  return { list: out, byGroup }
})
export const proposals = (): Proposal[] => proposalIndex().list
export const proposalFor = (groupId: string) => proposalIndex().byGroup.get(groupId)

/** Who may change a proposal's status: its author and the admins of its chat or its parent. */
export function canDecide(p: Proposal) {
  const g = group(p.groupId)
  const parent = g?.parent ? group(g.parent) : undefined
  const k = me()
  return k === p.author || !!g?.admins.has(k) || !!parent?.admins.has(k)
}

// ---- who sees a channel (NIP-78 kind 30078, `d` seen:<channel>, in the group) ----------------
// Opening a channel publishes (at most every few hours) one replaceable event per member and
// channel; with the people who wrote there, it says how many people a message will reach.
export const ACTIVE_DAYS = 30
export const seenD = (groupId: string) => `seen:${groupId}`

/** The people who opened or wrote in this channel in the last 30 days, the most recent first. */
export function recentlyActive(groupId: string): { pubkey: string; at: number }[] {
  const since = Date.now() / 1000 - ACTIVE_DAYS * 86400
  const g = group(groupId)
  const last = new Map<string, number>()
  const sd = seenD(groupId)
  for (const e of logIndex().byGroup.get(groupId) ?? []) {
    if (e.created_at < since) continue
    const seen = e.kind === 30078 && tag(e, 'd') === sd
    if (!seen && e.kind !== 9 && e.kind !== 1111 && e.kind !== 7) continue
    if ((last.get(e.pubkey) ?? 0) < e.created_at) last.set(e.pubkey, e.created_at)
  }
  // a channel with a member list: only its members (not the keys that post e-mail or drop-box cards)
  const known = g && g.members.size ? new Set([...g.members, ...g.admins]) : undefined
  return [...last].filter(([pk]) => (!known || known.has(pk)) && !g?.reading.has(pk)).map(([pubkey, at]) => ({ pubkey, at })).sort((a, b) => b.at - a.at)
}

/** When I last told this channel I opened it (0: never, or more than 30 days ago). */
export function mySeen(groupId: string): number {
  let at = 0
  const self = me(), sd = seenD(groupId)
  for (const e of logIndex().byGroup.get(groupId) ?? []) if (e.kind === 30078 && e.pubkey === self && tag(e, 'd') === sd) at = Math.max(at, e.created_at)
  return at
}

/** Who joined a channel as its guest (kind 9000 from Belfry with `invited-by`, guests.py). */
export interface GuestJoin { id: string; pubkey: string; by?: string; at: number; agent: boolean; unsaved: boolean; /** a member since (an admin made them one): no guest any more */ member: boolean }
export function guestJoins(groupId: string): GuestJoin[] {
  const idx = logIndex()
  const invites = idx.guestInvitesByGroup.get(groupId)
  if (!invites?.length) return []
  const groupEvs = idx.byGroup.get(groupId) ?? []
  const saved = new Set<string>()
  const member = new Set<string>()
  const gone = new Map<string, number>()
  const wrote = new Set<string>()
  for (const e of groupEvs) {
    if (e.kind === 1985 && tag(e, 'L') === 'belfry/guest') {
      const p = tag(e, 'p')
      if (!p) continue
      if (e.tags.some((t) => t[0] === 'l' && t[1] === 'saved')) saved.add(p)
      if (e.tags.some((t) => t[0] === 'l' && t[1] === 'member')) member.add(p)
    } else if (e.kind === 9001) {
      const p = tag(e, 'p')
      if (p) gone.set(p, Math.max(gone.get(p) ?? 0, e.created_at))
    } else if (e.kind === 9 || e.kind === 1111) wrote.add(e.pubkey)
  }
  const out: GuestJoin[] = []
  for (const e of invites) {
    const p = tag(e, 'p')
    if (!p) continue
    if (!wrote.has(p) && (gone.get(p) ?? 0) >= e.created_at) continue
    const asGuest = e.tags.some((t) => t[0] === 'guest')
    const agent = tag(e, 'agent') === '1'
    out.push({ id: e.id, pubkey: p, by: tag(e, 'invited-by'), at: e.created_at, agent, unsaved: tag(e, 'unsaved') === '1' && !saved.has(p) && !member.has(p), member: agent ? member.has(p) : (() => { const r = roleOf(p); return r ? r !== 'guest' : member.has(p) || !asGuest })() })
  }
  return out.sort((a, b) => a.at - b.at)
}

// ---- a channel's to-dos in parts (board channels/header-todos, to-do 8ec8c3b5, 2026-11-19):
// "6 to-dos" / "2 unclaimed, 1 up next, 2 in progress, 1 closed today". Unclaimed: open, nobody's;
// up next: assigned, not started; in progress: claimed (or working) and not put down; closed today:
// done since the viewer's midnight. The total is the sum of the parts; a part at 0 is left out.
/** "Up next" is DRAFT until Xavier confirms assign = up next / claim = working now: until then an
 *  assigned, not started to-do counts as unclaimed. */
export const UP_NEXT = false
export interface TodoParts { total: number; unclaimed: number; upNext: number; inProgress: number; closedToday: number }
export function todoParts(tasks: Task[], now = Date.now(), upNext = UP_NEXT): TodoParts {
  const midnight = new Date(now); midnight.setHours(0, 0, 0, 0)
  const since = Math.floor(+midnight / 1000)
  const p: TodoParts = { total: 0, unclaimed: 0, upNext: 0, inProgress: 0, closedToday: 0 }
  for (const t of tasks) {
    if (t.done) {
      const at = [...t.history].reverse().find((s) => s.what === 'done')?.at ?? 0
      if (at >= since) p.closedToday++
      continue
    }
    const last = [...t.history].reverse().find((s) => ['claim', 'unclaim', 'assign', 'unassign', 'idle', 'working'].includes(s.what))?.what
    const started = last === 'claim' || last === 'working'
    if (t.assignee && started) p.inProgress++
    else if (t.assignee && upNext) p.upNext++
    else p.unclaimed++
  }
  p.total = p.unclaimed + p.upNext + p.inProgress + p.closedToday
  return p
}
export const todoPartsText = (p: TodoParts) => [
  [p.unclaimed, 'unclaimed'], [p.upNext, 'up next'], [p.inProgress, 'in progress'], [p.closedToday, 'closed today'],
].filter(([n]) => (n as number) > 0).map(([n, w]) => `${n} ${w}`).join(', ')
export const todoTotalText = (p: TodoParts) => `${p.total} ${p.total === 1 ? 'to-do' : 'to-dos'}`
/** "Chloé Martin is on it" / "You are working on it now" / "Nobody on it yet". */
/** When it was last marked done (its latest done in the timeline), and by whom. */
export function doneBy(t: Task): { at: number; who: string } | undefined {
  if (!t.done) return undefined
  const h = [...t.history].reverse().find((x) => x.what === 'done')
  return h ? { at: h.at, who: h.who } : { at: t.at, who: t.author }
}
/** CH-104 (Xavier, 2026-12-16): a done to-do stays in the lists under "Done today" until midnight,
 *  in the viewer's time zone; after that it leaves them (its own screen still opens). */
export function doneToday(t: Task, nowMs = Date.now()): boolean {
  const d = doneBy(t)
  if (!d) return false
  const midnight = new Date(nowMs); midnight.setHours(0, 0, 0, 0)
  return d.at * 1000 >= +midnight
}
export const onIt = (t: Task, busy: boolean) => t.assignee ? `${displayName(t.assignee)} ${t.assignee === me() ? 'are' : 'is'} ${busy ? 'working on it now' : 'on it'}` : 'Nobody on it yet'

/** A link to a thread reply (…/#/c/<id>/m/<reply>, board channels/message-link): the thread's root. */
export function replyRoot(groupId: string, id: string): string | undefined {
  const e = logIndex().byId.get(id) ?? heldEvent(id)
  if (!e || e.kind !== 1111 || tag(e, 'h') !== groupId) return undefined
  return e.tags.find((t) => t[0] === 'E')?.[1]
}
/** Was message ID of GROUP deleted (by its author, or removed by a moderator)? */
export const deletedMessage = (_groupId: string, id: string) => logIndex().deleted.has(id)

/** A private group I'm not in (nor run): not listed to me, no Join or Apply (the lead, 2026-11-22). */
/** Xavier, 2026-11-23 (the lead): in a channel (a topic) its people are followers, not members;
 *  groups, events and proposals keep members. The belfry's own members stay members everywhere. */
export const followsIt = (g?: { isPod: boolean; isEvent: boolean; isProposal: boolean }) => !!g && !g.isPod && !g.isEvent && !g.isProposal
/** "12 followers" in a channel, "8 members" elsewhere. */
export const peopleCount = (g: { isPod: boolean; isEvent: boolean; isProposal: boolean }, n: number) => followsIt(g) ? `${n} ${n === 1 ? 'follower' : 'followers'}` : `${n} ${n === 1 ? 'member' : 'members'}`
export const hiddenFromMe = (g: Group | undefined): boolean => !!g && g.isPod && g.inviteOnly && !g.members.has(me()) && !g.admins.has(me())

/** Someone joined the belfry (docs/one-shape.md "Joining the belfry", 2026-11-22): the groups key's
 *  9000 in the main channel with ["joined", "belfry"] (+ ["name"], ["agent", "1"]), once per person.
 *  A 9000 without `joined` draws nothing here (guests keep their own line, guestJoins). Someone
 *  removed since (a later 9001) who never wrote there keeps no line. */
/** A name to show as text: no control or direction characters, trimmed, 100 at most. */
export const plainLabel = (t: string) => t.replace(/[\u0000-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '').trim().slice(0, 100)
export interface BelfryJoin { id: string; pubkey: string; name: string; agent: boolean; at: number }
const generalBelfryJoins = perLog(() => {
  const byPk = new Map<string, BelfryJoin>()
  const gone = new Map<string, number>()
  const wrote = new Set<string>()
  for (const e of logIndex().byGroup.get('general') ?? []) {
    if (e.kind === 9000 && tag(e, 'joined') === 'belfry') {
      const p = tag(e, 'p')
      if (!p || !/^[0-9a-f]{64}$/.test(p)) continue
      const was = byPk.get(p)
      if (was && was.at <= e.created_at) continue // once per person: the first one
      // the name tag is shown as text only: no control or direction characters, 100 at most
      const name = plainLabel(tag(e, 'name') ?? '')
      byPk.set(p, { id: e.id, pubkey: p, name, agent: tag(e, 'agent') === '1', at: e.created_at })
    } else if (e.kind === 9001) { const p = tag(e, 'p'); if (p) gone.set(p, Math.max(gone.get(p) ?? 0, e.created_at)) }
    else if (e.kind === 9 || e.kind === 1111) wrote.add(e.pubkey)
  }
  return [...byPk.values()].filter((j) => wrote.has(j.pubkey) || (gone.get(j.pubkey) ?? 0) < j.at).sort((a, b) => a.at - b.at)
})
export const belfryJoins = (groupId: string): BelfryJoin[] => (groupId === 'general' ? generalBelfryJoins() : [])
