// CH-96 (Xavier via the lead, 2026-12-08; Inbound e-mail canvas email/unverified-menu, -list,
// -thread): an e-mail thread from a sender who is not verified (no e-mail in it carries
// ["belfry-auth","pass"] and the channel never answered it by e-mail; mailthreads.ts) never shows
// in the channel. Only the channel's stewards and the belfry's admins see any of it (Xavier,
// 2026-12-08): the menu row "Unverified senders" with a count (not at zero), its list, one opened
// (the e-mail, why it is here, Not spam and Delete; no reply, no composer). In the list: swipe
// right = Not spam, left = Delete on touch, the same two as row actions on a laptop. Delete never
// asks (CH-98, the lead). Not spam = a belfry/mail-sender label (actions.acceptMailSender).
import { useState } from 'react'
import { acceptMailSender } from '../core/actions'
import { Swipe } from './Requests'
import { isGuest } from '../core/invite'
import { reading } from '../core/guestmode'
import { knownGroupsKey } from '../core/dm'
import { mailThreads, mayAcceptMail, type MailThread } from '../core/mailthreads'
import { channelIcon, group } from '../core/model'
import { deleteInChannel, DeleteFailed } from '../core/moderation'
import { me } from '../core/sync'
import { useVersion } from '../core/store'
import { replaceHash } from '../core/nav'
import { fmtDay, fmtTime, go, up, useWide } from './common'
import { mailText } from './MailPost'
import { ChevronRightIcon, CloseIcon } from './icons'
import { MailFace } from './MailFace'

/** GROUP's threads from unverified senders, newest first. */
export const unverifiedThreads = (groupId: string): MailThread[] =>
  mailThreads(groupId, knownGroupsKey()).list.filter((t) => t.unverified).sort((a, b) => b.last - a.last)

/** Who sees the row, the list and such an e-mail, and may act on them: the channel's stewards
 *  and the belfry's admins (never a guest or someone only reading). */
export const seesUnverified = (groupId: string) => !reading() && !isGuest(me()) && !!group(groupId) && mayAcceptMail(groupId, me())

const NOT_HERE = 'This message is not here (yet, or any more).'
const fail = (e: unknown) => (e instanceof DeleteFailed ? e.message : 'That didn’t work. Try again in a moment.')

const when = (at: number) => { const d = new Date(at * 1000); return d.toDateString() === new Date().toDateString() ? fmtTime(at) : fmtDay(d) }
const where = (groupId: string) => { const g = group(groupId); return g ? (g.isPod || g.isEvent || g.isProposal ? g.name : '#' + g.name) : 'the channel' }

const Shield = () => <svg className="ico" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 3l7.5 2.8v5.7c0 4.6-3 7.8-7.5 9.5-4.5-1.7-7.5-4.9-7.5-9.5V5.8z" /><path d="M12 8v4.5M12 16h.01" /></svg>

/** c/<id>/unverified: the list (boards email/unverified-list, -swipe-right, -swipe-left). */
export function UnverifiedList({ groupId }: { groupId: string }) {
  useVersion()
  const wide = useWide()
  const [err, setErr] = useState('')
  const [gone, setGone] = useState<Set<string>>(new Set()) // deleted here: out of the list at once
  if (!seesUnverified(groupId)) return <div className="empty">{NOT_HERE}</div>
  const list = unverifiedThreads(groupId).filter((t) => !gone.has(t.id))
  const notSpam = (t: MailThread) => { setErr(''); void acceptMailSender(groupId, t.id) }
  const del = (t: MailThread) => {
    setErr(''); setGone((s) => new Set(s).add(t.id))
    deleteInChannel(groupId, t.id, [...t.ids].filter((x) => x !== t.id)).catch((e) => { setErr(fail(e)); setGone((s) => { const n = new Set(s); n.delete(t.id); return n }) })
  }
  return (
    <>
      <p className="hint unv-note">The sender’s address couldn’t be checked, so these aren’t in {where(groupId)}. Only stewards see them.</p>
      {err && <p className="err unv-err" role="alert">{err}</p>}
      {list.length === 0 && <div className="empty">Nothing here.</div>}
      {list.length > 0 && <div className="act-group page-rows unv-rows">
        {list.map((t) => (
          <Swipe key={t.id} enabled={!wide} labels={['Not spam', 'Delete']} onAccept={() => notSpam(t)} onDecline={() => del(t)}>
            <div className="unv-line">
              <button type="button" className="act page-row unv-row" onClick={() => go(`c/${encodeURIComponent(groupId)}/unverified/${t.id}`)}>
                <span className="unv-mi"><MailFace address={t.address} name={t.name} verified={false} /></span>
                <span className="t"><b>{t.subject || '(no subject)'}</b><small>{t.address} · {when(t.last)}</small></span>
                {!wide && <ChevronRightIcon />}
              </button>
              {wide && <span className="unv-row-acts">
                <button type="button" className="btn small unv-ok" onClick={() => notSpam(t)}>Not spam</button>
                <button type="button" className="btn small ghost unv-del" onClick={() => del(t)}>Delete</button>
              </span>}
            </div>
          </Swipe>
        ))}
      </div>}
    </>
  )
}

