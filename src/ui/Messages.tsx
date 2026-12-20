import { plainError } from '../core/net'
import { readByConv } from './readline'
import { readReceiptsOff } from '../core/settings'
import { BelfryRow, PullHint, usePullToReveal } from './BelfryEvents'
import { devicesOf, myListDevices } from '../core/enc/runtime'
import { NO_PREVIEW, buildPreviewTags, outsideLink, shownFor } from '../core/linkpreview'
import { encryptedFormat } from '../core/access'
/** Format 3 (the lead): a people conversation that is, or will be, encrypted: no link previews in it. */
const encryptedHere = (conv: string) => (conv.startsWith('n:') || conv.startsWith('m:')) && (encryptedFormat() === 3 || encConvHere(conv))
import { ComposerPreview, OgCard } from './LinkPreview'
import { encConvHere, encFirstAt } from '../core/enc/runtime'
import { AddedCards, EarlierLine } from './EarlierLine'
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type React from 'react'
import { openProfile } from './Profile'
import { LockIcon, MailIcon } from './icons'
import { Markdown } from './markdown'
import { RefText } from './Topics'
import { useFold, FoldRule } from './Fold'
import { RefPreview } from './Refs'
import { endRef } from '../core/refs'
import { LockPathSheet } from './LockPath'
import { BelfryLockButton, OutsideFace, OutsideHead, RequestBar, RequestsRow } from './Outside'
import { outsideHere, looksOutside, lookupOutside, type Lookup } from '../core/outside'
import { isOutside, isRequest, outsideKey, outsideFailWords, outsideReport } from '../core/dm'
import { cancelHeld, heldFailure, heldFor, heldSince, heldWhy, isHeld, retryHeldNow, address, dmSendFacts, discardDm, retryMail, MAIL_CONFIRM_MS, attachmentsOf, dmReactions, reactDm, baseSubject, checkReports, convFor, LookupFailed, convName, isMail, isNewMail, mailAddress, markRead, peers, queueState, report, retryDm, sendDm, thread, threadName, threads, isNotes, notesConv, type Conv, type Dm } from '../core/dm'
import { previewOf, sendDmFiles, personalTodoRumors, sendPersonalTodo } from '../core/dm'
import { anyVerified, MailFace } from './MailFace'
import { MAX_FILE, MAX_FILE_GUEST, bubbles, tooLarge } from '../core/dmfiles'
import { isGuest } from '../core/invite'
import { AttachSheet, DmRecordSheet, FilesBody } from './DmFiles'
import { EmojiSheet, ReactionChips } from './Reactions'
import { displayName, plainRefs, profiles, personalTasks, type Media, type Task } from '../core/model'
import { isPicture, pictureType } from '../core/pictures'
import { useVersion } from '../core/store'
import { me } from '../core/sync'
import { useVisible } from '../core/unread'
import { BELFRY, isOwnDomain, PRIMARY } from '../config'
import { refreshChains } from '../core/sealedrt'
import { LOCKED_LINE, outOfHead, waitingForSibling, anyLockedHere, deviceLines, isSealed, lockedHere, lockedMsg, sealedAt, sharedBy, type DeviceLine, myDevices } from '../core/sealed'
import { AddedBanner, DeviceLineRow, LockButton, LockedBanner, LockedBlock, LockedHereText, ShareHistorySheet, SharedByLine, DoubleLock } from './Sealed'
import { back, Avatar, Btn, up, fmtDay, fmtTime, go, isOpen, Sheet, Form, PersonName, useNow, Pictures, PictureRow } from './common'
import { placesOn } from './Places'
import { useCommunityName } from './community'
import { MarkButton, dayOf, receiptsPart, sendPart, timeOf, type MarkInfo, type StepRow } from './Sending'
import { markFor, notesDevices } from '../core/receiptscore'
import { privEverWrote, privReceiptsIn, privWhenReached } from '../core/privreceipts'
import { manualTries } from '../core/sync'
import { useTyping, WritingBubble, writingListWords, writingWords } from './Typing'
import { cleared, messageSent, onTyping, typed, typingIn, type Place } from '../core/typing'
import { isAgent } from '../core/invite'
import { NewDmTodoSheet, TodoHeadLine, dmTasks, dmTodoFeed } from './DmTodos'
import { convEditLines } from './TodoColumn'

// Direct messages and e-mail in one place (#/dm, #/dm/<conv>): members by NIP-17, anyone else
// by e-mail through the belfry. Your address here is name@domain; mail to it lands here too.

const enc = (c: Conv) => encodeURIComponent(c)

function Who({ conv, size = 40 }: { conv: Conv; size?: number }) {
  if (isOutside(conv)) return <OutsideFace pk={outsideKey(conv)} size={size} />
  if (!isMail(conv)) return <Avatar pubkey={peers(conv)[0]} size={size} />
  return <MailFace address={mailAddress(conv)} name={convName(conv)} verified={anyVerified(thread(conv))} size={size} />
}

/** Where typing applies in CONV: a Nostr conversation with someone else, not e-mail; an encrypted
 *  one too (28572, docs/typing.md §7), not one sealed the older way (none there). */
function typingPlace(conv: Conv): Place | null {
  if (isMail(conv) || (isSealed(conv) && !encConvHere(conv))) return null
  const p = peers(conv).filter((k) => k !== me())
  return p.length ? { peers: p } : null
}
/** Who else writes in CONV now (the list's "writing…", canvas messages/writing-list). */
function typingNow(conv: Conv): string[] {
  const place = typingPlace(conv)
  return place ? typingIn(place, (pk) => thread(conv).reduce((m, d) => (d.from === pk && d.at > m ? d.at : m), 0)) : []
}

