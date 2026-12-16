// #/me/mail: Mail client (boards home/mail-client-off, -on, -name, -making, -password, -password-copied,
// -setup, -turn-off, -laptop; Home canvas; server docs/imap.md). Members only, where the belfry offers
// it (belfry.json "imap"). A password is shown once, from the screen's state; it is never kept in the
// browser (localStorage, IndexedDB, outbox, logs) and is forgotten when its sheet closes.
import { useEffect, useState } from 'react'
import { imapCreate, imapDelete, imapOff, imapOn, imapStatus, ImapFailed, type ImapNew, type ImapServer, type ImapStatus } from '../core/imap'
import { allGroups, mailLocal, profiles } from '../core/model'
import { me } from '../core/sync'
import { whenOf } from '../core/sealedcore'
import { seenLine } from './DeviceRow'
import { ConfirmSheet, Form, Sheet, SwitchRow, fmtDay, go, up, useWide } from './common'
import { agentOwner, mailClientsOn } from '../core/access'
import { isAgent, isGuest } from '../core/invite'
import { CheckIcon, CopyIcon, TrashIcon } from './icons'

const SUGGEST = ['Thunderbird on laptop', 'iPhone Mail', 'Outlook at work']
const words = (e: unknown) => (e instanceof ImapFailed ? e.message : 'That didn’t work. Try again.')
/** "Last used 5 minutes ago" / "Not used yet" (the devices' line, UI-67). */
const usedLine = (v: unknown) => { const s = whenOf(v); return Number.isFinite(s) && s > 0 ? seenLine({ last_activity: v } as never, false).text.replace(/^Active/, 'Last used').replace('Last used now', 'Last used just now') : 'Not used yet' }
/** A folder's group, by its address (mailLocal@domain); else the address alone. */
const folderName = (addr: string) => { const local = addr.split('@')[0]; return allGroups().find((g) => mailLocal(g) === local)?.name }

function Copy({ text, label }: { text: string; label: string }) {
  const [done, setDone] = useState(false)
  const ok = () => { setDone(true); setTimeout(() => setDone(false), 1500) }
  // where the clipboard API is refused: a moment's textarea and the browser's copy (as Profile's Share); never kept
  const old = () => { const t = document.createElement('textarea'); t.value = text; document.body.appendChild(t); t.select(); const r = document.execCommand('copy'); t.value = ''; t.remove(); if (r) ok() }
  return <button type="button" className="btn small ghost mc-copy" aria-label={`Copy ${label}`} onClick={() => { if (navigator.clipboard) void navigator.clipboard.writeText(text).then(ok, old); else old() }}>{done ? <><CheckIcon /> Copied</> : <><CopyIcon /> Copy</>}</button>
}

/** The setup details (in a sheet on a phone, the right column on a laptop). */
function SetupDetails({ st, server, justMade }: { st: ImapStatus; server: ImapServer | null; justMade?: boolean }) {
  const host = server?.host ?? ''
  const user = server?.username || st.username || st.address
  const smtp = server?.smtp ?? []
  const sec = (s: string) => (s === 'tls' ? 'SSL/TLS' : s === 'starttls' ? 'STARTTLS' : s.toUpperCase())
  return (
    <div className="mc-setup">
      {profiles().get(me())?.name && <div className="mc-kv"><span className="t"><small>Name</small><b>{profiles().get(me())!.name}</b></span></div>}
      <div className="mc-kv"><span className="t"><small>E-mail address</small><b>{st.address}</b></span><Copy text={st.address} label="the e-mail address" /></div>
      <div className="mc-kv"><span className="t"><small>User name</small><b>{user}</b></span><Copy text={user} label="the user name" /></div>
      <div className="mc-kv"><span className="t"><small>Password</small><b>{justMade ? 'The one you just made' : 'One from the list: each is shown once, when made'}</b></span></div>
      <div className="mc-kv"><span className="t"><small>Getting mail (IMAP)</small><b>{host}</b><small>Port {server?.imap.port ?? 993} · {sec(server?.imap.security ?? 'tls')}</small></span><Copy text={host} label="the IMAP server" /></div>
      <div className="mc-kv"><span className="t"><small>Sending mail (SMTP)</small><b>{host}</b><small>{smtp.length ? smtp.map((s) => `Port ${s.port} · ${sec(s.security)}`).join(', or ') : 'Port 465 · SSL/TLS, or 587 · STARTTLS'}</small></span><Copy text={host} label="the SMTP server" /></div>
      <p className="hint">Most mail clients find the rest by themselves once you give your address and password.</p>
    </div>
  )
}

