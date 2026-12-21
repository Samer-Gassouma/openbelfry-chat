import { isMuted } from "./mute"
import { guestInfo } from './auth'
import { foldHead } from '../lib/fold'
import { wellKnown } from './wellknown'
import { convTodos, convTags, copyIsSilent, dropWhy, type ConvTodo, type TodoRumor } from './convtodos'
import { outsidePeople, readReceiptsOff } from './settings'
import { asReceiptCopy, hideWaitingCopy, privReceiptTags } from './receiptscore'
const outerTags = (tags: string[][], receipt: boolean) => (receipt ? asReceiptCopy(tags) : tags)
import { PRIV_RECEIPT_KIND, loadPrivReceipts, recheckWaiting, takePeopleReceipt } from './privreceipts'
import { finalizeEvent, generateSecretKey, getEventHash, getPublicKey, nip44, verifyEvent, type NostrEvent } from 'nostr-tools'
import { sha256 } from '@noble/hashes/sha256'
import { bytesToHex, hexToBytes } from '@noble/hashes/utils'
import { BELFRY, TEST_RELAYS, PRIMARY, isOwnDomain } from '../config'
import { onWake } from './conn'
import { kvDel, kvGet, kvPrefix, kvSet } from './db'
import { FILE_KIND, MAX_FILE, MAX_FILE_GUEST, UNREADABLE, encryptFile, fileRefOf, fileTags, openFile, tooLarge, type FileRef } from './dmfiles'
import { isGuest } from './invite'
import { addressOf, buildMail, parseMail, type Part } from './mime'
import { displayName, profiles, realName } from './model'
import { addEvents, all, outboxItems, putOutbox, subscribe, touch, dropOutbox } from './store'
import { markRead as markReadState, ownMark, readReady, readUpTo } from './readstate'
import { uploadCipher, currentSigner, enqueueSigned, flush, isLocalOnly, me, onOutbox, queryOnce, retryNow, sendStep, queryAuthed, countManualTry } from './sync'
import { NoHead, TOO_LONG, acceptedSealed, openReportHere, firstSeenOf, isSealedConv, onDecidable, onHistory, onKeysArrived, openDm, sealMailOut, sealWraps, sendMode, setPartners, setRumorSource, takeV1Secrets, v1SecretsHere } from './sealedrt'
import { belfryNostrKey, demoSetOutside, onAccessInfo } from './access'
import { placeOf, type OutsidePeople, type Place } from './outsidecore'
import { outsideHere, outsideName } from './outside'
import type { Rumor } from './sealedcore'
import { Held as EncHeld, encConvOfCopy, onV1Secrets, setGuestTest, setV1Provider, repairKey, encCaughtUp, encDevice, encFirstAt, encryptFor, ensureEncCaughtUp, heldText, isEncConv, onEncKeys, openEnc, setEncPartners, whenEncLoaded, writesFormat3 } from './enc/runtime'
import { encSeen, encryptedFormat, formatReady, freshFormat } from './access'
import { KEY as ENC_KEY, MSG as ENC_MSG } from './enc/core'
import { factsOf, type SendFacts } from './sendfacts'
import type { OutboxItem, TryLog } from './db'

// Direct messages: NIP-17 (kind 14 in NIP-59 gift wraps), old NIP-04 (kind 4, read only) and
// e-mail as Nostr Mail (kind 1301 in gift wraps, nogringo/nostr-mail). The belfry is the e-mail
// bridge (_smtp@<domain>): mail to <username>@<domain> arrives as a 1301 from the belfry key
// with `mail-from`; an answer is a 1301 with `mail-from` (my address) and `rcpt-to`, wrapped to
// the bridge, which reports back with a kind 7679. Every message is also wrapped to myself, so
// what I sent shows on my other devices. All of it lives on the community relay (my 10050).
//
// Decrypted messages are kept on this device only (IndexedDB, wiped at sign-out).

export type Conv = string // "n:<pubkey>[,<pubkey>…]" (Nostr) or "m:<address>" (e-mail)

export interface Dm {
  rid: string // the rumor's id (the same in every copy)
  conv: Conv
  from: string // pubkey, or the sender's address for e-mail
  mine: boolean
  at: number
  kind: 14 | 4 | 1301 | 15
  text: string
  /** the rumor's tags (kind 14): a shared history (§8) sends the rumor again as it was */
  tags?: string[][]
  /** format 3: the device that sealed it (Notes to myself: its ticks count my other devices, MSG-106) */
  dev?: string
  /** it came, or went, sealed (docs/sealed.md): only these are shared with a new device (§8) */
  sealed?: boolean
  /** format 3 (§17.2): an unencrypted message in an encrypted conversation, after its first key: shown marked, never acting */
  clear?: boolean
  /** format 3 (§17.5): the people it couldn't reach (no device), "‹name› won't get this" */
  notTo?: string[]
  /** format 3 (encrypted/state-fetching): a message whose key is here but that can't be opened yet: a placeholder */
  opening?: boolean
  /** my e-mail's rumor tags, while it may still be sealed again (§9) */
  mailTags?: string[][]
  /** a kind 15: its tags (what opens its file, dmfiles.ts); FILE undefined when they are unusable */
  fileTags?: string[][]
  file?: FileRef
  /** pictures sent together and their caption share one group (one bubble) */
  group?: string
  subject?: string
  fromName?: string
  emailId?: string
  messageId?: string
  references?: string
  verified?: boolean // e-mail: the bridge saw DKIM or SPF aligned with From
  attachments?: { name: string; type: string; size: number }[]
  raw?: string // e-mail MIME when it fitted in the wrap (attachments are read from it)
  large?: { url: string; key: string; nonce: string }
  /** Saved here, its gift wraps in the outbox (sync.ts) until the relay takes them. */
  pending?: boolean
  /** The relay refused it for good: why (Retry puts it back in the outbox). */
  failed?: string
  /** an outside conversation (docs/outside-messages.md §3): the id the other client knows it by (an answer's e) */
  outsideId?: string
  /** how it came from outside, or goes: NIP-17 or NIP-04 (an answer uses the conversation's) */
  outside?: 'nip17' | 'nip04'
}

export interface Report { status: 'delivered' | 'failed' | 'delayed' | 'queued'; details: string; /** UI-66: when its last copy went out to the belfry (ms): no answer within MAIL_CONFIRM_MS = 'The belfry did not confirm' */ sentAt?: number; /** UI-66: times it was sent (Try again re-publishes the same events) */ sends?: number }

const items = new Map<string, Dm>() // by rid
/** Personal to-dos (CH-102, encrypted.md §30): the usual 2100–2103 as my own rumors in Notes to myself, no h tag.
 *  Kept apart from the messages (not a line in the conversation, no unread count): model.personalTasks() reads them. */
const myTodos = new Map<string, NostrEvent & { pending?: boolean }>() // by rid
/** To-dos in a people conversation (CH-103, encrypted.md §30b): their 2100/2101/2103 rumors, by rid,
 *  with the conversation they came in. convtodos.ts decides what they say (and drops the wrong ones). */
const convTodoRumors = new Map<string, NostrEvent & { pending?: boolean; conv: Conv }>()
const seen = new Set<string>() // event ids already read (gift wraps, kind 4)
// sealed wraps already read (or given up), kept apart: an older version's tab, which hands them to
// the signer and fails, writes only 'dm-seen' and can't hide them from this one
const seenSealed = new Set<string>()
const isSealedWrap = (e: { kind: number; tags: string[][] }) => e.kind === 1059 && e.tags.some((t) => t[0] === 'lb')
const wasSeen = (e: { id: string; kind: number; tags: string[][] }) => (isSealedWrap(e) ? seenSealed.has(e.id) : seen.has(e.id))
const markSeen = (e: { id: string; kind: number; tags: string[][] }) => (isSealedWrap(e) ? seenSealed : seen).add(e.id)
// reactions to direct messages (NIP-17: a kind 7 rumor in its own gift wraps, `e` = the message's
// rumor id; taking one back is a kind 5 rumor naming it). By reaction rumor id.
export interface DmReaction { rid: string; target: string; from: string; emoji: string; at: number; pending?: boolean; /** came the old way (NIP-17 by the signer): a clear take-back removes only these (P1-4) */ clear?: boolean }
const dmReacts = new Map<string, DmReaction>()
// kind 5 tombstones (reaction rid → author, or 'p:' + author for a clear kind 5): newest-first
// paging and NIP-17 wrap jitter regularly deliver kind 5 before its kind 7
const dmReactsGone = new Map<string, string>()
const reports = new Map<string, Report>() // by email-id
let myAddress = ''
let bridgeKey: string | undefined
let loaded = false

const DEMO_BRIDGE = bytesToHex(sha256('osv-demo-bridge')) // demo mode only: the "belfry" that mails

export function setMyAddress(a?: string) { if (a) myAddress = a.toLowerCase() }
/** My address here (name@domain): what my profile says now, so a new sign-in (profile not loaded
 *  yet when the app starts) and a username change show without a reload; else what was known
 *  when the app started. */
export const address = () => profiles().get(me())?.nip05?.toLowerCase() || myAddress

export async function bridge(): Promise<string | undefined> {
  if (isLocalOnly() || TEST_RELAYS) return getPublicKey(hexToBytes(DEMO_BRIDGE))
  if (bridgeKey) return bridgeKey
  bridgeKey = await kvGet<string>('dm-bridge')
  try {
    const r = await wellKnown(BELFRY.domain, 'nostr.json', '?name=_smtp')
    const k = ((await r.json()) as { names?: Record<string, string> }).names?._smtp
    if (k && /^[0-9a-f]{64}$/.test(k)) { bridgeKey = k; void kvSet('dm-bridge', k) }
  } catch { /* offline: the stored one */ }
  return bridgeKey
}

let groupsKeyCache: string | undefined
export const DEMO_GROUPS = bytesToHex(sha256('osv-demo-groups')) // demo mode only: the key that posts e-mail cards

/** The key that posts e-mail cards in shared inboxes (`_groups@<domain>`): only its cards show as e-mail. */
export async function groupsKey(): Promise<string | undefined> {
  if (isLocalOnly()) return (groupsKeyCache = getPublicKey(hexToBytes(DEMO_GROUPS)))
  if (groupsKeyCache) return groupsKeyCache
  groupsKeyCache = await kvGet<string>('dm-groups-key')
  try {
    const r = await wellKnown(BELFRY.domain, 'nostr.json', '?name=_groups')
    const k = ((await r.json()) as { names?: Record<string, string> }).names?._groups
    if (k && /^[0-9a-f]{64}$/.test(k)) { groupsKeyCache = k; void kvSet('dm-groups-key', k) }
  } catch { /* offline: the stored one */ }
  touch()
  return groupsKeyCache
}
export const knownGroupsKey = () => groupsKeyCache

const channelSends = new Set<string>() // email-ids sent as a shared inbox, still without a report

/** Answer an e-mail card as the shared inbox CHANNEL (only its admins can: the bridge checks).
 *  Resolves with the email-id; `report(id)` then follows its delivery. */
export async function sendAsChannel(m: { channel: string; /** the channel's address before the @: its plain alias when it has one (model.mailLocal), else its id */ local: string; channelName: string; to: string; subject: string; text: string; inReplyTo?: string; /** the thread's Message-IDs before In-Reply-To, oldest first */ references?: string; cardId: string }): Promise<string> {
  const b = await bridge()
  if (!b) throw new Error('This belfry does not send e-mail yet.')
  // envelope (mail-from) and From header alike: the bridge checks they match (mail.outgoing)
  const from = `${m.local || m.channel}@${PRIMARY}` // the primary name (the server also takes an older one)
  const { raw, messageId } = buildMail({ fromName: channelSignature(m.channelName), from, to: m.to, subject: m.subject, text: m.text, inReplyTo: m.inReplyTo, references: m.references, domain: PRIMARY })
  const emailId = crypto.randomUUID()
  const rumor = rumorOf(1301, [['email-id', emailId], ['mail-from', from], ['rcpt-to', m.to], ['subject', m.subject], ['e', m.cardId], ...(readReceiptsOff() ? [['receipts', 'off']] : []), ...mailP3()], raw)
  lastRaw = raw
  if (isLocalOnly()) { reports.set(emailId, { status: 'queued', details: 'Sending…' }); channelSends.add(emailId); touch(); demoSent({ ...m, messageId }, emailId); return emailId }
  await deliver(rumor, [b], false, 'm:' + m.to.toLowerCase()) // throws before anything shows as sending
  reports.set(emailId, { status: 'queued', details: 'Sent to the belfry, waiting for its answer', sentAt: Date.now() }) // UI-66: 2 minutes for its answer
  channelSends.add(emailId)
  touch()
  for (const wait of [2000, 5000, 10000, 30000]) setTimeout(() => void checkReports(), wait)
  return emailId
}

/** How an answer from a shared inbox is signed: "<my name> for <channel>". */
export const channelSignature = (channelName: string) => (realName(me()) ? `${realName(me())} for ${channelName}` : channelName)

/** Demo mode and tests: the RFC 2822 text of the last answer sent as a channel. */
let lastRaw = ''
export const lastChannelMail = () => lastRaw

function demoSent(m: { channel: string; to: string; subject: string; text: string; cardId: string; messageId: string }, emailId: string) {
  const sk = hexToBytes(DEMO_GROUPS)
  setTimeout(() => {
    addEvents([finalizeEvent({ kind: 9, created_at: Math.floor(Date.now() / 1000), content: m.text,
      tags: [['h', m.channel], ['subject', m.subject], ['mail-to', m.to], ['sent-by', me()], ['message-id', m.messageId], ['e', m.cardId, '', 'reply'], ['client', 'belfry-mail-out']] }, sk)])
    reports.set(emailId, { status: 'delivered', details: '' })
    channelSends.delete(emailId)
    touch()
  }, 800)
}

// ---- reading -------------------------------------------------------------------

