// Group keys and thread keys at work (ENC-63, ENC-64; collective-belfry docs/event-applications.md
// §4–§7): what a device does with groupkeys.ts's rules. Holding keys, rotating a group key, starting
// and holding a thread, re-wrapping, changing a thread's key, encrypting and opening messages.
// Everything outside (the relay, the store, the belfry's endpoints, signing as the account, saving)
// comes through IO, so the web chat (threads.ts), a community website and the Node mocks
// (tools/tests/threads.mjs) run the same code. No app module is imported here.
//
// Never log or throw a secret or a rumor's text: errors here say what failed only.
import { bytesToHex, hexToBytes, randomBytes } from '@noble/hashes/utils'
import { getPublicKey, type NostrEvent } from 'nostr-tools'
import { isKey, withId, type Rumor } from '../sealedcore'
import { KEY, MSG } from './core'
import * as G from './groupkeys'

export const isThreadGroup = (h?: string) => !!h && h.startsWith('pod-apply-')
export const isHostsGroup = (h?: string) => !!h && h.startsWith('pod-hosts-')
/** groups whose messages use a group key or a thread key, not format 3's per-writer keys */
export const isKeyedGroup = (h?: string) => isThreadGroup(h) || isHostsGroup(h)
const SILENT_KINDS = new Set([1069]) // the answers ride silent (§4 step 5, §11)

type Tpl = { kind: number; created_at: number; tags: string[][]; content: string }
export type KeyAnswer = { announcement: NostrEvent; stale: boolean } | { no_key: true }

export interface IO {
  device: { secret: Uint8Array; pub: string }
  me(): string
  now(): number
  /** the belfry key (belfry.json): it signs the 8570 lists and the device labels */
  belfry(): string
  /** a group's members as the groups relay signed them (39002 / 39001), or undefined while unknown */
  members(group: string): Set<string> | undefined
  /** the newest n of ACCOUNT's 8570 this device knows dated at or before AT (a label behind it is refused) */
  knownListN(account: string, at: number): number | undefined
  /** the current devices (and readers) of ACCOUNTS from their lists; null when they can't be read now */
  devicesOf(accounts: string[]): Promise<string[] | null>
  /** this account's own current devices (GET /me/devices) */
  ownDevices(): Promise<string[] | null>
  /** this device's label in GROUP (GET /devices/proof?group=, signed by the device) */
  label(group: string): Promise<NostrEvent>
  /** the hosts group's current announcement as the belfry serves it (GET /groups/<g>/key) */
  groupKey(group: string): Promise<KeyAnswer>
  /** the events of GROUP of these kinds this device has (the store) */
  events(group: string, kinds: number[]): NostrEvent[]
  /** read GROUP's 8571s from the relay into the store again (members only) */
  refresh(group: string): Promise<void>
  /** sign as the account and send (the outbox: offline-safe); the signed event once known */
  publish(t: Tpl): Promise<NostrEvent>
  /** POST /events/<link>/application/sent */
  answersSent(link: string): Promise<void>
  load<T>(key: string): Promise<T | undefined>
  save(key: string, v: unknown): Promise<void>
  /** 0–20 s before a rotation (tests: 0) */
  wait(ms: number): Promise<void>
}

interface HeldG { Gs: string; Gp: string; n: number; ann: string }
interface HeldT { Ts: string; Tp: string; at: number }
/** a thread started while the hosts had no key (§6 held): its answers wait here, on the device */
interface Held { hosts: string; link: string; rumors: Tpl[]; since: number; /** the thread's group wasn't on the relay yet: no envelope sent, retryHeld starts it */ start?: boolean }
interface Saved { g: Record<string, HeldG[]>; t: Record<string, HeldT[]>; held: Record<string, Held>; labels: Record<string, NostrEvent> }
const KV = 'enc-gk'

export class HeldError extends Error { constructor() { super('held: the hosts have no key yet') } }
/** The thread's own group isn't there yet (votc 17 Dec: GET /devices/proof 404 a second after
 *  /apply, 200 seconds later): a 404, a 403 or not_member. Held, never an error (belfry's ruling). */
export const notYet = (x: unknown) => /(^|\D)(403|404)(\D|$)|not_member/.test(String((x as Error)?.message ?? x))

export class ThreadEngine {
  private s: Saved = { g: {}, t: {}, held: {}, labels: {} }
  private loaded: Promise<void> | null = null
  private busy = new Map<string, Promise<unknown>>()
  constructor(private io: IO) {}
  /** everything this engine makes is dated by IO's clock */
  private at() { return { at: this.io.now() } }