export function MessagesList() {
  useVersion()
  const [, tick] = useState(0)
  useEffect(() => onTyping(() => tick((n) => n + 1)), [])
  const [creating, setCreating] = useState(false)
  const all = threads()
  const list = all.filter((t) => !isNotes(t.conv))
  const scroller = useRef<HTMLDivElement>(null)
  const { revealed, pull } = usePullToReveal(scroller)
  return (
    <div className="screen">
      <div className="topbar">
        {/* a place of its own in the Belfry look (the bottom bar's Messages, the left column's row): no ‹ */}
        {!placesOn() && <button className="icon-btn" aria-label="Back" onClick={() => up('c')}>‹</button>}
        <h1>Messages{address() && <small>{address()}</small>}</h1>
        <button className="icon-btn" aria-label="New message" onClick={() => setCreating(true)}>＋</button>
      </div>
      <div className="scroll" ref={scroller}>
        <PullHint pull={pull} />
        {/* your belfry (UI-75): hidden above the list until pulled; pinned while something waits */}
        <BelfryRow revealed={revealed} />
        <AddedBanner />
        <AddedCards />
        {anyLockedHere() && <LockedBanner />}
        <NotesRow last={all.find((t) => isNotes(t.conv))?.last} />
        {outsideHere() && <RequestsRow />}
        {list.length === 0 && (
          <div className="empty">
            No messages yet.<br />
            Members can write to you here, and anyone can e-mail you at <b>{address() || `you@${PRIMARY}`}</b>.
          </div>
        )}
        {list.map((t) => (
          <button key={t.conv} className={'chan dm-row' + (isOpen('dm/' + enc(t.conv)) ? ' sel' : '')} aria-current={isOpen('dm/' + enc(t.conv)) ? 'page' : undefined} onClick={() => go('dm/' + enc(t.conv))}>
            <Who conv={t.conv} size={36} />
            <span className="t">
              <b>{isMail(t.conv) ? threadName(t.conv) : convName(t.conv)}</b>
              {lockedHere(t.conv) ? <small><LockedHereText /></small>
                : typingNow(t.conv).length ? <small className="typing-row writing-text">{writingListWords(typingNow(t.conv), peers(t.conv).length > 1)}</small>
                : <small>{isMail(t.conv) ? `${convName(t.conv)} · ` : ''}{t.last.mine ? 'You: ' : ''}{plainRefs(previewOf(t.last)).split('\n')[0]}</small>}
            </span>
            <span className="dm-meta">
              <time>{fmtTime(t.last.at)}</time>
              {t.unread > 0 && <span className="badge lime">{t.unread}</span>}
            </span>
          </button>
        ))}
        {/* encrypted/new-list: at the bottom, where the oldest conversations are (Xavier, 23 Nov) */}
        <EarlierLine where="list" />
        <div style={{ padding: 16 }}>
          <button className="btn ghost" onClick={() => setCreating(true)}>＋ New message</button>
        </div>
      </div>
      {creating && <NewMessage onClose={() => setCreating(false)} />}
    </div>
  )
}

/** Notes to myself (docs/one-shape.md, board messages/notes-list): always the first row, pinned,
 *  never unread; my own face with the lock when sealed; the last note or "Only you can read these". */
export const NOTES = 'Notes to myself'
export const NOTES_SEALED = 'Encrypted for your own devices. Nobody else can read your notes, not the belfry’s admins either.'
export const NOTES_OPEN = 'Private to your account. Not end-to-end encrypted on this account.'
function NotesRow({ last }: { last?: Dm }) {
  const conv = notesConv()
  const sealed = isSealed(conv)
  return (
    <button className="chan dm-row notes-row" onClick={() => go('dm/' + enc(conv))}>
      <span className="notes-face"><Avatar pubkey={me()} size={36} />{sealed && !encConvHere(conv) && <span className="notes-lock" aria-label="End-to-end encrypted"><LockIcon /></span>}</span>
      <span className="t">
        <b>{NOTES}</b>
        <small>{last ? plainRefs(previewOf(last)).split('\n')[0] : 'Only you can read these'}</small>
      </span>
      <span className="dm-meta">
        {last && <time>{fmtTime(last.at)}</time>}
        <span className="notes-pin" aria-label="Pinned">📌</span>
      </span>
    </button>
  )
}

function NewMessage({ onClose }: { onClose: () => void }) {
  const [to, setTo] = useState('')
  const [error, setError] = useState('')
  const people = useMemo(() => [...profiles().entries()].filter(([pk, p]) => pk !== me() && (p.name || p.nip05))
    .map(([pubkey, p]) => ({ pubkey, name: p.name ?? '', nip05: p.nip05 })), [])
  const q = to.trim().toLowerCase()
  const matches = q ? people.filter((p) => p.name.toLowerCase().includes(q) || p.nip05?.toLowerCase().includes(q)).slice(0, 8) : people.slice(0, 8)
  const open = (c: Conv) => { onClose(); go('dm/' + enc(c)) }
  // messages/outside-new-message: name@another-domain, a domain or an npub: who it is on Nostr, asked of the belfry
  const [nostr, setNostr] = useState<{ q: string; l?: Lookup; err?: string } | null>(null)
  const askable = outsideHere() && looksOutside(q) && !isOwnDomain(q.split('@').pop() ?? '')
  useEffect(() => {
    if (!askable) { setNostr(null); return }
    let live = true
    const t = setTimeout(() => { lookupOutside(q).then((l) => live && setNostr({ q, l }), (e) => live && setNostr({ q, err: e instanceof Error ? e.message : '' })) }, 500)
    return () => { live = false; clearTimeout(t) }
  }, [q, askable])
  const found = nostr && nostr.q === q ? nostr : null
  return (
    <Sheet title="New message" onClose={onClose}>
      <Form onSubmit={async (e) => {
        e.preventDefault()
        let c: Conv | null
        try { c = await convFor(to, people) } catch (err) { setError(err instanceof LookupFailed ? err.message : 'Something went wrong. Try again.'); return }
        if (c) open(c)
        else setError('Type a member’s name, or an e-mail address.')
      }}>
        <label className="field"><span>To</span>
          <input className="input" autoFocus placeholder={outsideHere() ? 'A member, an e-mail or a Nostr address' : 'A member, or an e-mail address'} value={to}
            onChange={(e) => { setTo(e.target.value); setError('') }} autoCapitalize="off" autoCorrect="off" /></label>
        {error && <div className="error">{error}</div>}
        <div className="dm-picks">
          {askable && found?.l && (
            <button type="button" className="chan outside-found" onClick={() => open((found.l!.inside ? 'n:' : 'x:') + found.l!.pubkey)}>
              {found.l.inside ? <Avatar pubkey={found.l.pubkey} size={32} /> : <OutsideFace pk={found.l.pubkey} size={32} />}
              <span className="t"><b>{found.l.name || found.l.nip05 || 'Someone on Nostr'}</b>
                <small>{found.l.inside ? found.l.nip05 : `On Nostr${found.l.nip05 ? ` · ${found.l.nip05}` : ''}`}</small></span>
            </button>
          )}
          {askable && found?.err && <div className="hint outside-found-none">{found.err}</div>}
          {matches.map((p) => (
            <button type="button" key={p.pubkey} className="chan" onClick={() => open('n:' + p.pubkey)}>
              <Avatar pubkey={p.pubkey} size={32} />
              <span className="t"><b>{p.name || p.nip05}</b><small>{p.nip05}</small></span>
            </button>
          ))}
        </div>
        <button className="btn" disabled={!q}>{/@/.test(q) && !isOwnDomain(q.split('@').pop() ?? '') ? 'Write an e-mail' : 'Write'}</button>
      </Form>
    </Sheet>
  )
}

