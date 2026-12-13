// Outside messages (docs/outside-messages.md; Messages v67 boards messages/outside-*): someone on any
// Nostr app, carried by the belfry. Lock pair A: members keep the usual lock; through the belfry, a
// filled lock with the belfry mark, at the top of the conversation only; a tap opens its sheet.
import { useEffect, useRef, useState } from 'react'
import type React from 'react'
import { decideOutside, outsidePeople } from '../core/settings'
import { outsideProfile, outsideName, readOutsideSwitch, setOutsideSwitch, type OutsideSwitch } from '../core/outside'
import { convName, isOutside, outsideKey, requests, thread, type Conv, type Thread } from '../core/dm'
import { useVersion } from '../core/store'
import { useCommunityName } from './community'
import { Btn, fmtTime, go, Sheet, SwitchRow, up } from './common'

const enc = encodeURIComponent

/** The face of an outside person: their picture through the belfry, or their first letter. */
export function OutsideFace({ pk, size = 36 }: { pk: string; size?: number }) {
  const p = outsideProfile(pk)
  const [broken, setBroken] = useState(false)
  const name = outsideName(pk)
  if (p?.picture && !broken) return <img className="avatar outside-face" src={p.picture} alt="" width={size} height={size} style={{ width: size, height: size }} referrerPolicy="no-referrer" onError={() => setBroken(true)} />
  return <span className="avatar outside-face letter" aria-hidden="true" style={{ width: size, height: size, fontSize: size * 0.42 }}>{(name.match(/\p{L}|\p{N}/u)?.[0] ?? '?').toUpperCase()}</span>
}

/** The belfry's filled lock (pair A): through your belfry, not end to end. */
export function BelfryLock({ size = 13 }: { size?: number }) {
  return (
    <svg className="belfry-lock" width={size} height={size} viewBox="0 0 16 16" aria-hidden="true">
      <path d="M4.5 7V5a3.5 3.5 0 0 1 7 0v2" fill="none" stroke="currentColor" strokeWidth="1.6" />
      <rect x="2.5" y="7" width="11" height="8" rx="2" fill="currentColor" />
      <path d="M8 8.6l2.2 1.3v2.4H5.8V9.9z" fill="var(--bg, #fff)" />
    </svg>
  )
}

/** The thread's head: face, name, their address and the "outside <community>" tag, the lock. */
export function OutsideHead({ conv }: { conv: Conv }) {
  const community = useCommunityName('this belfry')
  const pk = outsideKey(conv)
  const p = outsideProfile(pk)
  const [sheet, setSheet] = useState(false)
  return (
    <>
      <span className="dm-person-wrap outside-head">
        <span className="dm-person"><OutsideFace pk={pk} size={34} />
          <span className="n"><b>{outsideName(pk)}</b>
            <small>{p?.nip05 && p.nip05 !== outsideName(pk) ? <>{p.nip05} · </> : null}<span className="outside-tag">outside {community}</span></small></span>
        </span>
        <button className="seal-lock outside-lock" aria-label="Through your belfry: how this conversation travels" title="Through your belfry" onClick={() => setSheet(true)}><BelfryLock /></button>
      </span>
      {sheet && <OutsideLockSheet conv={conv} onClose={() => setSheet(false)} />}
    </>
  )
}

/** messages/outside-lock-sheet */
export function OutsideLockSheet({ conv, onClose }: { conv: Conv; onClose: () => void }) {
  const name = convName(conv)
  const first = name.split(' ')[0]
  return (
    <Sheet title="Through your belfry" onClose={onClose}>
      <div className="outside-sheet">
        <div className="outside-sheet-icon"><BelfryLock size={28} /></div>
        <h2>Through your belfry</h2>
        <p className="sub">Conversation with {name}</p>
        <p>Messages with {first} travel in the standard Nostr format. Your belfry receives them, encrypts them for your devices at once and keeps no readable copy.</p>
        <p>{first}’s own app and relays are outside your belfry.</p>
        <p>Read receipts and typing are not sent outside.</p>
        <button className="btn" onClick={onClose}>OK</button>
      </div>
    </Sheet>
  )
}

/** The newest message shown in CONV: Delete removes up to it. */
const newestAt = (conv: Conv) => thread(conv).at(-1)?.at ?? Math.floor(Date.now() / 1000)

/** messages/outside-request-open: instead of the composer while nobody answered. */
export function RequestBar({ conv }: { conv: Conv }) {
  const community = useCommunityName('this belfry')
  const name = convName(conv).split(' ')[0]
  const [blocking, setBlocking] = useState(false)
  const pk = outsideKey(conv)
  return (
    <div className="outside-request-bar">
      <p>{name} isn’t in {community}. Accept to answer; {name} only knows once you write back.</p>
      <div className="row">
        <Btn className="btn" onClick={() => decideOutside(pk, 'accepted')}>Accept</Btn>
        <Btn className="btn ghost" onClick={async () => { await decideOutside(pk, 'deleted', newestAt(conv)); up('dm') }}>Delete</Btn>
        <button className="btn ghost danger" onClick={() => setBlocking(true)}>Block</button>
      </div>
      {blocking && <BlockSheet conv={conv} onClose={() => setBlocking(false)} />}
    </div>
  )
}

function BlockSheet({ conv, onClose }: { conv: Conv; onClose: () => void }) {
  const name = convName(conv)
  return (
    <Sheet title={`Block ${name}?`} onClose={onClose}>
      {/* the lead, 13 Dec: in v1 their messages still reach the device and are hidden here: don't promise more */}
      <p className="hint">You won’t see messages from {name}. They aren’t told.</p>
      <Btn className="btn danger" onClick={async () => { await decideOutside(outsideKey(conv), 'blocked'); onClose(); up('dm') }}>Block</Btn>
      <button className="btn ghost" onClick={onClose}>Cancel</button>
    </Sheet>
  )
}

