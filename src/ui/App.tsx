import { OutsidePrivacy, RequestsScreen } from './Outside'
import { outsideHere } from '../core/outside'
import { startPrivReceipts } from '../core/privsend'
import { readReceipts, setReadReceipts, startSettings } from '../core/settings'
import { MyFace } from './Pending'
import { dismissNotice, notices } from '../core/notice'
import { plainError } from '../core/net'
import { startReceipts } from '../core/receipts'
import { refreshMyRole } from '../core/myrole'
import { loadRelaySelf, relaySelf } from '../core/relayself'
import { startNames } from '../core/names'
import { setShowMyTyping, showMyTyping, typingStats, watchDms } from '../core/typing'
import { replaceHash } from '../core/nav'
import { appGroupPath, startAppGroups } from '../core/appgroups'
import { lazy, Suspense, useEffect, useRef, useState, type ComponentType, type ReactNode } from 'react'
import { useTownBack, useTownFull } from './Town'
import { Backdrop, Col, isListRoute, tapIn, useColumnWheel, useListColumn, useRail, useRoomRight, useScrollToEnd } from './Stage'
import { branding } from '../core/branding'
import { closeDrawer, useDrawer } from './drawer'
import { Phone } from './Phone'
import { belfrySignOut, endSession, revokeWith, forgetDevice, clearSession, demoSession, finishSignIn, openAfterSignIn, pendingInvite, setOpenAfterSignIn, setPendingInvite, startSignIn, takeInviteFromUrl, loadSession, makeSigner, signerCalls, signerCallsIn, saveSession, setGuestInfo, guestInfo, type Session } from '../core/auth'
import { closeJoin, openingNow, reading, setOpening, useGuestMode } from '../core/guestmode'
import { GuestJoinHost, MemberInviteScreen, MemberNameScreen, OpeningScreen } from './GuestJoin'
import { nameNext } from '../core/guestjoin'
import { SIGNED_IN_AS, startAt, takeSignedInAs } from '../core/signedin'
import { releaseApplicantKey } from '../core/direct'
import type { SignedIn } from '../core/guestjoin'
import { CheckIcon, FoldLeftIcon, FoldRightIcon } from './icons'
import { accessState, agentOwner, isAdmin, loadAccessInfo, myGrant, onAccessInfo, remoteAppsOn, mailClientsOn } from '../core/access'
import { isAgent, isGuest } from '../core/invite'
import { wipe } from '../core/db'
import { accounts, activeId, allAccounts, discardActiveFor, dropActive, dropSlot, forgetAll, noteAccount, outboxCountOf, readOf, slotAge, takeAlready } from '../core/accounts'
import { roleBadge } from '../core/roles'
import { replyRoot, deletedGroup, displayName, group, groups, profiles, nameOf, eventByCoord, eventOfGroup, setEncryptedHere } from '../core/model'
import { createChannel, createPod } from '../core/actions'
import { hasEvent, loadAll, outboxItems, status, useVersion } from '../core/store'
import { enqueue, isLocalOnly, unsentItems, joinWithAccount, me, setAvatar, start, stop } from '../core/sync'
import { BELFRY, NAME, PLACE, TEST_RELAYS, THEME, getBackend, PRIMARY, ownOrigin } from '../config'
import { useGroupState } from '../core/groupstate'
import { startRequests } from '../core/requests'
import { loadRoles } from '../core/roles'
import { addedNotices as sealedNotices, askNow, testSignRoster, chainOf, deviceIn, devicePub, expectSealed, freshStart, keyCount, isSealedConv, readyChain, setSealedUsername, startSealed, takeLinkSecret } from '../core/sealedrt'
import { itWasMe, onlyDevice } from '../core/sealed'
import { isBelfryAdmin } from '../core/people'
import { eventLinkFromUrl, pendingApplication, setPendingApplication, ticketLinkFromUrl, sendUnsentApplication, takeWelcomeBack, unsentApplication } from '../core/events'
import { ChannelList, ChannelView, ThreadView } from './Chat'
import { groupsKey, setMyAddress, startDms } from '../core/dm'
import { startReadState } from '../core/readstate'
import { back, Btn, devMode, fmtDay, fmtTime, go, openProfile, setDevMode, SwitchRow, Topbar, useRoute, useWide, WIDE3, XL } from './common'
import { dropCode, OpenInvite, MembershipScreen, WelcomeScreen } from './Login'
import { ApplyScreen, CalendarPlace, GroupsScreen, HomeScreen, SidePlaces, TabBar, TodayWidgets, TodosScreen, noteRecent, placeOf, placesOn, townPath } from './Places'
import { cardNow, hashtagSlug, setDemoMake, takeCardFromUrl } from '../core/cards'
import { encProbe, encTest, encWhy, typingWhy, messageIdFor, onRemoved, removedNow, startEnc } from '../core/enc/runtime'
import { testFormat3 } from '../core/access'
import { RequestScreen, UndoBar } from './Requests'
import { AllowPrompt, DevicesScreen, EncryptionScreen, FreshElsewherePrompt, OnlyDeviceAlert, ShowHowScreen } from './Sealed'
import { EventsScreen } from './Calendar'
import { ArchivedScreen, DeletedGroup, GroupPage } from './GroupPage'
import { MentionsScreen } from './Mentions'
import { UnverifiedRoute } from './Unverified'
import { CardScreen } from './Card'
import { GroupWho } from './WhoCanRead'
import { CharterScreen, WelcomeFlow, welcomeDue } from './Charter'

// Route-level code splitting: secondary screens load on demand instead of inflating the initial bundle.
const lazyOf = <K extends string, M extends Record<K, ComponentType<any>>>(load: () => Promise<M>, k: K) =>
  lazy(() => load().then((m) => ({ default: m[k] })))

const Admin = lazyOf(() => import('./Admin'), 'Admin')
const AboutBelfry = lazyOf(() => import('./Accounts'), 'AboutBelfry')
const AccountsScreen = lazyOf(() => import('./Accounts'), 'AccountsScreen')
const Diagnostics = lazyOf(() => import('./Accounts'), 'Diagnostics')
const RemoteAppsScreen = lazyOf(() => import('./RemoteApps'), 'RemoteAppsScreen')
const MailClientScreen = lazyOf(() => import('./MailClient'), 'MailClientScreen')
const AgentPromptScreen = lazyOf(() => import('./AgentPrompt'), 'AgentPromptScreen')
const ConvTodosColumn = lazyOf(() => import('./TodoColumn'), 'ConvTodosColumn')
const PersonTodosColumn = lazyOf(() => import('./TodoColumn'), 'PersonTodosColumn')
const BelfryEventsScreen = lazyOf(() => import('./BelfryEvents'), 'BelfryEventsScreen')
const BelfryEventPane = lazyOf(() => import('./BelfryEvents'), 'BelfryEventPane')
const BrandingScreen = lazyOf(() => import('./Branding'), 'BrandingScreen')
const ChannelInfo = lazyOf(() => import('./ChannelInfo'), 'ChannelInfo')
const TodoScreen = lazyOf(() => import('./ChannelInfo'), 'TodoScreen')
const ChannelPage = lazyOf(() => import('./ChannelMenu'), 'ChannelPage')
const Connections = lazyOf(() => import('./Connections'), 'Connections')
const MembersDirectory = lazyOf(() => import('./Directory'), 'MembersDirectory')
const EventJoinScreen = lazyOf(() => import('./Events'), 'EventJoinScreen')
const EventScreen = lazyOf(() => import('./Events'), 'EventScreen')
const EventWaitScreen = lazyOf(() => import('./Events'), 'EventWaitScreen')
const MessagesList = lazyOf(() => import('./Messages'), 'MessagesList')
const MessageThread = lazyOf(() => import('./Messages'), 'MessageThread')
const ProfileView = lazyOf(() => import('./Profile'), 'ProfileView')
const SearchView = lazyOf(() => import('./Search'), 'SearchView')
const SettingsScreen = lazyOf(() => import('./Settings'), 'SettingsScreen')
const SignInMethods = lazyOf(() => import('./SignInMethods'), 'SignInMethods')
const GuardrailsScreen = lazyOf(() => import('./Guardrails'), 'Guardrails')
const GuardrailDocs = lazyOf(() => import('./GuardrailDocs'), 'GuardrailDocs')

