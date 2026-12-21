// Guardrail API client — calls the onboarding bridge at /api/v1/guardrail/*
// Reuses the existing Belfry session (credentials: "include") with optional local dev API base selector.

import { getBackend } from '../config'
import { b64json } from './b64'
import { bytesToHex } from '@noble/hashes/utils'
import { sha256 } from '@noble/hashes/sha256'
import { currentSigner } from './sync'
import { loadSession, makeSigner, type Signer } from './auth'

const DEV_MODE = import.meta.env.VITE_GUARDRAIL_DEV_MODE === '1'
const ENV_API_URL = import.meta.env.VITE_GUARDRAIL_API_URL
const ENV_GUARDD_URL = import.meta.env.VITE_GUARDD_URL

// Default API bases: onboarding bridge (8100) with fallback to guardd (8300)
const DEFAULT_PRIMARY = 'http://127.0.0.1:8100'
const DEFAULT_FALLBACK = 'http://127.0.0.1:8300'
const DEFAULT_GUARDD = 'http://127.0.0.1:8300'

let currentApiBase: string | null = null
let lastProbeAt = 0
let probePromise: Promise<string> | null = null

function isLocalDev(): boolean {
  return getBackend() === 'demo' || DEV_MODE || location.hostname === 'localhost' || location.hostname === '127.0.0.1'
}

function getConfiguredBase(): string | null {
  if (ENV_API_URL) return ENV_API_URL.replace(/\/+$/, '')
  return null
}

async function probe(url: string): Promise<boolean> {
  try {
    const res = await fetch(`${url}/api/v1/guardrail/status`, {
      method: 'GET',
      credentials: 'include',
      signal: AbortSignal.timeout(3000),
    })
    return res.ok
  } catch {
    return false
  }
}

export async function getApiBase(): Promise<string> {
  // If explicitly configured, use it
  const configured = getConfiguredBase()
  if (configured) return configured

  // If not in local dev, use relative path (proxied by vite in dev, same-origin in prod)
  if (!isLocalDev()) return ''

  // Return cached base if recently probed
  if (currentApiBase && Date.now() - lastProbeAt < 30_000) return currentApiBase

  // Avoid concurrent probes
  if (probePromise) return probePromise

  probePromise = (async () => {
    const primary = DEFAULT_PRIMARY
    const fallback = DEFAULT_FALLBACK

    // Try primary first
    if (await probe(primary)) {
      currentApiBase = primary
      lastProbeAt = Date.now()
      probePromise = null
      return currentApiBase
    }

    // Fall back to guardd direct
    if (await probe(fallback)) {
      currentApiBase = fallback
      lastProbeAt = Date.now()
      probePromise = null
      return currentApiBase
    }

    // Neither reachable — default to primary (will fail closed in bridge)
    currentApiBase = primary
    lastProbeAt = Date.now()
    probePromise = null
    return currentApiBase
  })()

  return probePromise
}

function withBase(path: string): string {
  if (!currentApiBase) return path // will be resolved at call time
  return `${currentApiBase}${path}`
}

/** One helper for every request to the bridge: adds a NIP-98 proof whenever a signer is
 *  available (same signer as the logged-in Belfry app), while keeping the cookie session. */
async function bridgeFetch(
  path: string,
  init: RequestInit = {},
  signerOverride?: Signer | null,
): Promise<{ res: Response; absoluteUrl: string }> {
  const { fetchUrl, absoluteUrl } = await bridgeEndpoint(path)
  const method = (init.method || 'GET').toUpperCase()
  const bodyText = typeof init.body === 'string' ? init.body : undefined
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((init.headers as Record<string, string> | undefined) || {}),
  }
  const signer = signerOverride === undefined ? await trySigner() : signerOverride
  if (signer) {
    try {
      headers.Authorization = 'Nostr ' + await signNip98Token(signer, absoluteUrl, method, bodyText)
    } catch { /* the session cookie may still authenticate the request */ }
  }
  const res = await fetch(fetchUrl, {
    ...init,
    credentials: 'include',
    headers,
  })
  return { res, absoluteUrl }
}

