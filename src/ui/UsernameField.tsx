// "Your name" and "Pick a username:" (boards onboarding/apply-name, username-states,
// member-link-name; canvas v54, Xavier 19 Nov). The username starts as what the belfry suggests
// for the name (its first name: lina) until the person edits it; it is checked as they type
// (≥ 300 ms after the last key): "<u>@<domain> is available" / "Checking…" / "Taken. Try [x]"
// (the belfry's suggestions, one tap) / the rules, only when not allowed. The client never
// invents a username. Under it: what the address is for.
import { useEffect, useRef, useState } from 'react'
import { BELFRY, PRIMARY } from '../config'
import { checkUsername, usernameLine, type Check } from '../core/direct'
import { CheckIcon } from './icons'

export interface NameState { name: string; username: string; ok: boolean; /** the check of this username got no answer (the line under it says so, with Try again) */ unchecked?: boolean }

/** Why a button that waits for these fields is off, in fixed words ('' when they are fine). */
export const nameReason = (v: NameState) => (!v.name.trim() ? 'Add your name.' : !v.username.trim() ? 'Pick a username.' : v.unchecked ? 'Check the username again.' : !v.ok ? 'Pick a username that is available.' : '')

export function NameFields({ value, onChange: tell, via, autoFocus }: { value: NameState; onChange: (v: NameState) => void; via: 'applicant' | 'session'; autoFocus?: boolean }) {
  // What the fields hold NOW. An answer from the belfry lands seconds after it was asked on a slow line: it patches
  // the one thing it is about on top of this, never on top of what the fields held when it was asked (that wrote the
  // old name and username back and dropped the letters typed meanwhile: a tester on votc, 19 Dec)
  const latest = useRef(value)
  latest.current = value
  const onChange = (v: NameState) => { latest.current = v; tell(v) }
  const patch = (p: Partial<NameState>) => onChange({ ...latest.current, ...p })
  const editedNow = useRef(false) // the person typed a username (read by answers that land later)
  const [edited, setEdited] = useState(false) // the person typed a username: no more suggestions over it
  const [check, setCheck] = useState<Check | null>(null)
  const [checking, setChecking] = useState(false)
  // the check got no answer (Xavier, 18 Dec, Android: no line under the username and a dead Continue): said in
  // fixed words with Try again; asked again by itself once the connection is back or the field gets the focus
  const [failed, setFailed] = useState(false)
  const [again, setAgain] = useState(0)
  const retried = useRef(false) // one automatic retry per failure
  const retry = (auto: boolean) => { if (auto) { if (retried.current) return; retried.current = true } else retried.current = false; setAgain((n) => n + 1) }
  useEffect(() => {
    if (!failed) return
    const on = () => retry(true)
    const seen = () => { if (document.visibilityState === 'visible') retry(true) }
    window.addEventListener('online', on); document.addEventListener('visibilitychange', seen)
    return () => { window.removeEventListener('online', on); document.removeEventListener('visibilitychange', seen) }
  }, [failed]) // eslint-disable-line react-hooks/exhaustive-deps
  const askedName = useRef(0)
  const asked = useRef(0)
  const set = patch
  // the name typed: the belfry's suggestion fills the username (until it is edited)
  useEffect(() => {
    if (edited || !value.name.trim()) return
    const n = ++askedName.current
    const forName = value.name.trim()
    const t = setTimeout(() => {
      void checkUsername({ name: forName }, via).then((r) => {
        if (n !== askedName.current || !r?.suggested) return
        // dropped when the name has changed since, or the person has typed a username meanwhile
        if (editedNow.current || latest.current.name.trim() !== forName) return
        if (r.suggested !== latest.current.username) patch({ username: r.suggested, ok: false })
      }).catch(() => {})
    }, 300)
    return () => clearTimeout(t)
  }, [value.name]) // eslint-disable-line react-hooks/exhaustive-deps
  // the username: checked 300 ms after the last change
  useEffect(() => {
    const u = value.username.trim()
    if (!u) { setCheck(null); setChecking(false); setFailed(false); if (value.ok) set({ ok: false }); return }
    setChecking(true)
    setFailed(false)
    const n = ++asked.current
    const t = setTimeout(() => {
      void checkUsername({ username: u, ...(value.name.trim() ? { name: value.name.trim() } : {}) }, via).then((r) => {
        if (n !== asked.current) return
        setChecking(false)
        if (!r?.check) { if (check?.username !== u) { setCheck(null); setFailed(true) } return } // 429: keep the last state when it is about this username; else say it
        retried.current = false
        setCheck(r.check)
        if (latest.current.username.trim() !== u) return // about a username that is no longer the one in the field
        const ok = r.check.state === 'available' && r.check.username === u
        if (ok !== latest.current.ok) patch({ ok })
      }).catch(() => { if (n === asked.current) { setChecking(false); setCheck(null); setFailed(true) } })
    }, 300)
    return () => clearTimeout(t)
  }, [value.username, again]) // eslint-disable-line react-hooks/exhaustive-deps
  const u = value.username.trim() || 'you'
  // the form's button line follows (nameReason): "Check the username again." rather than "…that is available"
  useEffect(() => { if (!!latest.current.unchecked !== failed) patch({ unchecked: failed, ...(failed ? { ok: false } : {}) }) }, [failed, value.unchecked]) // eslint-disable-line react-hooks/exhaustive-deps
  const state = checking ? 'checking' : failed ? 'failed' : check?.state
  return (
    <div className="name-fields">
      <label className="field"><span>Your name</span>
        <input className="input" value={value.name} maxLength={100} autoComplete="name" required autoFocus={autoFocus}
          onChange={(e) => patch({ name: e.target.value })} /></label>
      <label className="field"><span>Pick a username:</span>
        <span className={'username-input' + (state === 'taken' || state === 'invalid' ? ' bad' : state === 'available' ? ' good' : '')}>
          <input className="input" value={value.username} maxLength={30} autoCapitalize="none" autoCorrect="off" spellCheck={false} aria-describedby="username-state"
            onFocus={() => { if (failed) retry(true) }}
            onChange={(e) => { setEdited(true); editedNow.current = true; patch({ username: e.target.value.toLowerCase().replace(/\s+/g, ''), ok: false }) }} />
          <span className="at" aria-hidden="true">@{PRIMARY}</span>
        </span></label>
      <div id="username-state" className="username-state" role="status" aria-live="polite">
        {state === 'checking' ? <span className="hint">Checking…</span>
          : state === 'failed' ? <span className="error">We couldn’t check this username. <button type="button" className="link" onClick={() => retry(false)}>Try again</button></span>
          : check ? (() => { const l = usernameLine(check); return l.ok
            ? <span className="ok"><CheckIcon /> {l.text}</span>
            : <span className="error">{l.text}{l.offers.length > 0 && <> <Offers list={l.offers} pick={(x) => { setEdited(true); editedNow.current = true; patch({ username: x, ok: false }) }} /></>}</span> })()
          : null}
      </div>
      <p className="hint small username-about">This is your address here: <b>{u}@{PRIMARY}</b>. You log in with it, people mention you as @{u}, and it receives your direct messages and e-mails.</p>
    </div>
  )
}

/** Set the username from outside (the belfry said it was taken meanwhile): its suggestions show. */
export const takenNow = (v: NameState): NameState => ({ ...v, ok: false })

/** Suggested usernames, one tap each: "a" / "a or b" / "a, b or c" (vectors/way-in.json). */
export function Offers({ list, pick }: { list: string[]; pick: (x: string) => void }) {
  const xs = list.slice(0, 3)
  return <>{xs.map((x, i) => <span key={x}>{i > 0 && (i === xs.length - 1 ? ' or ' : ', ')}<button type="button" className="chip-btn" onClick={() => pick(x)}>{x}</button></span>)}</>
}