const CHANNEL_PAGES = new Set(['pinned', 'proposals', 'todos', 'photos', 'files', 'groups', 'topics', 'members', 'notifications', 'settings', 'log', 'unverified'])
const eventPath = (e: { d: string; slug?: string }) => 'events/' + encodeURIComponent(e.slug || e.d)

// demo: a card's claim makes its group or topic here, as the belfry's groups key would
// (as the cards server does, Belfry 7bfa781: a topic's name is its hashtag, about "<topic> · <description>",
// and it is announced in general with ["t","new-topic"], ["channel", <hashtag>])
if (getBackend() === 'demo') setDemoMake(async (kind, f) => {
  if (kind !== 'topic') return createPod(f.title.trim(), f.about.trim(), 'general', { closed: false, prompt: '' })
  const tag = hashtagSlug(f.hashtag), about = f.about.trim() // (Cards v87: the hashtag is the name, the description the about)
  const id = await createChannel(tag, about, tag)
  await enqueue('groups', { kind: 9, tags: [['h', 'general'], ['t', 'new-topic'], ['channel', tag]], content: `# New topic: #${tag} · ${about}\n${ownOrigin()}${location.pathname}#/c/${tag}` })
  return id
})

type Phase = { p: 'loading' } | { p: 'out'; error?: string } | { p: 'in'; s: Session }

/** encrypted/removed-device: one full screen; this device's messages and keys are already gone. */
function RemovedScreen({ r }: { r: { at: number; by?: string } }) {
  const when = r.at ? `${fmtDay(new Date(r.at * 1000)).toLowerCase()} at ${fmtTime(r.at)}` : ''
  return (
    <div className="screen login removed-device" role="alert">
      <h2>This device was removed</h2>
      <p>{r.by ? `${r.by} removed it` : 'Another of your devices removed it'}{when ? ` ${when}` : ''}. Your messages were deleted from this device. They’re still on your other devices.</p>
      <button className="btn" onClick={() => { location.hash = ''; location.reload() }}>Sign in again</button>
    </div>
  )
}

export function App() {
  const [phase, setPhase] = useState<Phase>({ p: 'loading' })
  const appRoute = useRoute()
  // another of my devices removed this one (§16.6): its data goes at once, then one screen
  const [removedHere, setRemovedHere] = useState(removedNow())
  useEffect(() => onRemoved(() => void (async () => {
    stop(); await clearSession(); await wipe(); forgetDevice()
    setRemovedHere(removedNow())
  })()), [])
  const backend = getBackend()
  const [signInFirst, setSignInFirst] = useState(false)
  const [, setCardTick] = useState(0)

  useEffect(() => {
    void (async () => {
      takeCardFromUrl() // a printed card (#/g/<id>): kept until it is dealt with
      takeInviteFromUrl() // a guest link (#/join/<token>): kept until it is used
      takeLinkSecret() // Link a phone (sealed.md §5.2): #l=<secret>, kept until this device has asked
      // back from the village sign-in page?
      try {
        const fresh = await finishSignIn()
        if (fresh) {
          await wipe() // a new account: don't show the previous one's cache
          await saveSession(fresh)
          return setPhase({ p: 'in', s: fresh })
        }
      } catch (e) {
        return setPhase({ p: 'out', error: plainError(e) })
      }
      // Offline first: a stored session opens straight into the app, from cache.
      let s = await loadSession()
      if (s && s.backend !== backend) {
        // switching demo <-> belfry: never mix the two event logs
        await clearSession()
        await wipe()
        s = undefined
      }
      // a guest link and nobody signed in: the loading screen from here until its channel is drawn
      if (!s && pendingInvite()) setOpening({})
      setPhase(s ? { p: 'in', s } : { p: 'out' })
    })()
  }, [])
  useGuestMode()

  const enter = async (s: Session) => {
    await saveSession(s)
    setPhase({ p: 'in', s })
  }

  // signed in from the start screen (Log in, or this browser's application accepted): in the
  // chat at once, no reload; "Signed in as <address>" for 3 s
  const directIn = async (r: SignedIn) => {
    await wipe() // a new account: nothing of another one's cache
    try { sessionStorage.setItem(SIGNED_IN_AS, r.address) } catch { /* private mode */ }
    if (location.pathname === '/apply') history.replaceState(history.state, '', '/' + location.search + location.hash)
    // Preserve an existing deep link (#/c/<id>/m/…, #/dm/…, #/events/…, #/u/…) when signing in from a notification/email link
    const deep = /^#\/(c|dm|events|u|cal)\//.test(location.hash)
    if (!pendingInvite() && !deep) replaceHash(r.open ? `#/c/${encodeURIComponent(r.open)}` : '#/c/general')
    await enter(r.session)
  }

  const signOut = async () => {
    if (unsentItems().length && !confirm(`${unsentItems().length} messages are not sent yet and will be lost. Sign out anyway?`)) return
    const s = phase.p === 'in' ? phase.s : undefined
    // this device's session ends in the signer too (its key can sign nothing any more), while
    // the session can still sign the request; then nothing of it stays on the device, and the
    // next sign-in starts from a new key
    if (s?.backend === 'belfry') await endSession(s)
    setGuestInfo(null)
    stop()
    await clearSession()
    await wipe()
    forgetDevice()
    // this account only: its database goes; another account of this browser opens if there is one
    const another = await dropActive()
    location.hash = ''
    if (s?.backend === 'belfry' && !another) return belfrySignOut(s)
    location.reload()
  }

  // An address proven in guest mode had an account that holds its own key (409 taken): this
  // guest session goes, and the person signs in; the channel opens after.
  const signInInstead = async (channel: string, moved: boolean) => {
    const s = phase.p === 'in' ? phase.s : undefined
    if (s?.backend === 'demo') { setGuestInfo(null); closeJoin(); await clearSession(); await wipe(); location.hash = ''; return location.reload() }
    if (s && !moved) await endSession(s) // (moved: the belfry closed the guest account itself)
    stop()
    await clearSession()
    await wipe()
    forgetDevice()
    setOpenAfterSignIn(channel)
    await startSignIn()
    await new Promise(() => { /* the page is leaving: the button stays busy */ })
  }

  // The loading screen of a guest link stays mounted from the link to the channel (the same
  // element over whatever comes under it), so nothing blinks in between.
  const op = openingNow()
  const veil = op ? <OpeningScreen name={op.name} /> : null
  if (removedHere) return <RemovedScreen r={removedHere} />
  if (phase.p === 'loading') return veil
  // a printed card opened by someone who isn't signed in: start its group, or its guest link
  if (phase.p === 'out' && cardNow() && !signInFirst && !phase.error)
    return <Suspense fallback={<div className="screen" />}><CardScreen id={cardNow()} onIn={directIn} onStarted={() => {}} onClose={() => setCardTick((n) => n + 1)}
      onInvite={() => { setOpening({}); setCardTick((n) => n + 1) }} /></Suspense>
  if (phase.p === 'out' && pendingInvite() && !signInFirst && !phase.error)
    return <>{veil}<OpenInvite token={pendingInvite()} backend={backend} onSignIn={() => setSignInFirst(true)}
      onJoined={async (s) => { await wipe(); await enter(s) }} /></>
  // a ticket's QR opened by someone who isn't signed in: the event's public page
  if (phase.p === 'out' && ticketLinkFromUrl()) {
    location.replace(`https://${BELFRY.domain}/events/${encodeURIComponent(ticketLinkFromUrl())}`)
    return null
  }
  // an event's URL opened in the chat by someone with no account: the event, RSVP or apply
  if (phase.p === 'out' && eventLinkFromUrl() && !signInFirst && !phase.error)
    return <Suspense fallback={<div className="screen" />}><EventJoinScreen link={eventLinkFromUrl()} backend={backend} onSignIn={() => { setPendingEvent(eventLinkFromUrl()); startAt('login'); setSignInFirst(true) }}
      onApply={() => { setPendingEvent(eventLinkFromUrl()); startAt('apply'); setSignInFirst(true) }}
      onJoined={async (s) => { await wipe(); await enter(s) }}
      onDemo={(name) => void enter(demoSession(`${name.toLowerCase().replace(/[^a-z0-9]+/g, '.') || 'guest'}@example.org`))} /></Suspense>
  // #/guardrails/sync opened while logged out: the sync view itself says to log in first
  // (no separate guardrail password, and the existing OpenBelfry sign-in is the only way in)
  if (phase.p === 'out' && appRoute[0] === 'guardrails' && (appRoute[1] ?? '').split('?')[0] === 'sync')
    return <Suspense fallback={<div className="screen" />}><GuardrailsScreen sub="sync" /></Suspense>
  if (appRoute[0] === 'guardrails' && (appRoute[1] ?? '').split('?')[0] === 'docs') return <Suspense fallback={<div className="screen" />}><GuardrailDocs /></Suspense>
  if (phase.p === 'out') return <WelcomeScreen invited={!!pendingInvite()} backend={backend} error={phase.error} onDemo={(email) => enter(demoSession(email))} onIn={directIn} />
  return <>{veil}<Village key={phase.s.bunkerUrl ?? phase.s.email} session={phase.s} onSignOut={signOut} onSignIn={signInInstead} /></>
}