/** messages/outside-requests-row: at the top of Messages while requests wait. */
export function RequestsRow() {
  useVersion()
  const community = useCommunityName('this belfry')
  const list = requests()
  if (!list.length) return null
  const first = convName(list[0].conv)
  return (
    <button className="chan dm-row outside-requests-row" onClick={() => go('dm/requests')}>
      <span className="outside-req-face"><OutsideFace pk={outsideKey(list[0].conv)} size={36} /></span>
      <span className="t">
        <b>Message requests</b>
        <small>{list.length > 1 ? `${first} and ${list.length - 1} other${list.length > 2 ? 's' : ''}` : first}, outside {community}</small>
      </span>
      <span className="dm-meta"><span className="badge lime">{list.length}</span></span>
    </button>
  )
}

/** messages/outside-requests: swipe right Accept, left Delete or Block; laptop: the same as buttons. */
export function RequestsScreen() {
  useVersion()
  const community = useCommunityName('this belfry')
  const list = requests()
  return (
    <div className="screen">
      <div className="topbar">
        <button className="icon-btn" aria-label="Back to Messages" onClick={() => up('dm')}>‹</button>
        <h1>Message requests<small>From outside {community}</small></h1>
      </div>
      <div className="scroll">
        {list.length === 0 && <div className="empty">No message requests.</div>}
        {list.map((t) => <RequestRow key={t.conv} t={t} />)}
        {list.length > 0 && <p className="hint" style={{ padding: 16 }}>Swipe right to accept, left to delete or block. Open a request to read it all; they don’t know you saw it until you answer.</p>}
      </div>
    </div>
  )
}

function RequestRow({ t }: { t: Thread }) {
  const pk = outsideKey(t.conv)
  const [dx, setDx] = useState(0)
  const [blocking, setBlocking] = useState(false)
  const start = useRef<{ x: number; y: number; id: number } | null>(null)
  const moved = useRef(false)
  const onDown = (e: React.PointerEvent) => { if (e.pointerType === 'mouse') return; start.current = { x: e.clientX, y: e.clientY, id: e.pointerId }; moved.current = false }
  const onMove = (e: React.PointerEvent) => {
    const s = start.current
    if (!s) return
    const x = e.clientX - s.x, y = e.clientY - s.y
    if (!moved.current && Math.abs(y) > Math.abs(x)) { start.current = null; return }
    if (Math.abs(x) > 8) moved.current = true
    setDx(Math.max(-160, Math.min(120, x)))
  }
  const onUp = () => { start.current = null; setDx((x) => (x > 90 ? 120 : x < -90 ? -160 : 0)) }
  return (
    <div className={'outside-req' + (dx > 0 ? ' right' : dx < 0 ? ' left' : '')}>
      <div className="outside-req-actions">
        <Btn className="act accept" onClick={() => decideOutside(pk, 'accepted')}>Accept</Btn>
        <span className="grow" />
        <Btn className="act delete" onClick={() => decideOutside(pk, 'deleted', t.last.at)}>Delete</Btn>
        <button className="act block" onClick={() => setBlocking(true)}>Block</button>
      </div>
      <button className="chan dm-row" style={{ transform: dx ? `translateX(${dx}px)` : undefined }}
        onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}
        onClick={() => { if (moved.current || dx) { setDx(0); moved.current = false; return } go('dm/' + enc(t.conv)) }}>
        <OutsideFace pk={pk} size={36} />
        <span className="t"><b>{outsideName(pk)}</b><small>{t.last.text.split('\n')[0]}</small></span>
        <span className="dm-meta"><time>{fmtTime(t.last.at)}</time></span>
      </button>
      <span className="outside-req-wide">
        <Btn className="btn small" onClick={() => decideOutside(pk, 'accepted')}>Accept</Btn>
        <Btn className="btn small ghost" onClick={() => decideOutside(pk, 'deleted', t.last.at)}>Delete</Btn>
        <button className="btn small ghost danger" onClick={() => setBlocking(true)}>Block</button>
      </span>
      {blocking && <BlockSheet conv={t.conv} onClose={() => setBlocking(false)} />}
    </div>
  )
}

/** messages/outside-privacy: Me › Privacy. Shown only where the belfry has outside messages on. */
export function OutsidePrivacy() {
  const community = useCommunityName('this belfry')
  const [s, setS] = useState<OutsideSwitch | null>(null)
  const [err, setErr] = useState('')
  useEffect(() => { readOutsideSwitch().then(setS, () => setErr('Couldn’t read this setting. Try again later.')) }, [])
  if (!s && !err) return null
  if (s && !s.available) return null
  return (
    <>
      <h3 className="privacy-sec">Outside {community}</h3>
      {s && <SwitchRow title={`People outside ${community} can message me`} style={{ width: '100%' }} checked={s.on}
        onChange={(v) => { setErr(''); setOutsideSwitch(v).then(setS, (e) => setErr(e instanceof Error ? e.message : 'Not done: try again.')) }} />}
      {s && <p className="hint">Your address {s.address} works in any Nostr app. First messages wait in Message requests.</p>}
      {err && <div className="error">{err}</div>}
    </>
  )
}

/** For tests: whether CONV is an outside one with a decision already (Accept/Delete/Block). */
export const decided = (conv: Conv) => isOutside(conv) && !!outsidePeople()[outsideKey(conv)]
