// Who can read this (Encrypted canvas: encrypted/who-can-read, -group-who, -email-who, -who-agent;
// v19: a trash icon on each of my own devices and my agent). Format 3 (docs/encrypted.md): my own
// devices by name (from my /api/me/sessions), this device marked; everyone else only as a person
// with a count of devices, never which (Xavier, 23 Nov). The header lock opens it.
import { MailPasswordsSection } from './MailClient'
import { useEffect, useState } from 'react'
import { BELFRY } from '../config'
import { devicesOf, encDevice, groupCantCheck } from '../core/enc/runtime'
import { displayName, group, realName } from '../core/model'
import { READ_BELFRY, readByConv, readByGroup } from './readline'
import { loadKeptSessions, mySessions, sessionsShown, type SessionRow } from '../core/sealedrt'
import { useVersion } from '../core/store'
import { me, signedFetch } from '../core/sync'
import { isMail, mailAddress, convName, peers, type Conv } from '../core/dm'
import { Avatar, Btn, Sheet, up } from './common'
import { DoubleLock } from './Sealed'
import { MailIcon } from './icons'
import { AgentDeviceRow, DeviceRow, deviceName, duplicateTitles } from './DeviceRow'

const encConv = (c: Conv) => encodeURIComponent(c)
const devicesWord = (n: number) => (n === 1 ? '1 device' : `${n} devices`)

/** My devices then my agent, each by the one row (UI-67): this device first, then the newest. */
function MyDevices({ rows, setRemoving }: { rows: SessionRow[] | null; setRemoving: (r: Removing) => void }) {
  const mine = devicesOf(me())
  const here = encDevice()
  const byKey = new Map((rows ?? []).filter((r) => r.client_pubkey).map((r) => [r.client_pubkey!, r]))
  const list = (mine?.devices ?? []).slice().sort((a, b) => (a === here ? -1 : b === here ? 1 : (mine?.since?.get(b) ?? 0) - (mine?.since?.get(a) ?? 0)))
  const loading = rows === null
  const titleOf = (k: string) => (loading ? k : deviceName(byKey.get(k)))
  const repeated = loading ? new Set<string>() : duplicateTitles(list.map(titleOf))
  return <>
    {list.map((k) => {
      const r = byKey.get(k)
      return <DeviceRow key={k} row={r} id={k} suffix={repeated.has(titleOf(k))} loading={loading} here={k === here} onRemove={(name) => setRemoving({ kind: 'device', key: k, name, bunker: (r as { bunker_pubkey?: string } | undefined)?.bunker_pubkey })} />
    })}
    {(mine?.readers ?? []).map((k) => <AgentDeviceRow key={k} name={displayName(k)} since={mine?.since?.get(k)} onRemove={() => setRemoving({ kind: 'agent', key: k, name: displayName(k) })} />)}
    {!mine && <div className="home-row"><span className="t"><small>This device isn’t set up for encrypted messages yet.</small></span></div>}
  </>
}

type Removing = { kind: 'device'; key: string; name: string; bunker?: string } | { kind: 'agent'; key: string; name: string }