function Village({ session, onSignOut, onSignIn }: { session: Session; onSignOut: () => void; onSignIn: (channel: string, moved: boolean) => Promise<void> }) {
  const [ready, setReady] = useState(false)
  const [error, setError] = useState('')
  const [, setTick] = useState(0)
  useEffect(() => onAccessInfo(() => setTick((t) => t + 1)), [])
  // the groups relay's own key (metadata pinned to it): once the sync has started (before that it counts as local),
  // and again later if still unknown
  useEffect(() => {
    const t1 = setTimeout(() => void loadRelaySelf(), 1200)
    const t2 = setTimeout(() => { if (!relaySelf()) void loadRelaySelf() }, 10_000)
    return () => { clearTimeout(t1); clearTimeout(t2) }
  }, [session])
  // my role from the belfry (whois), at start and back in the app: never the guest view for a member (myrole.ts)
  useEffect(() => {
    const ask = () => { if (document.visibilityState === 'visible') void refreshMyRole() }
    const t = setTimeout(ask, 1500)
    document.addEventListener('visibilitychange', ask)
    return () => { clearTimeout(t); document.removeEventListener('visibilitychange', ask) }
  }, [session])
  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        await loadAll()
        const signer = await makeSigner(session)
        if (cancelled) return
        await start(signer, { localOnly: session.backend === 'demo' && !TEST_RELAYS })
        // signed in from the start screen: the applicant key leaves its slot once the saved
        // session has signed (a dead tab before this is still let in by /apply/status)
        void signer.sign({ kind: 27235, content: '', created_at: Math.floor(Date.now() / 1000), tags: [['u', 'belfry:session-check']] }).then(() => releaseApplicantKey(session.clientSecret), () => {})
        // direct messages and e-mail (dm.ts); my address is my name@domain
        setMyAddress(session.membership.nip05 ?? profiles().get(signer.pubkey)?.nip05 ?? (session.backend === 'demo' ? `${(session.email ?? 'me').split('@')[0]}@${PRIMARY}` : undefined))
        void startReadState() // what I read, shared across my devices (before startDms: it reads the marks)
        void startReceipts() // group receipts (docs/receipts.md §2): the ticks under my channel messages
        void startSettings() // my settings across my devices (belfry:settings: read receipts, §5)
        void startPrivReceipts() // private receipts, sending (§3): my 8576 in people conversations and private groups
        // sealed conversations (docs/sealed.md): this sign-in's device key is the session's client
        // key; members and admins only, never a guest session (§5.1). Sends wait until it has loaded.
        const sealedOn = (session.backend === 'belfry' || TEST_RELAYS) && !!session.clientSecret && !guestInfo()
        // encrypted conversations, format 3 (docs/encrypted.md): every chat session is a device, a
        // guest's too (the lead's ruling, the review's P1.1); read always, written when belfry.json says 3
        // (never for a guest's session: guests aren't on the community relay's whitelist; the lead, 2026-11-23)
        if ((session.backend === 'belfry' || TEST_RELAYS) && session.clientSecret && !guestInfo()) {
          void startEnc(session.clientSecret)
          if (TEST_RELAYS) Object.assign(window, { __enc: { state: encTest, format3: testFormat3, why: encWhy, probe: encProbe, relaySelf, typing: typingWhy, typingStats } })
        } else setEncryptedHere(() => false) // no runtime here (a guest, no device key): no key ever seen, nothing waits for it
        if (sealedOn) expectSealed()
        startDms()
        if (sealedOn && session.clientSecret) {
          setSealedUsername((session.membership.nip05 ?? profiles().get(signer.pubkey)?.nip05 ?? '').split('@')[0])
          void startSealed(session.clientSecret)
          // tests against a local relay only (sealedwire.cjs): public facts, never a secret
          if (TEST_RELAYS) Object.assign(window, { __sealed: { device: devicePub, inHead: deviceIn, ready: readyChain, sealed: isSealedConv, keys: keyCount, askNow, signRoster: testSignRoster, signerIn: signerCallsIn, signerCalls: () => signerCalls.map((c) => c.method), has: hasEvent, root: (pk: string) => chainOf(pk)?.rosters[0].id ?? '', fresh: (pk: string) => !!freshStart(pk), notices: () => sealedNotices().map((n) => n.device), itWasMe: (dev: string) => itWasMe(dev) } })
        }
        watchDms() // others typing to me (typing.ts): one live subscription on the community relay
        startNames() // names never known: asked for, never a shortened npub
        startAppGroups() // EV-94: the names, faces and tags of applications' groups, worked out on this device
        void groupsKey()
        if (session.backend === 'demo') await import('../core/demo-setup').then((m) => m.installDemo())
        setReady(true)
        // the village's read-only state (admins, whether it needs a first admin)
        if (session.backend === 'belfry') void loadAccessInfo()
        // members' roles (roles.ts): shown next to names; not asked in guest mode
        if (THEME === 'belfry' && !reading()) void loadRoles()
        // requests waiting for me (Requests.tsx) and the Membership settings
        if (THEME === 'belfry' && !reading()) startRequests()
      } catch (e) {
        setOpening(null)
        setError(plainError(e))
      }
    })()
    return () => { cancelled = true; stop() }
  }, [session.bunkerUrl, session.demoSecret])
  // this account's row in Accounts (who it is, its role); the same person signed in twice in two
  // slots: this new slot goes (its session ended) and the older one opens
  useVersion()
  const meP = ready ? profiles().get(me()) : undefined
  const badge = ready ? roleBadge(me()) : ''
  useEffect(() => {
    if (!ready) return
    const dups = noteAccount({ pubkey: me(), email: session.email, name: meP?.name, picture: meP?.picture, label: guestInfo() ? 'Guest' : badge || 'Member' })
    if (!dups.length) return
    // the slot that was there first stays; every other slot of the same person goes, its session ended
    const all = [...dups, accounts().find((a) => a.id === activeId())!].filter(Boolean)
    const keep = all.reduce((a, b) => (slotAge(a.id) <= slotAge(b.id) ? a : b))
    void (async () => {
      // a slot with unsent writes stays until they went out (a merge never loses a message)
      for (const d of dups) if (d.id !== keep.id && !(await outboxCountOf(d))) { const s = await readOf<Session>(d, 'session'); if (s) await revokeWith(s); await dropSlot(d.id) }
      if (keep.id === activeId()) return
      if (session.backend === 'belfry') await endSession(session)
      discardActiveFor(keep.id, keep.name || keep.email || meP?.name || 'this account')
    })()
  }, [ready, meP?.name, meP?.picture, badge]) // eslint-disable-line react-hooks/exhaustive-deps
  // A guest link just used: the loading screen stays until the channel can be drawn in full (the
  // relay let this key in and sent what it has, or said no), at most 10 s more.
  useGuestMode()
  const opening = !!openingNow()
  useEffect(() => {
    if (!opening || !ready) return
    if (isLocalOnly() || status.access !== 'unknown') return setOpening(null)
    const t = setTimeout(() => setOpening(null), 10_000)
    return () => clearTimeout(t)
  }, [opening, ready, status.access])

  const route = useRoute()
  const [card, setCard] = useState(cardNow)
  // a card's address opened while the app runs (a link in a message, the address bar)
  useEffect(() => { if (route[0] === 'g' && route[1]) { const c = takeCardFromUrl(); if (c) setCard(c) } }, [route[0], route[1]])
  const wide = useWide()
  const three = useWide(WIDE3)
  // from 1100 px (Branding canvas, branding/wide-*): the columns on the drawing, Today's widgets
  const xl = useWide(XL)
  const [rail, setRail] = useRail()
  const townOn = xl && branding().background !== 'none'
  useTownBack(townOn, route.join('/'))
  const wholeTown = useTownFull()
  const listCol = useListColumn(route)
  useEffect(() => { noteRecent(route) }, [route.join('/')]) // eslint-disable-line react-hooks/exhaustive-deps
  const stageRef = useRef<HTMLDivElement>(null), colsRef = useRef<HTMLDivElement>(null)
  const stageKey = [route.join('/'), listCol, ready, wide, xl].join('|')
  useScrollToEnd(colsRef, stageKey)
  useColumnWheel()
  const room = useRoomRight(stageRef, colsRef, stageKey)
  const drawer = useDrawer()
  useEffect(() => { if (wide) closeDrawer() }, [wide])
  // the channel or group the address names (c/<id>/…), and whether it is still there: a deleted
  // one shows that, whatever the link was to (groupstate.ts asks the relay when nothing is known)
  const chanId = route[1] ?? lastChannel() ?? groups()[0]?.id ?? 'general'
  const chanState = useGroupState((route[0] ?? 'c') === 'c' && route[1] ? chanId : undefined)
  // EV-94: an application's group opens as the application, from anywhere (never the plain group)
  const appPath = (route[0] ?? 'c') === 'c' && route[1] && !route[2] ? appGroupPath(route[1]) : undefined
  useEffect(() => { if (appPath) location.replace('#/' + appPath) }, [appPath])
  // an event's chat has the event's own address: its slug when it has one (Xavier, 2026-11-18:
  // "Always use the custom slug if one is set as a general rule"), never #/c/ev-<d>
  // (older events too, lead 2026-11-20); an old #/cal/<coord> address moves to the event's link
  const evRoute = route[0] === 'c' && route[1] && /^(ev|ws)-/.test(route[1]) && (!route[2] || route[2] === 'm') ? eventOfGroup(route[1])
    : route[0] === 'cal' && route[1] ? eventByCoord(route[1]) : undefined
  useEffect(() => {
    if (evRoute) replaceHash('#/' + eventPath(evRoute) + (route[0] === 'c' && route[2] === 'm' && route[3] ? '/m/' + route[3] : ''))
  }, [evRoute?.coord, evRoute?.slug, route[0], route[2], route[3]]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (status.access === 'ok') dropCode() }, [status.access]) // in: a saved code is spent
  // a guest link opened while signed in (or kept while signing in): this account gets the channel
  const [joined, setJoined] = useState('')
  useEffect(() => {
    if (!ready) return
    const token = takeInviteFromUrl() || pendingInvite()
    if (!token) return
    setPendingInvite('')
    if (session.backend === 'demo') { setJoined('You joined # general'); go('c/general'); return }
    joinWithAccount(token).then(
      ({ channel, already }) => { go('c/' + encodeURIComponent(channel)); setJoined(already ? '' : `You joined # ${nameOf(channel)}`) },
      (e) => setJoined(plainError(e)),
    )
  }, [ready, route.join('/')])
  useEffect(() => { if (!joined) return; const t = setTimeout(() => setJoined(''), 6000); return () => clearTimeout(t) }, [joined])
  // just signed in by a guest's code: "Signed in as <address>" for 3 s (said once)
  const [signedAs, setSignedAs] = useState(takeSignedInAs)
  // a second sign-in of the same person opened the account already here (accounts.ts)
  useEffect(() => { const a = takeAlready(); if (a) setJoined(`You’re already signed in as ${a}.`) }, [])
  // read on each render: a member link sets it while the app runs (the demo doesn't reload)
  const [, nameTick] = useState(0)
  const askName = session.backend === 'demo' || session.bunkerUrl ? nameNext() : null
  useEffect(() => { if (!signedAs) return; const t = setTimeout(() => setSignedAs(''), 3000); return () => clearTimeout(t) }, [signedAs])
  // signed in from an event's page: back to it; an application that got a place: done waiting
  useEffect(() => {
    if (!ready) return
    const link = pendingEvent()
    if (link) { setPendingEvent(''); go('events/' + encodeURIComponent(link)) }
    // signed in after guest mode said "you have an account": the channel they were reading
    const ch = openAfterSignIn()
    if (ch) { setOpenAfterSignIn(''); go('c/' + encodeURIComponent(ch)) }
  }, [ready])
  useEffect(() => { if (status.access === 'ok' && pendingApplication()) setPendingApplication(null) }, [status.access])
  // EV-70: the request of someone new (after their code) goes at once and is tried again until the
  // belfry has it (core/events.ts sendUnsentApplication); "Welcome back" when the code found an account
  useEffect(() => {
    if (!ready) return
    const w = takeWelcomeBack()
    if (w) setJoined(`Welcome back${w.name ? `, ${w.name}` : ''}. You are signed in with ${w.email}.`)
    let gone = false
    const tryNow = async () => { if (!gone && unsentApplication() && !unsentApplication()?.refused) await sendUnsentApplication() }
    void tryNow()
    const iv = setInterval(() => void tryNow(), 30_000)
    window.addEventListener('online', tryNow)
    return () => { gone = true; clearInterval(iv); window.removeEventListener('online', tryNow) }
  }, [ready])
  const toast = <>{joined ? <div className="toast" role="status"><span>{joined}</span><button onClick={() => setJoined('')}>OK</button></div> : null}{notices().slice(-1).map((t) => <div key={t} className="toast" role="alert"><span>{t}</span><button onClick={() => dismissNotice(t)}>OK</button></div>)}{signedAs ? <div className="toast signed-as" role="status"><CheckIcon /><span>Signed in as {signedAs}</span></div> : null}<GuestJoinHost onSignIn={onSignIn} /><UndoBar /></>
  if (opening) return null // under the guest link's loading screen: nothing else is drawn
  if (error)
    return (
      <div className="screen login">
        <h2>{THEME === 'belfry' ? "Can't reach your key" : "Can't reach your village key"}</h2>
        <p>{error}</p>
        <button className="btn" onClick={() => location.reload()}>Try again</button>
        <div style={{ height: 12 }} />
        <button className="btn ghost" onClick={onSignOut}>Sign out</button>
      </div>
    )
  if (!ready) return <div className="screen login"><p>Opening {PLACE}…</p></div>
  // someone who applied to an event before having anything here: the relay doesn't know them yet
  if (status.access === 'denied' && pendingApplication())
    return <Suspense fallback={<div className="screen" />}><EventWaitScreen title={pendingApplication()!.title} welcome={pendingApplication()!.welcome} onSignOut={onSignOut} /></Suspense>
  if (status.access === 'denied')
    return <MembershipScreen session={session} reason={status.accessReason} onSignOut={onSignOut} />

  // a member link, not used yet: log in or sign up, no channel behind it (#issues 2026-11-18)
  if (reading() && guestInfo()?.member) return <>{toast}<MemberInviteScreen /></>

  // the places (Places.tsx): the app starts on Home; #/town opens the town channel I was in
  const places = placesOn()
  if (places && route[0] === 'town') { replaceHash('#/' + townPath()); return null }
  // chat.<domain>/login/<username> opened while signed in: nothing to do, stay where I was
  if (route[0] === 'login') { replaceHash('#/home'); return null }
  // a member link just used: their name and username first (board onboarding/member-link-name)
  if (places && askName && !reading()) return <MemberNameScreen email={askName.email} onDone={() => nameTick((x) => x + 1)} />
  if (places && welcomeDue() && route[0] !== 'welcome' && !card) { replaceHash('#/welcome'); return null }
  const [section = places ? 'home' : 'c', a, b, c, d, e] = route
  let view
  let pane // a large screen: an open thread in a third column, its channel stays in the middle
  if (card) view = <CardScreen id={card} signedIn={profiles().get(me())?.name || session.email || displayName(me())} signedEmail={session.email || profiles().get(me())?.nip05 || undefined} onSignOut={onSignOut} onIn={() => {}}
    onInvite={(g) => { setCard(''); go('c/' + encodeURIComponent(g)) }} onStarted={(g) => { setCard(''); go('c/' + encodeURIComponent(g)) }} onClose={() => setCard('')} />
  else if (places && section === 'home') view = <HomeScreen />
  else if (places && section === 'calendar') view = <CalendarPlace />
  else if (places && section === 'groups') view = <GroupsScreen />
  else if (places && section === 'todos') view = <TodosScreen />
  else if (places && section === 'apply') view = <ApplyScreen />
  else if (section === 'charter') view = <CharterScreen sub={a} id={b} />
  else if (section === 'welcome') view = <WelcomeFlow />
  else if (section === 'channels' && !wide) view = <ChannelList />
  else if (section === 'dm' && a === 'unlock') view = <ShowHowScreen />
  else if (section === 'dm' && a === 'requests') view = <RequestsScreen />
  else if (section === 'dm' && a && b === 'lock') view = <EncryptionScreen conv={a} />
  else if (section === 'dm' && a && b === 'u' && c && d === 'todos') { // its To-dos (todo-column/one-person): in the profile's place, ‹ back to it
    const col = <PersonTodosColumn key={c} id={c} backTo={'dm/' + encodeURIComponent(a) + '/u/' + c} />
    if (wide && three) { view = <MessageThread conv={a} />; pane = col } else view = col
  }
  else if (section === 'dm' && a && b === 'u' && c) { // a profile opened from the conversation: a column right of it with room (openProfile)
    const prof = <ProfileView key={c + (d === 'in' ? e : '')} id={c} inGroup={d === 'in' ? e : undefined} pane={wide && three ? 'dm/' + encodeURIComponent(a) : undefined} />
    if (wide && three) { view = <MessageThread conv={a} />; pane = prof } else view = prof
  }
  else if (section === 'dm' && a && b === 'todos') { // CH-103: the conversation's To-dos column (todo-column/*): right of it with room, else its own screen; /todos/<id>: one to-do in its place
    const col = <ConvTodosColumn key={a + (c ?? '')} conv={a} todo={c} />
    if (wide && three) { view = <MessageThread conv={a} />; pane = col } else view = col
  }
  else if (section === 'dm' && a) view = <MessageThread conv={a} />
  else if (section === 'dm') view = <MessagesList />
  else if (section === 'mentions') view = <MentionsScreen />
  else if (section === 'events' && a) view = <EventScreen key={a + (b === 'app' && c ? '/' + c : '')} link={a} ticket={b === 't' ? c : undefined} app={b === 'app' && c && /^pod-apply-[a-z0-9-]{1,80}$/.test(c) ? c : undefined} />
  else if (section === 'events' || section === 'cal' && !a) view = <EventsScreen />
  else if (section === 'cal' && a) view = <EventScreen key={a} coord={a} />
  else if (section === 'me' && a === 'connections') view = <Connections session={session} />
  else if (section === 'me' && a === 'devices') view = <DevicesScreen />
  else if (section === 'me' && a === 'signin') view = <SignInMethods />
  else if (section === 'me' && a === 'privacy') view = <Privacy />
  else if (section === 'me' && a === 'mail' && mailClientsOn() && !isGuest(me()) && !agentOwner(me()) && !isAgent(me())) view = <MailClientScreen />
  else if (section === 'me' && a === 'branding' && THEME === 'belfry') view = <BrandingScreen />
  else if (section === 'me') view = <Me session={session} onSignOut={onSignOut} />
  else if (section === 'accounts' && a === 'apps' && remoteAppsOn() && !isGuest(me()) && !agentOwner(me())) view = <RemoteAppsScreen key={b ?? ''} id={b ? decodeURIComponent(b) : undefined} />
  else if (section === 'accounts') view = <AccountsScreen link={a === 'link'} />
  else if (section === 'about' && a === 'diagnostics') view = <Diagnostics />
  else if (section === 'about') view = <AboutBelfry />
  else if (section === 'settings' && THEME === 'belfry') view = <SettingsScreen section={a} id={b} />
  else if (section === 'archived') view = <ArchivedScreen />
  else if (section === 'requests') view = <MembersDirectory key="requests" pending />
  else if (section === 'belfry') { // its list is a column; an event's steps and payload open right of it, on a click (Stage.tsx: the column framework)
    view = <BelfryEventsScreen id={a} />
    if (wide && a) pane = <BelfryEventPane key={a} id={a} />
  }
  else if (section === 'request' && a) view = <RequestScreen key={a} route={(() => { try { return decodeURIComponent(a) } catch { return a } })()} />
  else if (section === 'members') view = <MembersDirectory />
  else if (section === 'admin') view = <Admin sub={a} id={b} />
  else if (section === 'search') view = <SearchView channel={a} />
  else if (section === 'guardrails') view = <GuardrailsScreen sub={a} />
  else if (section === 'u' && a && b === 'prompt') view = <AgentPromptScreen key={a} id={a} />
  else if (section === 'u' && a && b === 'todos') view = <PersonTodosColumn key={a} id={a} backTo={'u/' + a} />
  else if (section === 'u') view = <ProfileView key={a + (b === 'in' ? c : '')} id={a} inGroup={b === 'in' ? c : undefined} />
  else if (chanState === 'deleted' && !eventOfGroup(chanId)) view = <DeletedGroup /> // whatever the link was to: its chat, page, a thread, a message
  else {
    const id = chanId
    const evOf = eventOfGroup(id) // an event's chat opens as the event
    if (b === 'u' && c && d === 'todos') { // a person's To-dos from their profile beside the channel
      const col = <PersonTodosColumn key={c} id={c} backTo={'c/' + encodeURIComponent(id) + '/u/' + c} />
      if (wide && three) { view = evOf ? <EventScreen key={id} coord={evOf.coord} /> : <ChannelView id={id} />; pane = col } else view = col
    } else if (b === 'u' && c) { // a profile opened from the channel: a column right of it with room (openProfile)
      const prof = <ProfileView key={c + (d === 'in' ? e : '')} id={c} inGroup={d === 'in' ? e : undefined} pane={wide && three ? 'c/' + encodeURIComponent(id) : undefined} />
      if (wide && three) { view = evOf ? <EventScreen key={id} coord={evOf.coord} /> : <ChannelView id={id} />; pane = prof } else view = prof
    } else if (group(id)?.archived && b && ARCHIVED_READS.has(b)) view = <ChannelInfo key={b} id={id} initial={b === 'info' ? (c === 'members' ? 'members' : 'about') : INFO_PAGES[b] === 'tasks' ? 'about' : INFO_PAGES[b]} />
    else if (b === 'todo' && c) view = <TodoScreen key={c} groupId={id} taskId={c} />
    else if (group(id)?.archived && b && b !== 'm' && b !== 't' && b !== 'thread' && b !== 'group') view = <ChannelView id={id} /> // its to-dos, its events: the channel itself, read only
    else if (evOf && (!b || b === 'm' || (b === 'thread' && wide && three && c))) {
      view = <EventScreen key={id} coord={evOf.coord} activeThread={b === 'thread' ? c : undefined} />
      if (b === 'thread' && c) pane = <ThreadView key={c} groupId={id} rootId={c} pane replying={d === 'reply'} />
    } else if (wide && three && b === 'thread' && c) {
      view = <ChannelView id={id} activeThread={c} />
      pane = <ThreadView key={c} groupId={id} rootId={c} pane replying={d === 'reply'} />
    } else if (xl && b === 'settings' && !evOf) {
      // its settings as a 420 column right of the conversation (branding/wide-form-settings)
      view = <ChannelView id={id} />
      pane = <ChannelPage key="settings" id={id} page="settings" pane />
    } else view = b === 'group' ? <GroupPage key={id} id={id} />
      // the header's menu (ChannelMenu.tsx); old links to the channel's info land on its screens
      : (b === 'info' || b === 'about') && c !== 'members' ? <ChannelView id={id} menu />
      // the first open from a card: half pulled down (cards canvas; not linked from anywhere yet)
      : b === 'mid' ? <ChannelView id={id} mid />
      // a private group's lock (encrypted/group-who)
      : b === 'who' ? <GroupWho id={id} />
      : b === 'info' ? <ChannelPage key="members" id={id} page="members" />
      : b && OLD_PAGES[b] ? <ChannelPage key={OLD_PAGES[b]} id={id} page={OLD_PAGES[b]} />
      : b === 'unverified' && c ? <UnverifiedRoute key={c} groupId={id} id={c} />
      : b && CHANNEL_PAGES.has(b) ? <ChannelPage key={b} id={id} page={b} />
      : b === 'events' ? <EventsScreen channel={id} /> : b === 'thread' && c ? <ThreadView groupId={id} rootId={messageIdFor(c)} replying={d === 'reply'} />
      // a link to a thread reply: the thread, that reply centred and flashed (board channels/message-link)
      : b === 'm' && c && replyRoot(id, messageIdFor(c)) ? <ThreadView key={c} groupId={id} rootId={replyRoot(id, messageIdFor(c))!} focus={messageIdFor(c)} />
      : <ChannelView id={id} topic={b === 't' ? c : undefined} focus={b === 'm' ? c : undefined} />
  }
  // phone: no tab bar: channels in a drawer behind ☰ (☰ again closes it), Me behind your avatar (top right), events under each
  // channel's name. Laptop: the channel list stays on the left, you at its bottom (like WhatsApp).
  const current = section === 'c' ? chanId : section === 'events' ? a : undefined
  const place = places ? placeOf(route) : undefined
  const content = <Suspense fallback={<div className="screen" />}>{view}</Suspense>
  if (!wide) return <><Phone current={current} section={section} open={drawer} bar={place ? <TabBar place={place} /> : undefined}>{content}</Phone>{toast}<AllowPrompt /><FreshElsewherePrompt email={session.email} /></>
  // the list a thing was opened from stays as a 380 column on its left (Stage.tsx, branding/wide-split)
  const listOf = (r: string[]): ReactNode => {
    const [s = '', x] = r
    return s === 'calendar' ? <CalendarPlace /> : s === 'groups' ? <GroupsScreen /> : s === 'todos' ? <TodosScreen /> : s === 'mentions' ? <MentionsScreen />
      : s === 'dm' && !x ? <MessagesList /> : s === 'events' && !x ? <EventsScreen /> : s === 'members' ? <MembersDirectory /> : s === 'requests' ? <MembersDirectory key="requests" pending /> : null
  }
  const list = xl && listCol ? listOf(listCol.split('/')) : null
  const member = !!places && !reading() && !isGuest(me())
  // Today on a wide screen: no column, the widgets on the drawing (branding/wide-today-0; Today stays in the sidebar)
  const todayAlone = xl && member && section === 'home' && !card
  return (
    <div className={'layout wide' + (xl ? ' xl' : '')}>
      <aside className={'side' + (xl && rail ? ' rail' : '')} aria-label="Channels" onPointerDownCapture={tapIn('side')} onClickCapture={tapIn('side')} onKeyDownCapture={tapIn('side')}
        onMouseLeave={(e) => { if (rail) (e.currentTarget.querySelector(':focus') as HTMLElement | null)?.blur() }}>
        <ChannelList side current={current} section={section} top={places ? <SidePlaces place={place} /> : undefined}
          fold={!xl ? undefined : !rail ? <button type="button" className="icon-btn rail-fold" aria-label="Fold the menu" title="Fold the menu" onClick={() => setRail(true)}><FoldLeftIcon /></button>
            : <button type="button" className="icon-btn rail-fold" aria-label="Keep the menu open" title="Keep the menu open" onClick={() => setRail(false)}><FoldRightIcon /></button>} />
      </aside>
      <div className={'stage' + (townOn && wholeTown ? ' town-full' : '')} ref={stageRef}>
        {xl && branding().background !== 'none' && <Backdrop faces={todayAlone} />}
        <div className={'cols' + (isListRoute(route) ? ' on-list' : '')} ref={colsRef}>
          {list && <Col kind="list" className="col-list" label="List" region="list" sized={xl}><Suspense fallback={<div className="screen" />}>{list}</Suspense></Col>}
          {!todayAlone && <Col kind={section === 'c' && b === 'todo' ? 'todo' : section === 'belfry' ? 'log' : 'main'} as="main" className={'main screen col-main' + (section === 'c' && b === 'todo' ? ' col-todo' : '') + (section === 'belfry' ? ' col-log' : '')} region="main" sized={xl}>{content}</Col>}
          {xl && <div id="form-slot-main" className="form-slot" />}
          {pane && <Col kind={b === 'u' ? 'profile' : 'pane'} as="aside" className={'thread-pane col-thread' + (b === 'u' ? ' col-profile' : '')} label={section === 'belfry' ? 'Event' : b === 'u' ? (d === 'todos' ? 'To-dos' : 'Profile') : b === 'todos' ? 'To-dos' : 'Thread'} region="pane" sized={xl}><Suspense fallback={<div className="screen" />}>{pane}</Suspense></Col>}
          {xl && <div id="form-slot-side" className="form-slot" />}
        </div>
        {xl && member && (room || todayAlone) && <aside className="wgs-wrap" aria-label="Today" onPointerDownCapture={tapIn('widgets')} onClickCapture={tapIn('widgets')} onKeyDownCapture={tapIn('widgets')}><TodayWidgets /></aside>}
      </div>
      {toast}
      <AllowPrompt />
      <FreshElsewherePrompt email={session.email} />
    </div>
  )
}

