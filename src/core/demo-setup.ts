import { demoOutsideOn, demoOutside, demoOutsideReport, demoLastOutside, demoLastOutsideRid, threads } from './dm'
import { outsidePeople } from './settings'
// Demo / browser-test scaffolding, loaded lazily only when ?backend=demo so production builds
// never bundle demo fixtures or test helpers into the main entry chunk.
import { generateSecretKey, getPublicKey } from 'nostr-tools'
import * as domainsCfg from '../config'
import { addOtherBelfry } from './accounts'
import { demoSetAgents, demoSetAgentsRun, demoSetGroupsKey, demoSetThreadApps } from './access'
import { demoOrders, demoSetCodes, demoSetOrderGross, demoSetOrderState } from './orders'
import { demoSetRecord, demoSetHostsList } from './applications'
import { dropUrl } from './actions'
import { demoButtons } from './buttons'
import { cardUrl } from './cards'
import { demoCheckedIn, demoCode, demoSteward } from './checkin'
import { demoEvent } from './demoevent'
import { demoSealed } from './demosealed'
import { usernameLine, welcomeName } from './direct'
import { convFor, demoConvTodo, demoDmTodos, demoDmAt, demoMail, demoPersonKey, demoReceipt, lastChannelMail, sendAsChannel } from './dm'
import { demoApply, demoGuest, safeCheckout } from './events'
import { signedInFrom } from './guestjoin'
import { makeInviteLink } from './invite'
import { ForwardFailed, setForward } from './mailforward'
import { eventUrl, group } from './model'
import { orderContent } from './order'
import { previewLink } from './previewcore'
import { privReceiptsAll } from './privreceipts'
import { privSentAll } from './privsend'
import { applyRole } from './myrole'
import { target } from './refs'
import { demoRequests } from './requests'
import { demoRoles } from './roles'
import { demoAdded, demoAsk, demoFreshElsewhere, demoLinked, demoUnlockHere } from './sealed'
import { demoPhoneSettings, settingsNow } from './settings'
import { addEvents, all, touch } from './store'
import { me } from './sync'
import { demoTyping, demoTypingSent } from './typing'
import { demoCharter } from '../ui/Charter'
import { demoInboxChannel, demoInboxMail, demoMailPost } from '../ui/MailPost'
import { demoApplyStatus } from '../ui/Places'

const hex = (n: number) => [...crypto.getRandomValues(new Uint8Array(n))].map((b) => b.toString(16).padStart(2, '0')).join('')

const demoDomains = {
  now: () => ({ primary: domainsCfg.PRIMARY, own: domainsCfg.OWN, name: domainsCfg.NAME, place: domainsCfg.PLACE, origin: domainsCfg.ownOrigin() }),
  isOwnHost: domainsCfg.isOwnHost,
  cardUrl, dropUrl, eventUrl: (d: string) => eventUrl({ d, slug: d }),
  invite: () => makeInviteLink('general', { as: 'guest', days: 7 } as never, { people: 1, linkDays: 7 } as never),
  checkout: safeCheckout, ref: (u: string) => target(u), preview: (t: string) => previewLink(t, [], domainsCfg.OWN),
  conv: (input: string, cands: { pubkey: string; name: string; nip05?: string }[]) => convFor(input, cands),
  addOther: (d: string) => addOtherBelfry(d).then(() => 'added', (e: Error) => e.message),
  usernameLine: (u: string) => usernameLine({ state: 'available', username: u, suggestions: [] } as never).text,
  welcome: (u: string) => welcomeName('Some One', u),
  signedIn: (nip05: string) => signedInFrom({ bunker_url: 'bunker://' + 'a'.repeat(64), pubkey: 'b'.repeat(64), nip05 }, new Uint8Array(32).fill(1), 'typed@example.org').address,
  mailAsChannel: () => sendAsChannel({ channel: 'general', local: 'general', channelName: 'General', to: 'someone@elsewhere.example', subject: 'Hello', text: 'Hi', cardId: 'c'.repeat(64) }).then(() => lastChannelMail()),
  forward: (address: string) => setForward('general', address).then(() => 'ok', (e: unknown) => (e instanceof ForwardFailed ? e.message : String(e))),
}

function demoGuestJoin(channel: string, name: string) {
  addEvents([{ id: hex(32), pubkey: hex(32), sig: hex(64), kind: 9000, content: '', created_at: Math.floor(Date.now() / 1000),
    tags: [['h', channel], ['p', hex(32), 'member'], ['invited-by', me()], ['name', name], ['guest', '']] }])
}