// ==== User-facing errors (no raw internal URLs/hostnames in page text) ====

export const RETRY_DELAYS_MS = [2000, 5000, 10000, 20000, 30000] as const

/** Capped backoff for automatic retries while the sync tab stays open. */
export function retryDelayMs(attempt: number): number {
  const i = Math.min(Math.max(0, Math.floor(attempt)), RETRY_DELAYS_MS.length - 1)
  return RETRY_DELAYS_MS[i]
}

/** Keep raw internal URLs/hostnames out of text shown to the end user (log them with console.debug instead). */
export function redactServiceUrls(text: string): string {
  return text
    .replace(/\b(?:https?|wss?):\/\/[^\s'"),]+/gi, 'the local service')
    .replace(/\b(?:127\.0\.0\.1|localhost)(?::\d+)?\b/gi, 'the local service')
}

/** Chrome 159+ blocks requests from a hosted page to loopback (127.0.0.1/localhost)
 *  unless the user grants the browser's Local Network Access permission for this site. */
export const LOCAL_NETWORK_ACCESS_HINT =
  'If this page is on the hosted chat, allow Local Network Access for this site in your browser permissions (or click Allow when prompted), and confirm guardd is running locally.'

export const BRIDGE_UNREACHABLE_MESSAGE =
  `Can't reach OpenBelfry right now. Check your connection. ${LOCAL_NETWORK_ACCESS_HINT} We will retry automatically.`
export const BRIDGE_REQUEST_FAILED_MESSAGE =
  `Can't reach OpenBelfry right now. Check your connection and try again. ${LOCAL_NETWORK_ACCESS_HINT}`
export const GUARDD_UNREACHABLE_MESSAGE =
  `Can't reach the local guardrail service right now. ${LOCAL_NETWORK_ACCESS_HINT} We will retry automatically.`

/** The fetch never got an HTTP answer (offline, service down): retryable, not an auth failure. */
export class GuardrailUnreachableError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'GuardrailUnreachableError'
  }
}

/** The bridge answered that there is no usable session/membership (401/403 or inactive pass). */
export class GuardrailAuthError extends Error {
  status: number
  constructor(message: string, status: number) {
    super(message)
    this.name = 'GuardrailAuthError'
    this.status = status
  }
}

/** Transient failures (offline, service down, rate limit, 5xx) are retried; auth failures are not. */
export function isRetryableGuardrailError(e: unknown): boolean {
  if (e instanceof GuardrailUnreachableError) return true
  if (e instanceof GuardrailHttpError) return e.status === 429 || e.status >= 500
  return false
}

async function guardrailFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  let res: Response
  try {
    res = (await bridgeFetch(path, init)).res
  } catch (e) {
    console.debug('[guardrail] request failed:', path, e)
    throw new GuardrailUnreachableError(BRIDGE_REQUEST_FAILED_MESSAGE)
  }
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: 'unknown', detail: res.statusText }))
    throw new Error(redactServiceUrls(err.detail || `${res.status} ${res.statusText}`))
  }
  return res.json()
}

// ==== Types (from CONTRACT.md) ====

export interface AgentRecord {
  agent_id: string
  pubkey: string
  role: string
  owner_pubkey: string | null
  active: boolean
  created_at: string
  revoked_at: string | null
  // Bridge adds Belfry register info
  belfry?: {
    registered: boolean
    pass_state: string
    tier: string
    owner_active: boolean
  }
}

export interface AgentsResponse {
  agents: AgentRecord[]
  count: number
}

export interface PermissionsResponse {
  agent_id: string
  pubkey: string
  role: string
  active: boolean
  allowed_paths: string[]
  denied_paths: string[]
  protected_paths: string[]
  allowed_commands: string[]
  denied_commands: string[]
  allowed_actions: string[]
  active_jit_grants: JITGrant[]
  updated_at: string
}