export function WhoCanRead({ conv }: { conv: Conv }) {
  useVersion()
  const [rows, setRows] = useState<SessionRow[] | null>(sessionsShown() ?? null)
  const [removing, setRemoving] = useState<Removing | null>(null)
  const [done, setDone] = useState('')
  useEffect(() => { void loadKeptSessions().then((k) => setRows((r) => r ?? k ?? null)); void mySessions().then((r) => setRows(r ?? sessionsShown() ?? [])) }, [])
  const mail = isMail(conv)
  const others = peers(conv).filter((p) => p !== me()).sort((a, b) => displayName(a).localeCompare(displayName(b)))
  const mine = devicesOf(me())
  const firstNames = others.map((p) => (realName(p) || displayName(p)).split(' ')[0])
  // UI-89: the one sentence first, the devices below it
  const lead = mail ? READ_BELFRY : readByConv(conv)
  const detail = mail ? 'It reads a mail as it passes. Once stored, only your devices open it.'
    : others.length === 0 ? 'Your notes open on your devices only.' // (Notes: encrypted/notes-self-who)
    : others.length === 1 ? `On ${firstNames[0]}’s devices and yours.`
    : 'On their devices, listed below.'
  return (
    <div className="screen seal-screen who-can-read">
      <div className="topbar"><button className="icon-btn" aria-label="Back to the conversation" onClick={() => up('dm/' + encConv(conv))}>‹</button><h1>Who can read this</h1></div>
      <div className="scroll pad">
        <div className="seal-hero">
          <span className="seal-shield"><DoubleLock size={28} /></span>
          <b className="who-line">{lead}</b><p className="who-lead">{detail}</p>
        </div>
        {(others.length > 0 || mail) && <>
          <div className="place-section"><h3>Others</h3></div>
          <div className="home-card">
            {mail
              ? <div className="home-row seal-person"><span className="mail-avatar" style={{ width: 32, height: 32 }} aria-hidden="true"><MailIcon /></span><span className="t"><b>{convName(conv) || mailAddress(conv)}</b><small>By e-mail · not on this belfry</small></span></div>
              : others.map((p) => {
                const d = devicesOf(p)
                return (
                  <div key={p} className="home-row seal-person">
                    <Avatar pubkey={p} size={32} />
                    <span className="t"><b>{displayName(p)}</b></span>
                    <span className="seal-count">{d ? devicesWord(d.devices.length + d.readers.length) : '…'}</span>
                  </div>
                )
              })}
          </div>
        </>}
        <div className="place-section"><h3>{realName(me()) || 'You'} <span className="seal-you">(you)</span> <span className="seal-count">{mine ? devicesWord(mine.devices.length + mine.readers.length) : ''}</span></h3></div>
        <div className="home-card">
          <MyDevices rows={rows} setRemoving={setRemoving} />
        </div>
        {done && <p className="hint" role="status">{done}</p>}
        <div className="seal-facts">
          {mail ? <>
            <h3>E-mail</h3>
            <p>E-mails travel the usual way: they reach the belfry’s mail server unencrypted and are encrypted as soon as they arrive. Your replies leave the same way. Once here, the belfry can’t read them. {convName(conv) || mailAddress(conv)}’s mail provider keeps its own copy.</p>
          </> : <>
            <h3>How it works</h3>
            <p>Each message is encrypted on the device that sends it. Only the devices above can read this conversation. The belfry stores and delivers your messages but can’t read them, and neither can its admins. It does see who writes to whom, and when.</p>
            <p>Each device has its own key, made when it signs in, that never leaves it. When a device is added or removed, the next message uses a new lock, so a removed device can’t read anything new.</p>
          </>}
        </div>
      </div>
      {removing && <RemoveSheet r={removing} onClose={() => setRemoving(null)} onDone={(t) => { setRemoving(null); setDone(t); void mySessions(0).then((r) => setRows(r ?? [])) }} />}
    </div>
  )
}

/** Remove one of my devices or my agent's access: asks first (encrypted/card-remove's words). */
export function RemoveSheet({ r, onClose, onDone }: { r: Removing; onClose: () => void; onDone: (said: string) => void }) {
  const [error, setError] = useState('')
  return (
    <Sheet title={r.kind === 'agent' ? `Remove ${r.name}’s access?` : `Remove ${r.name}?`} onClose={onClose}>
      <p>{r.kind === 'agent'
        ? `${r.name} won’t read your private messages and private groups any more. What it read before stays with it.`
        : 'It will be signed out at once and can’t read new messages. If you didn’t add it, someone used a code sent to your e-mail: change your e-mail password.'}</p>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="row-btns two">
        <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
        <Btn className="btn danger" onClick={async () => {
          setError('')
          try {
            const res = r.kind === 'agent'
              ? await signedFetch(`${BELFRY.api}/agents`, 'POST', { pubkey: r.key, reads: false })
              : await signedFetch(`${BELFRY.api}/me/sessions/revoke`, 'POST', { ...(r.bunker ? { bunker_pubkey: r.bunker } : { client_pubkey: r.key }), by: encDevice() })
            if (!res.ok) throw new Error(res.status === 404 ? 'not yet' : 'failed')
            onDone(r.kind === 'agent' ? `${r.name} can’t read your private messages any more.` : `${r.name} was removed.`)
          } catch (e) {
            setError(e instanceof Error && e.message === 'not yet' ? 'This belfry can’t do that yet.' : 'That did not work. Try again.')
          }
        }}>Remove</Btn>
      </div>
    </Sheet>
  )
}