/** c/<id>/members, /photos, /files, /todos, /log: a channel's full lists (Xavier, 2026-11-12). */
/** What of an archived group's pages stays open: reading. */
const ARCHIVED_READS = new Set(['info', 'about', 'members', 'images', 'photos', 'files', 'log'])
const OLD_PAGES: Record<string, string> = { images: 'photos' }
const INFO_PAGES: Record<string, 'members' | 'files' | 'tasks' | 'log' | 'about'> = { members: 'members', images: 'files', photos: 'files', files: 'files', todos: 'tasks', log: 'log', about: 'about' }

const EVENT_KEY = 'belfry-event-open'
const pendingEvent = () => { try { return localStorage.getItem(EVENT_KEY) ?? '' } catch { return '' } }
const setPendingEvent = (link: string) => { try { if (link) localStorage.setItem(EVENT_KEY, link); else localStorage.removeItem(EVENT_KEY) } catch { /* private mode */ } }

/** Me → Privacy (canvas v110 messages/typing-setting): this browser's own settings. */
function Privacy() {
  useVersion()
  const [on, setOn] = useState(showMyTyping())
  return (
    <div className="screen privacy">
      <Topbar onBack={() => back('me')} title="Privacy" />
      <div className="scroll" style={{ padding: 16 }}>
        {/* docs/receipts.md §5 (PRIV-37): kept on all my devices (a guest: this browser only) */}
        <SwitchRow title="Read receipts" style={{ width: '100%' }} checked={readReceipts()} onChange={(v) => void setReadReceipts(v)} />
        <p className="hint">{readReceipts()
          ? 'People see when you have read their messages, and your e-mails tell you when they were opened. You see the same for your own messages.'
          : 'Nobody sees when you have read their messages, and you don’t see when yours were read: your messages stop at two grey ticks.'} This applies on all your devices.</p>
        <h3 className="privacy-sec">This browser</h3>
        <SwitchRow title="Show others when I'm typing" style={{ width: '100%' }} checked={on} onChange={(v) => { setShowMyTyping(v); setOn(v) }} />
        <p className="hint">When this is off, this browser doesn't tell anyone you're typing. You still see when others are.</p>
        {outsideHere() && <OutsidePrivacy />}
      </div>
    </div>
  )
}