  load() { return (this.loaded ??= this.io.load<Saved>(KV).then((v) => { if (v && typeof v === 'object') this.s = { g: v.g ?? {}, t: v.t ?? {}, held: v.held ?? {}, labels: v.labels ?? {} } })) }
  private save() { return this.io.save(KV, this.s) }
  /** one at a time per name (two tabs aside: the relay's tie rule settles those) */
  private once<T>(name: string, f: () => Promise<T>): Promise<T> {
    const was = this.busy.get(name) as Promise<T> | undefined
    if (was) return was
    const p = f().finally(() => this.busy.delete(name))
    this.busy.set(name, p)
    return p
  }

  // ---- trust and labels ---------------------------------------------------------------------------

  /** The members a group's labels are checked against. A participant can't read the hosts group's
   *  39002: the hosts are the admins of its own thread, kept in the thread's 39002 (VIA). */
  private trust(group: string, via?: string): G.Trust | null {
    const m = this.io.members(group) ?? (via ? this.io.members(via) : undefined)
    return m ? { belfry: this.io.belfry(), members: m, knownListN: (a, at) => this.io.knownListN(a, at) } : null
  }
  /** My device's label in GROUP: kept, asked again when 30 days old (a reader refuses one over 37 days before what it proves). */
  async myLabel(group: string): Promise<NostrEvent> {
    const had = this.s.labels[group]
    // kept while under 30 days old and naming my newest list (a newer list makes it proof_behind for readers)
    const hp = had && G.readProof(had, this.io.belfry())
    const known = this.io.knownListN(this.io.me(), this.io.now())
    if (had && hp && typeof hp !== 'string' && this.io.now() - had.created_at < G.ROTATE_AGE && (known === undefined || hp.listN >= known)) return had
    const l = await this.io.label(group)
    const p = G.readProof(l, this.io.belfry())
    if (typeof p === 'string' || p.device !== this.io.device.pub || p.group !== group || p.account !== this.io.me()) throw new Error('proof: the belfry’s label is not for this device')
    this.s.labels[group] = l
    await this.save()
    return l
  }
  /** a read said proof_behind for my own label: ask again next time */
  dropLabel(group: string) { delete this.s.labels[group]; void this.save() }

  // ---- the group key (§5) ----------------------------------------------------------------------------

  private announcements(hosts: string, via?: string) {
    const t = this.trust(hosts, via)
    if (!t) return null
    const raw = new Map<string, NostrEvent>(), valid: G.Announcement[] = []
    for (const e of this.io.events(hosts, [KEY])) {
      if (!e.tags.some((x) => x[0] === 'role' && x[1] === G.ROLE_GROUP)) continue
      const a = G.checkAnnouncement(e, hosts, t, this.io.now())
      if (typeof a !== 'string') { valid.push(a); raw.set(a.id, e) }
    }
    return { valid, raw }
  }
  /** The current group key of HOSTS and, when this device has its entry, its secret (held). */
  current(hosts: string, via?: string): { a: G.Announcement; key?: HeldG } | null {
    const got = this.announcements(hosts, via)
    if (!got) return null
    const held = this.s.g[hosts] ?? []
    const a = G.currentGroupKey(got.valid, held.map((h) => h.ann))
    if (!a) return null
    let key = held.find((h) => h.Gp === a.Gp)
    if (!key) {
      try {
        const k = G.openAnnouncement(this.io.device.secret, got.raw.get(a.id)!, a)
        if (k) { key = { Gs: k.Gs, Gp: k.Gp, n: k.n, ann: a.id }; (this.s.g[hosts] ??= []).push(key); void this.save() }
      } catch { /* an entry that doesn't open: not this device's key */ }
    }
    // every older key this device has an entry in: kept, for the history (re-wraps name them)
    for (const v of got.valid) if (v.id !== a.id && !held.some((h) => h.Gp === v.Gp)) {
      try { const k = G.openAnnouncement(this.io.device.secret, got.raw.get(v.id)!, v); if (k) { (this.s.g[hosts] ??= []).push({ Gs: k.Gs, Gp: k.Gp, n: k.n, ann: v.id }); void this.save() } } catch { /* not mine */ }
    }
    return { a, key }
  }
  private groupSecret(hosts: string, Gp: string) { return this.s.g[hosts]?.find((h) => h.Gp === Gp) }

