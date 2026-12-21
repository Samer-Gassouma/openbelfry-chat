// Sealed conversations, the screens (canvas "Messages · encryption", approved 20 Nov). Data:
// core/sealed.ts (demo only until the lead's docs/sealed.md). Never a key, npub or id as text;
// only my own devices are named.
import { MailPasswordsSection } from './MailClient'
import { plainError } from '../core/net'
import { devicesOf, encConvHere, encOn, encOnlyDevice } from '../core/enc/runtime'
import { EncDevicesScreen, WhoCanRead } from './WhoCanRead'
import { DeviceRow, deviceName, duplicateTitles } from './DeviceRow'
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { convName, isMail, mailAddress, peers, type Conv } from '../core/dm'
import { displayName, realName } from '../core/model'
import { READ_BELFRY, readByConv } from './readline'
import { touch, useVersion } from '../core/store'
import { FULL, PENDING_OTHER, active as sealedOn, loadKeptSessions, mySessions, sessionsShown } from '../core/sealedrt'
import { isLocalOnly, me } from '../core/sync'
import type { SessionRow } from '../core/sealedcore'
import { replaceHash } from '../core/nav'
import { answerElsewhere, freshElsewhere, signOutOthers, canStartFresh, startFresh, canRemoveDevices, dismissAsking, sealedAt, allowAsking, asking, refuseAsking, removeDevice, shareHistory, anyLockedHere, dayMonth, devicesWord, isSealed, myDevices, recentChange, theirDevices, whenWord, addedNotices, addedWhen, itWasMe, removeAdded, type AddedNotice, type DeviceKind, type DeviceLine, type MyDevice } from '../core/sealed'
import { MailIcon } from './icons'
import { LockPathSheet } from './LockPath'
import { BelfryLock } from './Outside'
import { runByBelfry } from '../core/access'
import { Avatar, Sheet, go, up } from './common'

export const encConv = (c: Conv) => encodeURIComponent(c)

const Ico = ({ children, size = 14 }: { children: React.ReactNode; size?: number }) => (
  <svg className="ico" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2}
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">{children}</svg>
)
/** End-to-end (MSG-104, messages/lock-shapes): two locks, the back one cut where the front one sits.
 *  Each copy has its own mask id. Every member conversation's header lock, its sheet and Who can read it. */
export function DoubleLock({ size = 14 }: { size?: number }) {
  const m = 'dl' + useId().replace(/[^a-zA-Z0-9]/g, '')
  return (
    <svg className="ico double-lock" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <defs><mask id={m}><rect width="24" height="24" fill="#fff" /><rect x="9" y="11.5" width="15" height="12" rx="3" fill="#000" /><path d="M13.3 13v-2.5a3.2 3.2 0 0 1 6.4 0V13" fill="none" stroke="#000" strokeWidth="4.4" /></mask></defs>
      <g mask={`url(#${m})`}><rect x="1.5" y="7.5" width="10" height="8" rx="1.7" /><path d="M4 7.5V5.5a2.5 2.5 0 0 1 5 0v2" /></g>
      <rect x="10.5" y="13" width="12" height="9" rx="1.8" /><path d="M13.3 13v-2.5a3.2 3.2 0 0 1 6.4 0V13" />
    </svg>
  )
}
export const SealIcon = ({ size = 14 }: { size?: number }) => <Ico size={size}><rect x="5" y="10.5" width="14" height="10" rx="2" /><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5" /></Ico>
export const DeviceIcon = ({ kind, size = 14 }: { kind?: DeviceKind; size?: number }) =>
  kind === 'computer' ? <Ico size={size}><rect x="4" y="5" width="16" height="11" rx="1.5" /><path d="M2 19h20" /></Ico>
    : kind === 'tablet' ? <Ico size={size}><rect x="5" y="2.5" width="14" height="19" rx="2.5" /><path d="M11 18.5h2" /></Ico>
      : <Ico size={size}><rect x="7" y="2.5" width="10" height="19" rx="2.5" /><path d="M11 18.5h2" /></Ico>
const Chev = () => <Ico size={10}><path d="M9 5l7 7-7 7" /></Ico>

/** The small lock by the name: the end-to-end path sketch (messages/e2e-lock-sheet), and from it the
 *  Encryption screen (the face and name still open the profile). */
