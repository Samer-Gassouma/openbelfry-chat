// Belfry endpoints. Everything Belfry-specific lives here so the native apps
// can share the same values. A test build may point the relays and the discovery
// document elsewhere (VITE_GROUPS_RELAY, VITE_MAIN_RELAY, VITE_DISCOVERY).
const env = (import.meta as unknown as { env: Record<string, string | undefined> }).env

// The belfry this app belongs to: VITE_BELFRY_DOMAIN at build time, else the host it is served
// from: chat.<domain> (the chat's own host), <domain>/<app> (a belfry's own apps, the Belfry
// look) or apps.<domain>/<app> (earlier), else Open Source Village.
const host = typeof location === 'undefined' ? '' : location.hostname
const servedByBelfry = env.VITE_THEME === 'belfry' && host.includes('.') && !/^[\d.]+$/.test(host) && host !== 'localhost'
const DOMAIN =
  env.VITE_BELFRY_DOMAIN ||
  (host.startsWith('apps.') || host.startsWith('chat.') ? host.slice(5) : servedByBelfry ? host : 'belfry.opensourcevillage.org')

// "osv" (the village look, default) or "belfry" (the Belfry look: Clean, the arms mark).
const THEME_IS_BELFRY = env.VITE_THEME === 'belfry'
export const THEME: 'osv' | 'belfry' = THEME_IS_BELFRY ? 'belfry' : 'osv'