let loading: Promise<void> | null = null
let loadDone = false
function load(): Promise<void> {
  return (loading ??= loadOnce().then(() => { loadDone = true }))
}
async function loadOnce() {
  if (loaded) return
  loaded = true
  for (const d of (await kvGet<Dm[]>('dm-items')) ?? []) items.set(d.rid, d)
  for (const id of (await kvGet<string[]>('dm-seen')) ?? []) seen.add(id)
  for (const id of (await kvGet<string[]>('dm-seen-sealed')) ?? []) seenSealed.add(id)
  for (const r of (await kvGet<DmReaction[]>('dm-reactions')) ?? []) dmReacts.set(r.rid, r)
  for (const r of (await kvGet<NostrEvent[]>('dm-todos')) ?? []) myTodos.set(r.id, r)
  for (const r of (await kvGet<(NostrEvent & { conv: Conv })[]>('dm-conv-todos')) ?? []) convTodoRumors.set(r.id, r)
  for (const [k, v] of Object.entries((await kvGet<Record<string, string>>('dm-reactions-gone')) ?? {})) dmReactsGone.set(k, v)
  for (const [k, v] of Object.entries((await kvGet<Record<string, Report>>('dm-reports')) ?? {})) reports.set(k, v)
  for (const h of await kvPrefix<Held>(KV_HELD).catch(() => [] as Held[])) held.set(h.rumor.id, h)
  for (const r of await kvPrefix<Rumor>(KV_OUT).catch(() => [] as Rumor[])) outRumors.set(r.id, r)
  for (const o of await kvPrefix<EncOut>(KV_ENCOUT).catch(() => [] as EncOut[])) if (o?.rumor?.id && Array.isArray(o.left)) encOut.set(o.rumor.id, o)
  await loadPrivReceipts()
  await readReady // read marks: readstate.ts (shared across my devices; seeded from the old 'dm-read')
  // mail stored before threads: one conversation per address → one per subject
  const waiting = new Set([...outboxItems().map((o) => o.dm).filter(Boolean), ...held.keys()])
  for (const d of items.values()) if (d.pending && !waiting.has(d.rid)) d.pending = false
  // sent by an older version, which kept no copy: stuck at "Sending…" with nothing left to send
  for (const d of items.values()) {
    const r = d.emailId ? reports.get(d.emailId) : undefined
    if (d.mine && d.kind === 1301 && r?.status === 'queued' && r.details === 'Sending…' && !waiting.has(d.rid))
      reports.set(d.emailId!, { status: 'failed', details: 'it never left this device (an older version of the app). Send it again.' })
  }
  for (const d of items.values()) {
    if (!isNewMail(d.conv)) continue
    const conv = mailThreadOf(mailAddress(d.conv), d.subject)
    if (ownMark('d', d.conv)) markReadState('d', conv, ownMark('d', d.conv))
    d.conv = conv
  }
  dmVer++
}

let dmVer = 0
let saveTimer: ReturnType<typeof setTimeout> | null = null
function persistDmState() {
  void kvSet('dm-items', [...items.values()]) // unsent ones too: their wraps wait in the outbox
  void kvSet('dm-seen', [...seen])
  void kvSet('dm-seen-sealed', [...seenSealed])
  void kvSet('dm-reports', Object.fromEntries(reports))
  void kvSet('dm-reactions', [...dmReacts.values()])
  void kvSet('dm-todos', [...myTodos.values()])
  void kvSet('dm-conv-todos', [...convTodoRumors.values()])
  void kvSet('dm-reactions-gone', Object.fromEntries(dmReactsGone))
}
function save() {
  dmVer++
  touch()
  saveTimer ??= setTimeout(() => {
    saveTimer = null
    persistDmState()
  }, 300)
}
function flushSaveNow() {
  if (!saveTimer) return
  clearTimeout(saveTimer)
  saveTimer = null
  persistDmState()
}

const tag = (e: { tags: string[][] }, n: string) => e.tags.find((t) => t[0] === n)?.[1]
const tagsOf = (e: { tags: string[][] }, n: string) => e.tags.filter((t) => t[0] === n).map((t) => t[1])

// ---- e-mail threads ---------------------------------------------------------------
// Every e-mail thread is a conversation of its own, named after its subject (like a thread in a
// channel): "m:<address>|<subject key>". "m:<address>" alone is a new e-mail to that address,
// which becomes a thread once sent. A mail arriving joins the thread its In-Reply-To or
// References name, else the one with the same subject (Re:, Fwd: … aside), else starts one.
const PREFIX = /^\s*((re|fwd?|aw|sv|tr|wg|antw|rif|r)\s*(\[\d+\])?\s*:\s*)+/i
export const baseSubject = (s?: string) => (s ?? '').replace(PREFIX, '').trim()
const subjectKey = (s?: string) => encodeURIComponent(baseSubject(s).toLowerCase().replace(/\s+/g, ' ')) || '-'
export const mailAddress = (conv: Conv) => conv.slice(2).split('|')[0]
export const mailThreadOf = (address: string, subject?: string): Conv => `m:${address.toLowerCase()}|${subjectKey(subject)}`
export const isNewMail = (conv: Conv) => conv.startsWith('m:') && !conv.includes('|')
export const msgIds = (v?: string) => (v ?? '').match(/<[^<>\s]+>/g) ?? []

/** The thread an e-mail belongs to: the one its In-Reply-To/References point at, else its subject's. */
function mailConv(address: string, subject: string | undefined, refs: string[]): Conv {
  for (const id of refs.reverse()) {
    for (const d of items.values()) if (d.messageId === id && d.conv.startsWith('m:') && mailAddress(d.conv) === address) return d.conv
  }
  return mailThreadOf(address, subject)
}

/** An outside conversation (docs/outside-messages.md): 'x:' + the outside person's key. */
export const isOutside = (conv: Conv) => conv.startsWith('x:')
export const outsideKey = (conv: Conv) => conv.slice(2)
const HEX64 = /^[0-9a-f]{64}$/
function convOf(rumor: NostrEvent, bridgePk?: string): Conv {
  const self = me()
  if (rumor.kind === 14 || rumor.kind === FILE_KIND) {
    // §3: a message from outside is a copy by the belfry key, sealed by it (the open checked seal = author):
    // from anyone else, outside-from is a forgery and the message is dropped ('')
    const from = tag(rumor, 'outside-from')
    if (from !== undefined) return rumor.kind === 14 && rumor.pubkey === belfryNostrKey() && !!belfryNostrKey() && HEX64.test(from) && from !== self ? 'x:' + from : ''
    // §4: my answer, sent to the belfry key with outside-to: in the conversation with that person
    const to = tag(rumor, 'outside-to')
    if (to !== undefined) return rumor.kind === 14 && rumor.pubkey === self && HEX64.test(to) && to !== self ? 'x:' + to : ''
  }
  if (rumor.kind === 1301) {
    const from = tag(rumor, 'mail-from')
    if (rumor.pubkey === self && tag(rumor, 'rcpt-to')) return 'm:' + tag(rumor, 'rcpt-to')!.toLowerCase()
    if (from && rumor.pubkey === bridgePk) return 'm:' + from.toLowerCase()
  }
  const people = new Set([rumor.pubkey, ...tagsOf(rumor, 'p')])
  people.delete(self)
  return 'n:' + ([...people].sort().join(',') || self)
}

async function fromRumor(rumor: NostrEvent): Promise<Dm | null> {
  // CH-106: an edit (1010) of a conversation's to-do: p = the others, no h; kept with its conversation's
  // to-do rumors and judged when read (convtodos.ts: one that names no to-do there changes nothing)
  if (rumor.kind === 1010 && !tag(rumor, 'h') && tag(rumor, 'e')) {
    const self = me()
    const others = [...tagsOf(rumor, 'p')].filter((p) => p !== self)
    if (others.length || rumor.pubkey !== self) {
      const id = rumor.id || getEventHash(rumor)
      const conv = 'n:' + [...new Set([rumor.pubkey, ...tagsOf(rumor, 'p')])].filter((p) => p !== self).sort().join(',')
      convTodoRumors.set(id, { ...rumor, id, conv })
      save()
    }
    return null
  }
  // a personal to-do (§30): mine, in Notes to myself, in no group; anything else of these kinds is dropped
  if (rumor.kind >= 2100 && rumor.kind <= 2103) {
    const self = me()
    const others = [...tagsOf(rumor, 'p')].filter((p) => p !== self)
    if (rumor.pubkey === self && !others.length && !tag(rumor, 'h')) {
      const id = rumor.id || getEventHash(rumor)
      myTodos.set(id, { ...rumor, id })
      save()
    } else if (others.length && !tag(rumor, 'h')) { // a conversation's to-do (§30b): kept by its conversation, judged when read
      const id = rumor.id || getEventHash(rumor)
      const conv = 'n:' + [...new Set([rumor.pubkey, ...tagsOf(rumor, 'p')])].filter((p) => p !== self).sort().join(',')
      convTodoRumors.set(id, { ...rumor, id, conv }) // (my own copy back: no longer pending)
      save()
    }
    return null
  }
  const b = await bridge()
  const base = { rid: rumor.id || getEventHash(rumor), conv: convOf(rumor, b), mine: rumor.pubkey === me(), at: rumor.created_at }
  if (!base.conv) return null // a forged outside copy (§3)
  if (isOutside(base.conv)) { // no files from outside (v1), only text
    if (rumor.kind !== 14) return null
    const mode = tag(rumor, 'outside') === 'nip04' ? 'nip04' as const : 'nip17' as const
    return base.mine ? { ...base, from: rumor.pubkey, kind: 14, text: rumor.content, tags: rumor.tags, outside: mode }
      : { ...base, from: outsideKey(base.conv), kind: 14, text: rumor.content, tags: rumor.tags, outsideId: tag(rumor, 'outside-id'), outside: mode }
  }
  if (rumor.kind === 14) return { ...base, from: rumor.pubkey, kind: 14, text: rumor.content, tags: rumor.tags, ...(groupOf(rumor) ? { group: groupOf(rumor) } : {}) }
  if (rumor.kind === FILE_KIND) return { ...base, from: rumor.pubkey, kind: 15, text: '', tags: rumor.tags, fileTags: rumor.tags, file: fileRefOf(rumor) ?? undefined, ...(groupOf(rumor) ? { group: groupOf(rumor) } : {}) }
  if (rumor.kind !== 1301) return null
  if (rumor.pubkey === me() && tag(rumor, 'e')) return null // format 3: my copy of an answer sent as a shared inbox (its card shows in the channel)
  const bridged = rumor.pubkey === b && !!tag(rumor, 'mail-from')
  const d: Dm = {
    ...base, kind: 1301, text: '',
    from: bridged ? tag(rumor, 'mail-from')!.toLowerCase() : rumor.pubkey,
    emailId: tag(rumor, 'email-id'),
    subject: tag(rumor, 'subject'),
    verified: bridged ? tag(rumor, 'belfry-auth') === 'pass' : true,
  }
  let raw = rumor.content
  if (!raw && tag(rumor, 'x')) {
    d.large = { url: tag(rumor, 'url') ?? `${BELFRY.blossom}/${tag(rumor, 'x')}`, key: tag(rumor, 'decryption-key') ?? '', nonce: tag(rumor, 'decryption-nonce') ?? '' }
    try { raw = await fetchLarge(d.large) } catch { d.text = '(This e-mail is stored on the file server and could not be fetched.)' }
  } else d.raw = raw
  if (raw) {
    const m = parseMail(raw)
    d.subject = m.subject || d.subject
    d.text = m.text
    d.fromName = addressOf(m.from).name || undefined
    d.messageId = m.headers.get('message-id')
    d.references = m.headers.get('references')
    d.attachments = m.attachments.map((a) => ({ name: a.name, type: a.type, size: a.data.length }))
    if (d.conv.startsWith('m:')) d.conv = mailConv(mailAddress(d.conv), d.subject, [...msgIds(d.references), ...msgIds(m.headers.get('in-reply-to'))])
  } else if (d.conv.startsWith('m:')) d.conv = mailThreadOf(mailAddress(d.conv), d.subject)
  return d
}

const b64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0))
export async function fetchLarge(l: { url: string; key: string; nonce: string }): Promise<string> {
  const blob = new Uint8Array(await (await fetch(l.url)).arrayBuffer())
  const key = await crypto.subtle.importKey('raw', b64(l.key), 'AES-GCM', false, ['decrypt'])
  return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64(l.nonce) }, key, blob))
}

/** The attachments of an e-mail, with their bytes (read from the message again). */
export async function attachmentsOf(d: Dm): Promise<Part[]> {
  const raw = d.raw ?? (d.large ? await fetchLarge(d.large) : '')
  return raw ? parseMail(raw).attachments : []
}

async function unwrap(wrap: NostrEvent): Promise<NostrEvent | null> {
  const s = currentSigner()
  if (!s) return null
  const seal = JSON.parse(await s.decrypt(wrap.pubkey, wrap.content)) as NostrEvent
  if (seal.kind !== 13 || !verifyEvent(seal)) return null
  const rumor = JSON.parse(await s.decrypt(seal.pubkey, seal.content)) as NostrEvent
  return rumor.pubkey === seal.pubkey ? rumor : null // no one writes in someone else's name
}

/** Keys arrived (a pack, an envelope): clear messages already shown in a conversation now known
 *  encrypted and dated after its first key are marked "Not encrypted"; clear reactions there stop counting (§17.2). */
function rejudgeClear() {
  let changed = false
  const lateIn = (conv: Conv, at: number) => { if (!conv.startsWith('n:')) return false; const people = [...peers(conv), me()]; const f = isEncConv(people) ? encFirstAt(people) : undefined; return f !== undefined && at > f }
  for (const d of items.values()) if (!d.sealed && !d.clear && !d.opening && d.kind !== 1301 && lateIn(d.conv, d.at)) { d.clear = true; changed = true }
  for (const [id, r] of dmReacts) { const t = items.get(r.target); if (r.clear && t && lateIn(t.conv, r.at)) { dmReacts.delete(id); changed = true } }
  if (changed) save()
}

/** An opened 8576 (receipts.md §3): to privreceipts, never a message, never unread. */
const knownConv = (conv: string) => { for (const d of items.values()) if (d.conv === conv) return true; return false }
const privReceipt = (rumor: NostrEvent, dev?: string) => takePeopleReceipt({ id: rumor.id || getEventHash(rumor), pubkey: rumor.pubkey, created_at: rumor.created_at, tags: rumor.tags }, me(), knownConv, dev)

