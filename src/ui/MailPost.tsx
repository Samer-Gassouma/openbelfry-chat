import { BelfryLockButton } from './Outside'
import { Linkify } from './markdown'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { finalizeEvent, generateSecretKey, type NostrEvent } from 'nostr-tools'
import { addEvents, all } from '../core/store'
import { isLocalOnly, me } from '../core/sync'
import { baseSubject, channelSignature, DEMO_GROUPS, fetchLarge, MAIL_CONFIRM_MS, report, sendAsChannel } from '../core/dm'
import { hexToBytes } from '@noble/hashes/utils'
import { assignCard, createChannel, setCardStatus, setInbox } from '../core/actions'
import { displayName, followsIt, plainRefs, group, looksLikeAgent, type CardState, type Group, nameOf } from '../core/model'
import { isGuest } from '../core/invite'
import { knownGroupsKey } from '../core/dm'
import { BELFRY, PRIMARY } from '../config'
import { parseMail, type Mail } from '../core/mime'
import { mailIn, mailOut, mailThreads, type MailItem, type MailThread } from '../core/mailthreads'
import { Avatar, fmtTime, MediaGrid, Sheet, Btn, useNow } from './common'
import { anyVerified, MailFace } from './MailFace'

// A channel message a member sent by e-mail (posted by the belfry's mail bridge as them):
// it shows as their message, with a "via e-mail" tag; the whole e-mail stays one tap away.

export interface MailPost { subject: string; original?: { url: string; key: string; nonce: string } }

export function mailOf(ev: NostrEvent): MailPost | null {
  if (!ev.tags.some((t) => t[0] === 'client' && t[1] === 'belfry-mail')) return null
  const o = ev.tags.find((t) => t[0] === 'mail-original' && t[1]?.startsWith('https://') && t[2] && t[3])
  return {
    subject: ev.tags.find((t) => t[0] === 'subject')?.[1] ?? '',
    original: o ? { url: o[1], key: o[2], nonce: o[3] } : undefined,
  }
}

/** The text without the "**Subject**" line the bridge puts first (for other Nostr clients). */
export function mailText(text: string, mail: MailPost): string {
  const head = `**${mail.subject}**`
  return mail.subject && text.startsWith(head) ? text.slice(head.length).trimStart() : text
}

/** On the time line of a member's message that came by e-mail: small, like the time (Xavier,
 *  2026-11-16). The whole e-mail is in the message's menu. */
export function ViaMail() {
  return <span className="via-mail" title="Sent by e-mail">via e-mail</span>
}

export function FullMail({ mail, onClose }: { mail: MailPost; onClose: () => void }) {
  const [got, setGot] = useState<Mail | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    if (!mail.original) return
    fetchLarge(mail.original).then((raw) => setGot(parseMail(raw)), () => setError('The e-mail could not be opened.'))
  }, [mail])
  const h = got?.headers
  return (
    <Sheet title={mail.subject || 'E-mail'} onClose={onClose}>
      {error && <div className="error">{error}</div>}
      {!got && !error && <div className="empty">Opening…</div>}
      {got && (
        <div className="full-mail">
          <dl>
            <dt>From</dt><dd>{got.from}</dd>
            {h?.get('to') && <><dt>To</dt><dd>{h.get('to')}</dd></>}
            {h?.get('date') && <><dt>Date</dt><dd>{h.get('date')}</dd></>}
          </dl>
          <pre>{got.full}</pre>
          {got.attachments.length > 0 && <p className="muted">{got.attachments.length} attachment(s), shown in the message.</p>}
        </div>
      )}
    </Sheet>
  )
}

/** Demo mode only (tests): a member's e-mail lands in CHANNEL, as the bridge would post it.
 *  ROOT: it answered something in the channel, so the bridge put it in that thread (kind 1111). */
export function demoMailPost(channel: string, name: string, subject: string, text: string, root?: string) {
  if (!isLocalOnly()) return
  const sk = generateSecretKey()
  const under = root ? all(me()).find((e) => e.id === root) : undefined
  addEvents([
    finalizeEvent({ kind: 0, created_at: Math.floor(Date.now() / 1000) - 60, tags: [], content: JSON.stringify({ name }) }, sk),
    finalizeEvent({
      kind: under ? 1111 : 9, created_at: Math.floor(Date.now() / 1000), content: `**${subject}**\n\n${text}`,
      tags: [['h', channel], ...(under ? [['E', under.id, '', under.pubkey], ['K', String(under.kind)], ['P', under.pubkey], ['e', under.id, '', under.pubkey], ['k', String(under.kind)], ['p', under.pubkey]] : []),
        ['subject', subject], ['mail-original', 'https://blossom.invalid/demo', 'AAAA', 'AAAA'], ['message-id', `<${crypto.randomUUID()}@example.org>`], ['client', 'belfry-mail']],
    }, sk),
  ])
}