/** Me › Devices in format 3 (encrypted/devices, devices-agent; UI-67): every device on my list by
 *  the one row, this one first; my agent when it may read. No detail screen behind a click. */
export function EncDevicesScreen() {
  useVersion()
  const [rows, setRows] = useState<SessionRow[] | null>(sessionsShown() ?? null)
  const [removing, setRemoving] = useState<Removing | null>(null)
  const [done, setDone] = useState('')
  useEffect(() => { void loadKeptSessions().then((k) => setRows((r) => r ?? k ?? null)); void mySessions(0).then((r) => setRows(r ?? sessionsShown() ?? [])) }, [])
  const agent = (devicesOf(me())?.readers.length ?? 0) > 0
  return (
    <div className="screen seal-screen enc-devices">
      <div className="topbar"><button className="icon-btn" aria-label="Back" onClick={() => up('me')}>‹</button><h1>Devices</h1></div>
      <div className="scroll pad">
        <p className="hint">The devices signed in to your account. Each one can read your encrypted conversations.</p>
        <div className="home-card">
          <MyDevices rows={rows} setRemoving={setRemoving} />
        </div>
        <p className="seal-only">{agent ? 'Removing your agent here turns its access off.' : 'A device you remove is signed out and can’t read anything new.'}</p>
        {done && <p className="hint" role="status">{done}</p>}
        <MailPasswordsSection />
      </div>
      {removing && <RemoveSheet r={removing} onClose={() => setRemoving(null)} onDone={(t) => { setRemoving(null); setDone(t); void mySessions(0).then((r) => setRows(r ?? [])) }} />}
    </div>
  )
}

/** On my agent's profile (encrypted/agent-access, -confirm, -on): "Give access to my private messages
 *  and private groups", off by default; turning it on asks first; off = the same as its trash icon. */
export function AgentAccess({ agent }: { agent: string }) {
  useVersion()
  const on = !!devicesOf(me())?.readers.includes(agent)
  const [asking, setAsking] = useState(false)
  const [removing, setRemoving] = useState(false)
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)
  const name = displayName(agent)
  return (
    <div className="agent-access">
      <label className="switch-row">
        <span><b>Give access to my private messages and private groups</b><small>{on ? `${name} is now one of your devices: it reads them like one.` : pending ? 'Waiting for the belfry…' : 'Off: it doesn’t read them.'}</small></span>
        <input type="checkbox" role="switch" checked={on || pending} onChange={(e) => { if (e.target.checked) setAsking(true); else setRemoving(true) }} />
      </label>
      {error && <p className="error" role="alert">{error}</p>}
      {asking && (
        <Sheet title={`Give ${name} access?`} onClose={() => setAsking(false)}>
          <p>It will read your private messages and private groups from now on, like one of your devices. You can turn this off at any time.</p>
          <div className="row-btns two">
            <button type="button" className="btn ghost" onClick={() => setAsking(false)}>Cancel</button>
            <Btn className="btn" onClick={async () => {
              setError('')
              try {
                const r = await signedFetch(`${BELFRY.api}/agents`, 'POST', { pubkey: agent, reads: true })
                if (!r.ok) throw new Error(r.status === 404 ? 'This belfry can’t do that yet.' : 'That did not work. Try again.')
                setPending(true); setAsking(false)
              } catch (e) { setError(e instanceof Error ? e.message : 'That did not work. Try again.'); setAsking(false) }
            }}>Give access</Btn>
          </div>
        </Sheet>
      )}
      {removing && <RemoveSheet r={{ kind: 'agent', key: agent, name }} onClose={() => setRemoving(false)} onDone={() => { setRemoving(false); setPending(false) }} />}
    </div>
  )
}

/** Who can read this, in a private group (encrypted/group-who, group-who-cant-check): my devices,
 *  then each other member with a count only; when the entries seen don't add up, "Can't check". */
