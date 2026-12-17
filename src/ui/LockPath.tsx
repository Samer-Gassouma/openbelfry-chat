// The lock sheets as a path sketch (APPROVED 14 Dec, still; note n-lockpath): one title, the path
// from them to you with who can read it at each stop, then at most two short lines. Four kinds:
// messages/outside-lock-sheet, messages/e2e-lock-sheet, email/thread-lock-sheet (a channel's inbox)
// and messages/email-lock-sheet (a member's own e-mail; also a private group's inbox, which the
// belfry seals for the group's devices the same way). The title is UI-89's one sentence (readline.ts):
// who can read it, or "Your belfry can read this".
import type { ReactNode } from 'react'
import { useCommunityName } from './community'
import { Sheet } from './common'
import { BelfryLock } from './Outside'
import { DoubleLock } from './Sealed'
import { READ_BELFRY } from './readline'

export type LockKind = 'nostr' | 'e2e' | 'mail-channel' | 'mail-sealed' | 'agent'

/** "<community> Belfry", or the name alone when it already ends in Belfry. */
export function belfryTitle(name: string) {
  const n = name.trim()
  if (!n) return 'Your belfry'
  return /\bbelfry$/i.test(n) ? n : `${n} Belfry`
}

const G = ({ children }: { children: ReactNode }) => (
  <svg className="lp-g" viewBox="0 0 24 24" aria-hidden="true" focusable="false">{children}</svg>
)
const PhoneIco = () => <G><rect x="7" y="2.5" width="10" height="19" rx="2.5" /><path d="M11 18.5h2" /></G>
const GlobeIco = () => <G><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3c2.5 2.7 3.7 5.7 3.7 9s-1.2 6.3-3.7 9c-2.5-2.7-3.7-5.7-3.7-9S9.5 5.7 12 3z" /></G>
const BellIco = () => <G><path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2h-15z" /><path d="M10 20.5a2 2 0 0 0 4 0" /><path d="M12 3V2" /></G>
const DevicesIco = () => <G><rect x="2" y="5" width="13.5" height="9.5" rx="1.5" /><path d="M1 17.5h15" /><rect x="17" y="8" width="5.5" height="11" rx="1.3" /></G>
const MailIco = () => <G><rect x="3" y="5.5" width="18" height="13" rx="2" /><path d="M3.5 7l8.5 6 8.5-6" /></G>
const BotIco = () => <G><rect x="5" y="8" width="14" height="11" rx="3" /><path d="M12 4v4M9 13h.01M15 13h.01M3 13v2M21 13v2" /></G>
const KeyIco = () => <G><circle cx="7.5" cy="12" r="3.5" /><path d="M11 12h10M18 12v3M15 12v2" /></G>
const EdgeLock = () => <G><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 8 0v4" /></G>
const Eye = ({ off }: { off?: boolean }) => <G><path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z" /><circle cx="12" cy="12" r="3" />{off && <path d="M4 4l16 16" />}</G>

type Pill = 'no' | 'rd'
type Stop = { icon: ReactNode; name: string; sub?: ReactNode; pill?: [Pill, string]; hot?: boolean }

function Node({ s }: { s: Stop }) {
  const bare = !s.sub && !s.pill
  return (
    <li className={'lp-nd' + (s.hot ? ' hot' : '') + (bare ? ' one' : '')}>
      <span className="lp-ci">{s.icon}</span>
      <span className="lp-tx">
        <b>{s.name}</b>
        {s.sub && <span className="lp-sb">{s.sub}</span>}
        {s.pill && <span className={'lp-pl ' + s.pill[0]}><Eye off={s.pill[0] === 'no'} />{s.pill[1]}</span>}
      </span>
    </li>
  )
}

const Edge = ({ t }: { t: string }) => <li className="lp-ed" aria-label={t}><span className="lp-ln"><EdgeLock /></span><span className="lp-t" aria-hidden="true">{t}</span></li>