let busy = false
let oldWaitSince: number | null = null
async function process() {
  if (busy) return
  busy = true
  try {
    await load()
    await whenEncLoaded() // the re-read's P1-4: keys and encrypted conversations first
    // on format 3 (or while unknown), old-style wraps wait for a complete read of my envelopes and
    // messages on this connection: a clear event must know whether its conversation is encrypted
    // (only with a device key and a known format 3; after a minute the old messages show, their
    // reactions and take-backs wait until caught up: the third read)
    const waitOn = !isLocalOnly() && !!encDevice() && encryptedFormat() === 3 && !encCaughtUp()
    if (waitOn) { ensureEncCaughtUp(); oldWaitSince ??= Date.now() } else oldWaitSince = null
    const oldWait = waitOn && Date.now() - (oldWaitSince ?? Date.now()) < 60_000
    const actsWait = waitOn
    const self = me()
    const todo = all(self).filter((e) => !e.pending && !wasSeen(e) && (
      ((e.kind === 1059 || (e.kind === ENC_MSG && !e.tags.some((t) => t[0] === 'h'))) && e.tags.some((t) => t[0] === 'p' && t[1] === self)) || e.kind === 4))
      .sort((a, b) => b.created_at - a.created_at)
    let processed = 0
    for (const e of todo) {
      let d: Dm | null = null
      try {
        if (e.kind === ENC_MSG) {
          // format 3 (docs/encrypted.md): opened with the conversation key; its key or the author's
          // lists not here yet: kept and tried again (never marked seen on that, §6)
          const o = await openEnc(e)
          if (!o.ok) {
            if (!o.retry) { markSeen(e); if (items.delete('p:' + e.id)) save(); continue }
            // its conversation is known (its key is here): "Opening this message…" there until it opens
            // a receipt's copy (silent + receipt) that can't open yet: invisible (receipts.md §3)
            if (o.conv && o.state === 'opening' && !items.has('p:' + e.id) && !hideWaitingCopy(e.tags)) {
              const others = o.conv.split(',').filter((p) => p !== self)
              items.set('p:' + e.id, { rid: 'p:' + e.id, conv: 'n:' + (others.join(',') || self), from: '', mine: false, at: e.created_at, kind: 14, text: '', opening: true })
              save()
            }
            continue
          }
          items.delete('p:' + e.id)
          const rumor = o.rumor
          if (rumor.kind === PRIV_RECEIPT_KIND) privReceipt(rumor, o.dev) // the device check passed (openEnc), as for a message
          else if (rumor.kind === 7 || rumor.kind === 5) reactionRumor(rumor)
          else { d = await fromRumor(rumor); if (d) { d.sealed = true; d.dev = o.dev } }
        } else if (e.kind === 1059 && e.tags.some((t) => t[0] === 'lb')) {
          // sealed (docs/sealed.md §4): opened with my letterbox key, never by the signer; no key
          // or chain yet: keep the wrap and try again later (not marked seen)
          // the belfry's own mail: its key from belfry.json (demo and tests: the demo bridge)
          const o = await openDm(e, isLocalOnly() || TEST_RELAYS ? await bridge() : belfryNostrKey() || undefined)
          if (!o.ok) { if (!o.retry) markSeen(e); continue }
          const rumor = o.rumor as unknown as NostrEvent
          if (rumor.kind === PRIV_RECEIPT_KIND) privReceipt(rumor)
          else if (rumor.kind === 7 || rumor.kind === 5) reactionRumor(rumor)
          else { d = await fromRumor(rumor); if (d) { d.sealed = true; acceptedSealed(d.conv) } }
        } else if (e.kind === 1059) {
          if (oldWait) continue // not marked seen: read once caught up
          const rumor = await unwrap(e)
          if (rumor && actsWait && (rumor.kind === 7 || rumor.kind === 5 || rumor.kind === PRIV_RECEIPT_KIND)) continue // acts only once caught up (not marked seen)
          if (rumor) {
            rumor.id = getEventHash(rumor) // computed by the opener on the old path too (§6)
            // in a sealed conversation, after this device first saw it sealed: an old-style
            // reaction or take-back is ignored, an old-style message never replaces one held
            const c = convOf(rumor, await bridge())
            const after = isSealedConv(c) && rumor.created_at * 1000 >= (firstSeenOf(c) ?? Infinity)
            // format 3 (§17.2, the review's P1.4): after the conversation's first key, a clear event
            // never acts (no reaction, no take-back) and a clear message shows marked
            const people = [rumor.pubkey, ...rumor.tags.filter((t) => t[0] === 'p' && HEX64.test(t[1] ?? '')).map((t) => t[1])]
            const first = isEncConv(people) ? encFirstAt(people) : undefined
            const late = first !== undefined && rumor.created_at > first
            if (rumor.kind === PRIV_RECEIPT_KIND) { if (!after && !late) privReceipt(rumor) } // after a key / sealing: a clear receipt never acts (as a reaction)
            else if (rumor.kind === 7 || rumor.kind === 5) { if (!after && !late) reactionRumor(rumor, true) }
            else { d = await fromRumor(rumor); if (d && items.has(d.rid) && (after || late)) d = null; else if (d && late) d.clear = true }
          }
        } else if (e.pubkey === self || e.tags.some((t) => t[0] === 'p' && t[1] === self)) {
          const peer = e.pubkey === self ? tag(e, 'p') ?? self : e.pubkey
          if (HEX64.test(peer)) {
            const s = currentSigner()
            const text = s?.decrypt04 ? await s.decrypt04(peer, e.content) : '(an old-style message this app cannot read)'
            const people = [self, peer]
            const first = isEncConv(people) ? encFirstAt(people) : undefined
            d = { rid: e.id, conv: 'n:' + peer, from: e.pubkey, mine: e.pubkey === self, at: e.created_at, kind: 4, text, ...(first !== undefined && e.created_at > first ? { clear: true } : {}) }
          }
        }
        if (d) {
          const old = items.get(d.rid)
          items.set(d.rid, { ...d, mine: d.mine || !!old?.mine, sealed: d.sealed || old?.sealed, dev: d.dev || old?.dev, pending: old?.pending, failed: old?.failed, notTo: old?.notTo })
        }
        markSeen(e)
      } catch (x) {
        const msg = String(x).toLowerCase()
        if (msg.includes('timeout') || msg.includes('connection closed') || msg.includes('not connected') || msg.includes('offline')) break // the signer is away: next time
        markSeen(e) // not for me, or broken
      }
      if (d || seen.has(e.id) || seenSealed.has(e.id)) processed++
      if (processed >= 25) { processed = 0; save() }
    }
    if (processed > 0) save()
    if (!waitOn) await rereadTodos(self)
    recheckWaiting(knownConv) // receipts that came before their conversation's messages
  } finally {
    busy = false
  }
}

/** §30, once per device: builds before this one dropped personal to-dos and marked their copies seen.
 *  Those format-3 copies to me (8572, no h) are opened again; ONLY a to-do rumor (2100–2103) comes out of
 *  it. Nothing else is touched: no message, reaction, receipt, unread count or "new" mark. Gift wraps
 *  (format 2) are not re-read: they would ask the signer (an extension, a bunker) once per wrap. */
let rereading = false
async function rereadTodos(self: string) {
  if (rereading || !self || isLocalOnly() || (await kvGet<boolean>('dm-todos-reread2'))) return
  rereading = true
  try {
    let found = 0
    for (const e of all(self)) {
      if (e.pending || e.kind !== ENC_MSG || !wasSeen(e) || e.tags.some((t) => t[0] === 'h') || !e.tags.some((t) => t[0] === 'p' && t[1] === self)) continue
      if (!encConvOfCopy(e)) continue // a conversation whose key is already here (no relay read, nothing asked): Notes, and since CH-103 any people conversation
      try {
        const o = await openEnc(e)
        if (o.ok && o.rumor.kind >= 2100 && o.rumor.kind <= 2103) { await fromRumor(o.rumor as unknown as NostrEvent); found++ }
      } catch { /* not openable: as before */ }
    }
    await kvSet('dm-todos-reread2', true)
    if (found) { save(); touch() }
  } finally { rereading = false }
}

let started = false
export function startDms() {
  if (started) return
  started = true
  watchOutbox()
  // §9: a queued sealed wrap is sealed again to a new head from the rumor kept here until it is out
  setRumorSource((rid) => outRumors.get(rid))
  onOutbox((item, ev) => { if (item.dm) setTimeout(() => outSent(item.dm!), 0); if (item.dm) encSent(item.dm, ev.id) },
    // format 3 (the lead's rule for the three apps, 30 Nov): the same event is published first; refused
    // for its DATE (the relay takes 8571–8573 only within 300 s of its clock, §18.1), it is re-made with
    // a fresh date (a new id) and sent, the relay's words kept for Why?. Any other final refusal: Not sent.
    (item) => {
      if (item.kind === ENC_KEY && !dateRefused(item.error)) {
        // N1 (the third read): an envelope refused for good for another reason is rebuilt for the same key,
        // the message with it, ONCE per message (a refusal that lasts would loop)
        const k = item.dm ?? item.signed?.id ?? item.localId
        if (envRepaired.has(k)) return
        envRepaired.add(k)
        if (item.signed && !(item.dm && encOut.has(item.dm))) { void dropOutbox(item.localId).then(() => repairEnvelopes(item.signed!.id)); return }
        if (item.dm) void rebuildEnc(item.dm)
        return
      }
      if (!dateRefused(item.error)) return
      if (item.kind === ENC_KEY && item.signed && !(item.dm && encOut.has(item.dm))) {
        const keyId = 'env:' + item.signed.id
        const tries = (remakes.get(keyId) ?? 0) + 1
        remakes.set(keyId, tries)
        if (tries > 3) return
        void dropOutbox(item.localId).then(() => repairEnvelopes(item.signed!.id)); return
      }
      if (!item.dm || (item.kind !== ENC_MSG && item.kind !== ENC_KEY)) return
      if (!carry(item)) return // this round is handled already
      // a device whose clock is off makes events the relay refuses again and again: after three, Not sent (Why? says it)
      const n = (remakes.get(item.dm) ?? 0) + 1
      remakes.set(item.dm, n)
      if (n > 3) return
      if (encOut.has(item.dm)) void rebuildEnc(item.dm)
      else void remakeMail(item.dm) // an e-mail's events sent again by Try again, its record gone
    })
  // letterbox keys arrived: wraps naming them that were marked seen are read again
  onKeysArrived((lbs) => {
    const set = new Set(lbs)
    let n = 0
    for (const e of all(me())) if (isSealedWrap(e) && seenSealed.has(e.id) && e.tags.some((t) => t[0] === 'lb' && set.has(t[1]))) { seenSealed.delete(e.id); n++ }
    if (n) { save(); void process() }
  })
  // a complete answer arrived: held messages are decided (§6)
  onDecidable(() => void sendHeld())
  onAccessInfo(() => void process()) // belfry.json's key arrived: the belfry's sealed mail opens
  onEncKeys(() => { rejudgeClear(); void process() }) // format 3: conversation keys arrived (clear ones re-judged)
  onV1Secrets((list) => void takeV1Secrets(list)) // format 3: version-1 secrets from a key pack (§16.3)
  setV1Provider(() => v1SecretsHere()) // format 3: Share hands them on
  setGuestTest((pk) => isGuest(pk) || (pk === me() && !!guestInfo())) // format 3: guests stay out of encryption for now (the lead)
  setInterval(() => { if (held.size && navigator.onLine) void sendHeld(true) }, 15_000) // a silent relay: asked again
  onWake(() => { if (held.size) void sendHeld(true) })
  window.addEventListener('pagehide', flushSaveNow)
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushSaveNow() })
  // §8: a history shared with this device: its messages, marked (sealedrt keeps who shared them);
  // its reactions are not applied (not proven to be authentic)
  onHistory((rumors) => void (async () => {
    for (const r of rumors) {
      if (items.has(r.id) || r.kind !== 14) continue
      const d = await fromRumor(r as unknown as NostrEvent)
      if (d) items.set(d.rid, { ...d, sealed: true })
    }
    save(); touch()
  })(), (rid) => items.has(rid))
  let t: ReturnType<typeof setTimeout> | null = null
  subscribe(() => { t ??= setTimeout(() => { t = null; void process() }, 200) })
  void load().then(process)
}

// ---- the views' data -------------------------------------------------------------

export interface Thread { conv: Conv; last: Dm; unread: number; count: number }

let partnersSent = ''
function notePartners(list: Thread[]) {
  const ps = list.flatMap((t) => peers(t.conv))
  const key = ps.join()
  if (key !== partnersSent) { partnersSent = key; setPartners(ps); setEncPartners(ps) }
}

/** Notes to myself (docs/one-shape.md): the direct conversation whose only participant is me
 *  (kind 14 / 15, one p = my account). Pinned first in Messages, never unread. */
export const notesConv = (): Conv => 'n:' + me()
export const isNotes = (conv: Conv) => conv === notesConv()

let dmCache: { v: number; byConv: Map<Conv, Dm[]>; mailNames: Map<string, string>; reactsByTarget: Map<string, DmReaction[]> } = { v: -1, byConv: new Map(), mailNames: new Map(), reactsByTarget: new Map() }
function dmIndex() {
  if (dmCache.v === dmVer) return dmCache
  const byConv = new Map<Conv, Dm[]>()
  const mailNames = new Map<string, string>()
  for (const d of items.values()) {
    let arr = byConv.get(d.conv)
    if (!arr) byConv.set(d.conv, (arr = []))
    arr.push(d)
    if (!d.mine && d.fromName && d.conv.startsWith('m:')) {
      const a = mailAddress(d.conv)
      if (!mailNames.has(a)) mailNames.set(a, d.fromName)
    }
  }
  for (const arr of byConv.values()) arr.sort((a, b) => a.at - b.at)
  const reactsByTarget = new Map<string, DmReaction[]>()
  for (const r of dmReacts.values()) {
    let arr = reactsByTarget.get(r.target)
    if (!arr) reactsByTarget.set(r.target, (arr = []))
    arr.push(r)
  }
  for (const arr of reactsByTarget.values()) arr.sort((a, b) => a.at - b.at)
  dmCache = { v: dmVer, byConv, mailNames, reactsByTarget }
  return dmCache
}