export function LockButton({ conv }: { conv: Conv }) {
  const [sheet, setSheet] = useState(false)
  // one to one with an agent the belfry runs (§31): the single lock, Through your belfry (never the double one)
  const ps = peers(conv)
  if (ps.length === 1 && runByBelfry(ps[0])) return (
    <>
      <button className="seal-lock outside-lock" aria-label={`${READ_BELFRY}: how this conversation travels`} title={READ_BELFRY} onClick={(e) => { e.stopPropagation(); setSheet(true) }}>
        <BelfryLock size={15} />
      </button>
      {sheet && <LockPathSheet kind="agent" onClose={() => setSheet(false)} />}
    </>
  )
  return (
    <>
      <button className="seal-lock" aria-label={`${readByConv(conv)}: see their devices`} title={readByConv(conv)} onClick={() => setSheet(true)}>
        <DoubleLock size={15} />
      </button>
      {sheet && <LockPathSheet kind="e2e" who={readByConv(conv)} onClose={() => setSheet(false)} onWho={() => { setSheet(false); go('dm/' + encConv(conv) + '/lock') }} />}
    </>
  )
}

/** A device line, in the style of a channel's join line. Mine name the device; other people's
 *  never do. The amber one (a new device that can't read earlier messages yet) opens the Share
 *  history sheet; the others the Encryption screen. Once shared, it reads "<name> added a device". */
export function DeviceLineRow({ conv, l, onShare }: { conv: Conv; l: DeviceLine; onShare: (l: DeviceLine) => void }) {
  const mine = l.who === me()
  const first = mine ? 'You' : displayName(l.who).split(' ')[0]
  const amber = l.what === 'new-locked' && !l.shared && !mine
  const what = l.what === 'removed' ? 'removed a device' : 'added a device'
  return (
    <button className={'seal-line' + (amber ? ' warn' : '')} onClick={() => (amber ? onShare(l) : go('dm/' + encConv(conv) + '/lock'))}>
      {mine ? <DeviceIcon kind={l.kind} /> : <SealIcon />}
      <span>{amber
        ? <><b>{first} signed in on a new device</b> that can’t read earlier messages yet</>
        : <><b>{first} {what}</b>{mine && l.device ? <> · {l.device}</> : null}</>}</span>
      <Chev />
    </button>
  )
}

const EyeOff = () => <Ico size={18}><path d="M3 3l18 18M10.6 6.1A9.8 9.8 0 0 1 12 6c5 0 8.5 4 9.5 6-.4.9-1.3 2.2-2.6 3.4M6.6 7.6C4.6 8.9 3.2 10.7 2.5 12c1 2 4.5 6 9.5 6 1.6 0 3-.4 4.3-1" /></Ico>
const KeyIco = () => <Ico size={18}><circle cx="8" cy="15" r="4" /><path d="M11 12l9-9M16 7l3 3" /></Ico>
const Fold = ({ open }: { open: boolean }) => <Ico size={14}><path d={open ? 'M6 15l6-6 6 6' : 'M6 9l6 6 6-6'} /></Ico>

/** "Added 2 Oct · from iPhone" */

/** §5.2 2a: a device added without this device asking: "Added just now, automatically · Not you? Remove it" */
function AutoLine({ n }: { n: AddedNotice }) {
  const [asked, setAsked] = useState(false)
  return <>Added {addedWhen(n.at)}, automatically · <button type="button" className="link seal-notyou" onClick={() => setAsked(true)}>Not you? Remove it</button>
    {asked && <RemoveAddedSheet n={n} onClose={() => setAsked(false)} />}</>
}

