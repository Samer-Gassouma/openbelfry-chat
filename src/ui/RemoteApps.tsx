// Accounts › Use another Nostr app (boards home/remote-entry, remote-apps, remote-connect,
// remote-link-name, remote-link, remote-link-done, remote-paste-web, remote-confirm, remote-app;
// Home canvas v53; server docs/remote-apps.md). The belfry signs for the member in another Nostr
// app; the key never leaves the belfry. A bunker link's secret is held in this screen's state only.
import { useEffect, useMemo, useRef, useState } from 'react'
import qrcode from 'qrcode-generator'
import { NAME } from '../config'
import { appName, cleanCode, FAIL_HEAD, RemoteFailed, connectCode, disconnect, listApps, looksLikeCode, makeLink, maskLink, on, previewCode, setSwitches, type Preview, type RemoteApp, type Switches } from '../core/remoteapps'
import { back, Btn, ConfirmSheet, go, Sheet, SwitchRow } from './common'
import { useCommunityName } from './community'
import { ChevronRightIcon, CopyIcon, LinkIcon, TrashIcon } from './icons'

const errText = (e: unknown) => (e instanceof Error ? e.message : 'Not done: try again.')
const face = (a: { name: string | null; host?: string | null }) => (appName(a).trim()[0] || '?').toUpperCase()

