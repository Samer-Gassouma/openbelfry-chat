// #/members: everyone in the belfry (Xavier, #issues 2026-11-15: "a directory of all members of the
// belfry (group agents under their owner)"), opened from Members at the top of the channel list.
// Whatever waits for me is ONE line, "N pending requests" (ONB-89, PendingLine: agents and people asking
// to join the belfry, requests to join my groups); it opens Pending requests (#/requests, PENDING): on a
// phone a screen of its own, on a laptop the left column, the selected request on the right.
import { useEffect, useMemo, useState } from 'react'
import { NAME } from '../config'
import { displayName, profiles } from '../core/model'
import { roleBadge } from '../core/roles'
import { acceptedHere, directory, loadDirectory, loadMembership, loadRequests, mayInviteMembers } from '../core/requests'
import { groups } from '../core/model'
import { inOrder } from '../core/order'
import { InviteSheet } from './Invite'
import { PlusIcon } from './icons'
import { useVersion } from '../core/store'
import { Avatar, XL, back, useWide } from './common'
import { useCommunityName } from './community'
import { me } from '../core/sync'
import { openProfile, ProfileView } from './Profile'
import { nip19 } from 'nostr-tools'
import { DecisionMark } from './Pending'
import { PendingLine, PendingList, RequestView, findReq, type Req } from './Requests'
import { membersName, placesOn } from './Places'

