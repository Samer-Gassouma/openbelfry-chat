// Stand-ins for the browser modules core/model.ts reads, so it runs in Node against the vectors.
const g = globalThis as unknown as { __EVENTS: unknown[]; __ME: string }
export const all = () => g.__EVENTS
export const heldEvent = (id: string) => (g.__EVENTS as Ev[]).find((e) => e.id === id)
export const tag = (e: { tags: string[][] }, k: string) => e.tags.find((t) => t[0] === k)?.[1]
export const nowS = () => Math.floor(Date.now() / 1000)
export const touch = () => {}
export const useVersion = () => 0
export type Ev = { id: string; pubkey: string; kind: number; created_at: number; tags: string[][]; content: string; sig: string; pending?: unknown }
const addr = (e: Ev) => `${e.kind}:${e.pubkey}:${e.tags.find((t) => t[0] === 'd')?.[1] ?? ''}`
export const current = <T extends Ev>(list: T[]): T[] => {
  const best = new Map<string, T>()
  for (const e of list) { const b = best.get(addr(e)); if (!b || e.created_at > b.created_at || (e.created_at === b.created_at && e.id < b.id)) best.set(addr(e), e) }
  return list.filter((e) => best.get(addr(e)) === e)
}
export const outboxItems = (): unknown[] => []
export const dropOutbox = async (_id: string) => {}
export const me = () => g.__ME
export const enqueue = async (..._a: unknown[]): Promise<string> => ''
export const currentSigner = () => ({
  pubkey: g.__ME,
  sign: async () => { throw new Error('no signer in vectors') },
  encrypt: async (_peer: string, _text: string) => { throw new Error('no signer in vectors') },
  decrypt: async (_peer: string, _payload: string) => { throw new Error('no signer in vectors') },
})
export const setWriteGuard = () => {}
export const belfryAdminKeys = (): string[] => []
export const belfryGroupsKey = (): string => ''
export const isAdmin = () => false
export const agentOwner = (_: string): string | undefined => undefined
export const queryOnce = async () => []
export const isLocalOnly = () => true
export const BELFRY = { groupsRelay: 'wss://groups-relay.example.org', mainRelay: 'wss://relay.example.org', domain: 'example.org' }
export const LABEL_NS = 'osv/member-label'
// config.ts's names (a belfry's domains, 9691505): one name, the page's
export const PRIMARY = 'example.org'
export const OWN = ['example.org']
export const THEME = 'osv'
export const getBackend = () => 'demo'
export const TZ = 'UTC'
// guestjoin.ts (guest-signin.json)
export const replaceHash = () => {}
export const guestInfo = () => null
export const setGuestInfo = () => {}
export const demoSession = (email: string) => ({ backend: 'demo', email, clientSecret: '', membership: { status: 'active' } })
export const guestChanged = () => {}
export const addEvents = () => {}
export const signedFetch = async () => { throw new Error('no network') }
export const demoRoles = () => {}
export const setDemoRole = () => {}
// format 3 (enc): what model.ts asks of sync / access
export const groupWrapReady = () => false
export const setPrivateVerdict = (_f: unknown) => {}
export const encryptedFormat = (): 1 | 3 | undefined => 1
export const encSeen = () => false
export const roleOf = (_pk: string): undefined => undefined // (vectors: the history decides)
export const agentGivenName = (_pk: string): string | undefined => undefined
export const queryComplete = async (..._a: unknown[]): Promise<null> => null
export const relaySelf = (): string | undefined => undefined
export const metadataPinned = () => true