// The belfry's names (belfry.json "domains": {primary, also, redirects}, the lead 2026-12-03). The
// page's host (DOMAIN above) stays the one the endpoints are built on (device keys, CSP); the PRIMARY
// is what is shown and newly written (name@<primary>, mail From, links); every name in OWN is this
// belfry (its links, its addresses, never "another belfry"). Kept per page host so a reload shows the
// primary at once; until belfry.json is read: the page's host. Live bindings: read them at use.
const DOMAIN_RE = /^(?=.{3,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/
const DOMAINS_KEY = 'belfry-domains:' + DOMAIN
interface Domains { primary: string; others: string[] }
function cleanDomains(v: unknown): Domains | null {
  if (!v || typeof v !== 'object') return null
  const o = v as { primary?: unknown; also?: unknown; redirects?: unknown }
  const one = (x: unknown) => (typeof x === 'string' && DOMAIN_RE.test(x.trim().toLowerCase()) ? x.trim().toLowerCase() : '')
  const list = (x: unknown) => (Array.isArray(x) ? x.slice(0, 20).map(one).filter(Boolean) : [])
  const primary = one(o.primary)
  if (!primary) return null
  return { primary, others: [...list(o.also), ...list(o.redirects)] }
}
function storedDomains(): Domains | null {
  if (THEME !== 'belfry' || env.VITE_BELFRY_DOMAIN) return null
  try { return cleanDomains(JSON.parse(localStorage.getItem(DOMAINS_KEY) ?? 'null')) } catch { return null }
}
const pageDomain = DOMAIN.toLowerCase()
let domains = storedDomains()
/** The domain shown and written (name@<primary>, links, mail): belfry.json's primary, else the page's. */
export let PRIMARY = domains?.primary ?? DOMAIN
/** Every name of this belfry: the page's, the primary, "also" and "redirects" (lower case). */
export let OWN: string[] = [...new Set([pageDomain, ...(domains ? [domains.primary, ...domains.others] : [])])]
export let NAME = THEME === 'belfry' ? PRIMARY : 'Open Source Village'
// The community in a sentence: "the village" for Open Source Village, its domain for a belfry.
export let PLACE = THEME === 'belfry' ? PRIMARY : 'the village'
// the domain came from the page's host (a real belfry): only then does belfry.json's answer count (a
// local test page falls back to Open Source Village's name: its belfry.json says nothing about it)
const fromPage = !env.VITE_BELFRY_DOMAIN && (host.startsWith('apps.') || host.startsWith('chat.') || servedByBelfry)
/** belfry.json's "domains" (read by access.ts): absent or unreadable changes nothing. Tests set the
 *  stored copy (localStorage DOMAINS_KEY) and reload instead. */
export function setDomains(v: unknown) {
  if (THEME !== 'belfry' || !fromPage) return
  const d = cleanDomains(v)
  if (!d) return
  domains = d
  try { localStorage.setItem(DOMAINS_KEY, JSON.stringify({ primary: d.primary, also: d.others })) } catch { /* private mode */ }
  PRIMARY = d.primary
  OWN = [...new Set([pageDomain, d.primary, ...d.others])]
  NAME = PRIMARY
  PLACE = PRIMARY
}
/** Is D (a domain) one of this belfry's names. */
export const isOwnDomain = (d: string) => OWN.includes(d.trim().toLowerCase())
/** The chat's origin for links this page writes (a message's link, a new topic, an invite code): the
 *  page's own, or chat.<primary> when the page is chat.<an older name> (links go out at the primary). */
export const ownOrigin = () => (typeof location !== 'undefined' && PRIMARY.toLowerCase() !== pageDomain && location.hostname.toLowerCase() === 'chat.' + pageDomain ? `https://chat.${PRIMARY}` : location.origin)
const OWN_HOSTS = ['', 'chat.', 'belfry.', 'pass.', 'apps.', 'preview.']
/** Is H (a host) this belfry: one of its names or chat./belfry./pass./apps./preview. under one. */
export const isOwnHost = (h: string) => { const x = h.trim().toLowerCase(); return OWN.some((d) => OWN_HOSTS.some((p) => x === p + d)) }

// The members-only (community) relay (SRV-78, the lead 2026-12-14): belfry.json relays.community, taken
// only as wss:// on one of this belfry's own names (OWN, or under one), kept per page host so the first
// paint uses it; a changed value reloads the page once (access.ts → setCommunityRelay); the first value a
// device keeps is used from its next load, without a reload (but on an older name: one reload). Until belfry.json
// is read, or when it gives nothing usable: wss://relay.members.<page host> (relay.<domain> becomes an open
// relay), except on an older name of a belfry (its primary differs): wss://relay.<that name>. A test
// build (VITE_TEST_RELAYS) also takes ws:// on the page's own host. VITE_MAIN_RELAY overrides all of it.
const RELAY_KEY = 'belfry-community-relay:' + DOMAIN
const relayTests = env.VITE_TEST_RELAYS === '1'
const relayFromDiscovery = THEME_IS_BELFRY && !env.VITE_MAIN_RELAY && (fromPage || relayTests)
/** RAW as a community relay URL of this belfry (normalised: scheme and host[:port], no path), else ''. */
export function cleanRelay(raw: unknown, own: string[] = OWN): string {
  if (typeof raw !== 'string' || raw.length > 300) return ''
  let u: URL
  try { u = new URL(raw.trim()) } catch { return '' }
  if (!(u.protocol === 'wss:' || (relayTests && u.protocol === 'ws:'))) return ''
  if (u.username || u.password || u.search || u.hash || (u.pathname !== '/' && u.pathname !== '')) return ''
  const h = u.hostname.toLowerCase()
  const ok = own.some((d) => h === d || h.endsWith('.' + d)) || (relayTests && typeof location !== 'undefined' && h === location.hostname.toLowerCase())
  return ok ? `${u.protocol}//${u.host.toLowerCase()}` : ''
}
const relayFallback = () => (domains && domains.primary !== pageDomain ? `wss://relay.${DOMAIN}` : `wss://relay.members.${DOMAIN}`)
function storedRelay(): string {
  if (!relayFromDiscovery) return ''
  try { return cleanRelay(localStorage.getItem(RELAY_KEY) ?? '') } catch { return '' }
}
const cachedRelay = storedRelay()
const communityRelay = env.VITE_MAIN_RELAY || cachedRelay || relayFallback()
/** belfry.json's relays (read by access.ts after setDomains): the community relay in use changes only by
 *  a reload, once; an unreadable belfry.json never calls this. */
export function setCommunityRelay(relays: unknown) {
  if (!relayFromDiscovery) return
  const v = cleanRelay(relays && typeof relays === 'object' ? (relays as { community?: unknown }).community : undefined)
  try { if (v) localStorage.setItem(RELAY_KEY, v); else localStorage.removeItem(RELAY_KEY) } catch { return /* private mode: stay */ }
  const next = v || relayFallback()
  if (next === communityRelay) return
  // the first answer this device keeps is used from the next load, quietly (both names are one store,
  // the lead): no reload, except on an older name, whose fallback before its domains were known
  // (relay.members.<older name>) isn't served
  if (!cachedRelay && !(domains && domains.primary !== pageDomain)) return
  // once per value in this tab: a belfry.json that keeps changing never loops
  const once = 'belfry-relay-reloaded:' + next
  try { if (sessionStorage.getItem(once)) return; sessionStorage.setItem(once, '1') } catch { return }
  location.reload()
}

// The console (belfry.<domain>; the lead 2026-12-14: pass.<domain> is retired): belfry.json `console`,
// taken only as https:// on one of this belfry's own hosts, origin only; kept per page host. Until then,
// or when it gives nothing usable: belfry.<domain>, as before.
const CONSOLE_KEY = 'belfry-console:' + DOMAIN
/** RAW as this belfry's console origin (https, one of its own hosts, no port/path/query), else ''. */
export function cleanConsole(raw: unknown): string {
  if (typeof raw !== 'string' || raw.length > 300) return ''
  let u: URL
  try { u = new URL(raw.trim()) } catch { return '' }
  if (u.protocol !== 'https:' || u.port || u.username || u.password || u.search || u.hash || (u.pathname !== '/' && u.pathname !== '')) return ''
  return isOwnHost(u.hostname) ? `https://${u.hostname.toLowerCase()}` : ''
}
let consoleUrl = (() => { try { return cleanConsole(localStorage.getItem(CONSOLE_KEY) ?? '') } catch { return '' } })()
/** The console's origin, for links (Settings rows marked with a globe). */
export const consoleOrigin = () => consoleUrl || `https://belfry.${DOMAIN}`
/** belfry.json's console (read by access.ts after setDomains); an unreadable belfry.json never calls this. */
export function setConsole(raw: unknown) {
  consoleUrl = cleanConsole(raw)
  try { if (consoleUrl) localStorage.setItem(CONSOLE_KEY, consoleUrl); else localStorage.removeItem(CONSOLE_KEY) } catch { /* private mode */ }
}

export const BELFRY = {
  domain: DOMAIN,
  apps: `https://apps.${DOMAIN}`, // Keycast: sign-in, bunker
  pass: `https://pass.${DOMAIN}`, // the pass at the door (/me)
  // the belfry's API (NIP-98): belfry.<domain>/api/v1; the village look's belfry has pass.<domain>/api
  api: THEME_IS_BELFRY ? `https://belfry.${DOMAIN}/api/v1` : `https://pass.${DOMAIN}/api`,
  shop: `https://shop.${DOMAIN}`, // invite pages and payment
  groupsRelay: env.VITE_GROUPS_RELAY || `wss://groups-relay.${DOMAIN}`, // NIP-29 (zooid)
  mainRelay: communityRelay, // the members-only relay: profiles, calendar, DMs (rnostr; above)
  blossom: env.VITE_BLOSSOM || `https://blossom.${DOMAIN}`, // VITE_BLOSSOM: tests only (a local stub)
  bunkerRelay: `wss://bunker.${DOMAIN}`,
}

// Where "Sign in with <domain>" happens (OAuth code + PKCE). The Belfry look uses the belfry's
// own sign-in page (belfry.<domain>/connect: approved apps only); the village look keeps the
// signer's (Keycast) until its belfry has that page too. VITE_SIGNIN=connect|keycast overrides.
const CONNECT = (env.VITE_SIGNIN || (THEME === 'belfry' ? 'connect' : 'keycast')) === 'connect'
export const SIGNIN = CONNECT
  ? {
      authorize: `https://belfry.${DOMAIN}/connect/authorize`,
      token: `https://belfry.${DOMAIN}/connect/token`,
      revoke: `https://belfry.${DOMAIN}/connect/revoke`,
      logout: `https://belfry.${DOMAIN}/connect/logout`,
    }
  : {
      authorize: `${BELFRY.apps}/api/oauth/authorize`,
      token: `${BELFRY.apps}/api/oauth/token`,
      revoke: `${BELFRY.apps}/api/oauth/revoke`,
      logout: `${BELFRY.apps}/api/auth/oidc/logout`,
    }

// "belfry" is the real thing. "demo" keeps everything on this device and is only
// for automated tests: ?backend=demo (remembered until ?backend=belfry).
export type Backend = 'demo' | 'belfry'

export function getBackend(): Backend {
  const q = new URLSearchParams(location.search).get('backend')
  if (q === 'demo' || q === 'belfry') {
    try { localStorage.setItem('osv-backend', q) } catch { /* private mode */ }
    return q
  }
  try {
    const v = localStorage.getItem('osv-backend')
    if (v === 'demo' || v === 'belfry') return v
  } catch { /* private mode */ }
  return 'belfry'
}

// Access as Nostr events (Belfry skill, section 11): grant, revoke, invite, request (a gift-wrapped
// rumor, never published as such), receipt. The read-only state is in belfry.json.
export const ACCESS = { grant: 8534, revoke: 8535, invite: 8536, request: 8537, receipt: 8538 }
export const ACCESS_KINDS = [ACCESS.grant, ACCESS.revoke, ACCESS.invite, ACCESS.receipt]
/** tests: the discovery document is read from one given address, as it is */
export const DISCOVERY_SET = !!env.VITE_DISCOVERY
export const DISCOVERY = env.VITE_DISCOVERY || `https://${BELFRY.domain}/.well-known/belfry.json`

export const CLIENT_TAG = ['client', 'osv-village']
export const LABEL_NS = 'osv/member-label'
export const TZ = 'Europe/Brussels'

// Tests only: a build with VITE_TEST_RELAYS=1 lets the demo key talk to the relays given at build
// time (VITE_MAIN_RELAY, VITE_GROUPS_RELAY), e.g. a local strfry, to test sending with a flaky
// connection. Never set in a real build: demo mode then stays on this device.
export const TEST_RELAYS = env.VITE_TEST_RELAYS === '1'