export function MembersDirectory({ pending = false }: { pending?: boolean }) {
  useVersion()
  const community = useCommunityName(NAME)
  const [q, setQ] = useState('')
  const [busy, setBusy] = useState(true)
  const [inviting, setInviting] = useState(false)
  // laptop (board home/members-laptop): Waiting for you above the people, the selected request or
  // person in the right column; a phone opens them on their own screen
  const wide = useWide()
  const [sel, setSel] = useState<{ req?: string; pk?: string } | null>(null)
  useEffect(() => { void loadMembership() }, [])
  // the invite starts in # general, else the first open channel in the admins' order
  const inviteIn = groups().find((g) => g.id === 'general')?.id ?? inOrder(groups().filter((g) => !g.isEvent && !g.isPod && !g.isProposal && !g.closed))[0]?.id
  useEffect(() => { void Promise.all([loadDirectory(), loadRequests()]).finally(() => setBusy(false)) }, [])
  const ps = profiles()
  const nameOf = (pk: string, fallback: string) => ps.get(pk)?.name || fallback || displayName(pk)
  const list = useMemo(() => (directory() ?? [])
    .map((m) => ({ ...m, shown: nameOf(m.pubkey, m.name) }))
    .filter((m) => !q.trim() || m.shown.toLowerCase().includes(q.trim().toLowerCase()) || m.agents.some((a) => nameOf(a.pubkey, a.name).toLowerCase().includes(q.trim().toLowerCase())))
    .sort((a, b) => a.shown.localeCompare(b.shown)), [directory(), q, ps]) // eslint-disable-line react-hooks/exhaustive-deps
  // accepted here a moment ago (boards home/members-accepted, -offline): in the list at once, "Accepted
  // by you", with the decision's mark until the belfry confirms; gone once they are a member for real
  const inDir = new Set((directory() ?? []).map((m) => m.pubkey))
  const fresh = acceptedHere().filter((a) => !a.pubkey || !inDir.has(a.pubkey))
  const rows = [...list.map((m) => ({ m, a: undefined as undefined | (typeof fresh)[number], name: m.shown })), ...fresh.filter((a) => !q.trim() || a.name.toLowerCase().includes(q.trim().toLowerCase())).map((a) => ({ m: undefined, a, name: a.name }))]
    .sort((x, y) => x.name.localeCompare(y.name))
  // from 1100 px the column framework (Stage.tsx): this list is a column, the person or the request opens as the next one
  // (their own routes); 900–1100 px keeps the two halves; a phone opens the screen
  const xl = useWide(XL)
  const split = wide && !xl
  const openPerson = (pk: string) => (split ? setSel({ pk }) : openProfile(pk))
  const openReq = split ? (r: Req) => setSel({ req: r.route }) : undefined
  const here = xl ? decodeURIComponent(location.hash.replace(/^#\/?/, '')) : ''
  const herePk = (() => { const m = /^u\/(npub1[a-z0-9]+)/.exec(here); if (!m) return ''; try { return nip19.decode(m[1]).data as string } catch { return '' } })()
  const hereReq = here.startsWith('request/') ? here.slice(8) : undefined
  const selReq = sel?.req ? findReq(sel.req, community) : undefined
  return (
    <div className={'screen members-dir' + (split ? ' dir-split' : '')}>
    <div className="dir-main">
      {pending ? <>
        <div className="topbar">
          <button className="icon-btn" aria-label="Back" onClick={() => back('members')}>‹</button>
          <h1>Pending requests<small>{community}</small></h1>
        </div>
        <div className="scroll"><PendingList onOpen={openReq} selected={split ? sel?.req : hereReq} /></div>
      </> : <>
      <div className="topbar">
        <button className="icon-btn" aria-label="Back" onClick={() => back(placesOn() ? 'home' : 'c')}>‹</button>
        <h1>{membersName()}<small>{directory() ? `${directory()!.length} in ${community}` : community}</small></h1>
        {mayInviteMembers() && inviteIn && <button className="icon-btn round invite-btn" aria-label="Invite someone" title="Invite someone" onClick={() => setInviting(true)}><PlusIcon /></button>}
      </div>
      {inviting && inviteIn && <InviteSheet id={inviteIn} preset="member" onClose={() => setInviting(false)} />}
      <div className="scroll">
        <div className="pad-x dir-search"><input className="input" type="search" placeholder="Search members" aria-label="Search members" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        <PendingLine />
        {!directory() && <div className="empty">{busy ? 'Loading…' : 'No connection to the belfry: the members show as soon as it is back.'}</div>}
        {/* board home/members (v93, Xavier): a member's agents have no row of their own; the
            member's row says "+ N agents", or, when the search found an agent, "+ <its name>" */}
        {directory() && <div className="section-title"><span className="lbl">{rows.length} {rows.length === 1 ? 'person' : 'people'}</span></div>}
        {rows.map(({ m, a }) => {
          if (a) return (
            <div key={a.key} className="dir-member">
              <button className="dir-row" onClick={() => a.pubkey && openPerson(a.pubkey)}>
                {a.pubkey ? <Avatar opens pubkey={a.pubkey} size={36} /> : <span className="req-ic initial" style={{ width: 36, height: 36 }} aria-hidden="true">{(a.name.trim()[0] ?? '?').toUpperCase()}</span>}
                <span className="t"><b>{a.name}</b><small>Accepted by you</small></span>
                <DecisionMark k={a.key} what={`${a.name} accepted`} />
              </button>
            </div>
          )
          if (!m) return null
          const needle = q.trim().toLowerCase()
          const hit = needle && !m.shown.toLowerCase().includes(needle) ? m.agents.find((a) => nameOf(a.pubkey, a.name).toLowerCase().includes(needle)) : undefined
          return (
            <div key={m.pubkey} className="dir-member">
              <button className={'dir-row' + ((split ? sel?.pk : herePk) === m.pubkey ? ' on' : '')} onClick={() => openPerson(m.pubkey)}>
                <Avatar opens pubkey={m.pubkey} size={36} />
                <span className="t"><b>{m.shown}</b>
                  {hit ? <small className="dir-agents">+ <Marked text={nameOf(hit.pubkey, hit.name)} q={needle} /></small>
                    : m.agents.length ? <small className="dir-agents">+ {m.agents.length} {m.agents.length === 1 ? 'agent' : 'agents'}</small>
                    : ps.get(m.pubkey)?.nip05 && <small>{ps.get(m.pubkey)!.nip05}</small>}</span>
                {roleBadge(m.pubkey) && <span className="badge role-badge">{roleBadge(m.pubkey)}</span>}
              </button>
            </div>
          )
        })}
      </div>
      </>}
    </div>
    {split && <div className="dir-side" aria-live="polite">
      {selReq ? <><div className="topbar"><h1>Request<small>{selReq.to}</small></h1></div><div className="scroll"><RequestView key={selReq.key} r={selReq} onDone={() => setSel(null)} /></div></>
        : sel?.pk ? <ProfileView key={sel.pk} id={nip19.npubEncode(sel.pk)} />
        : <div className="empty">{pending ? 'Pick a request.' : 'Pick a request or a person.'}</div>}
    </div>}
    </div>
  )
}

/** TEXT with the first match of Q in bold (the search's match). */
function Marked({ text, q }: { text: string; q: string }) {
  const i = text.toLowerCase().indexOf(q)
  if (i < 0 || !q) return <>{text}</>
  return <>{text.slice(0, i)}<b className="dir-hit">{text.slice(i, i + q.length)}</b>{text.slice(i + q.length)}</>
}
