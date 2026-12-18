// SRV-129 (Xavier, 2026-12-18: "teach the apps to also look in belfry.domain"): a belfry's two
// well-known files, /.well-known/belfry.json and /.well-known/nostr.json, are asked at the root
// domain first; when the root gives no usable answer (network error, timeout, not 2xx, not JSON,
// or a belfry.json without `relays`) the same path is read at https://belfry.<domain>, which
// answers exactly as the root does. The root wins whenever it answers. Which host worked is
// remembered per domain: used first for the rest of this page's life, and across loads only to
// wait less for a root that did not answer last time (the root is tried again at each cold start).
type Host = 'root' | 'belfry'
const now = new Map<string, Host>() // this page load
const KEY = 'belfry-wk:'
const hint = (d: string): Host | null => { try { const v = localStorage.getItem(KEY + d); return v === 'belfry' || v === 'root' ? v : null } catch { return null } }
const keep = (d: string, h: Host) => { now.set(d, h); try { localStorage.setItem(KEY + d, h) } catch { /* private mode */ } }
const ROOT_MS = 8000, ROOT_AGAIN_MS = 3000, BELFRY_MS = 8000

export type WellKnownFile = 'belfry.json' | 'nostr.json'
const usable = (file: WellKnownFile, status: number, j: unknown) =>
  status >= 200 && status < 300 && !!j && typeof j === 'object' && !Array.isArray(j) && (file !== 'belfry.json' || (!!(j as { relays?: unknown }).relays && typeof (j as { relays?: unknown }).relays === 'object'))

interface Got { status: number; json: unknown }
async function ask(url: string, ms: number, init: RequestInit): Promise<Got> {
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), ms)
  try {
    const r = await fetch(url, { ...init, credentials: 'omit', signal: ctl.signal })
    const text = await r.text()
    let json: unknown
    try { json = JSON.parse(text) } catch { json = undefined }
    return { status: r.status, json }
  } finally { clearTimeout(timer) }
}
const answer = (g: Got) => new Response(JSON.stringify(g.json ?? null), { status: g.status === 204 || g.status === 304 || g.status < 200 || g.status > 599 ? 502 : g.status, headers: { 'Content-Type': 'application/json' } })

/** GET https://<domain>/.well-known/<file><query>, else the same at https://belfry.<domain>.
 *  Resolves with the usable answer; else with what the root said (its status, e.g. a 404) when it
 *  said anything, else what the belfry host said; rejects only when neither host answered at all. */
export async function wellKnown(domain: string, file: WellKnownFile, query = '', init: RequestInit = {}): Promise<Response> {
  const d = domain.toLowerCase()
  const root = `https://${d}/.well-known/${file}${query}`
  const other = d.startsWith('belfry.') ? '' : `https://belfry.${d}/.well-known/${file}${query}`
  const order: Host[] = now.get(d) === 'belfry' && other ? ['belfry', 'root'] : ['root', 'belfry']
  let said: Got | undefined, saidRoot: Got | undefined, failed: unknown
  for (const h of order) {
    const url = h === 'root' ? root : other
    if (!url) continue
    try {
      const g = await ask(url, h === 'belfry' ? BELFRY_MS : hint(d) === 'belfry' ? ROOT_AGAIN_MS : ROOT_MS, init)
      if (usable(file, g.status, g.json)) { keep(d, h); return answer(g) }
      if (h === 'root') saidRoot = g
      said ??= g
    } catch (e) { failed ??= e }
  }
  const g = saidRoot ?? said
  if (g) return answer(g)
  throw failed ?? new Error('no answer')
}
/** Tests: forget what this page learnt. */
export const forgetWellKnown = () => now.clear()