export function MessageThread({ conv }: { conv: Conv }) {
  useVersion()
  const [notesLock, setNotesLock] = useState(false)
  // boards messages/encryption-locked-thread (v84): a device not yet allowed reads no sealed
  // message; what came before the conversation was sealed reads as usual, then the amber block
  const locked = lockedHere(conv)
  const list = thread(conv).filter((d) => !lockedMsg(conv, d.at))
  // format 3: the first key's date, and whether unencrypted messages came before it (the not-before line)
  const firstEnc = conv.startsWith('n:') ? encFirstAt([...peers(conv), me()]) : undefined
  const clearBefore = firstEnc !== undefined && list.some((d) => d.at < firstEnc && !d.sealed && !d.opening)
  let notBeforeShown = false
  const mail = isMail(conv)
  const scroller = useRef<HTMLDivElement>(null)
  const visible = useVisible()
  useEffect(() => { if (visible) markRead(conv) }, [conv, list.length, visible])
  useEffect(() => { if (mail || isOutside(conv)) void checkReports() }, [conv])
  const outside = isOutside(conv)
  useEffect(() => { void refreshChains(conv) }, [conv]) // §4: a sealed conversation opens with fresh heads
  useLayoutEffect(() => { const el = scroller.current; if (el) el.scrollTop = el.scrollHeight }, [list.length])
  const addr = mail ? mailAddress(conv) : ''
  const who = mail ? convName(conv) : ''
  const sub = mail ? (who !== addr ? `${who} · ${addr}` : `E-mail · ${addr}`) : peers(conv).map((p) => profiles().get(p)?.nip05).filter(Boolean).join(', ')
  const title = mail ? (isNewMail(conv) ? `New e-mail to ${who}` : threadName(conv)) : convName(conv)
  const sealed = isSealed(conv)
  const notes = isNotes(conv)
  // Xavier, 24 Nov: Notes' header says how many devices can read it; tapping it opens Who can read this
  const notesDevices = notes ? (encryptedFormat() === 3 ? myListDevices() : myDevices().length) : 0
  // the device lines between the messages, by time (core/sealed.ts; none unless sealed)
  // Messages v35 (Xavier, 7 Dec: "That's the problem of the other person. Not yours."): a one-to-one
  // conversation shows nothing about the other person's devices (only my own lines)
  const oneToOne = !mail && !notes && peers(conv).length === 1
  // messages/writing-dm: "writing…" under the name, a bubble with dots where the message will appear
  const wplace = useMemo(() => typingPlace(conv), [conv])
  const writers = useTyping(wplace)
  const lines = sealed && !locked ? deviceLines(conv).filter((l) => !oneToOne || l.who === me()) : []
  // pictures sent together and their caption are one bubble (dmfiles.ts bubbles)
  const bs = bubbles(list.map((d) => ({ id: d.rid, kind: d.kind, pubkey: d.from, created_at: d.at, group: d.group, d })))
    .map((b) => ({ d: b.files[0]?.d ?? b.caption!.d, files: b.files.map((f) => f.d), caption: b.caption?.d, t: b.at * 1000 }))
  // Notes to myself: my personal to-dos as cards, at the time they were made (CH-102)
  const todoRows = notes ? personalTasks(personalTodoRumors()).map((k) => ({ k, t: k.at * 1000 })) : []
  // a people conversation's to-dos (CH-103): a card when one is made, a line for each step
  const convTodoRows = !notes && !mail && conv.startsWith('n:') ? [...dmTodoFeed(conv), ...convEditLines(conv, dmTasks(conv))].map((x) => ({ x, t: x.at * 1000 })) : []
  const rows: ({ d: Dm; files: Dm[]; caption?: Dm } | { l: DeviceLine } | { k: Task } | { x: { at: number; key: string; node: JSX.Element } })[] = [...bs, ...lines.map((l) => ({ l, t: l.at })), ...todoRows, ...convTodoRows].sort((a, b) => a.t - b.t)
  const [sharing, setSharing] = useState<DeviceLine | null>(null)
  const onShare = (l: DeviceLine) => setSharing(l)
  let day = ''
  let shareRun: string | undefined
  return (
    <div className="screen">
      <div className="topbar">
        <button className="icon-btn" aria-label="Back to Messages" onClick={() => up('dm')}>‹</button>
        {notes
          ? <><span className="notes-face"><Avatar pubkey={me()} size={30} /></span>{sealed ? <button type="button" className="notes-head" aria-label={`Notes to myself, encrypted for your ${notesDevices === 1 ? 'device' : `${notesDevices} devices`}. See who can read this`} onClick={() => setNotesLock(true)}><h1><span className="seal-title">{NOTES}<span className="seal-lock" aria-hidden="true"><DoubleLock size={15} /></span></span>{notesDevices > 0 && <small>Encrypted for your {notesDevices === 1 ? 'device' : `${notesDevices} devices`}</small>}</h1></button>
            : <h1><span className="seal-title">{NOTES}</span></h1>}
            {notesLock && <LockPathSheet kind="e2e" who={readByConv(conv)} onClose={() => setNotesLock(false)} onWho={() => { setNotesLock(false); go('dm/' + enc(conv) + '/lock') }} />}</>
          : outside ? <OutsideHead conv={conv} />
          : !mail && peers(conv).length === 1
          ? <PersonHead pubkey={peers(conv)[0]} sealed={sealed ? conv : undefined} writing={writers.length > 0} conv={conv} />
          : <><Who conv={conv} size={30} /><h1><span className="seal-title">{title}{mail ? <BelfryLockButton conv={conv} /> : sealed && <LockButton conv={conv} />}</span>{writers.length ? <small className="writing-text">{writingWords(writers)}</small> : sub && <small>{sub}</small>}</h1>{!mail && <TodoHeadLine conv={conv} />}</>}
        {mail && !isNewMail(conv) && <button className="icon-btn" aria-label={`New e-mail to ${who}`} title="New e-mail (a new thread)" onClick={() => go('dm/' + enc('m:' + addr))}>＋</button>}
      </div>
      <div className="scroll" ref={scroller}>
        <div className="messages dm-list">
          {notes && <div className="notes-line" role="note">{sealed ? NOTES_SEALED : NOTES_OPEN}</div>}
          {/* encrypted/new-thread, new-asked, new-arrived: above the history of an encrypted conversation */}
          {encConvHere(conv) && <EarlierLine where="thread" />}
          {notes && list.length === 0 && !todoRows.length && !locked && <p className="notes-empty">Write anything you want to keep: ideas, lists, pictures, files.</p>}
          {list.length === 0 && !locked && !notes && <div className="empty">{mail ? `A new e-mail to ${addr}: its subject names the thread. It goes out from ${address() || 'your address here'}; answers land in the thread.` : outside ? 'No messages yet. They travel through your belfry.' : 'No messages yet. Only you two can read them.'}</div>}
          {(() => { notBeforeShown = false; return null })()}
          {rows.map((r) => {
            const t = 'd' in r ? r.d.at * 1000 : 'l' in r ? r.l.at : 'x' in r ? r.x.at * 1000 : r.k.at * 1000
            const dd = fmtDay(new Date(t))
            const sep = dd !== day ? (day = dd) : ''
            if ('x' in r) { shareRun = undefined; return <div key={'x' + r.x.key} className="dm-item dmt-item">{sep && <div className="day" role="separator"><span>{sep}</span></div>}{r.x.node}</div> }
            if ('k' in r) { shareRun = undefined; return <div key={'k' + r.k.id} className="dm-item">{sep && <div className="day" role="separator"><span>{sep}</span></div>}<PersonalTodoCard t={r.k} /></div> }
            if ('l' in r) { shareRun = undefined; return <div key={r.l.id} className="dm-item seal-item">{sep && <div className="day" role="separator"><span>{sep}</span></div>}<DeviceLineRow conv={conv} l={r.l} onShare={onShare} /></div> }
            const d = r.d
            const body = d.opening ? <OpeningItem d={d} /> : r.files.length ? <FilesItem files={r.files} caption={r.caption} /> : <DmItem d={d} head={mail ? title : ''} />
            // §8: a shared history sits in its sharer's block (a left rule), one line above it
            const by = sharedBy(d.rid)
            const opens = !!by && by !== shareRun
            shareRun = by
            const item = <div key={d.rid} className={'dm-item' + (d.mine ? ' mine' : '') + (by ? ' seal-shared' : '')}>{sep && <div className="day" role="separator"><span>{sep}</span></div>}{body}</div>
            // encrypted/not-before: one line where the unencrypted messages end (format 3)
            if (firstEnc !== undefined && !notBeforeShown && d.at >= firstEnc && clearBefore) { notBeforeShown = true; return <Fragment key={d.rid}><div className="dm-item seal-item"><div className="not-before" role="note">Messages after this are encrypted. Earlier ones are not.</div></div>{item}</Fragment> }
            return opens ? <Fragment key={d.rid}><div className="dm-item seal-item"><SharedByLine who={by} /></div>{item}</Fragment> : item
          })}
          {locked && <LockedBlock since={sealedAt(conv) || Date.now()} />}
          {!locked && <WritingBubble place={wplace} faces={!oneToOne} />}
        </div>
      </div>
      {locked || outOfHead(conv) ? <div className="seal-nocompose">{LOCKED_LINE}</div>
        : waitingForSibling(conv) ? <div className="seal-nocompose seal-waiting" role="status"><span className="spinner" aria-hidden="true" /> Waiting for another of your devices…</div>
        : outside && !outsideHere() ? <div className="seal-nocompose">Messages to people outside are off on this belfry.</div>
        : outside && isRequest(conv) ? <RequestBar conv={conv} />
        : <DmComposer conv={conv} needsSubject={isNewMail(conv)} />}
      {sharing && <ShareHistorySheet conv={conv} l={sharing} onClose={() => setSharing(null)} />}
    </div>
  )
}