/** "Active 5 min ago", "Active 3 hours ago", "Active yesterday", "Active 3 weeks ago". */
export function activeLine(used: number | null, now = Date.now()): string {
  if (!used) return 'Not used yet'
  const min = Math.max(0, Math.round((now / 1000 - used) / 60))
  if (min < 2) return 'Active now'
  if (min < 60) return `Active ${min} min ago`
  const h = Math.round(min / 60)
  if (h < 24) return `Active ${h} ${h === 1 ? 'hour' : 'hours'} ago`
  const d = Math.round(h / 24)
  if (d < 2) return 'Active yesterday'
  if (d < 14) return `Active ${d} days ago`
  return `Active ${Math.round(d / 7)} weeks ago`
}
const hm = (s: number) => { const t = new Date(s * 1000); return `${t.getHours()}:${String(t.getMinutes()).padStart(2, '0')}` }
const day = (s: number) => new Date(s * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
// an unused bunker link (Home v54): "Link for <name>", waiting until its ten minutes end
const rowName = (a: RemoteApp) => (a.state === 'pending' ? `Link for ${a.name || 'an app'}` : appName(a))
function rowLine(a: RemoteApp): string {
  if (a.state === 'pending') return `Waiting for the app · until ${hm(a.expires)}`
  return activeLine(a.used) + (a.decrypt ? ' · can read private messages' : '')
}

/** What the app may do (boards remote-confirm, remote-link-done, remote-app): posting always; the
 *  three switches; reading private messages only for an app that can ask for it. */
function Perms({ name, v, canDecrypt, onChange, busy }: { name: string; v: { profile: boolean; follows: boolean; decrypt: boolean }; canDecrypt: boolean; onChange: (s: Switches) => void; busy?: boolean }) {
  const community = useCommunityName(NAME)
  return (
    <div className="ra-perms">
      <div className="card switch-row ra-always"><span><b>Post and react</b><small>Notes, reactions, articles</small></span><em>Always</em></div>
      <SwitchRow title="Change my profile" sub="Your name and picture, in Belfry too" checked={v.profile} disabled={busy} onChange={(x) => onChange({ profile: x })} />
      <SwitchRow title="Change who I follow" sub="Follows, mutes, bookmarks, relays" checked={v.follows} disabled={busy} onChange={(x) => onChange({ follows: x })} />
      {canDecrypt && <SwitchRow title="Read my private messages" checked={v.decrypt} disabled={busy} onChange={(x) => onChange({ decrypt: x })} />}
      <p className="hint ra-why">Messages with other members stay end-to-end between your Belfry devices: no other app can read them.{canDecrypt ? ` With this on, ${name} can read your messages with people outside ${community}.` : ''}</p>
    </div>
  )
}

/** #/accounts/apps: the connected apps and Connect an app. */
export function RemoteAppsScreen({ id }: { id?: string }) {
  if (id) return <RemoteAppScreen id={id} />
  return <RemoteAppsList />
}

function useApps(): [RemoteApp[] | null, string, () => Promise<void>] {
  const [apps, setApps] = useState<RemoteApp[] | null>(null)
  const [error, setError] = useState('')
  const load = async () => { try { setApps(await listApps()); setError('') } catch (e) { setError(errText(e)); setApps((a) => a ?? []) } }
  useEffect(() => { void load() }, [])
  return [apps, error, load]
}

function RemoteAppsList() {
  const community = useCommunityName(NAME)
  const [apps, error, load] = useApps()
  const [connecting, setConnecting] = useState(false)
  const [removing, setRemoving] = useState<RemoteApp | null>(null)
  const [rmErr, setRmErr] = useState('')
  return (
    <div className="screen ra-screen">
      <div className="topbar"><button className="icon-btn" aria-label="Back to Accounts" onClick={() => back('accounts')}>‹</button><h1>Other Nostr apps<small>{community}</small></h1></div>
      <div className="scroll pad">
        <p className="hint">Your key stays in your belfry. The app asks the belfry to sign for you, and you can remove it any time.</p>
        {error && <p className="error" role="alert">{error}</p>}
        {apps === null ? <p className="hint"><span className="spinner" aria-hidden="true" /> Loading…</p> : apps.length > 0 && <>
          <h2 className="ra-h">Connected</h2>
          <div className="home-card ra-list">
            {apps.map((a) => (
              <div key={a.id} className="home-row ra-row">
                <button type="button" className="ra-open" onClick={() => go('accounts/apps/' + encodeURIComponent(a.id))}>
                  <span className="ra-face" aria-hidden="true">{face(a)}</span>
                  <span className="t"><b>{rowName(a)}</b><small>{rowLine(a)}</small></span>
                </button>
                <button type="button" className="icon-btn ra-trash" aria-label={`Remove ${rowName(a)}`} onClick={() => { setRmErr(''); setRemoving(a) }}><TrashIcon /></button>
              </div>
            ))}
          </div>
        </>}
        <button type="button" className="btn ra-connect" onClick={() => setConnecting(true)}>Connect an app</button>
      </div>
      {connecting && <ConnectSheet onClose={() => { setConnecting(false); void load() }} />}
      {removing && <ConfirmSheet title={`Remove ${rowName(removing)}?`} danger confirmLabel="Remove" error={rmErr} onClose={() => setRemoving(null)}
        onConfirm={async () => { try { await disconnect(removing.id); setRemoving(null); await load() } catch (e) { setRmErr(errText(e)) } }}>
        <p>{removing.state === 'pending' ? 'The link stops working: no app can use it.' : `${appName(removing)} can no longer sign for you. Its next request is refused.`}</p>
      </ConfirmSheet>}
    </div>
  )
}

/** #/accounts/apps/<id>: one app, its switches, Remove (board remote-app). */
function RemoteAppScreen({ id }: { id: string }) {
  const [apps, error, load] = useApps()
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [removing, setRemoving] = useState(false)
  const [local, setLocal] = useState<RemoteApp | null>(null)
  const a = local ?? apps?.find((x) => x.id === id) ?? null
  const change = async (s: Switches) => {
    if (!a) return
    setBusy(true); setErr('')
    try { setLocal(await setSwitches(a.id, s)) } catch (e) { setErr(errText(e)) } finally { setBusy(false) }
  }
  return (
    <div className="screen ra-screen">
      <div className="topbar"><button className="icon-btn" aria-label="Back to Other Nostr apps" onClick={() => back('accounts/apps')}>‹</button><h1>{a ? appName(a) : 'App'}</h1></div>
      <div className="scroll pad">
        {apps === null ? <p className="hint"><span className="spinner" aria-hidden="true" /> Loading…</p>
          : !a ? <p className="hint" role="status">{error || 'This app is no longer connected.'}</p>
          : <>
            <div className="ra-head"><span className="ra-face big" aria-hidden="true">{face(a)}</span><div><b>{appName(a)}</b><small>{a.state === 'pending' ? `Waiting for the app · the link works until ${hm(a.expires)}` : `Connected ${day(a.created)} · ${activeLine(a.used)}`}</small></div></div>
            <Perms name={appName(a)} v={{ profile: on(a.profile), follows: on(a.follows), decrypt: a.decrypt }} canDecrypt onChange={(s) => void change(s)} busy={busy} />
            {err && <p className="error" role="alert">{err}</p>}
            <button type="button" className="btn danger ra-remove" onClick={() => { setErr(''); setRemoving(true) }}>Remove {appName(a)}</button>
          </>}
      </div>
      {removing && a && <ConfirmSheet title={`Remove ${appName(a)}?`} danger confirmLabel="Remove" error={err} onClose={() => setRemoving(false)}
        onConfirm={async () => { try { await disconnect(a.id); setRemoving(false); void load(); back('accounts/apps') } catch (e) { setErr(errText(e)) } }}>
        <p>{appName(a)} can no longer sign for you. Its next request is refused.</p>
      </ConfirmSheet>}
    </div>
  )
}

type Step =
  | { s: 'menu' }
  | { s: 'name' }
  | { s: 'link'; id: string; url: string; expires: number; name: string }
  | { s: 'paste' }
  | { s: 'confirm'; uri: string; p: Preview }
  | { s: 'done'; app: RemoteApp }
  | { s: 'failed'; code: string; text: string; from: 'name' | 'paste' }

/** Connect an app (board remote-connect): a bunker link, or the app's code pasted here. */
function ConnectSheet({ onClose }: { onClose: () => void }) {
  const [step, setStep] = useState<Step>({ s: 'menu' })
  const [err, setErr] = useState('')
  const to = (x: Step) => { setErr(''); setStep(x) }
  // a failure the board names (remote-errors) gets its own screen; any other: the words under the button
  const fail = (e: unknown, from: 'name' | 'paste') => { if (e instanceof RemoteFailed && FAIL_HEAD[e.code]) to({ s: 'failed', code: e.code, text: e.message, from }); else setErr(errText(e)) }
  const title = step.s === 'menu' ? 'Connect an app' : step.s === 'name' ? 'Copy a bunker link' : step.s === 'link' ? `Link for ${step.name || 'the app'}`
    : step.s === 'paste' ? 'Paste the app’s code' : step.s === 'confirm' || step.s === 'failed' ? 'Connect an app' : appName(step.app)
  return (
    <Sheet title={title} onClose={onClose}>
      <div className="ra-sheet">
        {step.s === 'menu' && <div className="home-card ra-menu">
          <button type="button" className="home-row" onClick={() => to({ s: 'name' })}><span className="row-ico"><LinkIcon /></span><span className="t"><b>Copy a bunker link</b><small>Paste it in the app</small></span><ChevronRightIcon /></button>
          <button type="button" className="home-row" onClick={() => to({ s: 'paste' })}><span className="row-ico"><CopyIcon /></span><span className="t"><b>Paste the app’s code</b><small>The app shows a nostrconnect code</small></span><ChevronRightIcon /></button>
        </div>}
        {step.s === 'name' && <NameStep err={err} onMake={async (name) => {
          try { const l = await makeLink(name); to({ s: 'link', id: l.id, url: l.url, expires: l.expires_at, name: name.trim() }) } catch (e) { fail(e, 'name') }
        }} />}
        {step.s === 'link' && <LinkStep {...step} onConnected={(app) => to({ s: 'done', app })} onAgain={() => to({ s: 'name' })} />}
        {step.s === 'paste' && <PasteStep err={err} onNext={async (uri) => {
          try { to({ s: 'confirm', uri, p: await previewCode(uri) }) } catch (e) { fail(e, 'paste') }
        }} />}
        {step.s === 'confirm' && <ConfirmStep p={step.p} err={err} onConnect={async (v) => {
          try {
            let app = await connectCode(step.uri, v.decrypt)
            if (!v.profile || !v.follows) app = await setSwitches(app.id, { profile: v.profile, follows: v.follows })
            onClose(); go('accounts/apps/' + encodeURIComponent(app.id))
          } catch (e) { fail(e, 'paste') }
        }} />}
        {step.s === 'done' && <DoneStep app={step.app} onDone={onClose} />}
        {step.s === 'failed' && <div className="ra-failed" role="alert">
          <h4>{FAIL_HEAD[step.code][0]}</h4>
          <p>{step.text}</p>
          {FAIL_HEAD[step.code][1] === 'again' ? <button type="button" className="btn" onClick={() => to({ s: step.from })}>Try again</button>
            : FAIL_HEAD[step.code][1] === 'apps' ? <button type="button" className="btn" onClick={onClose}>See your apps</button>
            : <button type="button" className="btn" onClick={onClose}>OK</button>}
        </div>}
      </div>
    </Sheet>
  )
}

function NameStep({ err, onMake }: { err: string; onMake: (name: string) => Promise<void> }) {
  const [name, setName] = useState('')
  return <>
    <label className="field"><span>Name (optional)</span><input value={name} maxLength={40} placeholder="Primal" onChange={(e) => setName(e.target.value)} /></label>
    <p className="hint">Only for you, to recognise it in the list.</p>
    {err && <p className="error" role="alert">{err}</p>}
    <Btn className="btn" onClick={() => onMake(name)}>Make the link</Btn>
  </>
}

/** Board remote-link: shown once (Copy and a QR), ten minutes for one app; waits for the app. */
function LinkStep({ id, url, expires, name, onConnected, onAgain }: { id: string; url: string; expires: number; name: string; onConnected: (a: RemoteApp) => void; onAgain: () => void }) {
  const [copied, setCopied] = useState(false)
  const [expired, setExpired] = useState(false)
  const done = useRef(false)
  const qr = useMemo(() => { const q = qrcode(0, 'M'); q.addData(url); q.make(); return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(q.createSvgTag({ cellSize: 5, margin: 2, scalable: true })) }, [url])
  useEffect(() => {
    // the waiting state: the list again every 3 s until this row is connected (or its ten minutes end)
    const t = setInterval(async () => {
      if (done.current) return
      if (Date.now() / 1000 > expires) { setExpired(true); clearInterval(t); return }
      try { const a = (await listApps()).find((x) => x.id === id); if (a?.state === 'connected') { done.current = true; clearInterval(t); onConnected(a) } } catch { /* next round */ }
    }, 3000)
    return () => clearInterval(t)
  }, [id, expires])
  if (expired) return <>
    <p role="status">This link has expired. No app used it.</p>
    <button type="button" className="btn" onClick={onAgain}>Make a new link</button>
  </>
  return <>
    <div className="ra-link"><code>{maskLink(url)}</code>
      <button type="button" className="btn ghost ra-copy" onClick={() => { void navigator.clipboard?.writeText(url).then(() => setCopied(true), () => setCopied(false)) }}><CopyIcon /> {copied ? 'Copied' : 'Copy'}</button>
    </div>
    <div className="qr-box"><img className="drop-qr" src={qr} alt="QR code of the bunker link" /></div>
    <p className="hint">Valid 10 minutes, for one app. Shown only once.</p>
    <p className="ra-wait" role="status"><span className="spinner" aria-hidden="true" /> Waiting for {name || 'the app'}…</p>
  </>
}

function PasteStep({ err, onNext }: { err: string; onNext: (uri: string) => Promise<void> }) {
  const [code, setCode] = useState('')
  return <>
    <p className="hint">In the app, choose to log in with a remote signer and copy the nostrconnect code it shows.</p>
    <textarea className="ra-code" rows={4} value={code} placeholder="nostrconnect://…" aria-label="The app’s code" spellCheck={false} autoCapitalize="off" autoCorrect="off" onChange={(e) => setCode(e.target.value)} />
    {err && <p className="error" role="alert">{err}</p>}
    <Btn className="btn" disabled={!looksLikeCode(code)} onClick={() => onNext(cleanCode(code))}>Continue</Btn>
  </>
}

/** Board remote-confirm: the name the app gives (unchecked), what it may do, Connect. */
function ConfirmStep({ p, err, onConnect }: { p: Preview; err: string; onConnect: (v: { profile: boolean; follows: boolean; decrypt: boolean }) => Promise<void> }) {
  const [v, setV] = useState({ profile: true, follows: true, decrypt: false })
  const name = appName(p)
  return <>
    <div className="ra-head"><span className="ra-face big" aria-hidden="true">{face(p)}</span><div><b>Connect {name}?</b>
      <small>{p.name ? <>The app says it is “{p.name}”{p.host ? `, at ${p.host}` : ''}. Belfry can’t check that name.</> : 'The app gave no name.'}</small></div></div>
    {p.known && <p className="hint">This app is connected already: connecting again replaces it.</p>}
    <Perms name={name} v={v} canDecrypt={p.asks.decrypt} onChange={(s) => setV((x) => ({ ...x, ...s }))} />
    {err && <p className="error" role="alert">{err}</p>}
    <Btn className="btn" onClick={() => onConnect(v)}>Connect</Btn>
  </>
}

/** Board remote-link-done: the link was used; its switches with the defaults; Done. */
function DoneStep({ app, onDone }: { app: RemoteApp; onDone: () => void }) {
  const [a, setA] = useState(app)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  return <>
    <div className="ra-head"><span className="ra-face big" aria-hidden="true">{face(a)}</span><div><b>{appName(a)} is connected</b><small>It can now sign for you.</small></div></div>
    <Perms name={appName(a)} v={{ profile: on(a.profile), follows: on(a.follows), decrypt: a.decrypt }} canDecrypt busy={busy}
      onChange={async (s) => { setBusy(true); setErr(''); try { setA(await setSwitches(a.id, s)) } catch (e) { setErr(errText(e)) } finally { setBusy(false) } }} />
    {err && <p className="error" role="alert">{err}</p>}
    <button type="button" className="btn" onClick={onDone}>Done</button>
  </>
}