/** Where an outside message goes for me (outsidecore.ts): a conversation, a request, or hidden. */
const outsidePlace = (d: Dm, people: OutsidePeople, iWrote: boolean): Place => {
  if (d.mine) return 'conversation'
  const pk = outsideKey(d.conv)
  if (isMuted(pk)) return 'hidden'
  return placeOf(people, pk, d.at, iWrote)
}
/** CONV's messages I see: an outside one without what I deleted or blocked (none while the belfry has it off). */
function visible(conv: Conv, list: Dm[]): Dm[] {
  const peer = isOutside(conv) ? outsideKey(conv) : /^dm:([0-9a-f]{64})$/.exec(conv)?.[1]
  if (peer && isMuted(peer)) return []
  if (!isOutside(conv)) return list
  if (!outsideHere()) return []
  const people = outsidePeople(), iWrote = list.some((d) => d.mine)
  return list.filter((d) => outsidePlace(d, people, iWrote) !== 'hidden')
}
/** An outside conversation that waits in Message requests: nobody here wrote back, not accepted (MSG-99). */
export function isRequest(conv: Conv): boolean {
  if (!isOutside(conv)) return false
  const list = visible(conv, dmIndex().byConv.get(conv) ?? [])
  const people = outsidePeople()
  return list.length > 0 && list.every((d) => outsidePlace(d, people, false) === 'request')
}
/** Message requests, newest first. */
export const requests = (): Thread[] => threadsAll().filter((t) => isRequest(t.conv))
export const threads = (): Thread[] => { const out = threadsAll().filter((t) => !isRequest(t.conv)); notePartners(out); return out }
function threadsAll(): Thread[] {
  const { byConv } = dmIndex()
  const out: Thread[] = []
  for (const [conv, all] of byConv) {
    const list = visible(conv, all)
    if (!list.length) continue
    const last = list[list.length - 1]
    const cut = isNotes(conv) ? Infinity : readUpTo('d', conv)
    let unread = 0
    if (cut !== Infinity) for (const d of list) if (!d.mine && d.at > cut) unread++
    out.push({ conv, last, count: list.length, unread })
  }
  out.sort((a, b) => b.last.at - a.last.at)
  return out
}

export function unreadTotal(): number {
  let n = 0
  for (const [conv, raw] of dmIndex().byConv) {
    if (isNotes(conv) || isRequest(conv)) continue
    const list = visible(conv, raw)
    if (!list.length) continue
    const cut = readUpTo('d', conv)
    for (let i = list.length - 1; i >= 0; i--) {
      if (list[i].at <= cut) break
      if (!list[i].mine) { n++; break }
    }
  }
  return n
}
/** The direct message RID (its row, for the belfry's events). */
export const dmByRid = (rid: string) => items.get(rid)
export const thread = (conv: Conv): Dm[] => visible(conv, dmIndex().byConv.get(conv) ?? [])
export const report = (emailId?: string) => (emailId ? reports.get(emailId) : undefined)
/** A channel's sent e-mail card of mine (its email-id) with no report here yet: ask for its 7679 too
 *  (439d45b; the card may have been sent from another device). Once per id per page. */
const watched = new Set<string>()
export function watchReport(emailId: string) {
  if (watched.has(emailId) || reports.has(emailId) || !/^[0-9a-f-]{8,64}$/i.test(emailId)) return
  watched.add(emailId); channelSends.add(emailId)
  void checkReports().then(() => touch())
}
export const isMail = (conv: Conv) => conv.startsWith('m:')
/** E-mail and outside messages go to the belfry key, which carries them on. */
const viaBelfry = (conv: Conv) => conv.startsWith('m:') || conv.startsWith('x:')
/** A mail thread's name: its subject (without Re:/Fwd:). */
export const threadName = (conv: Conv) => baseSubject(thread(conv).find((d) => d.subject)?.subject) || '(no subject)'
export const peers = (conv: Conv) => (conv.startsWith('n:') ? conv.slice(2).split(',') : [])

export function convName(conv: Conv): string {
  if (isOutside(conv)) return outsideName(outsideKey(conv))
  if (isMail(conv)) {
    const a = mailAddress(conv)
    return dmIndex().mailNames.get(a) ?? a
  }
  return peers(conv).map((p) => displayName(p)).join(', ')
}

/** The conversation is on screen: read up to its newest message or e-mail (reactions are not
 *  items: they never move the mark). Shared with my other devices (readstate.ts). */
export function markRead(conv: Conv) {
  const last = thread(conv).at(-1)?.at ?? 0
  if (last) markReadState('d', conv, last)
  if (last && isNotes(conv) && last > notesShownHere()) { try { localStorage.setItem(NOTES_SHOWN + me(), String(last)) } catch { /* private mode */ } touch() }
}

// Notes to myself shown on THIS device (MSG-106: blue = another device showed it): the read state is
// shared by all my devices (readstate.ts), so this one mark stays on the device
const NOTES_SHOWN = 'belfry-notes-shown:'
export const notesShownHere = (): number => { try { return Number(localStorage.getItem(NOTES_SHOWN + me()) || 0) } catch { return 0 } }

// ---- sending ---------------------------------------------------------------------

const backdate = () => Math.floor(Date.now() / 1000) - Math.floor(Math.random() * 2 * 86400)

/** which copies of RUMOR go silent (no push): mine; for a conversation's to-do (§30b) every copy but
 *  the one an assignment gives to someone else (convtodos.silentCopy) */
const silentFor = (rumor: { pubkey: string; kind: number; tags: string[][] }) => (p: string) => copyIsSilent(rumor, p, me())
async function giftWrap(rumor: NostrEvent, to: string, receipt = false): Promise<NostrEvent> {
  const s = currentSigner()!
  const seal = await s.sign({ kind: 13, created_at: backdate(), tags: [], content: await s.encrypt(to, JSON.stringify(rumor)) })
  const one = generateSecretKey()
  return finalizeEvent({
    kind: 1059, created_at: backdate(), tags: outerTags([['p', to], ...(silentFor(rumor)(to) ? [['silent', '1']] : [])], receipt), // my own copy: silent (sealed.md §4); a receipt's copy: receipts.md §3
    content: nip44.v2.encrypt(JSON.stringify(seal), nip44.v2.utils.getConversationKey(one, to)),
  }, one)
}

// ---- format 3 e-mail out (docs/encrypted.md §10, §27.2) ----
// The 1301 is a people-conversation message to {me, the belfry key} (belfry.json nostr.pubkey):
// its rumor names the belfry in a p tag, encrypted like any people message (8571 envelopes +
// 8572 copies, the outbox); the mail server opens it as the belfry and reports with a 7679 as
// before. On format 1 the rumor stays as it was (no p tag: the version-1 bytes unchanged).
const mailBelfry = async () => belfryNostrKey() || (await bridge())
/** the p tag of a 1301 written while format 3 is expected (format 1: none) */
const mailP3 = (): string[][] => (!isLocalOnly() && (encryptedFormat() === 3 || encSeen()) && belfryNostrKey() ? [['p', belfryNostrKey()]] : [])
/** R with the belfry key as its one p (a 1301 written before format 3 was known gets it now:
 *  a new rumor id; its row and its held record follow) */
function mailRumor3(r: Rumor, pk: string): Rumor {
  const ps = r.tags.filter((t) => t[0] === 'p')
  if (ps.length === 1 && ps[0][1] === pk) return r
  const n = rumorOf(r.kind, [...r.tags.filter((t) => t[0] !== 'p'), ['p', pk]], r.content, r.created_at) as unknown as Rumor
  const it = items.get(r.id)
  if (it) { items.delete(r.id); items.set(n.id, { ...it, rid: n.id, ...(it.mailTags ? { mailTags: n.tags } : {}) }); save() }
  return n
}
/** format 3: an e-mail encrypted for {me, the belfry} and queued; held with why when it can't be yet. */
async function sendMail3(rumor: Rumor, self: boolean, conv: Conv, upload?: Blob) {
  const pk = await mailBelfry()
  if (!pk) throw new Error('This belfry does not send e-mail yet.')
  const r = mailRumor3(rumor, pk)
  dmStep.set(r.id, 'encrypting')
  try { await sendEnc(r, [pk], self, conv, upload) }
  catch (e) {
    if (e instanceof EncHeld) return hold({ rumor: r, to: [pk], self, conv, enc: heldText(e, displayName), upload })
    throw e
  } finally { dmStep.delete(r.id) }
}

/** Wrap RUMOR for TO (and me) and put the wraps in the outbox: saved on this device, published
 *  when the relay answers, retried until it does (sync.ts). Never waits for the network. */
async function deliver(rumor: NostrEvent, to: string[], self = true, conv?: Conv, upload?: Blob) {
  // §6: sealed, or the old way only on knowledge; when this device can't tell (offline, before
  // the relay's answer), or a sealed conversation has no head yet, the message is held here,
  // shown as waiting, and decided at the first complete answer. CONV 'm:': my own chain decides.
  // A file (UPLOAD: its ciphertext) goes the same way: sealed by the device in a sealed
  // conversation, held with its bytes when undecided, never the old way into a sealed one.
  // format 3 (docs/encrypted.md): a people conversation is encrypted with its conversation key;
  // held with its text when it can't be. On a format-3 belfry an n: or m: conversation never takes
  // the version-1 or NIP-17 way (the review's P1.1, P1.2): the format is awaited first.
  // the format (demo: always 1): known, and a 1 read in the last 5 minutes (the third read's P1);
  // a conversation this device has seen encrypted stays encrypted whatever the cache says (§17.2)
  let f: 1 | 3 | undefined = 1
  // §25 (the lead, from the iOS review): a guest's session is out of encryption: it sends the old way (plain
  // NIP-17, as on format 1), never held for the format; members' conversations with a guest stay unencrypted
  const guestSession = !!guestInfo() || isGuest(me())
  // Always await format when unknown (fresh browser before belfry.json resolves) so we never send plain NIP-17 on a format-3 belfry
  if (!guestSession && !isLocalOnly() && (encryptedFormat() !== 1 || encSeen())) { await formatReady(); f = await freshFormat() }
  const encConv = !guestSession && !!conv && conv.startsWith('n:') && isEncConv([...to, me()])
  if (f === undefined && !encConv && conv && (conv.startsWith('n:') || viaBelfry(conv))) return hold({ rumor: rumor as unknown as Rumor, to, self, conv, enc: heldText(new EncHeld('format'), displayName), upload })
  if (conv && isOutside(conv) && f !== 3) { if (isLocalOnly()) return; throw new Error('Messages to people outside need encryption on this belfry.') }
  if (f === 3 && conv && viaBelfry(conv)) return sendMail3(rumor as unknown as Rumor, self, conv, upload)
  if ((f === 3 || encConv) && conv && conv.startsWith('n:')) {
    dmStep.set(rumor.id, 'encrypting')
    try { if (!(await sendEnc(rumor as unknown as Rumor, to, self, conv, upload))) return }
    catch (e) {
      if (e instanceof EncHeld) return hold({ rumor: rumor as unknown as Rumor, to, self, conv, enc: heldText(e, displayName), upload })
      throw e
    } finally { dmStep.delete(rumor.id) }
    return
  }
  const mode = conv ? await sendMode(conv) : 'old'
  if (mode === 'undecided') return hold({ rumor: rumor as unknown as Rumor, to, self, conv: conv!, upload })
  dmStep.set(rumor.id, 'encrypting')
  try {
    let wraps: NostrEvent[]
    if (mode === 'sealed') {
      try { wraps = sealedWrapsOf(rumor as unknown as Rumor, to, self, conv!) } catch (e) { if (e instanceof Error && e.message === TOO_LONG) throw new Error('Not sent: ' + TOO_LONG); if (e instanceof NoHead) return hold({ rumor: rumor as unknown as Rumor, to, self, conv: conv!, who: e.message || undefined, upload }); throw e }
    } else {
      try {
        wraps = await Promise.all([...new Set([...to, ...(self ? [me()] : [])])].map((p) => giftWrap(rumor, p)))
      } catch (e) {
        const msg = (e instanceof Error ? e.message : String(e)).toLowerCase()
        const transient = /timeout|timed out|did not answer|connection closed|not connected|offline|network|failed to fetch/.test(msg)
        if (transient && conv && !isLocalOnly() && rumor.kind !== 7 && rumor.kind !== 5) {
          return hold({ rumor: rumor as unknown as Rumor, to, self, conv, upload })
        }
        throw e
      }
    }
    if (isLocalOnly()) { addEvents(wraps.filter((w) => w.tags[0][1] === me())) }
    await enqueueWraps(wraps, rumor.id, to, upload)
  } finally {
    dmStep.delete(rumor.id)
  }
}
/** the wraps in the outbox, in the conversation's queue (its order kept, sync.ts); a file's upload
 *  is a step of its first wrap, the others follow it */
async function enqueueWraps(wraps: NostrEvent[], rid: string, to: string[], upload?: Blob) {
  const q = [...new Set([...to, me()])].sort().join(',')
  for (const [i, w] of wraps.entries()) await enqueueSigned('main', w, rid, q, i === 0 ? upload : undefined)
}
/** format 3: RUMOR encrypted now and queued (the key's envelopes first, the file's upload on the
 *  first message copy); kept until the relay took its copies, held again when the relay refuses one
 *  for good (its date, §18.1). False: it went the NIP-17 way (a conversation that starts over 100 devices). */
async function sendEnc(rumor: Rumor, to: string[], self: boolean, conv: Conv, upload?: Blob): Promise<boolean> {
  const r = await encryptFor(rumor, [...new Set([...to, me()])], { silent: silentFor(rumor) })
  if (!r) {
    const wraps = await Promise.all([...new Set([...to, ...(self ? [me()] : [])])].map((p) => giftWrap(rumor as unknown as NostrEvent, p)))
    await enqueueWraps(wraps, rumor.id, to, upload)
    return false
  }
  const it = items.get(rumor.id)
  if (it) { it.sealed = true; if (r.missing.length) it.notTo = r.missing }
  keepEncOut(rumor.id, { rumor, to, self, conv, upload, left: r.events.map((e) => e.id) })
  if (isLocalOnly()) addEvents(r.events.filter((w) => w.tags.some((t) => t[0] === 'p' && t[1] === me())))
  const q = [...new Set([...to, me()])].sort().join(',')
  const firstMsg = r.events.findIndex((e) => e.kind === ENC_MSG)
  for (const [i, w] of r.events.entries()) await enqueueSigned('main', w, rumor.id, q, i === firstMsg ? upload : undefined)
  return true
}
/** format 3 messages on their way: rid → what rebuilds them when the relay refuses a copy for good,
 *  and the ids of its copies and envelopes not confirmed yet. In kv until every one is out (P2-4). */
interface EncOut extends Held { left: string[] }
const encOut = new Map<string, EncOut>()
const KV_ENCOUT = 'dm-encout:'
const keepEncOut = (rid: string, o: EncOut) => { encOut.set(rid, o); void kvSet(KV_ENCOUT + rid, o).catch(() => {}) }
const dropEncOut = (rid: string) => { encOut.delete(rid); void kvDel(KV_ENCOUT + rid).catch(() => {}) }
/** format 3: one of RID's events confirmed out; the record goes once all are. */
function encSent(rid: string, id: string) {
  const o = encOut.get(rid)
  if (!o) return
  const left = o.left.filter((x) => x !== id)
  if (!left.length) dropEncOut(rid); else keepEncOut(rid, { ...o, left })
}
/** N1: a key's envelope refused or dropped: the key's envelopes rebuilt now and queued alone. */
async function repairEnvelopes(envId: string) {
  for (const env of await repairKey(envId)) await enqueueSigned('main', env)
}
/** format 3: a copy or envelope of RID refused for good (or Retry): its other queued events go, and
 *  the message is held again and rebuilt with fresh dates. */
