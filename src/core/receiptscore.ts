// The ticks' rule (docs/receipts.md, MSG-80…86), pure: the same on web, iPhone and Android, checked by
// vectors/receipts.json. No I/O here: the app gathers the receipts and calls markFor.

export type Mark = 'clock' | 'one' | 'two' | 'half' | 'blue' | 'failed'

/** One person's receipt for one group or conversation, the highest values ever seen (§2 "up to"). */
export interface Receipt { delivered: number; read: number | 'off'; threads: Record<string, number> }

export interface MarkInput {
  where: 'channel' | 'people' | 'private-group' | 'note' | 'email'
  /** the relay's answer for my event: still queued, OK, or failed (timeout / refusal, UI-66) */
  sent: 'queued' | 'ok' | 'failed'
  /** the message's created_at (unix seconds) */
  at: number
  /** a thread reply: the root it hangs under (read follows that thread's entry) */
  thread_root?: string
  /** the other people of the conversation (never me) */
  others: string[]
  /** of those: agents and reading guests, who never count; except MSG-109: a private conversation
   *  where every other person is an agent counts the agents' receipts like a person's */
  agents?: string[]
  reading?: string[]
  /** a channel's or group's member count, me included: more than 100 = no receipts */
  members?: number
  /** receipts by author (only from people of the conversation; others are ignored) */
  receipts?: Record<string, Receipt>
  /** my own read receipts are off (§5): no blue on my messages */
  my_receipts_off?: boolean
  /** a note to myself (MSG-106): the device that sealed it; receipts are then keyed by device */
  sent_by?: string
  /** a note: the devices on my current list (a removed device never counts; empty = none); absent = all */
  my_devices?: string[]
  /** an e-mail: the belfry's 7679 status and who opened it (8577), by address */
  email?: { status?: 'queued' | 'delivered' | 'delayed' | 'failed'; recipients: string[]; opened?: string[] }
}

export const RECEIPTS_MAX_MEMBERS = 100

/** My other devices that answered a note (MSG-106, receipts.md §3): never the sending device; only
 *  listed devices when the list is given. No sending device known: none. */
export function notesDevices(m: Pick<MarkInput, 'receipts' | 'sent_by' | 'my_devices'>): string[] {
  if (!m.sent_by) return []
  const listed = m.my_devices && new Set(m.my_devices)
  return Object.keys(m.receipts ?? {}).filter((k) => k !== m.sent_by && (!listed || listed.has(k)))
}

/** A note's mark (vectors/receipt-copies.json "notes"): any other device showed it → blue, any
 *  received it → two, else one. My Read receipts setting does not apply. */
function notesMark(m: MarkInput): Mark {
  const rs = m.receipts ?? {}
  const devs = notesDevices(m)
  if (devs.some((k) => typeof rs[k].read === 'number' && (rs[k].read as number) >= m.at)) return 'blue'
  return devs.some((k) => rs[k].delivered >= m.at) ? 'two' : 'one'
}

/** What this device answers in Notes (vectors "send"): delivered = the newest note from my other
 *  devices, read = the newest of those at or before SHOWN (this device's own on-screen mark, never the
 *  synced belfry:read). Its own notes and notes of an unknown device are never answered: null. */
export function notesReceiptFor(myDevice: string, shown: number, notes: { at: number; device?: string | null }[]): Receipt | null {
  let delivered = 0, read = 0
  for (const n of notes) {
    if (!n.device || n.device === myDevice) continue
    if (n.at > delivered) delivered = n.at
    if (n.at <= shown && n.at > read) read = n.at
  }
  return delivered ? { delivered, read, threads: {} } : null
}

/** An 8576 rumor is a Notes receipt: written by me, every p is me, no group (h). */
export function isNotesReceipt(pubkey: string, tags: string[][], me: string): boolean {
  if (pubkey !== me || tags.some((t) => t[0] === 'h')) return false
  const ps = tags.filter((t) => t[0] === 'p').map((t) => t[1])
  return ps.length > 0 && ps.every((p) => p === me)
}

export function markFor(m: MarkInput): Mark {
  if (m.sent === 'failed') return 'failed'
  if (m.sent === 'queued') return 'clock'
  if (m.where === 'note') return notesMark(m)
  if (m.where === 'email') {
    const e = m.email
    if (e?.status === 'failed') return 'failed'
    if (e?.status !== 'delivered') return 'one'
    if (m.my_receipts_off) return 'two'
    const to = e.recipients.map((a) => a.toLowerCase())
    const opened = new Set((e.opened ?? []).map((a) => a.toLowerCase()))
    const n = to.filter((a) => opened.has(a)).length
    return to.length && n === to.length ? 'blue' : n > 0 ? 'half' : 'two'
  }
  if ((m.where === 'channel' || m.where === 'private-group') && (m.members ?? 0) > RECEIPTS_MAX_MEMBERS) return 'one'
  const people = countedPeople(m)
  const rs = m.receipts ?? {}
  const delivered = people.filter((p) => (rs[p]?.delivered ?? 0) >= m.at)
  if (!delivered.length) return 'one'
  if (m.my_receipts_off) return 'two'
  // "everyone": those who share read receipts; someone never seen counts as not read (§2)
  const everyone = people.filter((p) => rs[p]?.read !== 'off')
  if (!everyone.length) return 'two'
  const readUpTo = (p: string) => { const r = rs[p]; if (!r || r.read === 'off') return 0; return m.thread_root ? (r.threads[m.thread_root] ?? 0) : r.read }
  const read = everyone.filter((p) => readUpTo(p) >= m.at).length
  return read === everyone.length ? 'blue' : read > 0 ? 'half' : 'two'
}