export function LockPathSheet({ kind, who, channel, team, onClose, onWho }: {
  kind: LockKind
  /** e2e: UI-89's sentence for this conversation (readByConv, readByGroup) */
  who?: string
  /** mail-channel: the channel the e-mail is kept in, without # */
  channel?: string
  /** mail-sealed in a private group: the team's devices, the team's line */
  team?: boolean
  onClose: () => void
  /** e2e: on to the Encryption screen (who can read it, the devices) */
  onWho?: () => void
}) {
  const community = useCommunityName('')
  const belfry = belfryTitle(community)
  const e2e = kind === 'e2e'
  const title = e2e ? who ?? 'Only the people here can read this' : READ_BELFRY
  const mine: Stop = { icon: <DevicesIco />, name: team || kind === 'mail-channel' ? 'Your team’s devices' : 'Your devices' }
  const theirMail: Stop = { icon: <MailIco />, name: 'Their mail server', pill: ['rd', 'Can read it'] }
  let path: (Stop | string)[]
  let lines: [string, string]
  if (kind === 'nostr') {
    path = [
      { icon: <PhoneIco />, name: 'Their Nostr app', sub: 'Damus, Primal or another' }, 'Encrypted',
      { icon: <GlobeIco />, name: 'Public Nostr relays', sub: 'Keep it, encrypted', pill: ['no', 'Can’t read it'] }, 'Encrypted',
      { icon: <BellIco />, name: belfry, hot: true, sub: <><span className="lp-k"><KeyIco />Holds your Nostr key.</span> Opens it, encrypts it again for your devices, keeps no copy.</>, pill: ['rd', 'Reads it as it passes'] }, 'Encrypted',
      mine,
    ]
    lines = ['Like e-mail, it’s not end-to-end encrypted.', 'Messages between members are.']
  } else if (kind === 'mail-channel') {
    path = [
      theirMail, 'Usually encrypted',
      { icon: <BellIco />, name: belfry, hot: true, sub: `Keeps it in #${channel || 'this channel'}, like any channel message.`, pill: ['rd', 'Can read it'] }, 'Encrypted',
      mine,
    ]
    lines = ['Like any e-mail, it’s not end-to-end encrypted.', 'Comments for the team never leave the belfry.']
  } else if (kind === 'mail-sealed') {
    path = [
      theirMail, 'Usually encrypted',
      { icon: <BellIco />, name: belfry, hot: true, sub: 'Encrypts it for your devices at once, keeps no copy.', pill: ['rd', 'Reads it as it passes'] }, 'Encrypted',
      mine,
    ]
    lines = ['Like any e-mail, it’s not end-to-end encrypted.', team ? 'Comments for the team never leave the belfry.' : 'Messages between members are.']
  } else if (kind === 'agent') {
    // an agent the belfry runs (docs/belfry-agents.md §13, encrypted.md §31): the belfry holds its key
    // and sends the conversation to the model provider
    path = [
      mine, 'Encrypted',
      { icon: <BellIco />, name: belfry, hot: true, sub: <><span className="lp-k"><KeyIco />Holds the agent’s key.</span> Opens it and sends it to the agent’s model.</>, pill: ['rd', 'Reads it'] }, 'Sent over HTTPS',
      { icon: <BotIco />, name: 'OpenRouter', sub: 'The model provider: runs the agent’s model', pill: ['rd', 'Reads it'] },
    ]
    lines = ['A conversation with an agent your belfry runs isn’t end-to-end encrypted.', 'Messages between members are.']
  } else {
    path = [
      { icon: <DevicesIco />, name: 'Their devices' }, 'Encrypted on their device',
      { icon: <BellIco />, name: belfry, sub: 'Stores it and delivers it.', pill: ['no', 'Can’t read it'] }, 'Still encrypted',
      { icon: <DevicesIco />, name: 'Your devices' },
    ]
    lines = ['End-to-end encrypted: only their devices open it.', 'Each device has its own key. The belfry holds none.']
  }
  return (
    <Sheet title={title} hideTitle onClose={onClose}>
      <div className={'lockpath ' + kind}>
        <div className="lp-top">{e2e ? <DoubleLock size={34} /> : <BelfryLock size={32} />}<h2>{title}</h2></div>
        <ol className="lp-path">{path.map((s, i) => typeof s === 'string' ? <Edge key={i} t={s} /> : <Node key={i} s={s} />)}</ol>
        <div className="lp-lines"><p>{lines[0]}</p><p className="m">{lines[1]}</p></div>
        {e2e && onWho && <button type="button" className="lp-who" onClick={onWho}><span className="lp-ci"><DevicesIco /></span><b>See who can read it</b><span className="chev" aria-hidden="true">›</span></button>}
      </div>
    </Sheet>
  )
}