function demoAgentPost(channel: string, name: string, text: string) {
  const pk = hex(32), now = Math.floor(Date.now() / 1000)
  addEvents([
    { id: hex(32), pubkey: hex(32), sig: hex(64), kind: 9000, content: '', created_at: now - 2, tags: [['h', channel], ['p', pk, 'member'], ['invited-by', me()], ['name', name], ['guest', ''], ['agent', '1']] },
    { id: hex(32), pubkey: pk, sig: hex(64), kind: 0, content: JSON.stringify({ name }), created_at: now - 2, tags: [] },
    { id: hex(32), pubkey: pk, sig: hex(64), kind: 9, content: text, created_at: now - 1, tags: [['h', channel]] },
  ])
  return pk
}

function demoGuestReading(channel: string, pubkey?: string, name?: string) {
  const pk = pubkey ?? hex(32)
  const now = Math.floor(Date.now() / 1000)
  const base = { pubkey: hex(32), sig: hex(64), content: '' }
  const members = [...(group(channel)?.members ?? []), ...(group(channel)?.reading ?? []), pk]
  addEvents(name
    ? [{ ...base, id: hex(32), kind: 9000, created_at: now + 1, tags: [['h', channel], ['p', pk, 'member'], ['guest', ''], ['invited-by', me()], ['name', name]] },
       { ...base, id: hex(32), kind: 1985, created_at: now + 2, tags: [['h', channel], ['L', 'belfry/guest'], ['l', 'saved', 'belfry/guest'], ['p', pk]] }]
    : [{ ...base, id: hex(32), kind: 9000, created_at: now - 1, tags: [['h', channel], ['p', pk, 'member'], ['guest', ''], ['invited-by', me()], ['unsaved', '1'], ['reading', '1']] },
       { ...base, id: hex(32), kind: 39002, created_at: now, tags: [['d', channel], ...[...new Set(members)].map((p) => ['p', p])] }])
  return pk
}

function demoGroup(opts: { name?: string; parent?: string; closed?: boolean; private?: boolean; vouches?: number; admin?: boolean; member?: boolean; applicants?: number; vouched?: number; about?: string; listed?: boolean } = {}) {
  const now = Math.floor(Date.now() / 1000)
  const { name = 'Garden club', parent = 'general', closed = true, private: inviteOnly = false, vouches = 0, admin = false, member = false, applicants = 0, vouched = 0, listed = false } = opts
  const id = 'pod-' + name.toLowerCase().replace(/[^a-z0-9]+/g, '-') + '-' + hex(2)
  const person = (n: string) => { const pk = getPublicKey(generateSecretKey()); return { pk, ev: { id: hex(32), pubkey: pk, sig: hex(64), kind: 0, created_at: now - 900, tags: [], content: JSON.stringify({ name: n }) } } }
  const ana = person('Ana'), ben = person('Ben')
  const owner = admin ? me() : ana.pk
  const members = [owner, ben.pk, ...((member || listed) && !admin ? [me()] : [])]
  const evs: Record<string, unknown>[] = [ana.ev, ben.ev,
    { id: hex(32), pubkey: owner, sig: hex(64), kind: 9007, created_at: now - 800, tags: [['h', id]], content: '' },
    { id: hex(32), pubkey: owner, sig: hex(64), kind: 9002, created_at: now - 800, tags: [['h', id], ['name', name], ['about', opts.about ?? 'We grow vegetables on the roof. **Wednesdays** at 6.'], closed ? ['closed'] : ['open'], closed && inviteOnly ? ['private'] : ['public'], ...(closed ? [['prompt', 'What would you like to grow?']] : []), ...(vouches ? [['vouches', String(vouches)]] : [])], content: '' },
    { id: hex(32), pubkey: hex(32), sig: hex(64), kind: 39001, created_at: now - 790, tags: [['d', id], ['p', owner, 'admin'], ...(listed ? [['p', me(), 'admin']] : [])], content: '' },
    { id: hex(32), pubkey: hex(32), sig: hex(64), kind: 39002, created_at: now - 790, tags: [['d', id], ...members.map((p) => ['p', p])], content: '' },
  ]
  if (!(closed && inviteOnly)) evs.push({ id: hex(32), pubkey: owner, sig: hex(64), kind: 9, created_at: now - 780, tags: [['h', parent], ['pod', id]], content: `⬡ New group: ${name}` })
  for (let i = 0; i < applicants; i++) {
    const a = person(['Nora', 'Omar', 'Pia'][i % 3])
    const req = { id: hex(32), pubkey: a.pk, sig: hex(64), kind: 9021, created_at: now - 600 + i, tags: [['h', id]], content: i === 0 ? 'Tomatoes, and <i>basil</i>.' : 'Herbs.' }
    evs.push(a.ev, req)
    if (i < vouched) evs.push({ id: hex(32), pubkey: ben.pk, sig: hex(64), kind: 1985, created_at: now - 500, tags: [['h', id], ['L', 'belfry/vouch'], ['l', 'vouch', 'belfry/vouch'], ['e', req.id], ['p', a.pk]], content: '' })
  }
  addEvents(evs as unknown as Parameters<typeof addEvents>[0])
  return id
}