/** Demo mode only (tests): a channel NAME of my own with its shared inbox on; its id. */
export async function demoInboxChannel(name: string): Promise<string | undefined> {
  if (!isLocalOnly()) return
  const id = await createChannel(name, '')
  await setInbox(id, true)
  return id
}

// ---- shared inboxes: e-mail threads (core/mailthreads.ts) ---------------------------------
// One row per e-mail thread in the channel; in the thread, each e-mail in its own frame
// (received / sent), the team's replies between them, and one composer that says who gets it.

/** Still used by the message menu (no editing an e-mail): an e-mail from outside, as before. */
export function cardOf(ev: NostrEvent, key?: string) {
  return mailIn({ ev, text: ev.content, media: [], topics: [] }, key)
}
export function sentOf(ev: NostrEvent, key?: string) {
  return mailOut({ ev, text: ev.content, media: [], topics: [] }, key)
}

const Envelope = ({ size = 14 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2" /><path d="m3 7 9 6 9-6" /></svg>
)
const LockIcon = ({ size = 16 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></svg>
)
const SentIcon = ({ size = 13 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 12 20 4l-6 16-3-6-7-2z" /></svg>
)
/** On a team member's message in an e-mail thread: only the team sees it. */
export const TeamOnlyTag = () => <span className="msg-tag tag-team"><LockIcon size={13} />team only</span>
/** On what went out by e-mail: who it went as. */
export const SentAsTag = ({ local }: { local: string }) => <span className="msg-tag tag-out"><SentIcon />sent as {local}@</span>
const STATUS: Record<CardState['status'], string> = { open: 'Open', waiting: 'Answered', closed: 'Closed' }
const UNDO_SECONDS = 8
const who = (t: { name: string; address: string }) => t.name || t.address
const first = (t: { name: string; address: string }) => t.name.split(' ')[0] || t.address
const snippet = (it: MailItem) => plainRefs(mailText(it.m.text, { subject: it.subject }) || (it.m.media.length ? 'a photo or file' : ''), '').replace(/\s+/g, ' ').trim().slice(0, 140)

/** Two letters for someone from outside: "Marie Dubois" → MD, "tom@example.org" → TO. */
export function initials(name: string, address: string): string {
  const words = name.trim().split(/\s+/).filter((w) => /\p{L}/u.test(w))
  if (words.length >= 2) return (words[0][0] + words.at(-1)![0]).toUpperCase()
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase()
  return (address.split('@')[0].replace(/[^\p{L}\p{N}]/gu, '').slice(0, 2) || '?').toUpperCase()
}

/** Someone who wrote from outside: their initials on a neutral disc (they have no profile here). */
export function GuestAvatar({ name, address, size = 36 }: { name: string; address: string; size?: number }) {
  return <div className="avatar guest-av" aria-hidden="true" style={{ width: size, height: size, fontSize: size * 0.36 }}>{initials(name, address)}</div>
}

/** "guest, by e-mail" next to the name of someone who wrote from outside. */
export const GuestMailTag = () => <span className="msg-tag tag-guest"><Envelope size={13} />guest, by e-mail</span>

/** In the channel's feed: one row per e-mail thread, where its latest activity is. It reads like
 *  a message from a guest (Xavier, 2026-11-18): their initials, name, "guest, by e-mail", time,
 *  then the subject and the latest words, and the thread's state under them. */
export function MailRow({ t, open, unread, onOpen, groupId, canAct = false }: { t: MailThread; open: boolean; unread: number; onOpen: () => void; /** CH-92: hovering the row shows Assign to me */ groupId?: string; canAct?: boolean }) {
  const latest = t.mails.at(-1)!
  const n = t.mails.length
  const a = t.state.assignee
  return (
    <div className="mail-row-wrap">
    <button className={'mail-row' + (open ? ' open' : '')} id={'m-' + t.id} onClick={onOpen} aria-label={`E-mail from ${who(t)}: ${t.subject || '(no subject)'}`}>
      <MailFace name={t.name} address={t.address} verified={anyVerified(t.mails)} />
      <span className="mr-main">
        <span className="mr-top">
          <b className="mr-from">{who(t)}</b>
          <GuestMailTag />
          <time>{fmtTime(t.last)}</time>
        </span>
        <span className="mr-subject">{t.subject || '(no subject)'}</span>
        <span className="mr-snip">{latest.dir === 'out' ? 'Sent: ' : ''}{snippet(latest)}</span>
        <span className="mr-meta">
          <span className={'mc-pill ' + t.state.status}>{STATUS[t.state.status]}</span>
          {n} {n === 1 ? 'e-mail' : 'e-mails'}{t.replies ? ` · ${t.replies} ${t.replies === 1 ? 'reply' : 'replies'} in the team` : ''}
          {unread > 0 && <span className="badge lime new-n">{unread} new</span>}
        </span>
        <span className={'mr-who' + (a ? '' : ' nobody')}>{a ? <><Avatar pubkey={a} size={16} /> {a === me() ? 'You have it' : `${displayName(a)} has it`}</> : 'Nobody has it yet'}</span>
      </span>
    </button>
    {canAct && groupId && a !== me() && <Btn className="btn small mr-assign" onClick={() => assignCard(groupId, t.id, me())}>Assign to me</Btn>}
    </div>
  )
}

/** Under the thread's title: who wrote, its state, who has it (CH-92: assigned like a to-do). */
export function MailThreadHead({ t, groupId, canAct }: { t: MailThread; groupId: string; canAct: boolean }) {
  const s = t.state
  return (
    <div className="mail-head">
      <div className="mh-from"><MailFace name={t.name} address={t.address} verified={anyVerified(t.mails)} size={24} /> {t.name ? <>{t.name} <span className="muted">&lt;{t.address}&gt;</span></> : t.address}<BelfryLockButton mail={{ name: t.name ?? '', address: t.address }} />
        {t.lastIn && !t.lastIn.verified && <span className="dm-warn">unverified sender</span>}</div>
      <div className="mh-acts">
        <span className={'mc-pill ' + s.status}>{STATUS[s.status]}</span>
        <span className="mh-has">{s.assignee ? <><Avatar pubkey={s.assignee} size={18} /> {s.assignee === me() ? 'You' : firstOf(s.assignee)}</> : <span className="muted">Nobody yet</span>}</span>
        {canAct && <Btn className="btn ghost small mh-close" onClick={() => setCardStatus(groupId, t.id, s.status === 'closed' ? 'open' : 'closed')}>{s.status === 'closed' ? 'Reopen' : 'Close'}</Btn>}
      </div>
      <WhoHasIt t={t} groupId={groupId} canAct={canAct} />
      <div className="mh-note">Team only: {who(t)} sees only what is sent by e-mail.</div>
    </div>
  )
}

const firstOf = (pk: string) => { const n = displayName(pk); return /’s agent$|'s agent$/.test(n) ? n : n.split(' ')[0] }

/** "Who has it" on an e-mail thread (boards one-shape/mail-assign-thread, -thread-taken, -laptop): nobody:
 *  Assign to me · Assign to…; someone: their face, since when, who assigned it; Take it over · Reassign…
 *  (mine: Reassign…), Unassign. Anyone who can write in the channel may assign it, to anyone in it. */
export function WhoHasIt({ t, groupId, canAct }: { t: MailThread; groupId: string; canAct: boolean }) {
  const s = t.state
  const [picking, setPicking] = useState(false)
  const mine = s.assignee === me()
  const assign = async (pk: string) => { await assignCard(groupId, t.id, pk); setPicking(false) }
  return (
    <div className="who-has-it">
      <div className="whi-title">Who has it</div>
      {s.assignee
        ? <div className="whi-who"><Avatar pubkey={s.assignee} size={32} /><span className="t"><b>{mine ? 'You' : displayName(s.assignee)}</b>
          <small>Has it since {s.since ? fmtWhen(s.since) : '…'}{s.by && s.by !== s.assignee ? ` · assigned by ${s.by === me() ? 'you' : firstOf(s.by)}` : ''}</small></span></div>
        : <div className="whi-who"><span className="whi-nobody" aria-hidden="true" /><span className="t"><b>Nobody has it yet</b><small>Take it, or ask someone</small></span></div>}
      {canAct && <div className="whi-btns">
        {!mine && <Btn className={'btn small' + (s.assignee ? ' ghost' : '')} onClick={() => assign(me())}>{s.assignee ? 'Take it over' : 'Assign to me'}</Btn>}
        <button type="button" className="btn ghost small" aria-expanded={picking} onClick={() => setPicking(!picking)}>{s.assignee ? 'Reassign…' : 'Assign to…'}</button>
        {s.assignee && <Btn className="link whi-unassign" onClick={() => assignCard(groupId, t.id, '')}>Unassign</Btn>}
      </div>}
      {picking && <AssignList groupId={groupId} current={s.assignee} onPick={assign} onClose={() => setPicking(false)} />}
    </div>
  )
}

const fmtWhen = (at: number) => { const d = new Date(at * 1000); return d.toDateString() === new Date().toDateString() ? fmtTime(at) : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) + ' ' + fmtTime(at) }

/** The people an e-mail can be given to (CH-92, board one-shape/mail-assign-laptop): Me first, then the
 *  channel's people and agents, searchable; how many open e-mails each has here. A pick locks the list. */
export function AssignList({ groupId, current, onPick, onClose }: { groupId: string; current?: string; onPick: (pk: string) => Promise<void>; onClose: () => void }) {
  const [q, setQ] = useState('')
  const [busy, setBusy] = useState('')
  const g = group(groupId)
  const counts = new Map<string, number>()
  for (const x of mailThreads(groupId, knownGroupsKey()).list) if (x.state.assignee && x.state.status !== 'closed') counts.set(x.state.assignee, (counts.get(x.state.assignee) ?? 0) + 1)
  const people = [me(), ...[...(g?.members ?? [])].filter((k) => k !== me() && !isGuest(k)).sort((a, b) => displayName(a).localeCompare(displayName(b)))]
  const shown = people.filter((k) => !q.trim() || displayName(k).toLowerCase().includes(q.trim().toLowerCase()) || (k === me() && 'me'.startsWith(q.trim().toLowerCase())))
  return (
    <div className="assign-pop" role="dialog" aria-label="Assign to">
      <input className="input" autoFocus placeholder={`Search people in ${g ? '#' + g.name : 'this channel'}`} value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') onClose() }} />
      <div className="assign-list" role="listbox">
        {shown.slice(0, 60).map((k) => {
          const n = counts.get(k) ?? 0
          return (
            <button key={k} type="button" className={'pick-row' + (current === k ? ' on' : '')} role="option" aria-selected={current === k} disabled={!!busy}
              onClick={async () => { setBusy(k); try { await onPick(k) } finally { setBusy('') } }}>
              <Avatar pubkey={k} size={28} />
              <span className="t"><b>{k === me() ? 'Me' : displayName(k)}</b>{k === me() ? <small>{displayName(k)}</small> : looksLikeAgent(k) ? <small>Agent</small> : n ? <small>Has {n} {n === 1 ? 'e-mail' : 'e-mails'} here</small> : null}</span>
              {busy === k && <small className="muted">Assigning…</small>}
            </button>
          )
        })}
        {!shown.length && <p className="hint" style={{ padding: 10 }}>Nobody here by that name.</p>}
      </div>
    </div>
  )
}

/** Rejected by a send that was undone: the composer takes the text back without an error. */
export const UNDONE = 'undone'

/** The thread's composer, for an e-mail thread (Xavier, 2026-11-18, canvas "Mail-A/B"): a switch
 *  above the text, "Reply to <first name>" (an e-mail from the channel's address; the default for
 *  those who may answer as the channel) or "Comment" (in the thread, members only), the line that
 *  says who gets it, the 8-second Undo of an e-mail and its report. The two ways look apart: the
 *  e-mail is bronze, the comment the text colour. */
export function useMailReply({ t, g, groupId, local, canMail }: { t: MailThread; g?: Group; groupId: string; local: string; canMail: boolean }) {
  const to = t.lastIn
  const [mode, setModeState] = useState<'thread' | 'mail'>(canMail && to ? 'mail' : 'thread')
  const chosen = useRef(false)
  const setMode = (m: 'thread' | 'mail') => { chosen.current = true; setModeState(m) }
  const [countdown, setCountdown] = useState(0)
  const [sentId, setSentId] = useState('')
  const timer = useRef<ReturnType<typeof setInterval> | null>(null)
  const pending = useRef<{ go: () => void; undo: () => void } | null>(null)
  // Re: the e-mail it answers (the latest one received), as mail programs do
  const subject = `Re: ${baseSubject(to?.subject) || t.subject || '(no subject)'}`
  const address = `${local}@${PRIMARY}`
  const r = report(sentId)
  useNow(15_000)
  // UI-66: no answer from the belfry within 2 minutes
  const notConfirmed = r?.status === 'queued' && !!r.sentAt && Date.now() - r.sentAt > MAIL_CONFIRM_MS
  const mail = mode === 'mail' && canMail && !!to
  // leaving the thread during the countdown sends at once: nobody should believe it went when it didn't
  useEffect(() => () => { if (timer.current) { clearInterval(timer.current); pending.current?.go() } }, [])
  useEffect(() => { if (r?.status === 'delivered') { const x = setTimeout(() => setSentId(''), 4000); return () => clearTimeout(x) } }, [r?.status])
  // replying is the default, also once it turns out (the group loaded) that I may
  useEffect(() => { if (!canMail) setModeState('thread'); else if (!chosen.current && to) setModeState('mail') }, [canMail, !!to]) // eslint-disable-line react-hooks/exhaustive-deps

  /** Send TEXT by e-mail after the countdown; resolves once it left this device. */
  const send = (text: string) => new Promise<void>((resolve, reject) => {
    const refs = to?.messageId ? t.refs.filter((x) => x !== to.messageId) : t.refs
    const go = () => sendAsChannel({ channel: groupId, local, channelName: nameOf(groupId), to: to!.address, subject, text, inReplyTo: to!.messageId, references: refs.slice(-10).join(' ') || undefined, cardId: to!.m.ev.id })
    let left = UNDO_SECONDS
    setCountdown(left)
    const stop = () => { if (timer.current) clearInterval(timer.current); timer.current = null; pending.current = null; setCountdown(0) }
    pending.current = { go: () => void go(), undo: () => { stop(); reject(new Error(UNDONE)) } }
    timer.current = setInterval(() => {
      left--
      setCountdown(left)
      if (left > 0) return
      stop()
      go().then((id) => { setSentId(id); resolve() }, reject)
    }, 1000)
  })

  const name = to ? who(to) : who(t)
  const firstName = to ? first(to) : first(t)
  const where = g ? (g.isPod || g.isEvent || g.isProposal ? g.name : '#' + g.name) : nameOf(groupId)
  const line: ReactNode = (
    <div className={'mail-switch-wrap' + (mail ? ' mail' : ' team')}>
      {canMail && to && (
        <div className="seg mail-switch" role="group" aria-label="What you are writing">
          <button type="button" className={mail ? 'on' : ''} aria-pressed={mail} onClick={() => setMode('mail')}><Envelope size={16} /><span>Reply to {firstName}</span></button>
          <button type="button" className={!mail ? 'on' : ''} aria-pressed={!mail} onClick={() => setMode('thread')}><LockIcon /><span>Comment</span></button>
        </div>
      )}
      <div className={'send-to' + (mail ? ' mail' : ' team')} role="status">
        {mail
          ? <span className="st-what">An e-mail from <b>{address}</b> to {name}</span>
          : <span className="st-what">Only {g && followsIt(g) ? 'followers' : 'members'} of {where} see this. <b>{firstName} does not.</b></span>}
      </div>
    </div>
  )
  const toast: ReactNode = countdown > 0
    ? <div className="toast" role="status"><span>Sending to {first(to!)} in {countdown} s</span><button onClick={() => pending.current?.undo()}>Undo</button></div>
    : sentId ? (
      <div className="toast" role="status">
        <span>{r?.status === 'delivered' ? `E-mail sent to ${first(to!)}` : r?.status === 'failed' ? `Not delivered: ${r.details}` : r?.status === 'delayed' ? 'Delayed, the provider retries' : notConfirmed ? `The belfry did not confirm. It may already have gone out to ${first(to!)}.` : 'Sent to the belfry, waiting for its answer'}</span>
        {(r?.status !== 'queued' || notConfirmed) && <button onClick={() => setSentId('')}>OK</button>}
      </div>
    ) : null
  return { mail, line, toast, send, sending: countdown > 0, placeholder: mail ? `Write your e-mail to ${firstName}` : 'Write a comment for the team', signature: channelSignature(nameOf(groupId)) }
}

/** Demo mode only (tests): an e-mail from outside lands in the shared inbox CHANNEL. IN_REPLY_TO:
 *  the Message-ID it answers (a follow-up). Resolves with its own Message-ID. */
export function demoInboxMail(channel: string, from: string, name: string, subject: string, text: string, inReplyTo?: string, verified = true): string | undefined {
  if (!isLocalOnly()) return
  const mid = `<${crypto.randomUUID()}@example.org>`
  addEvents([finalizeEvent({
    kind: 9, created_at: Math.floor(Date.now() / 1000), content: `**${subject}**\n\n${text}`,
    tags: [['h', channel], ['subject', subject], ['mail-original', 'https://blossom.invalid/demo', 'AAAA', 'AAAA'], ['mail-from', from], ['mail-name', name],
      ['message-id', mid], ...(inReplyTo ? [['in-reply-to', inReplyTo], ['references', inReplyTo]] : []), ['belfry-auth', verified ? 'pass' : 'none'], ['client', 'belfry-mail']],
  }, hexToBytes(DEMO_GROUPS))])
  return mid
}