export interface JITGrant {
  id: string
  agent_id: string
  pubkey: string | null
  role: string
  action: string
  target: string
  reason: string
  state: 'pending' | 'approved' | 'denied' | 'expired'
  requested_at: string
  ttl_seconds: number
  expires_at: string | null
  decided_at: string | null
  approver: string | null
  decision_reason: string
  injection_detected?: boolean
}

export interface JITResponse {
  jit_requests: JITGrant[]
  count: number
}

export interface Handoff {
  id: string
  from_agent_id: string
  to_agent_id: string
  summary: string
  files: string[]
  next_steps: string[]
  created_at: string
}

export interface HandoffResponse {
  handoffs: Handoff[]
  count: number
}

export interface AuditEntry {
  id: string
  timestamp: string
  agent_id: string
  pubkey: string
  role: string
  action: string
  target: string
  command: string
  branch: string
  decision: 'allow' | 'deny'
  reason: string
  rule_id: string
  matched_role: string
  jit_grant_id: string | null
  injection_detected: boolean
  source: 'guardd' | 'bridge'
}

export interface AuditResponse {
  entries: AuditEntry[]
  count: number
  limit: number
}

export interface StatusResponse {
  ok: boolean
  service: 'agentguard'
  dev_mode: boolean
  guardd: { reachable: boolean; url: string }
  counts: {
    agents: number
    active_agents: number
    pending_jit: number
    open_handoffs: number
  }
  timestamp: string
}

export interface CheckRequest {
  agent_id: string
  pubkey?: string | null
  role?: string | null
  action: 'file_read' | 'file_write' | 'shell_exec' | 'git_commit' | 'git_push' | 'secret_access'
  target: string
  command?: string
  context_text?: string
  branch?: string
}

export interface CheckResponse {
  decision: 'allow' | 'deny'
  reason: string
  rule_id: string
  matched_role: string
  jit_grant_id: string | null
  injection_detected: boolean
  audit_id: string
  timestamp: string
}

export type BelfryRole = 'steward' | 'member' | 'guest' | 'agent'

export interface GuardrailPolicy {
  allowed_paths: string[]
  denied_paths: string[]
  actions: string[]
  read_only_everywhere: boolean
  data_tier: string
  allowed_synthetic_datasets: string[]
}

export interface GuardrailMeResponse {
  pubkey: string
  name: string
  belfry_role: BelfryRole
  is_admin: boolean
  active: boolean
  guardrail_role: string
  policy: GuardrailPolicy
  agents: Array<Record<string, unknown>>
}

/** Whether the resolved guardrail identity is a guest (role guest, synthetic_only tier).
 *  Guests get an informational guardrails view, not the member-only "no active membership" error. */
export function isGuestGuardrailRole(identity: { guardrail_role?: string | null; belfry_role?: string | null } | null | undefined): boolean {
  return identity?.guardrail_role === 'guest' || identity?.belfry_role === 'guest'
}

export interface SyncSessionResponse {
  ok?: boolean
  synced?: boolean
  /** Keyed session id assigned or confirmed by guardd. */
  session_id?: string
  pubkey?: string
  name?: string
  belfry_role?: BelfryRole | string
  guardrail_role?: string
  role?: string
  is_admin?: boolean
  active?: boolean
  data_tier?: string
  policy?: GuardrailPolicy
  agents?: Array<Record<string, unknown>>
  /** The bridge identity that was verified and synced. */
  me?: GuardrailMeResponse
  [key: string]: unknown
}

// ==== Zero-login session sync ====

export function getGuarddUrl(): string {
  return (ENV_GUARDD_URL || DEFAULT_GUARDD).replace(/\/+$/, '')
}

/** The bridge base URL guardd should call: api base when known, else this page's origin. */
async function bridgeEndpoint(path: string): Promise<{ fetchUrl: string; absoluteUrl: string; base: string }> {
  const base = await getApiBase()
  const origin = base || location.origin
  return {
    fetchUrl: base ? `${origin}${path}` : path,
    absoluteUrl: `${origin}${path}`,
    base: origin,
  }
}