// The thread's header already names its subject: a bubble shows one only when it differs
// (Xavier, 2026-11-11: "Don't repeat the subject of emails in each message").
const sameSubject = (a?: string, b?: string) => baseSubject(a).toLowerCase().replace(/\s+/g, ' ') === baseSubject(b).toLowerCase().replace(/\s+/g, ' ')

/** Board home/conversation (2026-11-19): the other person's face and name at the top, a tap
 *  pushes their profile. */
function PersonHead({ pubkey, sealed, writing = false, conv }: { pubkey: string; sealed?: Conv; writing?: boolean; conv?: Conv }) {
  const name = displayName(pubkey)
  const head = (
    <button className="dm-person" aria-label={`Open ${name}’s profile`} onClick={() => openProfile(pubkey)}>
      <Avatar opens pubkey={pubkey} size={34} />
      <span className="n"><PersonName pubkey={pubkey} /> <span className="chev" aria-hidden="true">›</span>{writing && <small className="writing-text">writing…</small>}</span>
    </button>
  )
  // board messages/encryption-thread: the small lock by the name opens the Encryption screen
  const todos = conv ? <TodoHeadLine conv={conv} /> : null
  return sealed || todos ? <span className="dm-person-wrap">{head}{sealed && <LockButton conv={sealed} />}{todos}</span> : head
}

/** A message and, under it on its side, its reactions (the same chips as in channels). A hold or
 *  a right-click on the bubble opens the reactions row; e-mail has none. */
/** encrypted/state-fetching: a message not opened yet; offline: when it opens. It opens by itself. */
function OpeningItem({ d }: { d: Dm }) {
  const online = typeof navigator === 'undefined' || navigator.onLine
  return <div className="dm-bubble dm-opening" role="status"><span className="spinner" aria-hidden="true" /> {online ? 'Opening this message…' : 'Opens when you’re back online'}<time>{fmtTime(d.at)}</time></div>
}

function DmItem({ d, head }: { d: Dm; head: string }) {
  const [picking, setPicking] = useState(false)
  const can = d.kind !== 1301 && !isOutside(d.conv) && !d.pending && !d.failed // no reactions outside (docs/outside-messages.md)
  const t = useRef<ReturnType<typeof setTimeout> | null>(null)
  const clear = () => { if (t.current) clearTimeout(t.current); t.current = null }
  const hold = can ? {
    onPointerDown: (e: React.PointerEvent) => { if (e.pointerType === 'mouse') return; clear(); t.current = setTimeout(() => setPicking(true), 500) },
    onPointerUp: clear, onPointerLeave: clear, onPointerCancel: clear, onPointerMove: (e: React.PointerEvent) => { if (Math.abs(e.movementY) > 4) clear() },
    onContextMenu: (e: React.MouseEvent) => { if ((e.target as HTMLElement).closest('a')) return; e.preventDefault(); clear(); setPicking(true) },
  } : {}
  return (
    <>
      <Bubble d={d} head={head} hold={hold} />
      {d.kind !== 1301 && <DmReactions d={d} picking={picking} setPicking={setPicking} />}
    </>
  )
}

/** Files sent together (one group, canvas v104 messages/attach-thread): the pictures and files,
 *  the caption under them, the time and how the sending goes; reactions on the first file. */