/** Remove a device that was added without a prompt: asked first, like Devices' Remove. */
function RemoveAddedSheet({ n, onClose }: { n: AddedNotice; onClose: () => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  return (
    <Sheet title={`Remove ${n.name}?`} onClose={() => { if (!busy) onClose() }}>
      <div className="seal-share">
        <p>It will be signed out and stop reading new messages, in all your conversations.</p>
        {error && <div className="error" role="alert">{error}</div>}
        <button className="btn seal-red" disabled={busy} aria-busy={busy || undefined} onClick={async () => {
          setBusy(true); setError('')
          try { await removeAdded(n.id); onClose() } catch (e) { setError(plainError(e)) } finally { setBusy(false) }
        }}>{busy ? <><Spin /> Removing…</> : 'Remove'}</button>
        <button className="btn ghost" disabled={busy} onClick={onClose}>It was me</button>
      </div>
    </Sheet>
  )
}

/** Board messages/encryption-device-added: on top of Messages on every device of mine that didn't
 *  ask about it (§5.2 2a), until "It was me" (×) or Remove, or the device left my devices. */
export function AddedBanner() {
  useVersion()
  const [busy, setBusy] = useState(false)
  const list = addedNotices()
  // the names come from the sessions list: read it when there is a notice to name
  const any = list.length > 0
  useEffect(() => { if (any && sealedOn()) void mySessions(60e3).then(() => touch()) }, [any])
  if (!list.length) return null
  // one bubble for all of them (Xavier, 10 Dec): "3 sessions have been recently opened", one line per
  // device with its date and time, "Manage your sessions ›" (Devices: Remove is there, per device);
  // × = "It was me" for all of them, on all my devices
  const n = list.length
  return (
    <div className="seal-banner seal-added" role="status">
      <DeviceIcon kind={list[0].kind} size={20} />
      <span className="t"><b>{n === 1 ? 'A session has been recently opened' : `${n} sessions have been recently opened`}</b>
        <ul className="seal-added-list">{list.map((x) => <li key={x.id}><DeviceIcon kind={x.kind} size={14} /> {x.name} · {openedAt(x.at)}</li>)}</ul>
        <button className="seal-how" onClick={() => go('me/devices')}>Manage your sessions ›</button>
        {/* said in words: × isn't "close", it answers for every device listed, on all my devices (the lead, 10 Dec) */}
        <small className="seal-added-all">× It was me: clears this on all your devices</small></span>
      <button className="icon-btn seal-x" disabled={busy} aria-label="It was me: clears this on all your devices" title="It was me: clears this on all your devices"
        onClick={async () => { setBusy(true); try { for (const x of list) await itWasMe(x.id) } finally { setBusy(false) } }}>×</button>
    </div>
  )
}
/** "Today, 14:05" · "2 Dec, 14:05" · "2 Dec 2025, 14:05" */
function openedAt(at: number): string {
  const d = new Date(at), now = new Date()
  const t = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  if (d.toDateString() === now.toDateString()) return `Today, ${t}`
  return `${d.toLocaleDateString('en-GB', d.getFullYear() === now.getFullYear() ? { day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short', year: 'numeric' })}, ${t}`
}

/** A format-1 device's session (by its key); demo mode has no sessions: its own name and last seen. */
const rowOf = (d: MyDevice): SessionRow | undefined => sessionsShown()?.find((r) => r.client_pubkey === d.id) ?? (isLocalOnly() ? { device: d.name, last_activity: d.active ? d.active / 1000 : null } : undefined)
/** My devices in format 1, by the one row (UI-67): its trash asks first, then removes. */
export function MyDeviceRows({ list }: { list: MyDevice[] }) {
  useVersion()
  const [read, setRead] = useState(!!sessionsShown())
  useEffect(() => { void loadKeptSessions().then((k) => { if (k) { setRead(true); touch() } }); void mySessions(60e3).finally(() => { setRead(true); touch() }) }, [])
  const auto = new Map(addedNotices().map((n) => [n.id, n]))
  const titleOf = (d: MyDevice) => (read ? deviceName(rowOf(d)) : d.id)
  const repeated = read ? duplicateTitles(list.map(titleOf)) : new Set<string>()
  const [asked, setAsked] = useState<MyDevice | null>(null)
  const [removing, setRemoving] = useState('')
  const [error, setError] = useState('')
  const remove = async (d: MyDevice) => {
    setAsked(null); setRemoving(d.id); setError('')
    try { if (auto.has(d.id)) await removeAdded(d.id); else await removeDevice(d.id) } catch (e) { setError(plainError(e)) } finally { setRemoving('') }
  }
  return <>
    {list.map((d) => (
      <DeviceRow key={d.id} row={rowOf(d)} id={d.id} suffix={read && repeated.has(titleOf(d))} loading={!read} here={!!d.here}
        extra={removing === d.id ? <span className="seal-removing"><Spin /> Removing…</span> : auto.has(d.id) ? <AutoLine n={auto.get(d.id)!} /> : undefined}
        onRemove={canRemoveDevices() && !removing ? () => setAsked(d) : undefined} />
    ))}
    {error && <div className="error" style={{ margin: '8px 16px' }}>{error}</div>}
    {asked && (
      <Sheet title={`Remove ${deviceName(rowOf(asked))}?`} onClose={() => setAsked(null)}>
        <div className="seal-share">
          <p>It will be signed out and stop reading new messages, in all your conversations. What it already shows stays on it.</p>
          <button className="btn seal-red" onClick={() => void remove(asked)}>Remove</button>
          <button className="btn ghost" onClick={() => setAsked(null)}>Cancel</button>
        </div>
      </Sheet>
    )}
  </>
}

/** Boards messages/encryption-devices (+ -dark, -group, -email): who can read this conversation.
 *  My devices in full; each other person one row with a count (never which devices). */
export function EncryptionScreen({ conv }: { conv: Conv }) {
  useVersion()
  const [open, setOpen] = useState(true)
  if (encConvHere(conv)) return <WhoCanRead conv={conv} /> // format 3 (docs/encrypted.md): its own screen
  if (!isSealed(conv)) { replaceHash('#/dm/' + encConv(conv)); return null }
  const mail = isMail(conv)
  const others = peers(conv).filter((p) => p !== me()).sort((a, b) => displayName(a).localeCompare(displayName(b)))
  const group = others.length > 1
  const mine = myDevices()
  const counts = others.map((p) => theirDevices(p)?.count ?? 0)
  const total = mine.length + counts.reduce((a, b) => a + b, 0)
  return (
    <div className="screen seal-screen">
      <div className="topbar"><button className="icon-btn" aria-label="Back to the conversation" onClick={() => up('dm/' + encConv(conv))}>‹</button><h1>Encryption</h1></div>
      <div className="scroll pad">
        <div className="seal-hero">
          <span className="seal-shield"><DoubleLock size={28} /></span>
          <h2>{readByConv(conv)}</h2>
          {group && <span className="seal-sum">{others.length + 1} people · {devicesWord(total)}</span>}
        </div>
        {group ? <>
          <div className="place-section"><h3>You</h3></div>
          <div className="home-card">
            <button className="home-row seal-me" aria-expanded={open} onClick={() => setOpen(!open)}>
              <Avatar pubkey={me()} size={32} />
              <span className="t"><b>{realName(me()) || 'You'} <span className="seal-you">(you)</span></b></span>
              <span className="seal-count">{devicesWord(mine.length)}</span><Fold open={open} />
            </button>
            {open && <div className="seal-sub"><MyDeviceRows list={mine} /></div>}
          </div>
        </> : <>
          <div className="seal-pp"><Avatar pubkey={me()} size={28} /><span>{realName(me()) || 'You'} <span className="seal-you">(you)</span></span></div>
          <div className="home-card"><MyDeviceRows list={mine} /></div>
        </>}
        <div className="place-section"><h3>Others</h3></div>
        <div className="home-card">
          {mail
            ? <div className="home-row seal-person"><span className="mail-avatar" style={{ width: 32, height: 32 }} aria-hidden="true"><MailIcon /></span>
              <span className="t"><b>{convName(conv) !== mailAddress(conv) ? convName(conv) : mailAddress(conv)} · by e-mail</b><small>not on this belfry</small></span></div>
            : others.map((p) => {
              const t = theirDevices(p); const c = recentChange(t)
              return (
                <div key={p} className="home-row seal-person">
                  <Avatar pubkey={p} size={32} />
                  <span className="t"><b>{displayName(p)}</b>{c && <small>{c.what === 'added' ? 'Added' : 'Removed'} a device {whenWord(c.at)}</small>}</span>
                  {t && <span className="seal-count">{devicesWord(t.count)}</span>}
                </div>
              )
            })}
        </div>
        <div className="seal-facts">
          <p><EyeOff /><span>The server and the belfry’s admins can’t read this conversation.</span></p>
          <p><KeyIco /><span>{group ? 'When a device is removed or someone leaves, the lock changes: they can’t read anything new.' : 'When a device is removed, the lock changes: that device can’t read anything new.'}</span></p>
          {mail && <p><span className="seal-mail-ico"><MailIcon /></span><span>E-mails are locked as soon as they arrive. They pass through the belfry’s mail server, and the other side’s mail provider keeps its own copy.</span></p>}
        </div>
      </div>
    </div>
  )
}

/** Board messages/encryption-new-device: on a new device, at the top of Messages (and in place of
 *  a locked conversation's earlier messages). Goes when unlocked. */
export function LockedBanner() {
  return (
    <div className="seal-banner" role="status">
      <SealIcon size={20} />
      <span className="t"><b>Messages are locked on this device</b>Open Belfry on another device of yours to unlock them.<br />
        <button className="seal-how" onClick={() => go('dm/unlock')}>Show how</button></span>
    </div>
  )
}

/** Board messages/encryption-locked-thread: in a conversation, in place of its sealed messages. */
export function LockedBlock({ since }: { since: number }) {
  return (
    <div className="seal-banner" role="status">
      <SealIcon size={20} />
      <span className="t"><b>Locked on this device</b>Messages from {dayMonth(since)} on can be read once another device of yours allows this one.<br />
        <button className="seal-how" onClick={() => go('dm/unlock')}>Show how</button></span>
    </div>
  )
}

export const LockedHereText = () => <span className="seal-locked-t"><SealIcon />Locked on this device</span>

/** "Show how" (a pushed page): the three steps. */
export function ShowHowScreen() {
  useVersion()
  const [confirming, setConfirming] = useState(false)
  // canvas v84 messages/encryption-start-fresh: Unlock this device, with another device or by
  // starting fresh (only while this device isn't in my head)
  return (
    <div className="screen seal-screen">
      <div className="topbar"><button className="icon-btn" aria-label="Back to Messages" onClick={() => up('dm')}>‹</button><h1>Unlock this device</h1></div>
      <div className="scroll pad">
        <h3 className="privacy-sec">With another device</h3>
        <div className="home-card">
          <ol className="seal-steps">
            <li>Open Belfry on a phone, tablet or computer where you’re already signed in.</li>
            <li>It asks whether to give this device access: tap Allow.</li>
            <li>Your conversations open here.</li>
          </ol>
        </div>
        <p className="seal-only">No other device? The people you write to can share a conversation’s history with this device.</p>
        {canStartFresh() && (
          <div className="home-card seal-fresh">
            <button className="home-row" onClick={() => setConfirming(true)}>
              <span className="t"><b className="seal-fresh-t">I don’t have another device</b><small>Start fresh on this device</small></span>
              <span className="hint" aria-hidden="true">›</span>
            </button>
          </div>
        )}
        {!anyLockedHere() && <p className="seal-done">Your conversations are unlocked on this device.</p>}
      </div>
      {confirming && <StartFreshConfirm onClose={() => setConfirming(false)} />}
    </div>
  )
}

/** Native modal alertdialog with working cancel-event handling (React 18 ignores JSX onCancel)
 *  and safe initial focus (dialog container instead of a destructive first button). */
function AlertDialog({ className, labelledBy, onCancel, children }: { className: string; labelledBy: string; onCancel?: () => void; children: React.ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  const cancelRef = useRef(onCancel)
  cancelRef.current = onCancel
  useLayoutEffect(() => {
    const d = ref.current
    if (!d) return
    if (!d.open) d.showModal()
    d.focus({ preventScroll: true })
    const on = (e: Event) => { e.preventDefault(); cancelRef.current?.() }
    d.addEventListener('cancel', on)
    return () => { d.removeEventListener('cancel', on); if (d.open) d.close() }
  }, [])
  return <dialog ref={ref} tabIndex={-1} className={className} role="alertdialog" aria-labelledby={labelledBy}>{children}</dialog>
}

/** Board messages/encryption-start-fresh-confirm: Start fresh (red, locks and shows progress) / Cancel. */
function StartFreshConfirm({ onClose }: { onClose: () => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const go2 = async () => {
    setBusy(true); setError('')
    try { await startFresh(); onClose() } catch (e) { setError(plainError(e)) } finally { setBusy(false) }
  }
  return (
    <AlertDialog className="seal-alert seal-fresh-confirm" labelledBy="seal-fresh-t" onCancel={() => { if (!busy) onClose() }}>
      <span className="seal-dvbig"><Ico size={30}><rect x="7" y="2.5" width="10" height="19" rx="2.5" /><path d="M11 18.5h2" /></Ico></span>
      <h2 id="seal-fresh-t">Start fresh on this device?</h2>
      <p>Earlier sealed messages stay locked here unless someone shares them with you or an old device comes back.</p>
      <p>The people you write with will see that you started on a new device.</p>
      {error && <div className="error" role="alert">{error}</div>}
      <button className="btn seal-red" style={{ marginTop: 14 }} disabled={busy} aria-busy={busy || undefined} onClick={() => void go2()}>{busy ? <><Spin /> Starting fresh…</> : 'Start fresh'}</button>
      <button className="btn ghost" disabled={busy} onClick={onClose}>Cancel</button>
    </AlertDialog>
  )
}

/** Two buttons that both lock while either works (Allow / Not me, Share history / Not now). */
function usePair() {
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const run = (which: string, f: () => Promise<unknown>) => async () => {
    if (busy) return
    setBusy(which); setError('')
    try { await f() } catch (e) { setError(plainError(e)) } finally { setBusy('') }
  }
  return { busy, error, run }
}
const Spin = () => <span className="spinner" aria-hidden="true" />

/** Board messages/encryption-allow: on my other devices, a card over whatever page is open. The
 *  first device to answer wins (the others drop it); ignored, it comes back next time. */
export function AllowPrompt() {
  useVersion()
  const a = asking()
  const { busy, error, run } = usePair()
  if (!a) return null
  // canvas v90: a 21st device: said in the card, with Devices / OK; the new device stays locked
  if (error === FULL) return (
    <AlertDialog key={a.id + ':full'} className="seal-alert" labelledBy="seal-allow-t">
      <span className="seal-dvbig"><DeviceIcon kind={a.kind} size={30} /></span>
      <h2 id="seal-allow-t">{FULL}</h2>
      <button className="btn" onClick={() => { dismissAsking(); go('me/devices') }}>Devices</button>
      <button className="btn ghost" onClick={dismissAsking}>OK</button>
    </AlertDialog>
  )
  return (
    <AlertDialog key={a.id} className="seal-alert" labelledBy="seal-allow-t">
      <span className="seal-dvbig"><DeviceIcon kind={a.kind} size={30} /></span>
      <h2 id="seal-allow-t">Give your new device “{a.name}” access to your conversations?</h2>
      <p>It will read all your messages, including earlier ones.</p>
      <span className="seal-meta">Signed in as {realName(me()) || 'you'} · {ago(a.at)}</span>
      {error && error !== PENDING_OTHER && <div className="error" role="alert">{error}</div>}
      {/* canvas v96 messages/encryption-allow-waiting: in another device's roster, not anchored yet */}
      {/* Messages v41 (the lead, 7 Dec, ENC-29): never "Not allowed yet"; which device can finish it */}
      {error === PENDING_OTHER
        ? <div className="seal-allow-waiting" role="status">{(() => {
            const others = myDevices().filter((d) => !d.here && d.id !== a.id)
            return others.length === 1
              ? <>Open Belfry on {others[0].name} to finish.</>
              : <>Open Belfry on <button type="button" className="link" onClick={() => { dismissAsking(); go('me/devices') }}>one of your other devices</button> to finish.</>
          })()}</div>
        : <button className="btn" disabled={!!busy} aria-busy={busy === 'allow' || undefined} onClick={run('allow', allowAsking)}>{busy === 'allow' ? <><Spin /> Allowing…</> : 'Allow'}</button>}
      <button className="btn seal-red" disabled={!!busy} aria-busy={busy === 'no' || undefined} onClick={run('no', refuseAsking)}>{busy === 'no' ? <><Spin /> Removing…</> : 'Not me'}</button>
      <span className="seal-note">Not me removes that device and signs it out.</span>
      {error && <button className="link seal-close" onClick={dismissAsking}>Close</button>}
    </AlertDialog>
  )
}
const ago = (at: number) => { const m = Math.round((Date.now() - at) / 6e4); return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : dayMonth(at) }

/** Board messages/encryption-link-qr: inside Link your phone, once the new device is in. */
export function LinkedByScan({ name, onDone }: { name: string; onDone: () => void }) {
  return (
    <div className="seal-linked">
      <span className="seal-ok"><Ico size={32}><path d="M5 12.5l4.5 4.5L19 7.5" /></Ico></span>
      <h2>{name} is linked</h2>
      <p>It can read your conversations, including earlier ones.</p>
      <p className="g">Scanning your code was the confirmation: nothing more to allow.</p>
      <button className="btn" onClick={onDone}>Done</button>
    </div>
  )
}

/** Board messages/encryption-share-history: from the amber line. Any member may share, by this tap. */
export function ShareHistorySheet({ conv, l, onClose }: { conv: Conv; l: DeviceLine; onClose: () => void }) {
  const { busy, error, run } = usePair()
  const first = displayName(l.who).split(' ')[0]
  const group = peers(conv).filter((p) => p !== me()).length > 1
  const kind = l.kind ?? 'device' // outside the demo: "A new device" (canvas v88)
  const t = new Date(l.at)
  return (
    <Sheet title={`Share ${group ? 'this group’s' : 'this conversation’s'} history with ${first}’s new device?`} onClose={() => { if (!busy) onClose() }}>
      <div className="seal-share">
        <p>{first} started over on a new device and can’t read your earlier messages. Only do this if you’re sure it’s {first}: ask in person or by phone if you’re not.</p>
        <p className="seal-meta"><DeviceIcon kind={l.kind} /> A new {kind} · signed in {whenWord(l.at)} {t.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</p>
        {error && <div className="error">{error}</div>}
        <button className="btn" disabled={!!busy} aria-busy={busy === 'share' || undefined} onClick={run('share', async () => { await shareHistory(conv, l.id); onClose() })}>{busy === 'share' ? <><Spin /> Sharing…</> : 'Share history'}</button>
        <button className="btn ghost" disabled={!!busy} onClick={onClose}>Not now</button>
      </div>
    </Sheet>
  )
}

/** Me → Devices (board messages/encryption-remove-device): my devices; Remove asks first, then
 *  the row shows progress and no other row can be removed. This device: Sign out instead. */
/** Me › Devices: format 3's screen once this device has a list (encrypted/devices), else version 1's. */
export function DevicesScreen() {
  useVersion()
  return encOn() || devicesOf(me()) ? <EncDevicesScreen /> : <DevicesScreenV1 />
}
function DevicesScreenV1() {
  useVersion()
  return (
    <div className="screen seal-screen">
      <div className="topbar"><button className="icon-btn" aria-label="Back to Me" onClick={() => up('me')}>‹</button><h1>Devices</h1></div>
      <div className="scroll pad">
        <p className="hint">The devices signed in to your account.</p>
        <div className="home-card"><MyDeviceRows list={myDevices()} /></div>
        <p className="seal-only">A device you remove is signed out and can’t read anything new.</p>
        <MailPasswordsSection />
      </div>
    </div>
  )
}

const ShareIco = () => <Ico><path d="M12 15V3M7 8l5-5 5 5" /><path d="M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7" /></Ico>

/** Board messages/encryption-shared-history: on the device that received a shared history, one
 *  grey line above each sharer's block. Not tappable (Messages v41: shared-history-why superseded). */
export function SharedByLine({ who }: { who: string }) {
  const first = displayName(who).split(' ')[0]
  return <div className="seal-line seal-shby" role="note"><ShareIco /><span>Shared by {first}</span></div>
}

/** Board messages/encryption-only-device (canvas v117): before this browser, my only device for
 *  sealed conversations, signs out or is forgotten (its letterbox key goes with it). Link a device
 *  opens Accounts → Link your phone; the red button locks and shows progress. */
export function OnlyDeviceAlert({ verb, onGo, onClose }: { verb: 'sign out' | 'forget'; onGo: () => Promise<void>; onClose: () => void }) {
  const [busy, setBusy] = useState(false)
  const go2 = async () => { setBusy(true); try { await onGo() } finally { setBusy(false) } }
  const f3 = encOnlyDevice()
  return (
    <AlertDialog className="seal-alert seal-only-device" labelledBy="seal-od-t" onCancel={() => { if (!busy) onClose() }}>
      <span className="seal-dvbig"><Ico size={30}><rect x="7" y="2.5" width="10" height="19" rx="2.5" /><path d="M11 18.5h2" /></Ico></span>
      {f3 ? <>{/* format 3: encrypted/signout-only */}
        <h2 id="seal-od-t">This is your only device</h2>
        <p>If you {verb === 'forget' ? 'forget this device' : 'sign out'}, your earlier encrypted messages can’t be read anywhere, ever. New messages still reach you when you sign in again.</p>
        <button className="btn" style={{ marginTop: 14 }} disabled={busy} onClick={() => { onClose(); go('accounts/link') }}>Add another device first</button>
      </> : <>
      <h2 id="seal-od-t">This is your only device for sealed conversations</h2>
      <p>If you {verb === 'forget' ? 'forget this device' : 'sign out'}, your sealed messages can’t be opened again, here or on a new device. Only what the people you write with share again comes back.</p>
      <p>To keep them, link another device first.</p>
      <button className="btn" style={{ marginTop: 14 }} disabled={busy} onClick={() => { onClose(); go('accounts/link') }}>Link a device</button>
      </>}
      <button className="btn seal-red" disabled={busy} aria-busy={busy || undefined} onClick={() => void go2()}>{busy ? <><Spin /> {verb === 'forget' ? 'Forgetting…' : 'Signing out…'}</> : verb === 'forget' ? 'Forget anyway' : 'Sign out anyway'}</button>
      <button className="btn ghost" disabled={busy} onClick={onClose}>Cancel</button>
    </AlertDialog>
  )
}

/** "Today at 9:41 PM", "Yesterday at …", "12 Nov at …". */
function atWords(at: number): string {
  const d = new Date(at), now = new Date()
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime()
  const diff = Math.round((day(now) - day(d)) / 86400e3)
  const time = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
  return `${diff === 0 ? 'Today' : diff === 1 ? 'Yesterday' : dayMonth(at)} at ${time}`
}
const andList = (xs: string[]) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`)

/** Boards messages/encryption-fresh-elsewhere and -done (canvas v122): an old browser, still signed
 *  in, learns my sealed conversations were started fresh on another device. Over any page, back at
 *  every load until a button is clicked; no ×. EMAIL: the account's, for the done state. */
export function FreshElsewherePrompt({ email }: { email?: string }) {
  useVersion()
  const e = freshElsewhere()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState<string[] | null>(null)
  const open = !!e || done !== null
  if (!open) return null
  const finish = async (then?: () => void) => { await answerElsewhere(); setDone(null); then?.() }
  if (done) return (
    <AlertDialog key="done" className="seal-alert seal-elsewhere-done" labelledBy="seal-else-t">
      <span className="seal-ok"><Ico size={32}><path d="M5 12.5l4.5 4.5L19 7.5" /></Ico></span>
      <h2 id="seal-else-t">Every other device is signed out</h2>
      <p>{done.length ? `${andList(done)} can’t open your account any more.` : 'No other device can open your account any more.'}</p>
      <p>Someone may have signed in with a code sent to {email || 'your e-mail'}: change that e-mail’s password.</p>
      <p>To read sealed conversations here again, start fresh on this device.</p>
      <button className="btn" style={{ marginTop: 14 }} onClick={() => void finish(() => go('dm/unlock'))}>Show how</button>
      <button className="btn ghost" onClick={() => void finish()}>Done</button>
    </AlertDialog>
  )
  const name = e!.name
  return (
    <AlertDialog key="ask" className="seal-alert seal-elsewhere" labelledBy="seal-else-t">
      <span className="seal-dvbig"><Ico size={30}><rect x="7" y="2.5" width="10" height="19" rx="2.5" /><path d="M11 18.5h2" /></Ico></span>
      <h2 id="seal-else-t">Sealed conversations were started fresh on {name ? `“${name}”` : 'a new device'}</h2>
      <span className="seal-meta">{atWords(e!.at)}</span>
      <p>This device can’t read new sealed messages until it’s allowed again.</p>
      <p><b>If this wasn’t you, sign out every other device.</b></p>
      {error && <div className="error" role="alert">{error}</div>}
      <button className="btn seal-red" style={{ marginTop: 14 }} disabled={busy} aria-busy={busy || undefined} onClick={async () => {
        setBusy(true); setError('')
        try { setDone(await signOutOthers()) } catch (x) { setError(plainError(x)) } finally { setBusy(false) }
      }}>{busy ? <><Spin /> Signing out…</> : 'Sign out every other device'}</button>
      <button className="btn ghost" disabled={busy} onClick={() => void finish()}>It was me</button>
    </AlertDialog>
  )
}