/** The existing OpenBelfry signer (chat sync or stored session), never a separate login. */
async function trySigner(): Promise<Signer | null> {
  try { return currentSigner() } catch { /* chat sync has not started yet */ }
  try {
    const session = await loadSession()
    if (!session) return null
    return await makeSigner(session)
  } catch {
    return null
  }
}

/** Whether this browser has a logged-in OpenBelfry session (reuses the existing session). */
export async function hasGuardrailSession(): Promise<boolean> {
  try { currentSigner(); return true } catch { /* fall through to stored session */ }
  try { return !!(await loadSession()) } catch { return false }
}

/** Sign a short-lived NIP-98 (kind 27235) Authorization token with the OpenBelfry signer. */
export async function signNip98Token(signer: Signer, url: string, method = 'GET', bodyText?: string): Promise<string> {
  const tags: string[][] = [['u', url], ['method', method]]
  if (bodyText) tags.push(['payload', bytesToHex(sha256(new TextEncoder().encode(bodyText)))])
  const auth = await signer.sign({ kind: 27235, content: '', tags, created_at: Math.floor(Date.now() / 1000) })
  return b64json(auth)
}

export const NOT_LOGGED_IN_MESSAGE =
  'Not logged in to OpenBelfry. Log in with your OpenBelfry account first — there is no separate guardrail password.'

/** Signed in, but the bridge says this key has no active membership (revoked pass / pass-less). */
export function noMembershipMessage(pubkey: string): string {
  return `You are signed in as ${pubkey.slice(0, 12)}… but this key has no active Belfry membership (it may be revoked or a pass-less account). Ask a steward to activate it.`
}

async function fetchGuardrailMe(signer: Signer | null): Promise<GuardrailMeResponse> {
  let res: Response
  try {
    res = (await bridgeFetch('/api/v1/guardrail/me', { method: 'GET' }, signer)).res
  } catch (e) {
    const { absoluteUrl } = await bridgeEndpoint('/api/v1/guardrail/me').catch(() => ({ absoluteUrl: '/api/v1/guardrail/me' }))
    console.debug('[guardrail] identity fetch failed (bridge unreachable):', absoluteUrl, e)
    throw new GuardrailUnreachableError(BRIDGE_UNREACHABLE_MESSAGE)
  }
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { detail?: string; error?: string } | null
    if (res.status === 401 || res.status === 403) {
      if (!signer) throw new GuardrailAuthError(NOT_LOGGED_IN_MESSAGE, res.status)
      if (res.status === 403) throw new GuardrailAuthError(noMembershipMessage(signer.pubkey), 403)
      throw new GuardrailAuthError(`You are signed in as ${signer.pubkey.slice(0, 12)}… but the bridge did not accept your session (401). Try logging in to OpenBelfry again.`, 401)
    }
    const detail = body?.detail || body?.error
    throw new GuardrailHttpError(
      detail ? redactServiceUrls(detail) : `Guardrail identity request failed (${res.status} ${res.statusText})`,
      res.status,
    )
  }
  return res.json() as Promise<GuardrailMeResponse>
}

/** GET /api/v1/guardrail/me: the logged-in user's resolved identity and policy. */
export async function getGuardrailMe(): Promise<GuardrailMeResponse> {
  return fetchGuardrailMe(await trySigner())
}

/** guardd answered with a non-2xx status; carries the status so callers can react (409/429/…). */
export class GuardrailHttpError extends Error {
  status: number
  retryAfterMs?: number
  constructor(message: string, status: number, retryAfterMs?: number) {
    super(message)
    this.name = 'GuardrailHttpError'
    this.status = status
    this.retryAfterMs = retryAfterMs
  }
}

/** Best-effort: tell local guardd to end its current session (access fails closed). */
export async function clearGuarddSession(sessionId?: string | null): Promise<void> {
  try {
    const headers: Record<string, string> = {}
    if (sessionId) headers['X-Guardrail-Session'] = sessionId
    await fetch(`${getGuarddUrl()}/v1/session/current`, {
      method: 'DELETE',
      credentials: 'include',
      headers,
      signal: AbortSignal.timeout(3000),
    })
  } catch { /* guardd may not be running; nothing else to clear */ }
}