function FilesItem({ files, caption }: { files: Dm[]; caption?: Dm }) {
  const [picking, setPicking] = useState(false)
  const all = caption ? [...files, caption] : files
  const capFold = useFold(caption?.text ?? '') // MSG-111
  const d = files[0]
  const state = all.find((x) => x.failed) ?? all.find((x) => x.pending || queueState(x).waiting) ?? d
  return (
    <>
      <div className={'dm dm-files-bubble' + (d.mine ? ' mine' : '') + (state.pending ? ' pending' : '')}
        onContextMenu={(e) => { if (isOutside(d.conv) || d.pending || d.failed || (e.target as HTMLElement).closest('a, button, audio')) return; e.preventDefault(); setPicking(true) }}>
        {!d.mine && peers(d.conv).length > 1 && <div className="dm-who">{displayName(d.from)}</div>}
        <FilesBody files={files} />
        {capFold ? <><RefText text={capFold.head} className="dm-text" />{capFold.open && <><FoldRule /><RefText text={capFold.rest} className="dm-text" /></>}{capFold.more}</> : caption?.text && <RefText text={caption.text} className="dm-text" />}
        <div className="dm-foot">
          <time>{fmtTime(d.at)}</time>
          {d.mine && <DmState d={state} group={all} />}
          {d.clear && <span className="dm-state">Not encrypted</span>}
          {d.mine && d.notTo?.length ? <span className="dm-state">{d.notTo.map((p) => displayName(p)).join(', ')} won’t get this</span> : null}
        </div>
      </div>
      <DmReactions d={d} picking={picking} setPicking={setPicking} />
    </>
  )
}

function Bubble({ d, head, hold }: { d: Dm; head: string; hold: React.HTMLAttributes<HTMLDivElement> }) {
  const r = d.mine ? report(d.emailId) : undefined
  const end = d.kind === 1301 ? undefined : endRef(d.text) // a reference at the end: its preview box
  // MSG-111: folded at its `---` line (never an e-mail: there it is a signature's line)
  const fold = useFold(d.kind === 1301 ? '' : d.text)
  const words = (t: string) => { const e = endRef(t); return e ? <>{e.rest && <RefText text={e.rest} className="dm-text" />}<RefPreview r={e.ref} /></> : t ? <RefText text={t} className="dm-text" /> : null }
  // an outside page: its preview (channels/og-dm), never in a sealed conversation: asking would tell the belfry
  // which links were sent in it (the lead's ruling, 23 Nov)
  // from its tags only (v2: nothing fetched; a sealed or encrypted one's picture comes encrypted)
  const og = d.kind === 14 || d.kind === 4 ? shownFor(d.text, d.tags) : null
  return (
    <div className={'dm' + (d.mine ? ' mine' : '') + (d.pending ? ' pending' : '')} {...hold}>
      {!d.mine && d.kind !== 1301 && peers(d.conv).length > 1 && <div className="dm-who">{displayName(d.from)}</div>}
      {d.kind === 1301 && d.subject && !sameSubject(d.subject, head) && <div className="dm-subject">{d.subject}</div>}
      {d.kind === 1301 ? (d.text ? <Markdown text={d.text} className="dm-text" /> : <div className="dm-text">{d.attachments?.length ? '' : '(empty)'}</div>)
        : fold ? words(fold.head)
        : end ? <>{end.rest && <RefText text={end.rest} className="dm-text" />}<RefPreview r={end.ref} /></>
        : d.text ? <RefText text={d.text} className="dm-text" /> : <div className="dm-text">(empty)</div>}
      {d.attachments && d.attachments.length > 0 && <Attachments d={d} />}
      {fold?.open && <><FoldRule />{words(fold.rest)}</>}
      {fold?.more}
      {og && <OgCard shown={og} />}
      <div className="dm-foot">
        <time>{fmtTime(d.at)}</time>
        {d.mine && <DmState d={d} r={r} />}
        {d.clear && <span className="dm-state">Not encrypted</span>}
        {d.mine && d.notTo?.length ? <span className="dm-state">{d.notTo.map((p) => displayName(p)).join(', ')} won’t get this</span> : null}
        {d.kind === 1301 && !d.mine && !d.verified && <span className="dm-warn" title="The sender's provider did not prove this address (no DKIM or SPF)">unverified sender</span>}
      </div>
    </div>
  )
}

// reactions (#issues 2026-11-15): e-mail has none, a message still in the outbox not yet
function DmReactions({ d, picking, setPicking }: { d: Dm; picking: boolean; setPicking: (on: boolean) => void }) {
  if (isOutside(d.conv)) return null // a message to or from outside has no reactions: no button, no picker
  const rx = dmReactions(d.rid)
  const off = !!d.pending || !!d.failed
  return (
    <>
      <ReactionChips chips={rx.map((r) => ({ emoji: r.emoji, who: r.who, mine: !!r.mine }))} disabled={off}
        onToggle={(emoji) => { const r = rx.find((x) => x.emoji === emoji); void reactDm(d, emoji, r?.mine) }}
        onAdd={off ? undefined : () => setPicking(true)} />
      {picking && <EmojiSheet onClose={() => setPicking(false)} isOn={(e) => rx.some((r) => r.emoji === e && r.mine)}
        onPick={(e) => { const r = rx.find((x) => x.emoji === e); void reactDm(d, e, r?.mine) }} />}
    </>
  )
}

/** A message held on this device until it can be decided sealed or not (docs/sealed.md §6): after
 *  a minute it says why; Cancel takes it back into the composer. */
function HeldState({ d }: { d: Dm }) {
  const now = useNow(15_000)
  const long = now * 1000 - heldSince(d.rid) > 60_000 // useNow: seconds
  const [sent, setSent] = useState(false)
  // canvas v98 messages/encryption-held: one grey line under the faded bubble, never a technical reason
  const failed = heldFailure(d.rid), who = heldFor(d.rid), why = heldWhy(d.rid)
  // format 3 (encrypted/state-held): why it couldn't be encrypted, with Try again
  const line = failed ? `Not sent: ${failed}`
    : why ? why
    // Messages v41 (the lead, 7 Dec, ENC-29): no internals; a person with no head yet, or a belfry out of reach
    : who ? `Not sent yet: ${displayName(who)} can’t receive encrypted messages yet.`
    : long ? 'Not sent yet: the belfry can’t be reached.'
    : 'Saved · waiting for the connection'
  if (sent) return <span className="dm-state">Already sent</span>
  return (
    <span className="dm-state queued">
      {line}{' · '}
      {why && !failed && <><Btn className="link" onClick={() => retryHeldNow()}>Try again</Btn>{' · '}</>}
      <button className="link" onClick={async () => {
        const text = await cancelHeld(d.rid)
        if (text === null) { setSent(true); setTimeout(() => setSent(false), 2000); return } // the send won: "Already sent" for two seconds
        window.dispatchEvent(new CustomEvent('belfry-compose', { detail: { conv: d.conv, text } }))
      }}>Cancel</button>
    </span>
  )
}

/** Where my message stands (MSG-80 / MSG-81): one mark after the time, the details from the mark.
 *  Held or out-of-head messages keep their own line (they are not sends yet). GROUP: the files and
 *  caption sent together (one mark, one Try again for all). */