export function MailClientScreen() {
  const wide = useWide()
  const [st, setSt] = useState<ImapStatus | null>(null)
  const [err, setErr] = useState('')
  const [again, setAgain] = useState(0)
  const [naming, setNaming] = useState(false)
  const [made, setMade] = useState<ImapNew | null>(null) // the password, shown once: state only
  const [setup, setSetup] = useState<'' | 'made' | 'any'>('')
  const [offAsk, setOffAsk] = useState(false)
  const [removing, setRemoving] = useState<{ id: string; name: string } | null>(null)
  const [last, setLast] = useState(false) // board -remove-last
  const [sheetErr, setSheetErr] = useState('')
  const load = () => imapStatus().then((s) => { setSt(s); setErr('') }, (e) => setErr(words(e)))
  useEffect(() => { void load() }, [again])
  const forget = () => { setMade(null); setSetup('') } // the password leaves the page's state
  const server = st?.server ?? made?.server ?? null
  const since = st?.passwords.map((p) => whenOf(p.created)).filter((x) => Number.isFinite(x) && x > 0).sort((a, b) => a - b)[0]
  const head = <div className="topbar"><button className="icon-btn" aria-label="Back" onClick={() => up('me')}>‹</button><h1>Mail client</h1></div>
  if (!st) return <div className="screen">{head}<div className="scroll pad">{err ? <div className="error-box" role="alert"><p>{err}</p><button className="btn" onClick={() => setAgain((n) => n + 1)}>Try again</button></div> : <div className="spinner" aria-label="Loading" />}</div></div>
  const left = !st.on ? (
    <div className="mc-off">
      <p className="mc-lead">Read and send your Belfry mail in Thunderbird, Apple Mail or Outlook.</p>
      <div className="home-card">
        <div className="home-row"><span className="t"><b>Your address</b><small>{st.address}</small></span></div>
        <div className="home-row"><span className="t"><b>A folder for each group</b><small>Closed groups you’re in that have an address</small></span></div>
        <div className="home-row"><span className="t"><b>Send and reply</b><small>As you, or as a group you may reply for</small></span></div>
        <div className="home-row"><span className="t"><b>Only you can read it</b><small>Stored encrypted with your password. Belfry can read it only while your mail client is signed in.</small></span></div>
      </div>
      <p className="hint">It’s an extra copy: your mail still comes to Belfry as today. Mail from before you turn it on isn’t in it; channels and private groups aren’t either.</p>
      <button className="btn mc-on" onClick={() => { setSheetErr(''); setNaming(true) }}>Turn on</button>
    </div>
  ) : (
    <div className="mc-on-view">
      {wide && <p className="mc-lead">Read and send your Belfry mail in Thunderbird, Apple Mail or Outlook. Only you can read it: it’s stored encrypted with your password.</p>}
      <SwitchRow className="card switch-row mc-switch" title="Mail client access" sub={`On${since ? ` since ${fmtDay(new Date(since * 1000)).replace(/^(Today|Yesterday)$/, (w) => w.toLowerCase())}` : ''} · only you can read it`} checked onChange={(on) => { if (!on) { setSheetErr(''); setOffAsk(true) } }} />
      <div className="place-section"><h3>In your mailbox</h3></div>
      <div className="home-card mc-folders">
        <div className="home-row"><span className="t"><b>Inbox</b><small>{st.address}</small></span></div>
        {st.folders.map((f) => { const n = folderName(f); return <div key={f} className="home-row"><span className="t"><b>{n ?? f}</b>{n && <small>{f}</small>}</span></div> })}
      </div>
      <div className="place-section"><h3>Passwords</h3></div>
      <div className="home-card mc-passwords">
        {st.passwords.map((p) => (
          <div key={p.id} className="home-row mc-pw"><span className="t"><b>{p.name}</b><small>{usedLine(p.last_used)}</small></span>
            <button type="button" className="icon-btn danger" aria-label={`Remove “${p.name}”`} onClick={() => { setSheetErr(''); setRemoving({ id: p.id, name: p.name }) }}><TrashIcon /></button></div>
        ))}
      </div>
      <button className="btn ghost mc-make" onClick={() => { setSheetErr(''); setNaming(true) }}>Make a password</button>
      <p className="hint">One per mail client. Remove one and that mail client stops getting mail.</p>
      {!wide && <button className="home-row mc-setup-row card" onClick={() => setSetup('any')}><span className="t"><b>Setup details</b></span><span aria-hidden="true">›</span></button>}
      {wide && <p className="hint">Turning it off deletes your mailbox. Your messages and groups in Belfry stay.</p>}
    </div>
  )
  return (
    <div className="screen mail-client">
      {head}
      <div className={'scroll pad' + (wide && st.on ? ' mc-split' : '')}>
        <div className="mc-left">{err && <p className="error" role="alert">{err}</p>}{left}</div>
        {wide && st.on && <div className="mc-right"><div className="place-section"><h3>Setup details</h3></div><SetupDetails st={st} server={server} /></div>}
      </div>
      {naming && <NameSheet first={!st.on} onClose={() => setNaming(false)} onMade={async (n) => { setNaming(false); setMade(n); await load() }} />}
      {made && !setup && (
        <Sheet title={made.name} onClose={forget}>
          <p>Here is the password for this mail client. You’ll see it only now.</p>
          <div className="mc-secret"><code aria-label="The password">{made.password}</code><Copy text={made.password} label="the password" /></div>
          <p className="hint">It also unlocks your mailbox. Belfry doesn’t keep it: lost, make a new one.</p>
          <button className="btn" onClick={() => setSetup('made')}>Set up the mail client</button>
        </Sheet>
      )}
      {setup && (
        <Sheet title={setup === 'made' && made ? `Set up ${made.name}` : 'Setup details'} onClose={forget}>
          <p>In your mail client, add an account and choose to set it up yourself (“manual”). Fill in:</p>
          <SetupDetails st={st} server={server} justMade={setup === 'made'} />
          <button className="btn" onClick={forget}>Done</button>
        </Sheet>
      )}
      {offAsk && <ConfirmSheet title="Turn off and delete your mailbox?" onClose={() => setOffAsk(false)} danger confirmLabel="Turn off and delete" error={sheetErr}
        onConfirm={async () => { setSheetErr(''); try { await imapOff(); setOffAsk(false); await load() } catch (e) { setSheetErr(words(e)) } }}>
        <p>Your mail clients stop getting mail and their passwords stop working. The mailbox is deleted from the belfry; your messages and groups in Belfry stay. Turning on again starts an empty mailbox.</p>
      </ConfirmSheet>}
      {last && <Sheet title="This is your last password" onClose={() => setLast(false)}><p>To stop, turn the mail client off.</p><button className="btn" onClick={() => setLast(false)}>OK</button></Sheet>}
      {removing && <ConfirmSheet title={`Remove “${removing.name}”?`} onClose={() => setRemoving(null)} danger confirmLabel="Remove" error={sheetErr}
        onConfirm={async () => { setSheetErr(''); try { await imapDelete(removing.id); setRemoving(null); await load() } catch (e) { if (e instanceof ImapFailed && e.code === 'last_password') { setRemoving(null); setLast(true) } else setSheetErr(words(e)) } }}>
        <p>That mail client stops getting mail. The others keep working.</p>
      </ConfirmSheet>}
    </div>
  )
}