/**
 * Verify the logged-in OpenBelfry user with the bridge, sign short-lived NIP-98 proofs
 * (one for the bridge GET, one for guardd's POST), and POST the session to local guardd,
 * optionally carrying a keyed `session_id` (guardctl sync opens with `?sid=<id>`).
 * On failure the local guardd session is cleared (best effort), except on 409 (the id
 * belongs to another user — leave that session alone) and 429 (rate limited — back off).
 */
export async function syncSessionToGuardd(options: { sessionId?: string | null } = {}): Promise<SyncSessionResponse> {
  const sessionId = options.sessionId || undefined
  try {
    const signer = await trySigner()
    if (!signer) throw new GuardrailAuthError(NOT_LOGGED_IN_MESSAGE, 401)
    // 1. Verify the user via the bridge (also produces a clear error if unreachable/not logged in)
    const me = await fetchGuardrailMe(signer)
    if (me.active === false && !isGuestGuardrailRole(me)) throw new GuardrailAuthError(noMembershipMessage(me.pubkey || signer.pubkey), 403)
    // 2. Sign a NIP-98 proof for guardd to fetch the bridge identity again
    const { absoluteUrl: bridgeMeUrl, base: bridgeBase } = await bridgeEndpoint('/api/v1/guardrail/me')
    const bridgeNip98 = await signNip98Token(signer, bridgeMeUrl, 'GET')
    // 3. Sign a NIP-98 proof for guardd's session sync POST, over the exact body sent
    const guarddUrl = getGuarddUrl()
    const syncUrl = `${guarddUrl}/v1/session/sync`
    const bodyText = JSON.stringify(
      sessionId
        ? { bridge_nip98: bridgeNip98, bridge_url: bridgeBase, session_id: sessionId }
        : { bridge_nip98: bridgeNip98, bridge_url: bridgeBase },
    )
    const syncNip98 = await signNip98Token(signer, syncUrl, 'POST', bodyText)
    let res: Response
    try {
      res = await fetch(syncUrl, {
        method: 'POST',
        credentials: 'include',
        headers: { Authorization: 'Nostr ' + syncNip98, 'Content-Type': 'application/json' },
        body: bodyText,
      })
    } catch (e) {
      console.debug('[guardrail] guardd unreachable:', syncUrl, e)
      throw new GuardrailUnreachableError(GUARDD_UNREACHABLE_MESSAGE)
    }
    if (!res.ok) {
      const body = (await res.json().catch(() => null)) as { detail?: string; error?: string; message?: string } | null
      const detail = body?.detail || body?.error || body?.message
      if (res.status === 409) {
        throw new GuardrailHttpError('This sync id already belongs to another OpenBelfry user - run guardctl sync again', 409)
      }
      if (res.status === 429) {
        const retryAfter = res.headers.get('retry-after')
        const secs = retryAfter ? Number(retryAfter) : NaN
        throw new GuardrailHttpError(
          'guardd is rate limiting session sync — backing off and retrying.',
          429,
          Number.isFinite(secs) && secs > 0 ? secs * 1000 : undefined,
        )
      }
      if (res.status === 413) {
        throw new GuardrailHttpError('The session data is too large for guardd to accept (413 Payload Too Large).', 413)
      }
      if (res.status === 400) {
        throw new GuardrailHttpError('guardd rejected the session sync request as invalid (400 Bad Request). Check the sync link and try again.', 400)
      }
      throw new GuardrailHttpError(
        detail ? redactServiceUrls(detail) : `guardd refused the session sync (${res.status} ${res.statusText})`,
        res.status,
      )
    }
    const session = (await res.json().catch(() => ({}))) as SyncSessionResponse
    return { ...session, me }
  } catch (e) {
    const status = e instanceof GuardrailHttpError || e instanceof GuardrailAuthError ? e.status : null
    // Keep the guardd session across transient failures (it may still be valid, or the retry
    // re-establishes it with the same session id). Only a real refusal/auth answer clears it.
    if (!isRetryableGuardrailError(e) && status !== 409 && status !== 429) await clearGuarddSession(sessionId)
    throw e
  }
}