  /** §5 rotation, by a member's device: when due, after a random wait, only if nobody did it meanwhile.
   *  Returns why it rotated ([] when not). DEVICES: every member's current devices. */
  rotate(hosts: string): Promise<G.RotateWhy[]> {
    return this.once('rotate:' + hosts, async () => {
      const members = this.io.members(hosts)
      if (!members?.has(this.io.me())) return []
      const devices = await this.io.devicesOf([...members])
      if (!devices || !devices.includes(this.io.device.pub)) return []
      const cur = this.current(hosts)
      const why = G.rotationDue(cur?.a ?? null, devices, this.io.now())
      if (!why.length) return []
      await this.io.wait(Math.floor(Math.random() * 20_000))
      await this.io.refresh(hosts)
      const again = this.current(hosts)
      if ((again?.a.id ?? null) !== (cur?.a.id ?? null)) return [] // somebody did it
      const Gs = bytesToHex(randomBytes(32)), n = (cur?.a.n ?? 0) + 1
      const tpl = G.groupAnnouncement(this.io.device.secret, hosts, Gs, n, cur?.a.id, devices, await this.myLabel(hosts), this.at())
      const ev = await this.io.publish(tpl)
      ;(this.s.g[hosts] ??= []).push({ Gs, Gp: getPublicKey(hexToBytes(Gs)), n, ann: ev.id })
      await this.save()
      return why
    })
  }

  // ---- the thread key (§6) ----------------------------------------------------------------------------

  private threadEnvelopes(thread: string) {
    const t = this.trust(thread)
    if (!t) return null
    const raw = new Map<string, NostrEvent>(), valid: G.ThreadEnvelope[] = []
    for (const e of this.io.events(thread, [KEY])) {
      if (!e.tags.some((x) => x[0] === 'role' && x[1] === G.ROLE_THREAD)) continue
      const v = G.checkThreadEnvelope(e, thread, t, this.io.now())
      if (typeof v !== 'string') { valid.push(v); raw.set(v.id, e) }
    }
    return { valid, raw }
  }
  /** Open every envelope of THREAD this device can (its own entry, or a hosts' key it holds). */
  private openThread(thread: string): G.ThreadEnvelope[] {
    const got = this.threadEnvelopes(thread)
    if (!got) return []
    const held = (this.s.t[thread] ??= [])
    let changed = false
    for (const v of got.valid) {
      if (held.some((h) => h.Tp === v.Tp)) continue
      const e = got.raw.get(v.id)!
      let k: G.ThreadKey | null = null
      try { k = G.openThreadEnvelope(e, v, { device: this.io.device.secret }) } catch { /* not for this device */ }
      if (!k && v.for) {
        let g = this.groupSecret(v.for.group, v.for.Gp)
        if (!g && isHostsGroup(v.for.group)) { this.current(v.for.group); g = this.groupSecret(v.for.group, v.for.Gp) } // a newer hosts' key not opened yet
        if (g) try { k = G.openThreadEnvelope(e, v, { group: { Gs: g.Gs, Gp: g.Gp, group: v.for.group, n: g.n } }) } catch { /* no */ }
      }
      if (k) { held.push({ Ts: k.Ts, Tp: k.Tp, at: v.at }); changed = true }
    }
    if (changed) void this.save()
    return got.valid
  }
  /** The thread's current key this device holds, or null. */
  threadKey(thread: string): HeldT | null {
    const valid = this.openThread(thread)
    const Tp = G.currentThreadKey(valid)
    return (Tp && this.s.t[thread]?.find((h) => h.Tp === Tp)) || null
  }
  isHeld(thread: string) { return !!this.s.held[thread] }
  /** One more message for a held thread: kept after what already waits, sent by retryHeld in that order. */
  async holdMore(thread: string, tpl: Tpl): Promise<boolean> {
    const h = this.s.held[thread]
    if (!h) return false
    h.rumors = [...h.rumors, tpl]
    await this.save()
    return true
  }