async function rebuildEnc(rid: string) {
  const o = encOut.get(rid)
  if (!o) return false
  // its own copies go; a key's envelopes still queued stay (other messages may need them); refused
  // ones are replaced at once on their own (N1)
  for (const x of outboxItems().filter((q) => q.dm === rid)) {
    if (x.kind === ENC_KEY && x.status !== 'failed') continue
    await dropOutbox(x.localId)
    if (x.kind === ENC_KEY && x.signed) await repairEnvelopes(x.signed.id)
  }
  dropEncOut(rid)
  const { left: _left, ...h } = o
  hold(h)
  void sendHeld(true)
  return true
}

/** Notes to myself (receipts.md §3, MSG-106): my other devices learn what this one received and showed.
 *  The same 8576, its one p tag me, format 3 only (a format-1 seal names no device); never off. */
async function sendNotesReceipt(values: { delivered: number; read: number | 'off' }): Promise<boolean> {
  if (isLocalOnly() || !!guestInfo() || isGuest(me()) || !encDevice()) return false
  const rumor = rumorOf(PRIV_RECEIPT_KIND, privReceiptTags([['p', me()]], values), '')
  let wraps: NostrEvent[]
  try {
    if (!isEncConv([me()])) { await formatReady(); if ((await freshFormat()) !== 3) return false }
    const r = await encryptFor(rumor as unknown as Rumor, [me()], { receipt: true })
    if (!r) return false
    wraps = r.events
  } catch { return false } // held (my list unknown), no key: none now
  try { for (const w of wraps) await enqueueSigned('main', w, undefined, 'rcpt:' + me()) } catch { return false }
  return true
}

/** A private receipt (kind 8576, receipts.md §3) in the people conversation CONV, with VALUES (the
 *  delivered and read values): the same way a message there would go (format 3, version-1 sealed, NIP-17;
 *  a guest: the old way), each copy tagged silent + receipt, a copy to myself. Never held, never a
 *  row: false when it can't go now (a held conversation, the format or the way undecided, no key). */
export async function sendReceipt(conv: Conv, values: { delivered: number; read: number | 'off' }): Promise<boolean> {
  await load()
  if (isNotes(conv)) return sendNotesReceipt(values)
  if (!conv.startsWith('n:')) return false
  const to = peers(conv).filter((p) => p !== me())
  if (!to.length) return false
  if ([...held.values()].some((h) => h.conv === conv)) return false // a held conversation sends no receipt
  const rumor = rumorOf(PRIV_RECEIPT_KIND, privReceiptTags(to.map((p) => ['p', p]), values), '')
  const q = 'rcpt:' + [...new Set([...to, me()])].sort().join(',')
  const nip17 = async () => Promise.all([...new Set([...to, me()])].map((p) => giftWrap(rumor, p, true)))
  let wraps: NostrEvent[]
  try {
    const guestSession = !!guestInfo() || isGuest(me())
    let f: 1 | 3 | undefined = 1
    // as deliver: an unknown format is awaited, never a plain receipt on a format-3 belfry before belfry.json
    if (!guestSession && !isLocalOnly() && (encryptedFormat() !== 1 || encSeen())) { await formatReady(); f = await freshFormat() }
    const encConv = !guestSession && isEncConv([...to, me()])
    if (guestSession) wraps = await nip17()
    else if (f === undefined && !encConv) return false
    else if (f === 3 || encConv) {
      const r = await encryptFor(rumor as unknown as Rumor, [...to, me()], { receipt: true })
      wraps = r ? r.events : await nip17()
    } else {
      const mode = await sendMode(conv)
      if (mode === 'undecided') return false
      wraps = mode === 'sealed' ? sealWraps(rumor as unknown as Rumor, to, true) : await nip17()
    }
  } catch { return false } // held (a list unknown, a device waiting), no key, the signer away: none now
  if (isLocalOnly()) addEvents(wraps.filter((w) => w.tags.some((t) => t[0] === 'p' && t[1] === me())))
  try { for (const w of wraps) await enqueueSigned('main', w, undefined, q) } catch { return false }
  return true
}

/** a message being signed and wrapped, before its wraps are in the outbox */
const dmStep = new Map<string, string>()

function sealedWrapsOf(r: Rumor, to: string[], self: boolean, conv: Conv): NostrEvent[] {
  const wraps = isMail(conv) ? [sealMailOut(r, to[0]), ...(self ? sealWraps(r, []) : [])] : sealWraps(r, to)
  const it = items.get(r.id); if (it) it.sealed = true
  keepOut(r)
  return wraps
}

// held: decided neither sealed nor old yet (§6), one kv entry each (this account's own database,
// like the messages), sent at the first complete answer
interface Held { rumor: Rumor; to: string[]; self: boolean; conv: Conv; failed?: string; /** format 3: why it couldn't be encrypted yet (tried again; state-held) */ enc?: string; /** whose new device isn't ready (a locked conversation with nobody to lock it to) */ who?: string; /** a file's ciphertext, uploaded once it goes */ upload?: Blob }
const KV_HELD = 'dm-held:', KV_OUT = 'dm-out:'
const held = new Map<string, Held>()
/** Held on this device until it can be decided (shown as waiting). */
export const isHeld = (rid: string) => held.has(rid)
function hold(h: Held) {
  held.set(h.rumor.id, h)
  // kept across a reload: written once more if the first write failed (the review's P3)
  void kvSet(KV_HELD + h.rumor.id, h).catch(() => setTimeout(() => void kvSet(KV_HELD + h.rumor.id, h).catch(() => {}), 1000))
  const it = items.get(h.rumor.id); if (it) it.pending = true
  save()
}
let sending = false, sendAgain = false
/** REFRESH: ask the relay first (the periodic try); after a complete answer it is known already. */
async function sendHeld(refresh = false) {
  if (sending) { sendAgain = true; return }
  sending = true
  try {
    let fresh = refresh
    do {
      sendAgain = false
      for (const h of [...held.values()]) {
        if (h.failed) continue // failed for good: stays held (Cancel gives the text back)
        if (h.enc || ((writesFormat3() || (!isLocalOnly() && encryptedFormat() !== 1)) && (h.conv.startsWith('n:') || viaBelfry(h.conv))) || (h.conv.startsWith('n:') && isEncConv([...h.to, me()]))) { await sendHeldEnc(h); continue } // never the version-1 way (P1.2)
        if ((await sendMode(h.conv, fresh)) === 'undecided') continue
        await withHeldLock(async () => {
          // another tab of this device may have sent or cancelled it meanwhile
          if (!(await kvGet<Held>(KV_HELD + h.rumor.id).catch(() => undefined))) { held.delete(h.rumor.id); return }
          const mode = await sendMode(h.conv, false) // decided again inside the lock
          if (mode === 'undecided') return
          let wraps: NostrEvent[]
          try {
            wraps = mode === 'sealed' ? sealedWrapsOf(h.rumor, h.to, h.self, h.conv)
              : await Promise.all([...new Set([...h.to, ...(h.self ? [me()] : [])])].map((p) => giftWrap(h.rumor as unknown as NostrEvent, p)))
          } catch (e) {
            if (e instanceof NoHead) { if (h.who !== (e.message || undefined)) { h.who = e.message || undefined; await kvSet(KV_HELD + h.rumor.id, h).catch(() => {}) } return }
            if (!(e instanceof Error) || e.message !== TOO_LONG) return // a passing failure (the signer away): tried again later
            h.failed = TOO_LONG // can never go: stays held, said why (never a technical reason), Cancel still there
            await kvSet(KV_HELD + h.rumor.id, h).catch(() => {})
            return
          }
          await enqueueWraps(wraps, h.rumor.id, h.to, h.upload) // queued first …
          held.delete(h.rumor.id); await kvDel(KV_HELD + h.rumor.id).catch(() => {}) // … then no longer held
          const r = dmReacts.get(h.rumor.id); if (r) r.pending = false
        })
        save()
      }
      fresh = false
    } while (sendAgain)
  } finally { sending = false }
  void flush()
}
/** format 3: a held message encrypted again (lists refreshed); still not possible: its reason updated. */
async function sendHeldEnc(h: Held) {
  const f = isLocalOnly() || !!guestInfo() || isGuest(me()) || (encryptedFormat() !== 3 && !encSeen()) ? 1 : await freshFormat() // (a guest: the old way, §25)
  const encConv = h.conv.startsWith('n:') && isEncConv([...h.to, me()])
  if (viaBelfry(h.conv) && f === 3) { // format 3 e-mail out (§10), and outside answers: to {me, the belfry}
    await withHeldLock(async () => {
      if (!(await kvGet<Held>(KV_HELD + h.rumor.id).catch(() => undefined))) { held.delete(h.rumor.id); return }
      const pk = await mailBelfry()
      if (!pk) return
      const r = mailRumor3(h.rumor, pk)
      try {
        await sendEnc(r, [pk], h.self, h.conv, h.upload)
        held.delete(h.rumor.id); await kvDel(KV_HELD + h.rumor.id).catch(() => {})
      } catch (e) {
        const why = e instanceof EncHeld ? heldText(e, displayName) : e instanceof Error && /too long/.test(e.message) ? undefined : null
        if (why === null) return // a passing failure: again later
        if (r.id !== h.rumor.id) { held.delete(h.rumor.id); await kvDel(KV_HELD + h.rumor.id).catch(() => {}) }
        const n: Held = { ...h, rumor: r, to: [pk], ...(why === undefined ? { failed: 'This message is too long to encrypt.' } : { enc: why }) }
        held.set(r.id, n); await kvSet(KV_HELD + r.id, n).catch(() => {})
      }
    })
    save()
    return
  }
  if (f === undefined && !encConv) return // the format unknown (or a stale 1): waits for a fresh read
  if (f === 1 && !encConv && h.enc) { // held only for the format, and it is 1: the version-1 way, as any message there
    held.delete(h.rumor.id); await kvDel(KV_HELD + h.rumor.id).catch(() => {})
    await deliver(h.rumor as unknown as NostrEvent, h.to, h.self, h.conv, h.upload)
    return
  }
  await withHeldLock(async () => {
    if (!(await kvGet<Held>(KV_HELD + h.rumor.id).catch(() => undefined))) { held.delete(h.rumor.id); return }
    try {
      await sendEnc(h.rumor, h.to, h.self, h.conv, h.upload)
      held.delete(h.rumor.id); await kvDel(KV_HELD + h.rumor.id).catch(() => {})
    } catch (e) {
      if (e instanceof EncHeld) { const why = heldText(e, displayName); if (why !== h.enc) { h.enc = why; await kvSet(KV_HELD + h.rumor.id, h).catch(() => {}) } return }
      // P2.2: what can never go stays held with why (Cancel gives the text back); a passing failure: again later
      if (e instanceof Error && /too long/.test(e.message)) { h.failed = 'This message is too long to encrypt.'; await kvSet(KV_HELD + h.rumor.id, h).catch(() => {}) }
    }
  })
  save()
}
const withHeldLock = <T,>(f: () => Promise<T>): Promise<T> =>
  (navigator.locks?.request ? navigator.locks.request('belfry-held-' + me(), f) as Promise<T> : f())

/** A held message's Cancel: it goes, and its text comes back (the composer takes it). */
export async function cancelHeld(rid: string): Promise<string | null> {
  // under the same lock as sending: either it is cancelled (text back) or it went already (null)
  return withHeldLock(async () => {
    const h = held.get(rid)
    if (!h || !(await kvGet<Held>(KV_HELD + rid).catch(() => undefined))) { held.delete(rid); save(); return null }
    held.delete(rid); await kvDel(KV_HELD + rid).catch(() => {})
    const it = items.get(rid)
    items.delete(rid); save()
    return it?.text ?? h.rumor.content
  })
}
/** Why a held message failed for good (it stays held until Cancel), or undefined. */
export const heldFailure = (rid: string) => held.get(rid)?.failed
/** Whose new device a held message waits for, if that is why (v98). */
export const heldFor = (rid: string) => held.get(rid)?.who
/** format 3: why a held message isn't encrypted yet (state-held: "Not sent: … · Try again · Delete"). */
export const heldWhy = (rid: string) => held.get(rid)?.enc
/** state-held's Try again: the held messages tried now, the lists read again. */
export const retryHeldNow = () => sendHeld(true)
/** When it was held (ms; for "why" after a minute). */
export const heldSince = (rid: string) => (held.has(rid) ? held.get(rid)!.rumor.created_at * 1000 : 0)

// §9: the rumor of a sealed message, kept here (one kv entry each, this account's own database)
// until all of its wraps are out, so a queued wrap can be sealed again to a new head; never in the outbox
const outRumors = new Map<string, Rumor>()
function keepOut(r: Rumor) {
  outRumors.set(r.id, { id: r.id, pubkey: r.pubkey, created_at: r.created_at, kind: r.kind, tags: r.tags, content: r.content })
  void kvSet(KV_OUT + r.id, outRumors.get(r.id)).catch(() => {})
}
function outSent(rid: string) {
  if (!outRumors.has(rid) || outboxItems().some((o) => o.dm === rid)) return
  outRumors.delete(rid); void kvDel(KV_OUT + rid).catch(() => {})
}

/** Where a message stands in the outbox: waiting (and why, after a failed try); since when (ms)
 *  and the step it is at (the UI's "Still sending… · <step>"). */
export function queueState(d: Dm): { waiting: boolean; error?: string; since: number; step?: string } {
  const mine = outboxItems().filter((o) => o.dm === d.rid)
  const err = mine.find((o) => o.error)?.error
  const since = Math.min(d.at * 1000, ...mine.map((o) => o.queuedAt ?? o.created_at * 1000))
  const step = dmStep.get(d.rid) ?? mine.map((o) => sendStep(o.localId)).find(Boolean) ?? (err ? 'waiting to try again' : undefined)
  return { waiting: mine.length > 0, error: err, since, step }
}