export function GroupWho({ id, onBack, role }: { id: string; /** opened over another screen (an application thread) */ onBack?: () => void; /** a word under a name: Applicant, Host, Agent */ role?: (pk: string) => string }) {
  useVersion()
  const [rows, setRows] = useState<SessionRow[] | null>(sessionsShown() ?? null)
  const [removing, setRemoving] = useState<Removing | null>(null)
  const [done, setDone] = useState('')
  useEffect(() => { void loadKeptSessions().then((k) => setRows((r) => r ?? k ?? null)); void mySessions().then((r) => setRows(r ?? sessionsShown() ?? [])) }, [])
  const g = group(id)
  const people = [...(g?.members ?? [])]
  const others = people.filter((p) => p !== me()).sort((a, b) => displayName(a).localeCompare(displayName(b)))
  const mine = devicesOf(me())
  const cant = groupCantCheck(id)
  const name = g?.name ?? ''
  return (
    <div className="screen seal-screen who-can-read">
      <div className="topbar"><button className="icon-btn" aria-label={onBack ? 'Back to the conversation' : 'Back to the group'} onClick={() => (onBack ? onBack() : up('c/' + encodeURIComponent(id)))}>‹</button><h1>Who can read this</h1></div>
      <div className="scroll pad">
        <div className="seal-hero">
          <span className="seal-shield"><DoubleLock size={28} /></span>
          {cant
            ? <><b>Can’t check who can read this</b><p className="who-lead">This device couldn’t confirm which devices can read {name}. It keeps trying.</p></>
            : <><b className="who-line">{readByGroup(id)}</b><p className="who-lead">On their devices, listed below. Someone who joins later can’t read what was said before.</p></>}
        </div>
        <div className="place-section"><h3>{realName(me()) || 'You'} <span className="seal-you">(you)</span> <span className="seal-count">{mine ? devicesWord(mine.devices.length + mine.readers.length) : ''}</span></h3></div>
        <div className="home-card">
          <MyDevices rows={rows} setRemoving={setRemoving} />
        </div>
        {!cant && others.length > 0 && <>
          <div className="place-section"><h3>Others</h3></div>
          <div className="home-card">
            {others.filter((p) => (devicesOf(p)?.devices.length ?? 0) + (devicesOf(p)?.readers.length ?? 0) > 0).map((p) => { const d = devicesOf(p); return (
              <div key={p} className="home-row seal-person"><Avatar pubkey={p} size={32} /><span className="t"><b>{displayName(p)}</b>{role?.(p) && <small>{role(p)}</small>}</span><span className="seal-count">{d ? devicesWord(d.devices.length + d.readers.length) : '…'}</span></div>
            ) })}
          </div>
          {/* §23: a member signed in nowhere gets nothing until they are */}
          {others.some((p) => !((devicesOf(p)?.devices.length ?? 0) + (devicesOf(p)?.readers.length ?? 0))) && <>
            <div className="place-section"><h3>Not signed in on any device</h3></div>
            <div className="home-card">{others.filter((p) => !((devicesOf(p)?.devices.length ?? 0) + (devicesOf(p)?.readers.length ?? 0))).map((p) => <div key={p} className="home-row seal-person"><Avatar pubkey={p} size={32} /><span className="t"><b>{displayName(p)}</b><small>{role?.(p) ? `${role(p)} · ` : ''}Gets new messages once signed in</small></span></div>)}</div>
          </>}
        </>}
        {done && <p className="hint" role="status">{done}</p>}
        <div className="seal-facts">
          <h3>How it works</h3>
          <p>Each message is encrypted on the device that sends it. Only the devices above can read this conversation. The belfry stores and delivers your messages but can’t read them, and neither can its admins. It does see who writes to whom, and when.</p>
          <p>Each device has its own key, made when it signs in, that never leaves it. When a device is added or removed, the next message uses a new lock, so a removed device can’t read anything new.</p>
        </div>
      </div>
      {removing && <RemoveSheet r={removing} onClose={() => setRemoving(null)} onDone={(t) => { setRemoving(null); setDone(t); void mySessions(0).then((r) => setRows(r ?? [])) }} />}
    </div>
  )
}
