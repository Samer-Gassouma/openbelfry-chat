// Issue 3: guardrail errors never show raw internal URLs (console.debug only); transient
// network failures are retryable (capped backoff: 2s, 5s, 10s, 20s, 30s); only a real
// 401/403/no-membership answer is an auth failure and clears the guardd session.
//   node tools/tests/guardrail.mjs
import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const out = path.join(root, 'tools/tests/.guardrail.mjs')

const stubs = {
  config: `export function getBackend(){ return 'belfry' }`,
  sync: `export function currentSigner(){ if (!globalThis.__gSigner) throw new Error('no signer'); return globalThis.__gSigner }`,
  auth: `export async function loadSession(){ return globalThis.__gSession ?? null }
export async function makeSigner(){ return globalThis.__gSigner ?? null }`,
}
await build({
  entryPoints: [path.join(root, 'src/core/guardrail.ts')],
  bundle: true, platform: 'node', format: 'esm', outfile: out, logLevel: 'silent',
  define: { 'import.meta.env': '{}' },
  plugins: [{
    name: 'stubs',
    setup(b) {
      b.onResolve({ filter: /^(\.\.\/config|\.\/sync|\.\/auth)$/ }, (args) => ({ path: args.path.replace(/^.*\//, ''), namespace: 'stub' }))
      b.onLoad({ filter: /.*/, namespace: 'stub' }, (args) => ({ contents: stubs[args.path], loader: 'ts' }))
    },
  }],
})

globalThis.location = { hostname: 'chat.example.org', origin: 'https://chat.example.org', search: '', hash: '', href: 'https://chat.example.org/' }
const G = await import(out + '?' + Date.now())
const pubkey = 'ab'.repeat(32)
globalThis.__gSigner = { pubkey, sign: async (ev) => ev }
globalThis.__gSession = null

let bad = 0
const check = (name, ok, got) => { if (!ok) bad++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (ok || got === undefined ? '' : ' ' + JSON.stringify(got))) }
const hasRaw = (s) => /https?:\/\/|wss?:\/\/|127\.0\.0\.1|localhost/.test(String(s))
const jsonRes = (status, body, statusText = status === 200 ? 'OK' : 'Error') => ({
  ok: status >= 200 && status < 300, status, statusText,
  json: async () => body, headers: new Headers(),
})

// pure helpers
const delays = [0, 1, 2, 3, 4, 5, 99, -1].map(G.retryDelayMs)
check('capped backoff sequence 2s, 5s, 10s, 20s, 30s, 30s…', JSON.stringify(delays) === JSON.stringify([2000, 5000, 10000, 20000, 30000, 30000, 30000, 2000]), delays)
check('redactServiceUrls strips http/ws URLs', !hasRaw(G.redactServiceUrls('guardd at http://127.0.0.1:8300/v1/session/sync failed')), G.redactServiceUrls('guardd at http://127.0.0.1:8300/v1/session/sync failed'))
check('redactServiceUrls strips localhost', !hasRaw(G.redactServiceUrls('proxy wss://localhost:8100/x')), G.redactServiceUrls('proxy wss://localhost:8100/x'))
check('guest role detected from guardrail_role', G.isGuestGuardrailRole({ guardrail_role: 'guest', belfry_role: 'member' }))
check('guest role detected from belfry_role', G.isGuestGuardrailRole({ guardrail_role: 'orchestrator', belfry_role: 'guest' }))
check('member/revoked identity is not a guest', !G.isGuestGuardrailRole({ guardrail_role: 'orchestrator', belfry_role: 'member' }) && !G.isGuestGuardrailRole(null))
const lnaHintOk = (m) => /Local Network Access/.test(m) && /browser permissions/.test(m) && /Allow when prompted/.test(m) && /guardd is running locally/.test(m)
check('unreachable messages include actionable Local Network Access hint',
  [G.BRIDGE_UNREACHABLE_MESSAGE, G.BRIDGE_REQUEST_FAILED_MESSAGE, G.GUARDD_UNREACHABLE_MESSAGE].every(m => lnaHintOk(m) && !hasRaw(m)),
  [G.BRIDGE_UNREACHABLE_MESSAGE, G.BRIDGE_REQUEST_FAILED_MESSAGE, G.GUARDD_UNREACHABLE_MESSAGE])

const debugLogs = []
const origDebug = console.debug
console.debug = (...a) => debugLogs.push(a.map(String).join(' '))
const origFetch = globalThis.fetch
const calls = []
const setFetch = (handler) => {
  calls.length = 0
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url)
    calls.push({ url: u, method: (init.method || 'GET').toUpperCase() })
    return handler(u, init)
  }
}
const reject = async (fn) => { try { await fn(); return null } catch (e) { return e } }

// 1. bridge unreachable: plain message, URL only in console.debug, retryable, not auth
setFetch(() => { throw new TypeError('Failed to fetch') })
debugLogs.length = 0
const unreachable = await reject(() => G.getGuardrailMe())
check('identity fetch offline → GuardrailUnreachableError', unreachable instanceof G.GuardrailUnreachableError, unreachable?.name)
check('plain offline message, no raw URL', unreachable?.message === G.BRIDGE_UNREACHABLE_MESSAGE && !hasRaw(unreachable.message), unreachable?.message)
check('transient failure is retryable, not an auth failure', G.isRetryableGuardrailError(unreachable) && !(unreachable instanceof G.GuardrailAuthError))
check('technical URL goes to console.debug', debugLogs.some(l => l.includes('https://chat.example.org/api/v1/guardrail/me')), debugLogs)

// 2. 401/403 are auth failures (not retryable), plain messages
setFetch(() => jsonRes(401, { detail: 'nope' }, 'Unauthorized'))
const e401 = await reject(() => G.getGuardrailMe())
check('401 → GuardrailAuthError 401, not retryable', e401 instanceof G.GuardrailAuthError && e401.status === 401 && !G.isRetryableGuardrailError(e401), e401?.message)
check('401 message has no raw URL', !hasRaw(e401?.message), e401?.message)

setFetch(() => jsonRes(403, {}, 'Forbidden'))
const e403 = await reject(() => G.getGuardrailMe())
check('403 → no-membership message', e403 instanceof G.GuardrailAuthError && e403.status === 403 && /no active Belfry membership/.test(e403.message) && !hasRaw(e403.message), e403?.message)

// 3. 5xx is retryable and server detail URLs are redacted
setFetch(() => jsonRes(503, { detail: 'bridge http://127.0.0.1:8100/api/v1/x down' }, 'Unavailable'))
const e503 = await reject(() => G.getGuardrailMe())
check('503 → retryable GuardrailHttpError, detail URL redacted', e503 instanceof G.GuardrailHttpError && e503.status === 503 && G.isRetryableGuardrailError(e503) && !hasRaw(e503.message), e503?.message)

// 4. guardrailFetch network failure: plain message, no URL
setFetch(() => { throw new TypeError('Failed to fetch') })
const statusErr = await reject(() => G.getStatus())
check('GET status offline → unreachable, no raw URL', statusErr instanceof G.GuardrailUnreachableError && !hasRaw(statusErr.message), statusErr?.message)
check('GET status offline → actionable Local Network Access hint', lnaHintOk(statusErr?.message), statusErr?.message)

// 5. syncSessionToGuardd: guardd unreachable keeps the guardd session (no DELETE) and is retryable
const me = { pubkey, name: 'Tester', belfry_role: 'member', is_admin: false, active: true, guardrail_role: 'orchestrator', policy: { allowed_paths: [], denied_paths: [], actions: [], read_only_everywhere: false, data_tier: 'test', allowed_synthetic_datasets: [] }, agents: [] }
setFetch((u) => {
  if (u.endsWith('/api/v1/guardrail/me')) return jsonRes(200, me)
  if (u.includes('/v1/session/sync')) throw new TypeError('Failed to fetch')
  return jsonRes(200, {})
})
const guarddDown = await reject(() => G.syncSessionToGuardd({ sessionId: 'abc123' }))
check('guardd unreachable → retryable error, no raw URL', guarddDown instanceof G.GuardrailUnreachableError && G.isRetryableGuardrailError(guarddDown) && !hasRaw(guarddDown.message), guarddDown?.message)
check('guardd unreachable → actionable Local Network Access hint', guarddDown?.message === G.GUARDD_UNREACHABLE_MESSAGE && lnaHintOk(guarddDown?.message), guarddDown?.message)
check('transient failure does NOT clear the guardd session', !calls.some(c => c.method === 'DELETE'), calls)

// 6. syncSessionToGuardd: 401 from bridge IS an auth failure and clears the guardd session
setFetch((u) => {
  if (u.endsWith('/api/v1/guardrail/me')) return jsonRes(401, {}, 'Unauthorized')
  return jsonRes(200, {})
})
const sync401 = await reject(() => G.syncSessionToGuardd({ sessionId: 'abc123' }))
check('sync bridge 401 → GuardrailAuthError, not retryable', sync401 instanceof G.GuardrailAuthError && sync401.status === 401 && !G.isRetryableGuardrailError(sync401), sync401?.message)
check('real auth failure clears the guardd session', calls.some(c => c.method === 'DELETE' && c.url.includes('/v1/session/current')), calls)

// 7. syncSessionToGuardd success re-establishes with the same session id (recovery path)
const seenBodies = []
setFetch((u, init) => {
  if (u.endsWith('/api/v1/guardrail/me')) return jsonRes(200, me)
  if (u.includes('/v1/session/sync')) {
    seenBodies.push(JSON.parse(init.body))
    return jsonRes(200, { synced: true, session_id: init.body.includes('abc123') ? 'abc123' : undefined, me })
  }
  return jsonRes(200, {})
})
const okSync = await reject(() => G.syncSessionToGuardd({ sessionId: 'abc123' }))
check('retry with the same session id succeeds again', !okSync && okSync === null && seenBodies.some(b => b.session_id === 'abc123'), okSync)

// 8. a guest (even with active false) can still sync to the local agent
const guestMe = { ...me, belfry_role: 'guest', guardrail_role: 'guest', active: false, policy: { ...me.policy, data_tier: 'synthetic_only' } }
setFetch((u) => {
  if (u.endsWith('/api/v1/guardrail/me')) return jsonRes(200, guestMe)
  if (u.includes('/v1/session/sync')) return jsonRes(200, { synced: true, me: guestMe })
  return jsonRes(200, {})
})
let guestSync = null
try { guestSync = await G.syncSessionToGuardd({ sessionId: 'abc123' }) } catch (e) { guestSync = e }
check('guest sync succeeds with synthetic_only tier', !(guestSync instanceof Error) && guestSync?.me?.policy?.data_tier === 'synthetic_only' && calls.some(c => c.url.includes('/v1/session/sync')), guestSync instanceof Error ? guestSync.message : guestSync?.me?.policy?.data_tier)

console.debug = origDebug
globalThis.fetch = origFetch
console.log(bad ? `guardrail: ${bad} FAIL` : 'guardrail: all ok')
process.exit(bad ? 1 : 0)