function DmState({ d, r, group }: { d: Dm; r?: ReturnType<typeof report>; group?: Dm[] }) {
  useMailClock(d, r)
  const q = queueState(d)
  // out of my head: what was typed or queued before stays here, never sent, with the locked line's words
  if ((d.pending || q.waiting) && outOfHead(d.conv)) return <span className="dm-state queued">{LOCKED_LINE}</span>
  if ((d.pending || q.waiting) && isHeld(d.rid)) return <HeldState d={d} />
  return <MarkButton info={() => dmMarkInfo(d, r, group)} />
}

/** Notes to myself (MSG-106, receipts.md §3): my other devices' receipts, per device (the signer of the
 *  receipt's seal), the device that sealed the note never counting. Two grey = at least one other device
 *  has it, blue = at least one has shown it (never off: my own devices); one tick while none has, and
 *  always with one device or a note whose device isn't known (format 1, sent before this). Only devices on my
 *  current list count. */
function notesTicks(d: Dm, sentRow: StepRow, arrived: StepRow): Omit<MarkInfo, 'what'> {
  const rs = privReceiptsIn(d.conv)
  // only devices on my current list (a removed device, or one a stale list named, never counts)
  // the mark is the shared rule (receiptscore markFor, vectors/receipt-copies.json "notes")
  const input = { where: 'note' as const, sent: 'ok' as const, at: d.at, others: [], receipts: rs, sent_by: d.dev, my_devices: devicesOf(me())?.devices ?? [] }
  const devs = notesDevices(input)
  const got = devs.filter((k) => rs[k].delivered >= d.at)
  const shown = devs.filter((k) => typeof rs[k].read === 'number' && (rs[k].read as number) >= d.at)
  if (!devs.length) return { mark: 'one', title: 'At the belfry', steps: [sentRow, arrived] }
  const first = (ks: string[], w: 'd' | 'r') => Math.min(...ks.map((k) => privWhenReached(d.conv, k, d.at, w) ?? d.at)) * 1000
  const dStep: StepRow = got.length ? { label: 'On another of your devices', done: true, at: first(got, 'd') } : { label: 'On another of your devices' }
  const rStep: StepRow = shown.length ? { label: 'Shown on another of your devices', done: true, at: first(shown, 'r') } : { label: 'Shown on another of your devices' }
  const mark = markFor(input) as 'blue' | 'two' | 'one'
  return { mark, title: mark === 'blue' ? 'Shown on another device' : mark === 'two' ? 'On another device' : 'At the belfry', steps: [sentRow, arrived, dStep, rStep] }
}

/** The mark of my private message or e-mail, from what this device knows (part 1 of the ticks: the
 *  relay's OK, the belfry's 7679 report, failures; the others' 8576 receipts). */
export function dmMarkInfo(d: Dm, r?: ReturnType<typeof report>, group?: Dm[]): MarkInfo {
  const all = group ?? [d]
  const sent = d.at * 1000
  const mail = d.kind === 1301
  const note = isNotes(d.conv)
  const others = peers(d.conv).filter((p) => p !== me())
  const to = mail ? (convName(d.conv) || mailAddress(d.conv)) : others.length === 1 ? displayName(others[0]) : convName(d.conv)
  const what = (note ? 'Note to myself' : mail ? `E-mail to ${to}` : `Message to ${to}`) + ' · ' + dayOf(sent)
  const first = others.length === 1 && !mail ? displayName(others[0]).split(' ')[0] : ''
  const toWho = mail ? ` to ${to}` : first ? ` to ${first}` : ''
  const byWho = mail ? ` by ${to}` : first ? ` by ${first}` : ''
  const sentRow: StepRow = { label: 'Sent', at: sent, done: true }
  const q = queueState(d)
  if (d.failed || d.pending || q.waiting) {
    const f = dmSendFacts(d, !navigator.onLine)
    const part = sendPart(f)
    const steps: StepRow[] = [sentRow, part.step]
    if (!note) steps.push({ label: 'Delivered' + toWho })
    if (!note && part.mark === 'clock') steps.push({ label: (mail ? 'Opened' : 'Read') + byWho })
    return { mark: part.mark, title: part.mark === 'failed' ? 'Not sent' : 'Not sent yet', what, steps, facts: f, manual: manualTries(d.rid),
      onRetry: () => { for (const x of all) void retryDm(x) }, onDiscard: () => { for (const x of all) void discardDm(x.rid) } }
  }
  const arrived: StepRow = { label: mail ? 'The belfry got it' : 'Arrived at the belfry', at: sent, done: true }
  // outside (docs/outside-messages.md §4): one tick = the belfry took it, two grey = an outside relay
  // accepted it; never read (no receipts outside); failed: "!" with fixed words for its code
  if (isOutside(d.conv)) {
    const o = outsideReport(d.rid)
    const outWhat = `Message to ${convName(d.conv)} · ${dayOf(sent)}`
    const relayed: StepRow = { label: 'Sent to their relays' }
    const notRead: StepRow = { label: 'Read', sub: 'Read receipts are not sent outside' }
    if (o?.status === 'delivered') return { mark: 'two', title: 'Sent to their relays', what: outWhat, steps: [sentRow, arrived, { ...relayed, done: true, value: '' }, notRead] }
    if (o?.status === 'failed') return { mark: 'failed', title: 'Not sent', what: outWhat, steps: [sentRow, arrived, { label: outsideFailWords(o.details), bad: true }], onDiscard: () => void discardDm(d.rid) }
    return { mark: 'one', title: 'Arrived at the belfry', what: outWhat, steps: [sentRow, arrived, { ...relayed, value: 'waiting' }, notRead] }
  }
  if (note) return { what, ...notesTicks(d, sentRow, arrived) }
  // the others' private receipts (8576, receipts.md §3): Delivered / Read, People in a group conversation
  if (!mail) return { what, ...receiptsPart({ where: 'people', at: d.at, others, agents: others.filter(isAgent), members: others.length + 1, name: displayName,
    src: { rs: privReceiptsIn(d.conv), when: (k, at, w) => privWhenReached(d.conv, k, at, w), everWrote: (k) => privEverWrote(d.conv, k) } }, sentRow, arrived) }
  // an e-mail: the belfry's report (UI-69; docs/receipts.md §4, 439d45b): delivered = two grey (a provider's
  // refusal of some recipients on the Delivered step); failed = !, "Refused by X's mail" with its words, Discard
  // and Copy details only (the same event again changes nothing); delayed keeps one tick with its words; no
  // answer within 2 minutes stays at one tick, "The belfry has not confirmed yet", Try again (the same event) · Discard
  const opened: StepRow = readReceiptsOff() ? { label: 'Opened', sub: 'Read receipts are off' } : { label: 'Opened' + byWho }
  const got: StepRow = { label: 'The belfry got it', at: sent, done: true }
  const mailWhat = `E-mail to ${to}${to !== mailAddress(d.conv) && mailAddress(d.conv) ? ` (${mailAddress(d.conv)})` : ''} · ${dayOf(sent)}`
  if (r?.status === 'delivered') return { mark: 'two', title: 'Delivered', what: mailWhat, steps: [sentRow, got, { label: 'Delivered' + toWho, done: true, value: '', sub: /^not delivered to/i.test(r.details || '') ? r.details : undefined }, opened] }
  if (r?.status === 'failed') return { mark: 'failed', title: 'Not sent', what: mailWhat, steps: [sentRow, got, { label: `Refused by ${to}’s mail`, sub: r.details || undefined, bad: true, value: r.sentAt ? timeOf(r.sentAt) : undefined }],
    tries: r.sends ?? 1, manual: manualTries(d.rid), onDiscard: () => void discardDm(d.rid),
    details: mailDetails('refused by the mail provider', r.details) }
  const late = r?.status !== 'delayed' && !!r?.sentAt && Date.now() - r.sentAt > MAIL_CONFIRM_MS
  if (late) return { mark: 'one', title: 'The belfry got it', what: mailWhat, actions: true, steps: [sentRow, got, { label: `Delivered to ${to}’s mail`, sub: 'The belfry has not confirmed yet' }, opened],
    tries: r!.sends ?? 1, manual: manualTries(d.rid), onRetry: () => void retryMail(d), onDiscard: () => void discardDm(d.rid),
    discardWarn: `It may already have gone out to ${to}. Discard only removes it here.`, details: mailDetails('the belfry has not confirmed yet', 'no answer within 2 minutes') }
  return { mark: 'one', title: 'The belfry got it', what: mailWhat, steps: [sentRow, got, { label: 'Delivered' + toWho, sub: r?.status === 'delayed' ? r.details || 'Delayed, retrying' : undefined, value: 'waiting' }, opened] }
}