/** Who counts for the ticks (§1): the others, without reading guests, and without agents, except in a
 *  private conversation where every other person is an agent (MSG-109: "Agents in DM should always send
 *  delivered and read receipt and writing status"). Groups and channels: agents never count. */
export function countedPeople(m: { where: MarkInput['where']; others: string[]; agents?: string[]; reading?: string[] }): string[] {
  const agents = new Set(m.agents ?? []), reading = new Set(m.reading ?? [])
  // every other person who isn't a reading guest is an agent (a reading guest never counts, so it doesn't make it mixed)
  const rest = m.others.filter((p) => !reading.has(p))
  const onlyAgents = m.where === 'people' && rest.length > 0 && rest.every((p) => agents.has(p))
  const skip = new Set([...(onlyAgents ? [] : agents), ...reading])
  return m.others.filter((p) => !skip.has(p))
}

/** The values a 38576 / 8576 carries (§2, §3); null when it carries none it could use. */
export function receiptOf(tags: string[][]): Receipt | null {
  const num = (v?: string) => (v && /^\d{1,12}$/.test(v) ? Number(v) : undefined)
  const d = num(tags.find((t) => t[0] === 'delivered')?.[1])
  const rv = tags.find((t) => t[0] === 'read')?.[1]
  const read = rv === 'off' ? 'off' as const : num(rv)
  const threads: Record<string, number> = {}
  for (const t of tags) if (t[0] === 'thread' && /^[0-9a-f]{64}$/.test(t[1] ?? '') && num(t[2]) !== undefined && Object.keys(threads).length < 20) threads[t[1]] = num(t[2])!
  if (d === undefined && read === undefined && !Object.keys(threads).length) return null
  return { delivered: d ?? 0, read: read ?? 0, threads }
}

/** Readers keep, per author, the highest values ever seen (§2: two devices can race; a lower value is
 *  never a step back). `read: off` from the NEWER copy wins (a setting, not a value). */
export function mergeReceipt(had: Receipt | undefined, next: Receipt, nextIsNewer = true): Receipt {
  if (!had) return next
  const threads = { ...had.threads }
  for (const [k, v] of Object.entries(next.threads)) threads[k] = Math.max(threads[k] ?? 0, v)
  const read = next.read === 'off' ? (nextIsNewer ? 'off' : had.read)
    : had.read === 'off' ? (nextIsNewer ? next.read : 'off')
    : Math.max(had.read, next.read)
  return { delivered: Math.max(had.delivered, next.delivered), read, threads }
}

/** A device writes when a value moves forward, never an equal receipt again (§2, §3). */
export function receiptMovesForward(sent: Receipt | undefined, now: Receipt): boolean {
  if (!sent) return now.delivered > 0 || now.read === 'off' || (typeof now.read === 'number' && now.read > 0) || Object.keys(now.threads).length > 0
  if (now.delivered > sent.delivered) return true
  if (now.read !== sent.read && (now.read === 'off' || sent.read === 'off' || now.read > sent.read)) return true
  return Object.entries(now.threads).some(([k, v]) => v > (sent.threads[k] ?? 0))
}

/** Only a message from someone else moves my receipt (kind 9 or 1111 not mine): a receipt, a reaction
 *  or my own message never causes a write (§2). */
export const triggersReceipt = (kind: number, mine: boolean) => !mine && (kind === 9 || kind === 1111)

/** §3: a private receipt belongs to the conversation whose people are exactly its p tags plus its
 *  author; it never creates one. Returns that conversation's key ("a,b,c" sorted) or null. */
export function receiptConversation(pTags: string[], author: string, known: string[][]): string | null {
  const key = (l: string[]) => [...new Set(l)].sort().join(',')
  const want = key([...pTags, author])
  return known.some((c) => key(c) === want) ? want : null
}

/** §3 (c8b006a): a copy that can't be opened yet is hidden (no placeholder, no unread, not counted)
 *  only when its outer event carries BOTH ["silent","1"] and ["receipt","1"]; silent alone is my own
 *  copy of a real message and still counts. */
export const hideWaitingCopy = (outerTags: string[][]) =>
  outerTags.some((t) => t.length === 2 && t[0] === 'silent' && t[1] === '1') && outerTags.some((t) => t.length === 2 && t[0] === 'receipt' && t[1] === '1')

/** §3 + vectors/receipt-copies.json (open-belfry/ios): a receipt's copy is built exactly as the same
 *  copy of a message, then ["silent","1"] is appended unless it is there already, then ["receipt","1"]. */
export const asReceiptCopy = (outer: string[][]): string[][] =>
  [...outer, ...(outer.some((t) => t.length === 2 && t[0] === 'silent' && t[1] === '1') ? [] : [['silent', '1']]), ['receipt', '1']]

/** §3 + vectors/receipt-copies.json "rumor": a private receipt's tags: the place's own tags (the p tags,
 *  or the private group's h), then delivered, then read; no thread tags. */
export const privReceiptTags = (place: string[][], r: { delivered: number; read: number | 'off' }): string[][] =>
  [...place, ...(r.delivered ? [['delivered', String(r.delivered)]] : []), ['read', String(r.read)]]