function demoPeople(channel = 'general') {
  const now = Math.floor(Date.now() / 1000)
  const people = [
    { name: 'Ana', tags: ['facilitation', 'retreats'], place: { id: 'gn:2800866', name: 'Brussels', country: 'BE', lat: 50.85, lon: 4.35 } },
    { name: 'Ben', tags: ['finance', 'facilitation'], place: { id: 'gn:2800866', name: 'Brussels', country: 'BE', lat: 50.85, lon: 4.35 } },
    { name: 'Rua', tags: ['software'], place: { id: 'gn:2179537', name: 'Wellington', country: 'NZ', lat: -41.29, lon: 174.78 } },
  ]
  const evs = people.flatMap((p) => {
    const pk = getPublicKey(generateSecretKey())
    return [
      { id: hex(32), pubkey: pk, sig: hex(64), kind: 0, created_at: now, tags: [], content: JSON.stringify({ name: p.name, about: `Hi, I'm ${p.name}.` }) },
      { id: hex(32), pubkey: pk, sig: hex(64), kind: 30078, created_at: now, tags: [['d', 'belfry:profile']], content: JSON.stringify({ tags: p.tags, share: 'city', place: p.place }) },
      { id: hex(32), pubkey: hex(32), sig: hex(64), kind: 9000, created_at: now, content: '', tags: [['h', channel], ['p', pk, 'member']] },
      { id: hex(32), pubkey: pk, sig: hex(64), kind: 9, created_at: now, content: `Hello from ${p.place.name}`, tags: [['h', channel]] },
    ]
  })
  const bot = getPublicKey(generateSecretKey())
  evs.push(
    { id: hex(32), pubkey: bot, sig: hex(64), kind: 0, created_at: now, tags: [], content: JSON.stringify({ name: 'Scout', about: 'An agent that keeps notes.' }) },
    { id: hex(32), pubkey: hex(32), sig: hex(64), kind: 9000, created_at: now, content: '', tags: [['h', channel], ['p', bot, 'member'], ['invited-by', me()], ['name', 'Scout'], ['agent', '1']] },
    { id: hex(32), pubkey: bot, sig: hex(64), kind: 9, created_at: now, content: 'Scout here, taking notes.', tags: [['h', channel]] },
  )
  addEvents(evs)
}

export function installDemo() {
  Object.assign(window, {
    demoRole: applyRole, demoButtons, demoMail, demoMailPost, demoInboxMail, demoInboxChannel, lastChannelMail,
    demoGuestJoin, demoGuestReading, demoPeople, demoApply, demoGuest, demoRoles, demoAgentPost, demoRequests,
    demoGroup, demoEvent, demoCheckedIn, demoSteward, demoCode, demoApplyStatus, demoCharter, demoSetAgents, demoSetAgentsRun, demoSetThreadApps, demoSetGroupsKey, demoSetCodes, demoSetOrderGross, demoSetOrderState, demoOrders: () => demoOrders, demoSetRecord, demoSetHostsList, __demoAdd: (evs: Parameters<typeof addEvents>[0]) => { addEvents(evs); touch() },
    demoSealed, demoAsk, demoAdded, demoLinked, demoUnlockHere, demoFreshElsewhere,
    __demoTyping: demoTyping, __demoTypingSent: () => demoTypingSent, __demoMe: () => me(), __storeAll: () => all(me()),
    __demoOrder: () => orderContent(), __demoDomains: demoDomains, demoDmAt, demoConvTodo, demoDmTodos, demoPersonKey, demoReceipt, demoOutsideOn, demoOutside, demoOutsideReport, demoLastOutside, demoLastOutsideRid, __outsidePeople: outsidePeople, __threads: () => threads().map((t) => t.conv),
    __privReceipts: privReceiptsAll, __privSent: privSentAll, __settings: settingsNow, __demoPhoneSettings: demoPhoneSettings,
  })
}