/** Put a refused message back in the outbox. */
export async function retryDm(d: Dm) {
  countManualTry(d.rid)
  remakes.delete(d.rid) // Try again: a new chance to re-make it with a fresh date
  // format 3: never the stale events again: rebuilt with fresh dates (P2-4)
  // (only when one of its items was refused: while they are merely queued, Retry pushes them as before)
  if (outboxItems().some((x) => x.dm === d.rid && x.status === 'failed') && await rebuildEnc(d.rid)) { const it = items.get(d.rid); if (it) { it.failed = undefined; it.pending = true }; save(); return }
  const queued = outboxItems().filter((x) => x.dm === d.rid)
  if (!queued.length) return
  for (const o of queued) await putOutbox({ ...o, status: 'queued', error: undefined, triedAt: Date.now() }) // UI-66: a new try window
  const it = items.get(d.rid)
  if (it) { it.failed = undefined; it.pending = true }
  if (d.emailId) reports.set(d.emailId, { status: 'queued', details: 'Waiting for the connection…' })
  save()
  retryNow()
}

// ---- UI-66 / UI-69: Why?, Discard, and an e-mail the belfry did not confirm ----
/** UI-66 (the lead: iOS's number): an e-mail the belfry hasn't confirmed within 2 minutes reads "The belfry did not confirm". */
export const MAIL_CONFIRM_MS = 2 * 60_000
const KV_MAILEV = 'dm-mailev:'
const mailEvents = new Map<string, NostrEvent[]>()
function keepMailEvent(rid: string, ev: NostrEvent) {
  const l = mailEvents.get(rid) ?? []
  if (l.some((x) => x.id === ev.id)) return
  mailEvents.set(rid, [...l, ev]); void kvSet(KV_MAILEV + rid, mailEvents.get(rid)).catch(() => {})
}
/** The facts of my message D's send (its outbox items together), for SendState / Why?. */
export function dmSendFacts(d: Dm, offline: boolean): SendFacts {
  const mine = outboxItems().filter((o) => o.dm === d.rid)
  const what = d.kind === 1301 ? 'an e-mail' : d.kind === 15 ? 'a file in a direct message' : 'a direct message'
  if (!mine.length) return { since: d.at * 1000, retried: false, tries: 1, error: d.failed, final: !!d.failed, offline: false, log: [], what }
  const f = factsOf(mine, what, queueState(d).step, offline, d.at * 1000)
  const c = carried.get(d.rid)
  return c ? { ...f, tries: f.tries + c.tries, log: [...c.log, ...f.log].slice(-6), error: f.error ?? c.log.at(-1)?.result } : f
}
/** Discard (UI-66): my message D goes from here: its queued copies, its record, its row. A key's
 *  envelopes still queued stay (other messages may need them). Nothing is unsent from the relay. */
export async function discardDm(rid: string) {
  for (const x of outboxItems().filter((q) => q.dm === rid)) { if (x.kind === ENC_KEY && x.status !== 'failed') continue; await dropOutbox(x.localId) }
  dropEncOut(rid)
  if (held.has(rid)) { held.delete(rid); await kvDel(KV_HELD + rid).catch(() => {}) }
  const it = items.get(rid)
  if (it?.emailId) { reports.delete(it.emailId); channelSends.delete(it.emailId) }
  mailEvents.delete(rid); void kvDel(KV_MAILEV + rid).catch(() => {})
  items.delete(rid)
  save()
}
/** UI-69: Try again on an e-mail the belfry did not confirm: the SAME events again (it can never go out twice). */
export async function retryMail(d: Dm) {
  countManualTry(d.rid)
  const evs = mailEvents.get(d.rid) ?? (await kvGet<NostrEvent[]>(KV_MAILEV + d.rid).catch(() => undefined)) ?? []
  if (!d.emailId) return
  const was = reports.get(d.emailId)
  reports.set(d.emailId, { ...(was ?? { status: 'queued', details: '' }), status: 'queued', details: 'Sent to the belfry, waiting for its answer', sentAt: Date.now(), sends: (was?.sends ?? 1) + 1 })
  const q = [...new Set([...peers(d.conv), me()])].sort().join(',')
  for (const ev of evs) await enqueueSigned('main', ev, d.rid, q)
  void checkReports()
  save()
  void flush()
}

/** The relay refused an 8571–8573 for its date (rnostr private_kinds: "invalid: created_at must be within
 *  300 seconds of the relay's clock"), not as a duplicate or for anything else. */
export const dateRefused = (msg?: string) => !!msg && /^invalid:.*created_at/i.test(msg)
/** The tries of a message before it was re-made with a fresh date: Why? still shows the relay's words. */
const carried = new Map<string, { tries: number; log: TryLog[] }>()
const carriedRounds = new Set<string>()
const envRepaired = new Set<string>() // N1: envelopes rebuilt once after a non-date refusal
/** re-made for a date refusal since the last Try again (a wrong clock: three, then Not sent) */
const remakes = new Map<string, number>()
function carry(item: OutboxItem): boolean {
  // one round = the events made together (one date): counted once, whichever of them failed first
  const round = `${item.dm}:${item.signed?.created_at ?? item.created_at}`
  if (carriedRounds.has(round)) return false
  carriedRounds.add(round)
  const was = carried.get(item.dm!) ?? { tries: 0, log: [] }
  carried.set(item.dm!, { tries: was.tries + 1, log: [...was.log, ...(item.log ?? [])].slice(-6) })
  return true
}
/** An e-mail whose events (Try again: the same ones) the relay refused for their date: its rumor (the same
 *  id: the belfry knows it by its email-id) encrypted again with fresh dates and sent. */
async function remakeMail(rid: string) {
  const d = items.get(rid)
  if (!d || d.kind !== 1301 || !d.mine) return
  const pk = await mailBelfry()
  if (!pk) return
  for (const x of outboxItems().filter((q) => q.dm === rid)) { if (x.kind === ENC_KEY && x.status !== 'failed') continue; await dropOutbox(x.localId) }
  mailEvents.delete(rid); void kvDel(KV_MAILEV + rid).catch(() => {})
  const r = mailRumor3(rumorOf(1301, d.mailTags ?? [], d.raw ?? '', d.at) as unknown as Rumor, pk)
  d.failed = undefined; d.pending = true; save()
  try { await sendEnc(r, [pk], true, d.conv) }
  catch (e) { if (e instanceof EncHeld) hold({ rumor: r, to: [pk], self: true, conv: d.conv, enc: heldText(e, displayName) }); else { const it = items.get(r.id); if (it) { it.failed = e instanceof Error ? e.message : String(e); it.pending = false }; save() } }
  void flush()
}

let watching = false
function watchOutbox() {
  if (watching) return
  watching = true
  onOutbox(
    (item) => {
      if (!item.dm) return
      const d = items.get(item.dm)
      if (!d) return
      if (d.kind === 1301 && item.signed && item.tags.some((t) => t[0] === 'p' && t[1] !== me())) keepMailEvent(d.rid, item.signed)
      // out once no wrap for someone else waits any more (for Notes, wait for all items including 8571 + 8572)
      const note = isNotes(d.conv)
      const left = outboxItems().filter((o) => o.dm === item.dm && (note || o.tags.some((t) => t[0] === 'p' && t[1] !== me())))
      if (left.length) return
      d.pending = false
      d.failed = undefined
      carried.delete(d.rid); remakes.delete(d.rid)
      if (d.emailId && d.kind === 1301) {
        const was = reports.get(d.emailId)
        // (told once per copy: the first time sets sentAt; Try again sets it anew, retryMail)
        const waiting = was?.status === 'queued' && !!was.sentAt
        reports.set(d.emailId, { status: 'queued', details: 'Sent to the belfry, waiting for its answer', sentAt: waiting ? was!.sentAt : Date.now(), sends: was?.sends ?? 1 })
        if (!isLocalOnly()) for (const wait of [3000, 10000, 30000, 90000]) setTimeout(() => void checkReports(), wait)
        else reports.set(d.emailId, { status: 'failed', details: 'Demo mode sends no e-mail.' })
      }
      save()
    },
    (item) => {
      if (!item.dm) return
      const d = items.get(item.dm)
      if (!d || (!isNotes(d.conv) && !item.tags.some((t) => t[0] === 'p' && t[1] !== me()))) return
      d.failed = item.error || 'The relay refused it.'
      if (d.emailId) reports.set(d.emailId, { status: 'failed', details: d.failed })
      save()
    },
  )
}

function reactionRumor(r: NostrEvent, clear = false) {
  const id = r.id || getEventHash(r)
  if (r.kind === 7) {
    const g = dmReactsGone.get(id)
    if (g === r.pubkey || (clear && g === 'p:' + r.pubkey)) return
    const target = r.tags.filter((t) => t[0] === 'e').at(-1)?.[1]
    const emoji = (r.content || '+').trim() === '+' ? '👍' : r.content.trim()
    if (target && emoji && emoji.length <= 16) dmReacts.set(id, { rid: id, target, from: r.pubkey, emoji, at: r.created_at, ...(clear ? { clear: true } : {}) })
  } else {
    // kind 5: only its author takes a reaction back; one that came the old way only an old-way reaction
    for (const t of r.tags) {
      if (t[0] !== 'e' || !t[1]) continue
      const had = dmReacts.get(t[1])
      const mark = clear ? 'p:' + r.pubkey : r.pubkey
      if (!had) {
        if (dmReactsGone.get(t[1]) !== r.pubkey) dmReactsGone.set(t[1], mark)
      } else if (had.from === r.pubkey && (!clear || had.clear)) {
        dmReacts.delete(t[1])
        dmReactsGone.set(t[1], mark)
      }
    }
  }
}

/** The reactions to direct message RID, most given first (who → when). */
export function dmReactions(rid: string): { emoji: string; who: Map<string, number>; mine?: DmReaction }[] {
  const list = dmIndex().reactsByTarget.get(rid)
  if (!list?.length) return []
  const by = new Map<string, { emoji: string; who: Map<string, number>; mine?: DmReaction }>()
  const self = me()
  for (const r of list) {
    const c = by.get(r.emoji) ?? { emoji: r.emoji, who: new Map<string, number>() }
    c.who.set(r.from, r.at)
    if (r.from === self) c.mine = r
    by.set(r.emoji, c)
  }
  return [...by.values()].sort((a, b) => b.who.size - a.who.size)
}

/** React to D with EMOJI, or take my reaction back (MINE): sealed to the same people. */
export async function reactDm(d: Dm, emoji: string, mine?: DmReaction) {
  if (isOutside(d.conv)) return
  await load()
  const to = peers(d.conv)
  if (mine) {
    const tagged = isNotes(d.conv) ? [me()] : to.filter((p) => p !== me())
    const rumor = rumorOf(5, [['e', mine.rid], ['k', '7'], ...tagged.map((p) => ['p', p])], '')
    dmReacts.delete(mine.rid); dmReactsGone.set(mine.rid, me()); save()
    try { await deliver(rumor, to, true, d.conv) } catch (e) { dmReacts.set(mine.rid, mine); dmReactsGone.delete(mine.rid); save(); throw e }
    return
  }
  const rumor = rumorOf(7, [['e', d.rid, '', d.from], ['p', d.from], ['k', String(d.kind)], ...to.filter((p) => p !== me() && p !== d.from).map((p) => ['p', p])], emoji)
  dmReacts.set(rumor.id, { rid: rumor.id, target: d.rid, from: me(), emoji, at: rumor.created_at, pending: !isLocalOnly() })
  save()
  try { await deliver(rumor, to, true, d.conv) } catch (e) { dmReacts.delete(rumor.id); save(); throw e }
  const r = dmReacts.get(rumor.id); if (r && !held.has(rumor.id)) r.pending = false
  save()
}

/** A people conversation's to-dos (§30b): its kept rumors read by convtodos.ts, the conversation's
 *  people being me and its peers. */
export function dmTodos(conv: Conv): ConvTodo[] {
  if (!conv.startsWith('n:') || isNotes(conv)) return []
  const rs = [...convTodoRumors.values()].filter((r) => r.conv === conv)
  return rs.length ? convTodos(rs, [me(), ...peers(conv)]) : []
}
/** a conversation's to-do rumors themselves (the feed's activity lines) */
export const dmTodoRumors = (conv: Conv): TodoRumor[] => [...convTodoRumors.values()].filter((r) => r.conv === conv && dropWhy(r, [me(), ...peers(conv)]) === null)
/** Send a to-do rumor in CONV (§30b): p = every participant, no h; like a message of it (saved, the
 *  outbox sends it), every copy silent but an assignment's to someone else. */
export async function sendConvTodo(conv: Conv, kind: 2100 | 2101 | 2103 | 1010, tags: string[][], content = ''): Promise<string> {
  await load()
  const others = peers(conv)
  if (!conv.startsWith('n:') || !others.length || isNotes(conv)) throw new Error('not a people conversation')
  // nextAt: one of this device's rumors per second, in order (a claim or assign right after its 2100 never
  // sorts before it: the same second goes by id, convtodos.ts)
  // an edit is built from the latest version: date it after that version (latest wins by date), so a
  // clock a little ahead on the device that wrote it doesn't make this one lose; at most ten minutes ahead
  if (kind === 1010) {
    const e = tags.find((t) => t[0] === 'e')?.[1], now = Math.floor(Date.now() / 1000)
    let last = 0
    for (const r of convTodoRumors.values()) if (r.id === e || (r.kind === 1010 && r.tags.some((t) => t[0] === 'e' && t[1] === e))) last = Math.max(last, r.created_at)
    if (last >= now && last < now + 600) lastAt = Math.max(lastAt, last)
  }
  const rumor = rumorOf(kind, convTags([me(), ...others], tags), content, nextAt())
  convTodoRumors.set(rumor.id, { ...rumor, conv, pending: !isLocalOnly() })
  save(); touch()
  try { await deliver(rumor, others, true, conv) } catch (e) { convTodoRumors.delete(rumor.id); save(); touch(); throw e }
  const r = convTodoRumors.get(rumor.id)
  if (r) r.pending = false
  save()
  return rumor.id
}

/** CH-101: a new to-do in CONV with pictures and files: each file encrypted (AES-GCM) and uploaded
 *  first, then the 2100 carries its imeta (encrypted.md §23: ox, encryption-algorithm, decryption-key,
 *  decryption-nonce); then who is on it (me: claim; someone: assign). STEP says how far it is. */