const mailDetails = (state: string, words?: string) => [`Belfry chat · ${location.host}`, `an e-mail: ${state}`, ...(words ? [`Its words: ${words}`] : []), `Copied ${new Date().toISOString()}`].join('\n')

/** An e-mail of mine waits for the belfry's answer for 2 minutes (UI-69): the mark turns into a ! then. */
function useMailClock(d: Dm, r?: ReturnType<typeof report>) {
  const active = d.kind === 1301 && r?.status === 'queued'
  const [, tick] = useState(0)
  useEffect(() => {
    if (!active) return
    const i = setInterval(() => tick((n) => n + 1), 15_000)
    return () => clearInterval(i)
  }, [active])
}

/** An e-mail's files (canvas v179 messages/email-pictures): its pictures in the message, after the
 *  text and in the e-mail's order (pictures put inline in an HTML mail too), read from the MIME on
 *  this device (the wrap, or the large copy decrypted from the file server, as Full e-mail does);
 *  then the other files as rows that save them. A picture that can't be read: its file row. */
function Attachments({ d }: { d: Dm }) {
  const [busy, setBusy] = useState(-1)
  const list = d.attachments!
  const picIdx = list.flatMap((a, i) => (isPicture(a.type, a.name) ? [i] : []))
  const [urls, setUrls] = useState<Record<number, string> | null>(null)
  const [unread, setUnread] = useState(false)
  useEffect(() => {
    if (!picIdx.length) return
    let on = true
    const made: string[] = []
    attachmentsOf(d).then((parts) => {
      if (!on) return
      const got: Record<number, string> = {}
      for (const i of picIdx) {
        const a = parts[i]
        if (!a?.data.length) continue
        const u = URL.createObjectURL(new Blob([a.data as BlobPart], { type: pictureType(a.type, a.name) }))
        made.push(u); got[i] = u
      }
      setUrls(got)
    }, () => on && setUnread(true))
    return () => { on = false; made.forEach((u) => URL.revokeObjectURL(u)) }
  }, [d.rid]) // eslint-disable-line react-hooks/exhaustive-deps
  const open = async (i: number) => {
    setBusy(i)
    try {
      const a = (await attachmentsOf(d))[i]
      if (!a) return
      const url = URL.createObjectURL(new Blob([a.data as BlobPart], { type: a.type }))
      const link = Object.assign(document.createElement('a'), { href: url, download: a.name })
      link.click()
      setTimeout(() => URL.revokeObjectURL(url), 60_000)
    } catch { /* the row stays; tapped again, tried again */ } finally { setBusy(-1) }
  }
  const asMedia = (i: number, url: string): Media => ({ url, mime: pictureType(list[i].type, list[i].name), name: list[i].name, size: list[i].size })
  const shown = urls ? picIdx.filter((i) => urls[i]) : []
  const missing = unread ? picIdx : urls ? picIdx.filter((i) => !urls[i]) : []
  const at = (m: Media) => shown.find((i) => urls![i] === m.url) ?? -1
  return (
    <div className="dm-files">
      {picIdx.length > 0 && !urls && !unread && <div className="dm-pic one" style={{ aspectRatio: '4 / 3' }} aria-label="Opening the pictures"><span className="dm-pic-wait" aria-hidden="true" /></div>}
      <Pictures pics={shown.map((i) => asMedia(i, urls![i]))} onSave={(m) => { const i = at(m); if (i >= 0) void open(i) }} />
      {missing.map((i) => <PictureRow key={i} m={asMedia(i, '')} busy={busy === i} onSave={() => void open(i)} />)}
      {list.map((a, i) => picIdx.includes(i) ? null : (
        <button key={i} className="dm-file" onClick={() => void open(i)}>📎 {a.name} <small>{busy === i ? '…' : kb(a.size)}</small></button>
      ))}
    </div>
  )
}