// ==== API Functions ====

export async function getStatus(): Promise<StatusResponse> {
  return guardrailFetch('/api/v1/guardrail/status')
}

export async function getAgents(active?: boolean): Promise<AgentsResponse> {
  const params = active ? '?active=true' : ''
  return guardrailFetch(`/api/v1/guardrail/agents${params}`)
}

export async function getAgentPermissions(pubkey: string): Promise<PermissionsResponse> {
  return guardrailFetch(`/api/v1/guardrail/permissions/${encodeURIComponent(pubkey)}`)
}

export async function updateAgentRole(pubkey: string, data: { role: string; agent_id?: string; owner_pubkey?: string; active?: boolean }): Promise<AgentRecord> {
  return guardrailFetch(`/api/v1/guardrail/agents/${encodeURIComponent(pubkey)}/role`, {
    method: 'PUT',
    body: JSON.stringify(data),
  })
}

export async function revokeAgent(pubkey: string, reason?: string): Promise<{ pubkey: string; active: false; revoked_at: string }> {
  return guardrailFetch(`/api/v1/guardrail/agents/${encodeURIComponent(pubkey)}`, {
    method: 'DELETE',
    body: JSON.stringify({ reason }),
  })
}

export async function getJITRequests(state?: string, agent_id?: string, limit = 100): Promise<JITResponse> {
  const params = new URLSearchParams()
  if (state) params.set('state', state)
  if (agent_id) params.set('agent_id', agent_id)
  params.set('limit', String(limit))
  return guardrailFetch(`/api/v1/guardrail/jit?${params}`)
}

export async function requestJIT(data: { agent_id: string; pubkey?: string; action: string; target: string; reason?: string; ttl_seconds?: number }): Promise<JITGrant> {
  return guardrailFetch('/api/v1/guardrail/jit', {
    method: 'POST',
    body: JSON.stringify(data),
  })
}

export async function decideJIT(id: string, decision: 'approve' | 'deny', ttl_seconds?: number, reason?: string): Promise<JITGrant> {
  return guardrailFetch(`/api/v1/guardrail/jit/${encodeURIComponent(id)}/decide`, {
    method: 'POST',
    body: JSON.stringify({ decision, ttl_seconds, reason }),
  })
}

export async function getHandoffs(agent_id?: string, limit = 100): Promise<HandoffResponse> {
  const params = new URLSearchParams()
  if (agent_id) params.set('agent_id', agent_id)
  params.set('limit', String(limit))
  return guardrailFetch(`/api/v1/guardrail/handoffs?${params}`)
}

export async function createHandoff(data: { from_agent_id: string; to_agent_id: string; summary: string; files: string[]; next_steps: string[] }): Promise<Handoff> {
  return guardrailFetch('/api/v1/guardrail/handoffs', {
    method: 'POST',
    body: JSON.stringify(data),
  })
}

export async function getAudit(limit = 50, decision?: 'allow' | 'deny', agent_id?: string): Promise<AuditResponse> {
  const params = new URLSearchParams()
  params.set('limit', String(limit))
  if (decision) params.set('decision', decision)
  if (agent_id) params.set('agent_id', agent_id)
  return guardrailFetch(`/api/v1/guardrail/audit?${params}`)
}

export async function checkPermission(request: CheckRequest): Promise<CheckResponse> {
  return guardrailFetch('/api/v1/guardrail/check', {
    method: 'POST',
    body: JSON.stringify(request),
  })
}

// Helper to force re-probe (e.g., after config change)
export function resetApiBase(): void {
  currentApiBase = null
  lastProbeAt = 0
  probePromise = null
}