/** Name the mail client (and, for a later password, type one already in use: it unlocks the mailbox
 *  for the new one, docs/imap.md §2). Make a password: Making… while it runs. */
function NameSheet({ first, onClose, onMade }: { first: boolean; onClose: () => void; onMade: (n: ImapNew) => Promise<void> }) {
  const [name, setName] = useState('')
  const [unlock, setUnlock] = useState('') // state only; gone with the sheet
  const [err, setErr] = useState('')
  const [wrong, setWrong] = useState(false) // board -name-unlock-wrong: the field red, the words under it
  const ok = name.trim().length > 0 && name.trim().length <= 60 && (first || unlock.trim().length > 0)
  return (
    <Sheet title="New password" onClose={onClose}>
      <Form className="mc-name" onSubmit={async () => {
        if (!ok) return
        setErr('')
        setWrong(false)
        try { await onMade(first ? await imapOn(name) : await imapCreate(name, unlock)) } catch (e) { setErr(words(e)); setWrong(e instanceof ImapFailed && e.code === 'wrong_unlock') }
      }}>{(busy) => <>
        <p>Each mail client gets its own password. Name it so you know which is which.</p>
        <label className="field"><span>Name</span><input className="input" aria-label="Name" value={name} maxLength={60} autoFocus placeholder="Thunderbird on laptop" onChange={(e) => setName(e.target.value)} /></label>
        <div className="mc-suggest">{SUGGEST.map((s) => <button key={s} type="button" className="chip" onClick={() => setName(s)}>{s}</button>)}</div>
        {!first && <label className="field"><span>A password you already use</span>
          <input className={'input' + (wrong ? ' invalid' : '')} type="password" aria-label="A password you already use" aria-invalid={wrong || undefined} autoComplete="off" value={unlock} onChange={(e) => { setUnlock(e.target.value); setWrong(false) }} />
          {wrong ? <small className="error" role="alert">{err}</small> : <small className="hint">It unlocks your mailbox for the new one. Belfry doesn’t keep it.</small>}</label>}
        {err && !wrong && <p className="error" role="alert">{err}</p>}
        <button className="btn mc-make-btn" disabled={!ok || busy}>{busy ? 'Making…' : 'Make a password'}</button>
      </>}</Form>
    </Sheet>
  )
}