/** Admins: show the raw Nostr events (a channel's Log links to them). */
function DevModeRow() {
  const [on, setOn] = useState(devMode())
  return <SwitchRow title="Developer mode" sub="A channel's Log links each item to its Nostr event" style={{ width: '100%' }} checked={on} onChange={(v) => { setDevMode(v); setOn(v) }} />
}

function lastChannel() {
  const m = /#\/c\/([^/]+)/.exec(sessionStorage.getItem('osv-last-channel') ?? '')
  const id = m ? decodeURIComponent(m[1]) : undefined
  // the app opens where you were, unless that was deleted or archived since
  return id && (deletedGroup(id) || group(id)?.archived) ? undefined : id
}
addEventListener('hashchange', () => {
  if (location.hash.startsWith('#/c/')) try { sessionStorage.setItem('osv-last-channel', location.hash) } catch { /* ignore */ }
})

function Me({ session, onSignOut }: { session: Session; onSignOut: () => void | Promise<void> }) {
  // canvas v117: this browser is the only device for sealed conversations: asked first
  const [onlyAsk, setOnlyAsk] = useState<'sign out' | 'forget' | null>(null)
  const m = session.membership
  const g = myGrant()
  const waiting = isAdmin() ? accessState().pending.length : 0
  const p = profiles().get(me())
  const [avatarBusy, setAvatarBusy] = useState(false)
  const [avatarError, setAvatarError] = useState('')
  return (
    <div className="screen">
      <div className="topbar">
        <button className="icon-btn" aria-label="Back" onClick={() => back('c')}>‹</button>
        <h1>Me</h1>
      </div>
      <div className="scroll pad">
        <div className="card row" style={{ gap: 12 }}>
          <label className="avatar-edit" aria-label="Change your picture">
            <MyFace size={56} />
            <span className="avatar-badge" aria-hidden="true">{avatarBusy ? '…' : '✎'}</span>
            <input type="file" accept="image/*" hidden disabled={avatarBusy} onChange={async (e) => {
              const f = e.target.files?.[0]
              e.target.value = ''
              if (!f) return
              setAvatarBusy(true); setAvatarError('')
              try { await setAvatar(f) } catch (x) { setAvatarError(plainError(x)) } finally { setAvatarBusy(false) }
            }} />
          </label>
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ fontWeight: 650 }}>{p?.name ?? session.email ?? (THEME === 'belfry' ? 'Member' : 'Villager')}</div>
            <div className="hint" style={{ fontSize: 14, overflowWrap: 'anywhere' }}>{m.nip05 ?? p?.nip05 ?? ''}</div>
            {avatarError && <div className="error" style={{ margin: '4px 0 0' }}>{avatarError}</div>}
          </div>
          <button className="btn small ghost" onClick={() => openProfile(me())}>Your profile</button>
        </div>
        {THEME !== 'belfry' && (
        <div className="card">
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <div>
              <div className="hint">{g ? 'Access' : 'Pass'}</div>
              <div style={{ fontWeight: 600 }}>
                {g ? `${g.role}${g.until ? ' · until ' + new Date(g.until * 1000).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' }) : ''}` : m.pass ?? NAME}
              </div>
            </div>
            <span className="badge lime">{status.access === 'ok' || m.status === 'active' ? 'Active' : 'Checking…'}</span>
          </div>
          {!g && <a className="btn ghost" style={{ marginTop: 12, textDecoration: 'none' }} href={`${BELFRY.pass}/me`} target="_blank" rel="noreferrer">Show my pass at the door</a>}
        </div>
        )}
        {isAdmin() && (
          <button className="card row" style={{ width: '100%', textAlign: 'left', justifyContent: 'space-between' }} onClick={() => go('admin')}>
            <div>
              <div style={{ fontWeight: 600 }}>Admin</div>
              <div className="hint" style={{ fontSize: 14 }}>Requests, members and invite codes</div>
            </div>
            {waiting > 0 && <span className="badge orange">{waiting} waiting</span>}
          </button>
        )}
        {THEME === 'belfry' && isBelfryAdmin(me()) && (
          <button className="card row" style={{ width: '100%', textAlign: 'left', justifyContent: 'space-between' }} onClick={() => go('settings')}>
            <div>
              <div style={{ fontWeight: 600 }}>Settings of the belfry</div>
              <div className="hint" style={{ fontSize: 14 }}>Branding, roles, members, e-mail and more</div>
            </div>
            <span className="hint" aria-hidden="true">›</span>
          </button>
        )}
        {(isAdmin() || (THEME === 'belfry' && isBelfryAdmin(me()))) && <DevModeRow />}
        {!guestInfo() && <button className="card row" style={{ width: '100%', textAlign: 'left', justifyContent: 'space-between' }} onClick={() => go('me/signin')}>
          <div>
            <div style={{ fontWeight: 600 }}>Sign-in methods</div>
            <div className="hint" style={{ fontSize: 14 }}>E-mail code and passkeys</div>
          </div>
          <span className="hint" aria-hidden="true">›</span>
        </button>}
        {/* canvas v88: always (every member has a list of where they're signed in) */}
        {<button className="card row me-devices" style={{ width: '100%', textAlign: 'left', justifyContent: 'space-between' }} onClick={() => go('me/devices')}>
          <div>
            <div style={{ fontWeight: 600 }}>Devices</div>
            <div className="hint" style={{ fontSize: 14 }}>Where you’re signed in</div>
          </div>
          <span className="hint" aria-hidden="true">›</span>
        </button>}
        <button className="card row" style={{ width: '100%', textAlign: 'left', justifyContent: 'space-between' }} onClick={() => go('guardrails/docs')}>
          <div>
            <div style={{ fontWeight: 600 }}>Guardrail Docs</div>
            <div className="hint" style={{ fontSize: 14 }}>How OpenBelfry protects AI agent access</div>
          </div>
          <span className="hint" aria-hidden="true">›</span>
        </button>
        {/* board home/mail-client-account: members only, where the belfry offers mail clients (belfry.json "imap") */}
        {mailClientsOn() && !guestInfo() && !isGuest(me()) && !agentOwner(me()) && !isAgent(me()) && <button className="card row me-mail" style={{ width: '100%', textAlign: 'left', justifyContent: 'space-between' }} onClick={() => go('me/mail')}>
          <div>
            <div style={{ fontWeight: 600 }}>Mail client</div>
            <div className="hint" style={{ fontSize: 14 }}>Thunderbird, Apple Mail, Outlook…</div>
          </div>
          <span className="hint" aria-hidden="true">›</span>
        </button>}
        <button className="card row" style={{ width: '100%', textAlign: 'left', justifyContent: 'space-between' }} onClick={() => go('me/privacy')}>
          <div>
            <div style={{ fontWeight: 600 }}>Privacy</div>
            <div className="hint" style={{ fontSize: 14 }}>What this browser tells others</div>
          </div>
          <span className="hint" aria-hidden="true">›</span>
        </button>
        <button className="card row" style={{ width: '100%', textAlign: 'left', justifyContent: 'space-between' }} onClick={() => go('me/connections')}>
          <div>
            <div style={{ fontWeight: 600 }}>Connections</div>
            <div className="hint" style={{ fontSize: 14 }}>Your key and the apps signed in as you</div>
          </div>
          <span className="hint" aria-hidden="true">›</span>
        </button>
        <button className="link sign-out" onClick={() => (onlyDevice() ? setOnlyAsk('sign out') : void onSignOut())}>Sign out{accounts().filter((a) => a.pubkey).length > 1 ? ' of this account' : ''}</button>
        <Btn className="link sign-out forget-device" onClick={async () => {
          if (onlyDevice()) { setOnlyAsk('forget'); return }
          if (!confirm('Sign out of every account on this browser and forget them all?')) return
          await forgetDeviceNow(session)
        }}>Forget this device</Btn>
        {onlyAsk && <OnlyDeviceAlert verb={onlyAsk} onClose={() => setOnlyAsk(null)} onGo={async () => { if (onlyAsk === 'forget') await forgetDeviceNow(session); else await onSignOut() }} />}
      </div>
    </div>
  )
}

/** Forget this device: every account's session ends in the signer, each signed with its own key,
 *  then everything goes (the letterbox keys too). */
async function forgetDeviceNow(session: Session) {
  stop()
  for (const a of allAccounts()) {
    const s = a.id === activeId() ? session : await readOf<Session>(a, 'session')
    if (s) await revokeWith(s)
  }
  await forgetAll()
  location.hash = ''
  location.reload()
}