const kb = (n: number) => (n > 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} kB`)

function DmComposer({ conv, needsSubject }: { conv: Conv; needsSubject: boolean }) {
  const [text, setText] = useState('')
  // the first outside link: its preview above the field, ✕ = sent without one (channels/og-composer)
  const dmLink = isMail(conv) || isSealed(conv) || encryptedHere(conv) ? undefined : outsideLink(text) // (none in a sealed or encrypted conversation)
  const [droppedLink, setDroppedLink] = useState('')
  const [subject, setSubject] = useState('')
  const [error, setError] = useState('')
  const [files, setFiles] = useState<File[]>([])
  const [menu, setMenu] = useState(false)
  const [recording, setRecording] = useState(false)
  const [todo, setTodo] = useState(false)
  const [busy, setBusy] = useState(false)
  const ta = useRef<HTMLTextAreaElement>(null)
  // a held message cancelled: its text back here
  useEffect(() => {
    const on = (e: Event) => { const d = (e as CustomEvent<{ conv: string; text: string }>).detail; if (d.conv === conv && d.text) { setText(d.text); ta.current?.focus() } }
    window.addEventListener('belfry-compose', on)
    return () => window.removeEventListener('belfry-compose', on)
  }, [conv])
  const canFiles = !isMail(conv)
  // typing indicators (docs/typing.md): Nostr conversations with someone else, not e-mail
  // none in a sealed conversation for now (docs/typing.md): nothing sent, nothing shown
  const tpeers = useMemo<Place | null>(() => { const p = peers(conv).filter((k) => k !== me()); return p.length ? { peers: p } : null }, [conv])
  const tplace = isSealed(conv) && !encConvHere(conv) ? null : tpeers // an encrypted conversation: 28572 (§7)
  const previews = useMemo(() => files.map((f) => (f.type.startsWith('image/') ? URL.createObjectURL(f) : '')), [files])
  useEffect(() => () => previews.forEach((u) => u && URL.revokeObjectURL(u)), [previews])
  useLayoutEffect(() => {
    const el = ta.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = Math.min(el.scrollHeight, 160) + 'px'
  }, [text])
  const add = (more: File[]) => {
    const max = isGuest(me()) ? MAX_FILE_GUEST : MAX_FILE
    if (more.some((f) => f.size > max)) { setError(tooLarge(max)); more = more.filter((f) => f.size <= max) }
    else setError('')
    if (more.length) setFiles((now) => [...now, ...more])
  }
  const send = async () => {
    const t = text.trim()
    const np = !!dmLink && droppedLink === dmLink
    setDroppedLink('')
    if (busy || (!t && !files.length)) return
    setError('')
    if (tplace) messageSent(tplace)
    if (files.length) {
      // pictures and files, the text as their caption (canvas v104)
      setBusy(true)
      const sending = files
      setFiles([]); setText('')
      try { await sendDmFiles(conv, sending.map((file) => ({ file })), t) } catch (e) { setFiles(sending); setText(t); setError(plainError(e)) } finally { setBusy(false) }
      return
    }
    setText('')
    if (needsSubject && !subject.trim()) { setText(t); setError('Give it a subject: it names the thread.'); return }
    try {
      const lk = dmLink
      const pv = !lk ? [] : np ? [NO_PREVIEW] : await Promise.race([buildPreviewTags(lk).catch(() => []), new Promise<string[][]>((r) => setTimeout(() => r([]), 10_000))])
      const target = await sendDm(conv, t, needsSubject ? subject : undefined, pv)
      setSubject('')
      if (target && target !== conv) go('dm/' + enc(target)) // a new e-mail: its thread
    } catch (e) {
      setText(t); setError(plainError(e))
    }
  }
  return (
    <>
    <div className="composer" onDragOver={(e) => { if (canFiles && e.dataTransfer.types.includes('Files')) e.preventDefault() }}
      onDrop={(e) => { if (!canFiles || !e.dataTransfer.files.length) return; e.preventDefault(); add([...e.dataTransfer.files]) }}>
      {error && <div className="error" style={{ margin: '0 4px 6px' }}>{error}</div>}
      {needsSubject && <input className="input dm-subject-input" placeholder="Subject" value={subject} onChange={(e) => setSubject(e.target.value)} />}
      {files.length > 0 && (
        <div className="comp-files">
          {files.map((f, i) => (
            <span key={i} className="comp-file">
              {previews[i] ? <img src={previews[i]} alt="" /> : <span className="dm-filebadge">{(f.name.split('.').pop() || 'file').slice(0, 4).toUpperCase()}</span>}
              <button type="button" aria-label={`Remove ${f.name}`} onClick={() => setFiles(files.filter((_, j) => j !== i))}>×</button>
            </span>
          ))}
        </div>
      )}
      {dmLink && droppedLink !== dmLink && <ComposerPreview url={dmLink} onDrop={() => setDroppedLink(dmLink)} />}
      <div className="bar">
        {canFiles && <button type="button" className="plus" aria-label="Add a picture, a file or a recording" onClick={() => setMenu(true)}>＋</button>}
        <textarea ref={ta} rows={1} placeholder={isMail(conv) ? (needsSubject ? 'Write an e-mail' : 'Reply by e-mail') : files.length ? 'Add a caption' : isNotes(conv) ? 'Note to myself' : 'Message'} value={text}
          onChange={(e) => { const v = e.target.value; setText(v); if (tplace) { if (v.trim()) typed(tplace, v); else cleared(tplace) } }}
          onPaste={(e) => { const pasted = canFiles ? [...e.clipboardData.files] : []; if (!pasted.length) return; if (!e.clipboardData.getData('text/plain')) e.preventDefault(); add(pasted) }}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && matchMedia('(pointer: fine)').matches) { e.preventDefault(); void send() } }} />
        <button className="send" aria-label="Send" aria-busy={busy || undefined} disabled={busy || (!text.trim() && !files.length)} onClick={() => void send()}>↑</button>
      </div>
      {menu && <AttachSheet onFiles={add} onRecord={() => setRecording(true)} onClose={() => setMenu(false)} onTodo={conv.startsWith('n:') && !isNotes(conv) && peers(conv).length > 0 ? () => setTodo(true) : undefined} />}
      {todo && <NewDmTodoSheet conv={conv} onClose={() => setTodo(false)} />}
      {recording && <DmRecordSheet conv={conv} onClose={() => setRecording(false)} onSend={(file, seconds) => sendDmFiles(conv, [{ file, duration: seconds }])} />}
    </div>
    </>
  )
}

/** A personal to-do in Notes to myself (CH-102, encrypted.md §30): its ring ticks it off (or back), its title,
 *  "Just me · To-do", its comments under it. */
function PersonalTodoCard({ t }: { t: Task }) {
  const toggle = () => sendPersonalTodo(2101, [['e', t.id], ['action', t.done ? 'undone' : 'done']])
  return (
    <div className={'ptodo' + (t.done ? ' done' : '') + (t.pending ? ' pending' : '')}>
      <Btn className={'check' + (t.done ? ' on' : '')} aria-label={t.done ? `Mark “${t.title}” as not done` : `Mark “${t.title}” as done`} aria-pressed={t.done} onClick={toggle}>{t.done ? '✓' : ''}</Btn>
      <span className="t"><b>{t.title}</b><small>Just me · To-do{t.comments.length ? ` · ${t.comments.length} ${t.comments.length === 1 ? 'note' : 'notes'}` : ''}</small>
        {t.comments.map((c, i) => <span key={i} className="ptodo-c">{c.text}</span>)}</span>
    </div>
  )
}