/** Me › Devices: the mail-client passwords under the devices (board home/mail-client-devices), the
 *  same rows (last used, the red trash). Nothing when mail clients are off for me or the belfry. */
export function MailPasswordsSection() {
  const [st, setSt] = useState<ImapStatus | null>(null)
  const [removing, setRemoving] = useState<{ id: string; name: string } | null>(null)
  const [last, setLast] = useState(false) // board -remove-last
  const [err, setErr] = useState('')
  const load = () => imapStatus().then(setSt, () => setSt(null))
  useEffect(() => { if (mailClientsOn() && !isGuest(me()) && !agentOwner(me()) && !isAgent(me())) void load() }, [])
  if (!st?.on || !st.passwords.length) return null
  return (
    <section className="mc-devices" aria-labelledby="mc-devices-h">
      <div className="place-section"><h3 id="mc-devices-h">Mail client passwords</h3></div>
      <div className="home-card mc-passwords">
        {st.passwords.map((p) => (
          <div key={p.id} className="home-row mc-pw"><span className="t"><b>{p.name}</b><small>{usedLine(p.last_used)}</small></span>
            <button type="button" className="icon-btn danger" aria-label={`Remove “${p.name}”`} onClick={() => { setErr(''); setRemoving({ id: p.id, name: p.name }) }}><TrashIcon /></button></div>
        ))}
      </div>
      <p className="hint">Read only your mailbox. Remove one and that mail client stops getting mail. Make one in <button type="button" className="link" onClick={() => go('me/mail')}>Mail client</button>.</p>
      {last && <Sheet title="This is your last password" onClose={() => setLast(false)}><p>To stop, turn the mail client off.</p><button className="btn" onClick={() => setLast(false)}>OK</button></Sheet>}
      {removing && <ConfirmSheet title={`Remove “${removing.name}”?`} onClose={() => setRemoving(null)} danger confirmLabel="Remove" error={err}
        onConfirm={async () => { setErr(''); try { await imapDelete(removing.id); setRemoving(null); await load() } catch (e) { if (e instanceof ImapFailed && e.code === 'last_password') { setRemoving(null); setLast(true) } else setErr(words(e)) } }}>
        <p>That mail client stops getting mail. The others keep working.</p>
      </ConfirmSheet>}
    </section>
  )
}