  /** §4 step 5, the starter (here: the applicant). With the hosts' current key: one envelope with
   *  g: and the own devices, then the first messages. With none (or a stale one): held: an envelope
   *  for the own devices only, the messages kept on the device until the key exists (retryHeld). */
  startThread(thread: string, hosts: string, link: string, first: Tpl[]): Promise<'sent' | 'held'> {
    return this.once('start:' + thread, async () => {
      if (this.threadKey(thread)) { for (const r of first) await this.send(r); await this.io.answersSent(link); return 'sent' }
      // right after /apply the thread's group may not be on the relay yet: three tries over ~6 s, then held
      for (let i = 0; ; i++) {
        try { await this.myLabel(thread); break } catch (x) {
          if (!notYet(x)) throw x
          if (i >= 2) { this.s.held[thread] = { hosts, link, rumors: first, since: this.io.now(), start: true }; await this.save(); return 'held' }
          await this.io.wait(2000 + i * 1000)
          await this.io.refresh(thread).catch(() => undefined)
        }
      }
      return this.startThreadNow(thread, hosts, link, first)
    })
  }
  private async startThreadNow(thread: string, hosts: string, link: string, first: Tpl[]): Promise<'sent' | 'held'> {
    {
      const own = await this.io.ownDevices()
      const devices = [...new Set([...(own ?? []), this.io.device.pub])]
      const group = await this.hostsKeyForStarter(hosts, thread)
      const Ts = bytesToHex(randomBytes(32))
      const env = await this.io.publish(G.threadEnvelope(this.io.device.secret, thread, Ts, { group: group ?? undefined, devices }, await this.myLabel(thread), this.at()))
      ;(this.s.t[thread] ??= []).push({ Ts, Tp: getPublicKey(hexToBytes(Ts)), at: env.created_at })
      if (!group) { this.s.held[thread] = { hosts, link, rumors: first, since: this.io.now() }; await this.save(); return 'held' }
      await this.save()
      for (const r of first) await this.send(r)
      await this.io.answersSent(link)
      return 'sent'
    }
  }
  /** The hosts' key a starter may wrap for: valid, current among what the belfry serves, not stale. */
  private async hostsKeyForStarter(hosts: string, thread: string): Promise<{ id: string; Gp: string; n: number } | null> {
    const r = await this.io.groupKey(hosts)
    if ('no_key' in r) return null
    const t = this.trust(hosts, thread)
    if (!t) return null
    const a = G.checkAnnouncement(r.announcement, hosts, t, this.io.now())
    if (typeof a === 'string' || G.isStale(a, this.io.now()) || r.stale) return null
    return { id: hosts, Gp: a.Gp, n: a.n }
  }
  /** §6 held → held_wrapped: on open and every 15 minutes while open. */
  retryHeld(): Promise<string[]> {
    return this.once('held', async () => {
      const done: string[] = []
      for (const [thread, h] of Object.entries(this.s.held)) {
        if (h.start) { // never started: the whole start now, if the group is there
          try { await this.myLabel(thread) } catch (x) { if (notYet(x)) continue; throw x }
          delete this.s.held[thread]
          await this.save()
          if (await this.startThreadNow(thread, h.hosts, h.link, h.rumors) === 'sent') done.push(thread)
          continue
        }
        const T = this.threadKey(thread)
        if (!T) continue
        const group = await this.hostsKeyForStarter(h.hosts, thread).catch(() => null)
        if (!group) continue
        await this.io.publish(G.threadEnvelope(this.io.device.secret, thread, T.Ts, { group, devices: [] }, await this.myLabel(thread), this.at()))
        delete this.s.held[thread]
        await this.save()
        for (const r of h.rumors) await this.send(r)
        await this.io.answersSent(h.link)
        done.push(thread)
      }
      return done
    })
  }