export async function sendConvTodoWithFiles(conv: Conv, title: string, files: File[], who = '', step?: (s: string) => void): Promise<string> {
  const imetas = await sealTodoFiles(files, step)
  step?.('Sending…')
  const id = await sendConvTodo(conv, 2100, imetas, title.trim().slice(0, 300))
  if (who === me()) await sendConvTodo(conv, 2101, [['e', id], ['action', 'claim']])
  else if (who) await sendConvTodo(conv, 2101, [['e', id], ['action', 'assign'], ['to', who]])
  return id
}
/** CH-101: FILES encrypted (AES-GCM) and uploaded, as imeta tags for a to-do (encrypted.md §23). */
export async function sealTodoFiles(files: File[], step?: (s: string) => void): Promise<string[][]> {
  const max = isGuest(me()) ? MAX_FILE_GUEST : MAX_FILE
  if (files.some((f) => f.size > max)) throw new Error(tooLarge(max))
  const imetas: string[][] = []
  for (const [i, file] of files.entries()) {
    const n = files.length > 1 ? ` ${i + 1} of ${files.length}` : ''
    step?.(`Encrypting${n}…`)
    const plain = new Uint8Array(await file.arrayBuffer())
    const sealed = await encryptFile(plain)
    const mime = file.type || 'application/octet-stream'
    const dim = mime.startsWith('image/') ? await dimsOf(file) : undefined
    step?.(`Uploading${n}…`)
    let url: string
    if (isLocalOnly()) { await kvSet('dmfile:' + sealed.x, bytesToHex(sealed.cipher)); url = `${BELFRY.blossom.replace(/\/+$/, '')}/${sealed.x}` }
    else url = await uploadCipher(new Blob([sealed.cipher as BlobPart], { type: 'application/octet-stream' }))
    if (!/^https:\/\//.test(url)) url = `https://${PRIMARY}/blossom/${sealed.x}` // (demo/local Blossom: an https url as the rule wants)
    localPlainByX.set(sealed.x, URL.createObjectURL(file))
    imetas.push(['imeta', `url ${url}`, `m ${mime}`, `size ${plain.length}`, `x ${sealed.x}`, `ox ${sealed.ox}`, 'encryption-algorithm aes-gcm', `decryption-key ${sealed.key}`, `decryption-nonce ${sealed.nonce}`,
      ...(dim ? [`dim ${dim}`] : []), ...(!mime.startsWith('image/') && !mime.startsWith('audio/') && file.name ? [`alt ${file.name.slice(0, 120)}`] : [])])
  }
  return imetas
}
/** The fields of one imeta tag ("url …", "m …") as a map. */
export function imetaFields(t: string[]): Record<string, string> {
  const f: Record<string, string> = {}
  for (const x of t.slice(1)) { const i = x.indexOf(' '); if (i > 0 && !(x.slice(0, i) in f)) f[x.slice(0, i)] = x.slice(i + 1) }
  return f
}
const localPlainByX = new Map<string, string>()
const openedByX = new Map<string, Promise<string>>()
/** A to-do's picture or file (one imeta tag) as a blob: URL to show: an encrypted one downloaded,
 *  x checked, decrypted, ox checked (dmfiles.openFile); a plain one by its https url. */
export function todoFileUrl(t: string[]): Promise<string> {
  const f = imetaFields(t)
  if (!f['decryption-key']) return /^https:\/\//.test(f.url ?? '') ? Promise.resolve(f.url) : Promise.reject(new Error(UNREADABLE))
  const x = f.x ?? ''
  const mine = localPlainByX.get(x)
  if (mine) return Promise.resolve(mine)
  let p = openedByX.get(x)
  if (!p) {
    p = (async () => {
      let bytes: Uint8Array | undefined
      if (isLocalOnly()) { const h = await kvGet<string>('dmfile:' + x); bytes = h ? hexToBytes(h) : undefined }
      else for (const u of [f.url, `${BELFRY.blossom.replace(/\/+$/, '')}/${x}`]) {
        try { const r = await fetch(u); if (r.ok) { bytes = new Uint8Array(await r.arrayBuffer()); break } } catch { /* the next */ }
      }
      if (!bytes) throw new Error(UNREADABLE)
      const o = await openFile([['encryption-algorithm', f['encryption-algorithm'] ?? ''], ['decryption-key', f['decryption-key']], ['decryption-nonce', f['decryption-nonce'] ?? ''], ['x', x], ['ox', f.ox ?? ''], ['file-type', f.m ?? '']], bytes)
      if (!o.ok) throw new Error(UNREADABLE)
      return URL.createObjectURL(new Blob([o.plain as BlobPart], { type: o.mime }))
    })()
    p.catch(() => openedByX.delete(x))
    openedByX.set(x, p)
  }
  return p
}
/** The people conversations that have to-dos here (CH-103), for a person's To-dos column. */
export function todoConvs(): Conv[] {
  return [...new Set([...convTodoRumors.values()].map((r) => r.conv))].filter((c) => dmTodos(c).length > 0)
}

/** My personal to-dos' rumors (§30), for model.personalTasks(). */
export function personalTodoRumors(): (NostrEvent & { pending?: boolean })[] {
  if (!loadDone) void load().then(() => touch()) // Today may ask before this has loaded (or while it loads)
  return [...myTodos.values()]
}
/** A personal to-do (§30): 2100 (content = the title), 2101 (e + action), 2103 (e + text), each a rumor in
 *  Notes to myself (format 3 where it can, as any message there). Never anyone else's: the only p is mine. */
export async function sendPersonalTodo(kind: 2100 | 2101 | 2103, tags: string[][], content = ''): Promise<string> {
  await load()
  const rumor = rumorOf(kind, [['p', me()], ...tags], content)
  myTodos.set(rumor.id, { ...rumor, pending: true })
  save()
  try {
    await deliver(rumor, [me()], true, notesConv()) // saved; the outbox sends it when it can
  } catch (e) {
    myTodos.delete(rumor.id)
    save()
    throw e
  }
  const r = myTodos.get(rumor.id)
  if (r && isLocalOnly()) r.pending = false
  save()
  return rumor.id
}

function rumorOf(kind: number, tags: string[][], content: string, at = Math.floor(Date.now() / 1000)): NostrEvent {
  const r = { kind, pubkey: me(), created_at: at, tags, content } as NostrEvent
  r.id = getEventHash(r)
  return r
}

const groupOf = (r: NostrEvent) => { const g = tag(r, 'group'); return g && /^[0-9a-f]{16}$/.test(g) ? g : undefined }

// ---- files, pictures and recordings (kind 15, dmfiles.ts) ----------------------------------

let lastAt = 0 // several files sent together: created_at strictly increasing (the outbox rule)
const nextAt = () => (lastAt = Math.max(lastAt + 1, Math.floor(Date.now() / 1000)))
/** what this device sent, shown from the file itself while it goes (and until a reload) */
const localPlain = new Map<string, string>()
/** files opened on this device: rid → blob: URL of the decrypted file (memory only) */
const opened = new Map<string, Promise<string>>()

/** Send FILES in CONV, each its own kind 15 (encrypted here, the ciphertext uploaded as a step of
 *  the outbox item); CAPTION, when there is one, a kind 14 right after with the same group. */
export async function sendDmFiles(conv: Conv, files: { file: File; duration?: number }[], caption = '') {
  await load()
  if (isMail(conv)) throw new Error('Files can’t be sent in an e-mail thread yet.')
  if (isOutside(conv)) throw new Error('Files can’t be sent outside yet.')
  const max = isGuest(me()) ? MAX_FILE_GUEST : MAX_FILE
  if (files.some((f) => f.file.size > max)) throw new Error(tooLarge(max))
  const to = peers(conv)
  const others = isNotes(conv) ? [me()] : to.filter((p) => p !== me())
  const group = files.length > 1 || caption.trim() ? bytesToHex(crypto.getRandomValues(new Uint8Array(8))) : undefined
  for (const { file, duration } of files) {
    const plain = new Uint8Array(await file.arrayBuffer())
    const sealed = await encryptFile(plain)
    const mime = file.type || 'application/octet-stream'
    const dim = mime.startsWith('image/') ? await dimsOf(file) : undefined
    // a file's name goes with it (inside the sealed rumor); pictures and recordings have none
    const name = mime.startsWith('image/') || mime.startsWith('audio/') ? undefined : file.name || undefined
    const tags = fileTags(others, sealed, { mime, size: plain.length, name, dim, duration, group })
    const rumor = rumorOf(FILE_KIND, tags, `${BELFRY.blossom.replace(/\/+$/, '')}/${sealed.x}`, nextAt())
    localPlain.set(rumor.id, URL.createObjectURL(file))
    items.set(rumor.id, { rid: rumor.id, conv, from: me(), mine: true, at: rumor.created_at, kind: 15, text: '', ...(isNotes(conv) && encDevice() ? { dev: encDevice() } : {}), fileTags: tags, file: fileRefOf(rumor) ?? undefined, ...(group ? { group } : {}), pending: true })
    save()
    if (isLocalOnly()) await kvSet('dmfile:' + sealed.x, bytesToHex(sealed.cipher)) // demo: the "storage"
    try {
      await deliver(rumor, to, true, conv, new Blob([sealed.cipher as BlobPart], { type: 'application/octet-stream' }))
    } catch (e) {
      items.delete(rumor.id)
      save()
      throw e
    }
    if (isLocalOnly()) { const d = items.get(rumor.id); if (d) d.pending = false }
  }
  if (caption.trim()) {
    const rumor = rumorOf(14, [...others.map((p) => ['p', p]), ['group', group!]], caption.trim(), nextAt())
    items.set(rumor.id, { rid: rumor.id, conv, from: me(), mine: true, at: rumor.created_at, kind: 14, ...(isNotes(conv) && encDevice() ? { dev: encDevice() } : {}), text: caption.trim(), tags: rumor.tags, group, pending: true })
    save()
    await deliver(rumor, to, true, conv)
    if (isLocalOnly()) { const d = items.get(rumor.id); if (d) d.pending = false }
  }
  save()
}

async function dimsOf(f: File): Promise<string | undefined> {
  try { const b = await createImageBitmap(f); const d = `${b.width}x${b.height}`; b.close(); return d } catch { return undefined }
}

/** A kind 15's file as a blob: URL of its decrypted bytes (never a link to the ciphertext):
 *  downloaded, x checked, decrypted, ox checked. Throws UNREADABLE when anything is wrong. */
export function fileUrl(d: Dm): Promise<string> {
  const mine = localPlain.get(d.rid)
  if (mine) return Promise.resolve(mine)
  let p = opened.get(d.rid)
  if (!p) {
    p = (async () => {
      if (!d.file || !d.fileTags) throw new Error(UNREADABLE)
      let bytes: Uint8Array | undefined
      if (isLocalOnly()) { const h = await kvGet<string>('dmfile:' + d.file.x); bytes = h ? hexToBytes(h) : undefined }
      else {
        for (const u of [d.file.url, `${BELFRY.blossom.replace(/\/+$/, '')}/${d.file.x}`]) {
          try { const r = await fetch(u); if (r.ok) { bytes = new Uint8Array(await r.arrayBuffer()); break } } catch { /* the next */ }
        }
      }
      if (!bytes) throw new Error(UNREADABLE)
      const o = await openFile(d.fileTags, bytes)
      if (!o.ok) throw new Error(UNREADABLE)
      return URL.createObjectURL(new Blob([o.plain as BlobPart], { type: o.mime }))
    })()
    p.catch(() => opened.delete(d.rid)) // a failed download is tried again next time it shows
    opened.set(d.rid, p)
  }
  return p
}

/** One line for the list of conversations. */
export const previewOf = (d: Dm) => (d.kind === 15 ? (d.file ? d.file.name : 'File') : d.kind === 1301 ? d.text : foldHead(d.text)) // (MSG-111: a folded message's line shows what is before its ---)

/** Send TEXT in CONV: a NIP-17 message, or an e-mail through the belfry. */
export async function sendDm(conv: Conv, text: string, subject?: string, extra: string[][] = []) {
  await load()
  if (isOutside(conv)) return void (await sendOutside(conv, text))
  if (!isMail(conv)) {
    const to = peers(conv)
    const tagged = isNotes(conv) ? [me()] : to.filter((p) => p !== me())
    const rumor = rumorOf(14, [...tagged.map((p) => ['p', p]), ...extra], text) // (extra: ["preview","none"])
    items.set(rumor.id, { rid: rumor.id, conv, from: me(), mine: true, at: rumor.created_at, kind: 14, text, tags: rumor.tags, ...(isNotes(conv) && encDevice() ? { dev: encDevice() } : {}), pending: true })
    save()
    try {
      await deliver(rumor, to, true, conv) // saved; the outbox sends it when it can
    } catch (e) {
      items.delete(rumor.id) // the composer gets the text back
      save()
      throw /curve|hex/i.test(String(e)) ? new Error('This is not a valid Nostr key.') : e
    }
    if (isLocalOnly()) { const d = items.get(rumor.id); if (d) d.pending = false }
    save()
    return
  }
  const b = await bridge()
  if (!b) throw new Error('This belfry does not send e-mail yet.')
  const myAddress = address()
  if (!myAddress) throw new Error('You have no address here yet (name@domain).')
  const to = mailAddress(conv)
  const fresh = isNewMail(conv)
  // in a thread: answer its last mail (theirs or mine), Re: its subject; new: a thread of its own
  const before = fresh ? undefined : thread(conv).filter((d) => d.kind === 1301).at(-1)
  const base = fresh ? (subject?.trim() || '(no subject)') : baseSubject(before?.subject) || '(no subject)'
  const subj = fresh || !before ? base : `Re: ${base}`
  const { raw, messageId } = buildMail({
    fromName: realName(me()) || myAddress.split('@')[0], from: myAddress, to, subject: subj, text,
    inReplyTo: before?.messageId, references: before?.references, domain: PRIMARY,
  })
  const target = fresh ? mailThreadOf(to, subj) : conv
  const emailId = crypto.randomUUID()
  const rumor = rumorOf(1301, [['email-id', emailId], ['mail-from', myAddress], ['rcpt-to', to], ['subject', subj], ...(readReceiptsOff() ? [['receipts', 'off']] : []), ...mailP3()], raw)
  items.set(rumor.id, { rid: rumor.id, conv: target, from: me(), mine: true, at: rumor.created_at, kind: 1301, text, subject: subj, emailId, raw, mailTags: rumor.tags, messageId, references: before ? [before.references, before.messageId].filter(Boolean).join(' ') : undefined, pending: true })
  reports.set(emailId, { status: 'queued', details: 'Waiting for the connection…' })
  save()
  try {
    await deliver(rumor, [b], true, target) // saved; the outbox sends it when it can, the report follows
  } catch (e) {
    reports.set(emailId, { status: 'failed', details: e instanceof Error ? e.message : String(e) })
    const d = items.get(rumor.id)
    if (d) { d.pending = false; d.failed = String(e) }
  }
  if (isLocalOnly()) {
    reports.set(emailId, { status: 'failed', details: 'Demo mode sends no e-mail.' })
    const d = items.get(rumor.id)
    if (d) d.pending = false
  }
  save()
  return target
}

/** An answer to someone outside (§4): a kind 14 to the belfry key with outside-to; the belfry sends it
 *  on as NIP-17 (or NIP-04 in a conversation they started that way); its 7679 report gives the ticks. */
async function sendOutside(conv: Conv, text: string) {
  const pk = belfryNostrKey()
  if (!pk) throw new Error('This belfry can’t send outside yet.')
  const theirs = thread(conv).filter((d) => !d.mine && d.outsideId)
  const last = theirs.at(-1)
  const mode = last?.outside === 'nip04' ? 'nip04' : 'nip17'
  const rumor = rumorOf(14, [['p', pk], ['outside-to', outsideKey(conv)], ...(mode === 'nip04' ? [['outside', 'nip04']] : []), ...(last?.outsideId ? [['e', last.outsideId, '', 'reply']] : [])], text)
  items.set(rumor.id, { rid: rumor.id, conv, from: me(), mine: true, at: rumor.created_at, kind: 14, text, tags: rumor.tags, outside: mode, pending: true })
  save()
  try { await deliver(rumor, [pk], true, conv) } catch (e) { items.delete(rumor.id); save(); throw e }
  if (isLocalOnly()) { const d = items.get(rumor.id); if (d) d.pending = false }
  save()
  if (!isLocalOnly()) for (const wait of [5000, 15000, 45000, 120000]) setTimeout(() => void checkReports().then(() => touch()), wait)
}
/** An outside answer's report (§4): delivered (a relay took it) or failed, with its code. */
export const outsideReport = (rid: string) => reports.get(rid)
const OUT_FAILED: Record<string, string> = {
  refused: 'The relays refused it.', timeout: 'No relay could be reached.', no_relays: 'They have no relay to send to.',
  off: 'Messages to people outside are off.', not_member: 'Your account can’t write outside.', inside: 'They are in this belfry: write to them the usual way.',
  rate: 'Too many messages outside this hour.', nip04: 'This conversation can’t use the old format.', too_big: 'This message is too long.', invalid: 'The belfry couldn’t read this message.',
}
/** Fixed words for a failed outside answer's code (never the server's text). */
export const outsideFailWords = (code?: string) => OUT_FAILED[code ?? ''] ?? 'Not sent.'

/** The bridge's delivery reports (kind 7679) for my e-mails that have none yet. */
export async function checkReports() {
  const b = await bridge()
  const s = currentSigner()
  const open = [...[...items.values()].filter((d) => d.mine && d.emailId && ['queued', undefined].includes(reports.get(d.emailId)?.status)).map((d) => d.emailId!), ...channelSends,
    ...[...items.values()].filter((d) => d.mine && isOutside(d.conv) && !d.pending && !reports.get(d.rid)).map((d) => d.rid)]
  const authors = [...new Set([b, belfryNostrKey()].filter((x): x is string => Boolean(x)))] // format 3: belfry.json's key (the same one on a belfry)
  if (!authors.length || !s || !open.length || isLocalOnly()) return
  for (const e of await queryAuthed('main', { kinds: [7679], authors, '#r': open.slice(-50) })) {
    try {
      // §7 (sealedcore.openReport): with an lb, opened with that letterbox's secret only; without,
      // the old kind, by the signer as before; an lb this device lacks: tried again next time
      const r = openReportHere(e, e.pubkey)
      if (r.state === 'locked' || r.state === 'error') continue
      const raw = r.state === 'opened' ? r.body : JSON.parse(await s.decrypt(tag(e, 'ephemeral-pubkey')!, e.content))
      const body = raw as { status: Report['status']; details?: string; smtp_response?: string; code?: string }
      reports.set(tag(e, 'r')!, { status: body.status, details: body.details || body.smtp_response || body.code || '' })
      if (body.status !== 'queued') channelSends.delete(tag(e, 'r')!)
    } catch { /* not mine */ }
  }
  save()
}

/** convFor: the member lookup of this belfry's domain didn't answer (nothing opened, the input kept). */
export class LookupFailed extends Error {}

/** Where a new conversation goes: a member (name, name@this-domain, npub) or an e-mail address. */
export async function convFor(input: string, candidates: { pubkey: string; name: string; nip05?: string }[]): Promise<Conv | null> {
  const v = input.trim().toLowerCase()
  // name@<any of this belfry's names> is the same member as name@<another of them>
  const same = (a: string) => { const [al, ad] = a.split('@'), [vl, vd] = v.split('@'); return a === v || (!!ad && !!vd && al === vl && isOwnDomain(ad) && isOwnDomain(vd)) }
  const hit = candidates.find((c) => same(c.nip05?.toLowerCase() ?? '') || c.name.toLowerCase() === v)
  if (hit) return 'n:' + hit.pubkey
  if (/^[0-9a-f]{64}$/.test(v)) return 'n:' + v
  const m = /^([^@\s]+)@([^@\s]+\.[^@\s]+)$/.exec(v)
  if (!m) return null
  if (isOwnDomain(m[2])) {
    // a member of this belfry is never written to by e-mail because the lookup failed: only a
    // definite answer without that name goes on as an e-mail (an alias of the domain)
    let names: Record<string, unknown> | undefined
    try {
      const r = await wellKnown(BELFRY.domain, 'nostr.json', `?name=${encodeURIComponent(m[1])}`) // the page's host (the same names on each)
      if (!r.ok) throw new Error(String(r.status))
      const j = (await r.json()) as { names?: unknown }
      if (!j || typeof j !== 'object' || (j.names !== undefined && (typeof j.names !== 'object' || j.names === null))) throw new Error('bad answer')
      names = (j.names ?? {}) as Record<string, unknown>
    } catch { throw new LookupFailed(`${PRIMARY} didn’t answer, so we can’t tell if ${m[1]} is a member. Try again in a moment.`) }
    const pk = names[m[1]]
    if (typeof pk === 'string' && /^[0-9a-f]{64}$/.test(pk)) return 'n:' + pk
  }
  return 'm:' + v
}

/** Demo mode only (tests): an e-mail arrives from SENDER as the belfry would deliver it. */
/** BODY: a whole MIME body with its own Content-Type header line(s) instead of plain TEXT (files). */
export async function demoMail(sender: string, subject: string, text: string, verified = true, body?: string) {
  if (!isLocalOnly()) return
  const sk = hexToBytes(DEMO_BRIDGE)
  const raw = body ? `From: ${sender}\r\nTo: ${address() || 'me@demo'}\r\nSubject: ${subject}\r\nMessage-ID: <${crypto.randomUUID()}@example.org>\r\nMIME-Version: 1.0\r\n${body}` : `From: ${sender}\r\nTo: ${address() || 'me@demo'}\r\nSubject: ${subject}\r\nMessage-ID: <${crypto.randomUUID()}@example.org>\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n${text}\r\n`
  const rumor = { kind: 1301, pubkey: getPublicKey(sk), created_at: Math.floor(Date.now() / 1000), content: raw,
    tags: [['email-id', crypto.randomUUID()], ['mail-from', addressOf(sender).address], ['p', me()], ['subject', subject], ['belfry-auth', verified ? 'pass' : 'none']] } as NostrEvent
  rumor.id = getEventHash(rumor)
  const seal = finalizeEvent({ kind: 13, created_at: backdate(), tags: [], content: nip44.v2.encrypt(JSON.stringify(rumor), nip44.v2.utils.getConversationKey(sk, me())) }, sk)
  const one = generateSecretKey()
  addEvents([finalizeEvent({ kind: 1059, created_at: backdate(), tags: [['p', me()]], content: nip44.v2.encrypt(JSON.stringify(seal), nip44.v2.utils.getConversationKey(one, me())) }, one)])
}

/** Demo mode only (tests): outside messages on, the demo bridge as the belfry key; returns that key. */
export function demoOutsideOn() { if (!isLocalOnly()) return ''; const k = getPublicKey(hexToBytes(DEMO_BRIDGE)); demoSetOutside(true, k); touch(); return k }
/** Demo mode only (tests): FROM (an outside key) writes TEXT, as the belfry hands it to me (§3): a
 *  kind 14 by the belfry key with outside-from, sealed by the belfry. SEALER: another key seals it (a forgery). */
export async function demoOutside(from: string, text: string, at = Math.floor(Date.now() / 1000), opts: { nip04?: boolean; sealer?: string; id?: string } = {}) {
  if (!isLocalOnly()) return
  const sk = hexToBytes(opts.sealer ?? DEMO_BRIDGE)
  const rumor = { kind: 14, pubkey: getPublicKey(sk), created_at: at, content: text, tags: [['p', me()], ['outside-from', from], ['outside', opts.nip04 ? 'nip04' : 'nip17'], ['outside-id', opts.id ?? bytesToHex(generateSecretKey())]] } as unknown as NostrEvent
  rumor.id = getEventHash(rumor)
  const seal = finalizeEvent({ kind: 13, created_at: at, tags: [], content: nip44.v2.encrypt(JSON.stringify(rumor), nip44.v2.utils.getConversationKey(sk, me())) }, sk)
  const one = generateSecretKey()
  addEvents([finalizeEvent({ kind: 1059, created_at: at, tags: [['p', me()]], content: nip44.v2.encrypt(JSON.stringify(seal), nip44.v2.utils.getConversationKey(one, me())) }, one)])
  return rumor.id
}
/** Demo mode only (tests): the belfry's report on my outside answer RID (7679's body, §4). */
export function demoOutsideReport(rid: string, status: 'delivered' | 'failed', code?: string) { if (isLocalOnly()) { reports.set(rid, { status, details: code ?? '' }); touch() } }
/** Demo mode only (tests): my last outside answer as it went (its tags), for checking the wire. */
export const demoLastOutside = () => [...items.values()].filter((d) => d.mine && isOutside(d.conv)).sort((a, b) => b.at - a.at)[0]?.tags
export const demoLastOutsideRid = () => [...items.values()].filter((d) => d.mine && isOutside(d.conv)).sort((a, b) => b.at - a.at)[0]?.rid

/** Demo mode only (tests): a message from someone new at AT (seconds), as the relay's history or a
 *  key pack would hand it to this device. */
export const demoDmAt = (text: string, at: number, skHex?: string, people?: string[]) => { const sk = skHex ? hexToBytes(skHex) : generateSecretKey(); return demoDm(people ?? [getPublicKey(sk)], text, at, sk) }
/** Demo mode only (tests): a person's key (hex) and pubkey. */
export const demoPersonKey = () => { const sk = generateSecretKey(); return { sk: bytesToHex(sk), pk: getPublicKey(sk) } }
/** Demo mode only (tests): a private receipt (8576, receipts.md §3) from SKHEX in the conversation of
 *  me and PEOPLE, wrapped as the relay holds it to me (the wrap tagged silent + receipt). */
export async function demoReceipt(skHex: string, people: string[], delivered: number, read: number | 'off', at = Math.floor(Date.now() / 1000)) {
  if (!isLocalOnly()) return
  const sk = hexToBytes(skHex), from = getPublicKey(sk)
  const rumor = { kind: 8576, pubkey: from, created_at: at, content: '', tags: [...[...new Set([...people, me()])].filter((p) => p !== from).map((p) => ['p', p]), ['delivered', String(delivered)], ['read', String(read)]] } as unknown as NostrEvent
  rumor.id = getEventHash(rumor)
  const seal = finalizeEvent({ kind: 13, created_at: at, tags: [], content: nip44.v2.encrypt(JSON.stringify(rumor), nip44.v2.utils.getConversationKey(sk, me())) }, sk)
  const one = generateSecretKey()
  addEvents([finalizeEvent({ kind: 1059, created_at: at, tags: [['p', me()], ['silent', '1'], ['receipt', '1']], content: nip44.v2.encrypt(JSON.stringify(seal), nip44.v2.utils.getConversationKey(one, me())) }, one)])
  return rumor.id
}

/** Demo mode only (tests, the encryption boards): a kind 14 message at AT (seconds) in the
 *  conversation of me and PEOPLE, from SK (a demo person's key) or from me (no SK), as my relay
 *  would hold its gift wrap to me. */
export async function demoDm(people: string[], text: string, at: number, sk?: Uint8Array) {
  if (!isLocalOnly()) return
  const from = sk ? getPublicKey(sk) : me()
  const rumor = { kind: 14, pubkey: from, created_at: at, content: text, tags: [...new Set([...people, me()])].filter((p) => p !== from).map((p) => ['p', p]) } as unknown as NostrEvent
  rumor.id = getEventHash(rumor)
  const seal = sk
    ? finalizeEvent({ kind: 13, created_at: at, tags: [], content: nip44.v2.encrypt(JSON.stringify(rumor), nip44.v2.utils.getConversationKey(sk, me())) }, sk)
    : await currentSigner()!.sign({ kind: 13, created_at: at, tags: [], content: await currentSigner()!.encrypt(me(), JSON.stringify(rumor)) })
  const one = generateSecretKey()
  addEvents([finalizeEvent({ kind: 1059, created_at: at, tags: [['p', me()]], content: nip44.v2.encrypt(JSON.stringify(seal), nip44.v2.utils.getConversationKey(one, me())) }, one)])
  return rumor.id
}

/** Demo mode only (tests, CH-103): a to-do rumor (2100/2101/2103) from SKHEX in the conversation of me
 *  and PEOPLE (p = every participant), as the relay would hold its silent copy to me. */
export async function demoConvTodo(skHex: string, people: string[], kind: number, tags: string[][], content = '', at = Math.floor(Date.now() / 1000)) {
  if (!isLocalOnly()) return
  const sk = hexToBytes(skHex), from = getPublicKey(sk)
  const rumor = { kind, pubkey: from, created_at: at, content, tags: convTags([...people, me(), from], tags) } as unknown as NostrEvent
  rumor.id = getEventHash(rumor)
  const seal = finalizeEvent({ kind: 13, created_at: at, tags: [], content: nip44.v2.encrypt(JSON.stringify(rumor), nip44.v2.utils.getConversationKey(sk, me())) }, sk)
  const one = generateSecretKey()
  addEvents([finalizeEvent({ kind: 1059, created_at: at, tags: [['p', me()], ['silent', '1']], content: nip44.v2.encrypt(JSON.stringify(seal), nip44.v2.utils.getConversationKey(one, me())) }, one)])
  return rumor.id
}
/** Demo mode only (tests): a conversation's to-dos as the shared rule reads them, and the rumors I sent in it. */
export const demoDmTodos = (conv: Conv) => ({ todos: dmTodos(conv), mine: [...convTodoRumors.values()].filter((r) => r.conv === conv && r.pubkey === me()).map((r) => ({ kind: r.kind, tags: r.tags, content: r.content })) })