/** c/<id>/unverified/<thread id>: one opened, on its own screen (not beside the channel). */
export function UnverifiedRoute({ groupId, id }: { groupId: string; id: string }) {
  useVersion()
  const t = mailThreads(groupId, knownGroupsKey()).of.get(id)
  if (!t || !t.unverified || !seesUnverified(groupId)) return <div className="screen"><div className="topbar"><button className="icon-btn" aria-label="Back" onClick={() => up(`c/${encodeURIComponent(groupId)}`)}>‹</button><h1>Thread</h1></div><div className="empty">{NOT_HERE}</div></div>
  return <UnverifiedMail key={t.id} groupId={groupId} t={t} />
}

/** One opened (board email/unverified-thread): the e-mail, the box saying why it is here, Delete. */
export function UnverifiedMail({ groupId, t, pane = false }: { groupId: string; t: MailThread; pane?: boolean }) {
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const g = group(groupId)
  const chan = `c/${encodeURIComponent(groupId)}`
  const list = chan + '/unverified'
  const back = () => up(list)
  const notSpam = () => { void acceptMailSender(groupId, t.id); replaceHash(`#/${chan}/thread/${t.id}`) } // now an e-mail thread like any other
  const del = async () => {
    setBusy(true); setErr('')
    try {
      await deleteInChannel(groupId, t.id, [...t.ids].filter((x) => x !== t.id))
      replaceHash('#/' + (unverifiedThreads(groupId).some((x) => x.id !== t.id) ? list : chan))
    } catch (e) { setErr(fail(e)); setBusy(false) }
  }
  if (!seesUnverified(groupId)) return <div className="screen"><div className="topbar">{!pane && <button className="icon-btn" aria-label="Back" onClick={() => up(chan)}>‹</button>}<h1>Thread</h1></div><div className="empty">{NOT_HERE}</div></div>
  return (
    <div className="screen unv-screen">
      <div className="topbar">
        {!pane && <button className="icon-btn" aria-label="Back to Unverified senders" onClick={back}>‹</button>}
        <h1>{t.subject || '(no subject)'}<small>{channelIcon(g)} {g?.name ?? groupId} · <span className="unv-pill">Unverified</span></small></h1>
        {pane && <button className="icon-btn" aria-label="Close" onClick={back}><CloseIcon /></button>}
      </div>
      <div className="scroll">
        <div className="unv-box" role="note"><Shield /><span><b>Unverified sender</b>The address {t.address} couldn’t be checked. It may not be who it says.</span></div>
        {t.mails.filter((x) => x.dir === 'in').map((x) => (
          <div key={x.m.ev.id} className="unv-mail" id={'m-' + x.m.ev.id}>
            <div className="unv-mh"><MailFace address={x.address} name={x.name} verified={false} size={24} /><span><b>{x.address}</b> e-mailed</span><time>{when(x.m.ev.created_at)}</time></div>
            <div className="unv-mb">
              <b className="unv-subj">{x.subject || '(no subject)'}</b>
              {/* plain text only: no links, no pictures from a sender nobody could check */}
              <p className="unv-text">{mailText(x.m.text, { subject: x.subject }) || '(empty)'}</p>
            </div>
          </div>
        ))}
      </div>
      <div className="unv-acts">
        {err && <p className="err" role="alert">{err}</p>}
        <button type="button" className="btn unv-ok" disabled={busy} onClick={notSpam}>Not spam</button>
        {knownGroupsKey() && <button type="button" className="btn unv-del" disabled={busy} onClick={() => void del()}>{busy ? 'Deleting…' : 'Delete'}</button>}
      </div>
    </div>
  )
}