  /** §6 "When the group key changes", by any member's device of the hosts group, for every thread
   *  this device holds a key of that names HOSTS: a device added → the same key wrapped for the new
   *  G; a device removed → a new thread key (prev-thread) for the new G and the participant's devices. */
  settleThreads(hosts: string, threads: string[]): Promise<number> {
    return this.once('settle:' + hosts, async () => {
      const cur = this.current(hosts)
      if (!cur?.key) return 0
      let n = 0
      for (const thread of threads) {
        const valid = this.openThread(thread)
        const Tp = G.currentThreadKey(valid)
        const T = Tp && this.s.t[thread]?.find((h) => h.Tp === Tp)
        if (!T || this.s.held[thread]) continue
        if (valid.some((v) => v.Tp === T.Tp && v.for?.Gp === cur.a.Gp)) continue // wrapped for it already
        // was a device removed since the key this thread was last wrapped for?
        const last = valid.filter((v) => v.Tp === T.Tp && v.for).sort((a, b) => b.at - a.at)[0]
        const lastAnn = last?.for && this.announcements(hosts)?.valid.find((a) => a.Gp === last.for!.Gp)
        const removed = !!lastAnn && lastAnn.devices.some((d) => !cur.a.devices.includes(d))
        const to = { group: { id: hosts, Gp: cur.a.Gp, n: cur.a.n }, devices: [] as string[] }
        if (removed) {
          const tm = this.io.members(thread)
          const hm = this.io.members(hosts)
          const parts = tm && hm ? [...tm].filter((p) => !hm.has(p)) : null
          const pd = parts ? await this.io.devicesOf(parts) : null
          if (!pd) continue // the participant's devices can't be read now: tried again later
          const Ts2 = bytesToHex(randomBytes(32))
          const env = await this.io.publish(G.threadEnvelope(this.io.device.secret, thread, Ts2, { ...to, devices: pd }, await this.myLabel(thread), this.at(), T.Tp))
          this.s.t[thread].push({ Ts: Ts2, Tp: getPublicKey(hexToBytes(Ts2)), at: env.created_at })
          await this.save()
        } else await this.io.publish(G.threadEnvelope(this.io.device.secret, thread, T.Ts, to, await this.myLabel(thread), this.at()))
        n++
      }
      return n
    })
  }
  /** §6 "The participant's devices change", by the participant's own device: an added device gets
   *  the current key; a removed one: a new key for the hosts' current G and the remaining devices. */
  settleOwn(thread: string, hosts: string): Promise<'same' | 'added' | 'changed' | 'later'> {
    return this.once('own:' + thread, async () => {
      if (this.s.held[thread]) return 'later'
      const valid = this.openThread(thread)
      const Tp = G.currentThreadKey(valid)
      const T = Tp && this.s.t[thread]?.find((h) => h.Tp === Tp)
      const own = await this.io.ownDevices()
      if (!T || !own) return 'later'
      const me = this.io.me()
      const mine = valid.filter((v) => v.Tp === T.Tp && v.account === me)
      const have = new Set(mine.flatMap((v) => v.devices))
      // devices wrapped by hosts in a thread-key change count too
      for (const v of valid) if (v.Tp === T.Tp) v.devices.forEach((d) => have.add(d))
      const added = own.filter((d) => !have.has(d)), removed = [...have].filter((d) => !own.includes(d) && mine.some((v) => v.devices.includes(d)))
      if (!added.length && !removed.length) return 'same'
      if (!removed.length) { await this.io.publish(G.threadEnvelope(this.io.device.secret, thread, T.Ts, { devices: added }, await this.myLabel(thread), this.at())); return 'added' }
      const group = await this.hostsKeyForStarter(hosts, thread).catch(() => null)
      if (!group) return 'later'
      const Ts2 = bytesToHex(randomBytes(32))
      const env = await this.io.publish(G.threadEnvelope(this.io.device.secret, thread, Ts2, { group, devices: own }, await this.myLabel(thread), this.at(), T.Tp))
      this.s.t[thread].push({ Ts: Ts2, Tp: getPublicKey(hexToBytes(Ts2)), at: env.created_at })
      await this.save()
      return 'changed'
    })
  }

  // ---- messages ----------------------------------------------------------------------------------------

  /** The 8572 for TPL in a keyed group (unsigned: the outbox signs it as the account). Throws HeldError
   *  in a held thread, 'timeout: …' when no key is held yet. */
  async encrypt(tpl: Tpl): Promise<Tpl> {
    const h = tpl.tags.find((t) => t[0] === 'h')?.[1]
    if (!isKeyedGroup(h)) throw new Error('not a keyed group')
    if (isThreadGroup(h) && this.s.held[h!]) throw new HeldError()
    let K: string | undefined
    if (isThreadGroup(h)) K = this.threadKey(h!)?.Tp
    else { const c = this.current(h!); K = c?.key ? c.a.Gp : undefined }
    if (!K) throw new Error('timeout: no key for this conversation on this device yet')
    const rumor: Rumor = withId({ ...tpl, pubkey: this.io.me() })
    const extra = SILENT_KINDS.has(tpl.kind) ? [['silent', '1']] : []
    return G.threadMessage(this.io.device.secret, rumor, K, h!, await this.myLabel(h!), this.at(), extra)
  }
  /** Send TPL into its keyed group now (encrypted, then published). */
  async send(tpl: Tpl) { return this.io.publish(await this.encrypt(tpl)) }

  /** Open a keyed group's 8572: the rumor, why it was refused, or 'wait' (no key or members yet). */
  open(msg: NostrEvent): { rumor: Rumor; seal: NostrEvent } | G.Why | 'wait' {
    if (msg.kind !== MSG) return 'shape'
    const h = msg.tags.find((t) => t[0] === 'h')?.[1]
    const K = msg.tags.find((t) => t[0] === 'd')?.[1]
    if (!isKeyedGroup(h) || !isKey(K)) return 'shape'
    let secret: string | undefined
    if (isThreadGroup(h)) { this.openThread(h!); secret = this.s.t[h!]?.find((x) => x.Tp === K)?.Ts }
    else { this.current(h!); secret = this.groupSecret(h!, K)?.Gs }
    if (!secret) return 'wait'
    const t = this.trust(h!)
    if (!t) return 'wait'
    return G.readThreadMessage(secret, msg, h!, t)
  }
}
