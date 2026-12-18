// UI-91: under every "we sent you a 6-digit code": where it comes from, the spam folder, and for a
// known mail service a button that opens its inbox in a new tab (core/mailfrom.ts).
import { useSyncExternalStore } from 'react'
import { mailFrom, mailProvider, onMailFrom } from '../core/mailfrom'
import { ExternalIcon } from './icons'

export function CodeHelp({ email }: { email: string }) {
  const sender = useSyncExternalStore(onMailFrom, mailFrom)
  const p = mailProvider(email, sender)
  return (
    <div className="code-help">
      <p className="hint">{sender ? <>It comes from <b className="addr">{sender}</b>. </> : null}If you don’t see it, look in your spam folder.</p>
      {p && <a className="btn small ghost code-help-open" href={p.url} target="_blank" rel="noopener noreferrer">Open {p.name} <ExternalIcon /></a>}
    </div>
  )
}
