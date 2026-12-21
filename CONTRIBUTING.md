# Contributing to Belfry chat

Practical guide for working on this repository (`open-belfry/chat`, a TypeScript + React PWA).
Read [README.md](README.md) and [BELFRY-API.md](BELFRY-API.md) first; they describe what the
app is and what it expects from a belfry.

## Repository layout

- `src/core/` — no UI. Event log, IndexedDB, outbox/sync, model derivations, actions, DMs,
  encrypted format 3, auth/signers, and the guardrail client (`src/core/guardrail.ts`):
  all guardrail HTTP calls, exceptions, retry policy, URL redaction, and the local guardd
  sync flow.
- `src/ui/` — React screens. Relevant here:
  - `src/ui/App.tsx`: hash-route dispatch (`#/guardrails`, `#/guardrails/sync`), lazy-loads the
    guardrails screens, and lets `#/guardrails/sync` render even while logged out.
  - `src/ui/Guardrails.tsx`: `Guardrails` (the `#/guardrails` control panel with tabs Agents &
    Permissions, JIT Elevation Queue, Audit Log, Cross-Module Handoffs, plus a "My session"
    card) and `GuardrailsSyncScreen` (`#/guardrails/sync`).
- `src/config.ts` — derives hosts/relays/API base from `VITE_THEME`, `VITE_BELFRY_DOMAIN`, and
  the page host.
- `tools/tests/` — Node test scripts (built with `esbuild` from the real TS sources, no browser
  needed). Includes `guardrail.mjs` and `devices.mjs`; `*.cjs` are older browser/headless scripts.
  The dot-prefixed `.*.mjs` files are generated bundles (see "What never to commit").
- `dist/` — build output. Generated, never edited by hand.
- `tools/build-lib.mjs` — builds the website threads library into `dist/lib/threads-<hash>.js` +
  `threads.json`; the Vite build plugin runs it automatically.
- `vectors/` — shared fixtures with the iOS/Android apps.

### Two looks, one codebase

- `VITE_THEME=belfry npx vite build`: the **Belfry look** shipped by belfries at
  `https://chat.<domain>` (e.g. `https://chat.valleyofthecommons.com`). Domain comes from the
  served host, community name from `/.well-known/belfry.json`; build base is `/`.
- `npx vite build` (no theme): the **Open Source Village look**, on
  `belfry.opensourcevillage.org`; build base is `./`.

Build both if you touch `src/config.ts`, `index.html`, or theme-conditional UI.

## Prerequisites and local development

Node 20+ with npm. Dependencies are pinned in `package.json` (React 18.3, TypeScript 5.6,
Vite 5.4, `nostr-tools` 2.10, `@noble/*`, `idb`).

```sh
npm install
npm run dev        # vite --host
npm run typecheck  # tsc -b --noEmit
npm run build      # tsc -b && vite build (OSV look, ./ base)
VITE_THEME=belfry npx vite build   # Belfry look, / base
npm run preview    # vite preview --host
```

`package.json` has no `test` or `lint` script. Typecheck and the Node test scripts below are the
gates. Note `npm run dev` does not proxy the guardrail API to port 8100/8300 in the repo config;
in local dev `guardrail.ts` probes `http://127.0.0.1:8100` then `http://127.0.0.1:8300` directly
(see below) when the backend is `demo`, `VITE_GUARDRAIL_DEV_MODE=1`, or the host is
`localhost`/`127.0.0.1`. On any other host (including `https://chat.valleyofthecommons.com`) it
uses same-origin relative paths, so the onboarding server must host `/api/v1/guardrail/*`.

Env vars read by the guardrail client (`src/core/guardrail.ts`), all build-time `VITE_*`:

- `VITE_GUARDRAIL_API_URL` — explicit bridge base; overrides probing/relative paths.
- `VITE_GUARDD_URL` — local guardd base (default `http://127.0.0.1:8300`).
- `VITE_GUARDRAIL_DEV_MODE=1` — force the local-dev probe branch.

## Guardrails architecture

### Zero-login identity

No separate guardrail account or password. The chat reuses the existing OpenBelfry session
(credentials `include`) and, when a Belfry signer is available (`currentSigner()` from
`src/core/sync.ts`, else the stored session from `src/core/auth.ts`), signs a NIP-98
(`kind 27235`) `Authorization: Nostr <base64 JSON>` token. The token carries `u` (absolute URL),
`method`, and `payload` (hex SHA-256 of the body when present) tags. The signer is the same one
that signs chat events; nothing new is stored for guardrails.

### Two backends

- **Bridge** (hosted onboarding API): `/api/v1/guardrail/*`. In production this is same-origin on
  `https://chat.<domain>` (e.g. `https://chat.valleyofthecommons.com/api/v1/guardrail/...`); in
  local dev it is `http://127.0.0.1:8100` (falling back to `http://127.0.0.1:8300`). The bridge
  answers identity (`/me`) and proxies the control panel calls.
- **Local guardd daemon** (`http://127.0.0.1:8300`): the on-machine policy enforcer. The chat
  talks to it directly from the browser only for the session handoff:
  - `POST /v1/session/sync` — body `{bridge_nip98, bridge_url, session_id?}`, signed with its own
    NIP-98 token over the exact body text.
  - `DELETE /v1/session/current` — clears the local session; optional `X-Guardrail-Session`
    header with the session id.

Bridge endpoints called by `src/core/guardrail.ts` (all through `bridgeFetch`, JSON,
`credentials: 'include'`, NIP-98 added when a signer exists):

- `GET  /api/v1/guardrail/status`
- `GET  /api/v1/guardrail/me`
- `GET  /api/v1/guardrail/agents` (`?active=true`)
- `PUT  /api/v1/guardrail/agents/<pubkey>/role`
- `DELETE /api/v1/guardrail/agents/<pubkey>`
- `GET  /api/v1/guardrail/permissions/<pubkey>`
- `GET  /api/v1/guardrail/jit` (`state`, `agent_id`, `limit`)
- `POST /api/v1/guardrail/jit`
- `POST /api/v1/guardrail/jit/<id>/decide`
- `GET  /api/v1/guardrail/handoffs` (`agent_id`, `limit`)
- `POST /api/v1/guardrail/handoffs`
- `GET  /api/v1/guardrail/audit` (`limit`, `decision`, `agent_id`)
- `POST /api/v1/guardrail/check`

### Routes

- `#/guardrails` — `Guardrails` in `src/ui/Guardrails.tsx`. Shows the "My session" card
  (`getGuardrailMe()`; guests get an informational view with an "Apply to become a member"
  button instead of the tabs), connection status (`getStatus()`, "Guardd connected/unreachable"
  with a refresh button), then the four tabs. Requires a session; unauthenticated visitors are
  routed to the welcome/login flow.
- `#/guardrails/sync` — `GuardrailsSyncScreen` (rendered even when logged out; `App.tsx`
  special-cases it so the screen itself explains "Log in to OpenBelfry first").
  Query params parsed from both the hash (`#/guardrails/sync?once=1&sid=...`) and
  `location.search`:
  - `sid` — session id to sync/confirm with guardd (what `guardctl sync` opens with).
  - `once=1` — old one-shot behavior: sync once, show "Synced", then attempt `window.close()`
    after 1.2 s. Default (no `once`) keeps a **20 s heartbeat** (`HEARTBEAT_MS`) for as long as
    the tab stays open; closing the tab ends the local session within about a minute.

### Sync flow (`syncSessionToGuardd`)

1. Get the existing Belfry signer; none → `GuardrailAuthError(401)` with `NOT_LOGGED_IN_MESSAGE`.
2. `GET /api/v1/guardrail/me` via the bridge. Inactive identity that is not a guest →
   `GuardrailAuthError(403)` with `noMembershipMessage(pubkey)`. Guests
   (`guardrail_role === 'guest'` or `belfry_role === 'guest'`) are allowed through even when
   `active === false` (synthetic-only tier).
3. Sign a NIP-98 proof for the bridge `/me` URL (guardd will re-verify identity itself) and a
   second NIP-98 proof for `POST ${guarddUrl}/v1/session/sync` over the exact JSON body.
4. POST to guardd; return `{...session, me}` and reuse/remember `res.session_id`.
5. On errors:
   - Network failure → `GuardrailUnreachableError`, retryable.
   - `429` → `GuardrailHttpError` with optional `retryAfterMs` from `Retry-After`; back off and
     retry (never clears the session).
   - `409` → session id belongs to another user: leave guardd's session alone, tell the user to
     re-run `guardctl sync`.
   - `413` / `400` → concrete messages; `400` asks to check the sync link.
   - Any real refusal/auth failure → best-effort `DELETE /v1/session/current`; transient failures
     (unreachable, 5xx, 429, 409) keep the guardd session so the retry can re-establish it with
     the same id.
6. Heartbeat retries on `online` immediately and otherwise uses `retryDelayMs(attempt)`:
   `2s, 5s, 10s, 20s, 30s` capped (`RETRY_DELAYS_MS`).

`GuardrailHttpError` (status, optional `retryAfterMs`), `GuardrailAuthError` (401/403, not
retried) and `GuardrailUnreachableError` (retryable) are the three error classes;
`isRetryableGuardrailError` treats unreachable, 429 and 5xx as retryable.

## Local Network Access (PNA) UX rules

Hosted chat at `https://chat.valleyofthecommons.com` is a **public HTTPS origin** calling the
local daemon at `http://127.0.0.1:8300`. Chrome 159+ blocks public-page requests to loopback
unless the user grants the browser's Local Network Access permission, and prompts for it. If
denied or not granted, the fetch throws without an HTTP response.

Hard rules for any guardrail code (enforced by `tools/tests/guardrail.mjs`):

1. **Unreachable errors must carry actionable guidance.** Use the shared constants from
   `src/core/guardrail.ts` — `BRIDGE_UNREACHABLE_MESSAGE`, `BRIDGE_REQUEST_FAILED_MESSAGE`,
   `GUARDD_UNREACHABLE_MESSAGE` — all of which embed `LOCAL_NETWORK_ACCESS_HINT`
   ("allow Local Network Access for this site in your browser permissions … confirm guardd is
   running locally"). Do not invent new offline copy that omits this hint.
2. **Never show raw internal URLs or hostnames to the user.** `redactServiceUrls()` replaces
   `http(s)://` / `ws(s)://` URLs and `127.0.0.1`/`localhost[:port]` with "the local service".
   Apply it to every server-provided `detail`/`error` string before putting it on screen. Log the
   real URL with `console.debug` only.
3. **Session ids stay truncated in UI**: `shortSid()` shows only the first 6 characters.
4. **Transient failures are retryable, auth failures are not.** Only 401/403/no-membership clears
   the guardd session and prompts login; unreachable/5xx/429 keep the session and retry with
   capped backoff.
5. **Local-dev probing** (`getApiBase`) caches the resolved base for 30 s, probes
   `GET /api/v1/guardrail/status` with a 3 s timeout, tries `8100` then `8300`, and fails closed
   to `8100`. `resetApiBase()` forces a re-probe (used by the status refresh button).

## Testing

No test runner; scripts build the actual TS with `esbuild` (available through Vite's dependency
tree — not declared in `package.json`) into temp dot-files and run assertions in Node.

```sh
node tools/tests/guardrail.mjs   # guardrail client: redaction, LNA hint copy, error classification,
                                 # retry backoff, syncSessionToGuardd success/401/403/guest/409 paths
node tools/tests/devices.mjs     # DeviceRow display helpers and SSR markup (sign-in/last-active copy,
                                 # duplicate-title suffix, rendered row)
npm run typecheck                # tsc -b --noEmit
npm run build                    # full typecheck + bundle (runs tools/build-lib.mjs)
VITE_THEME=belfry npx vite build # Belfry-look bundle
```

Both scripts print `ok`/`FAIL` per assertion and exit non-zero on failure. Add assertions there
when changing `src/core/guardrail.ts` error messages or `src/ui/DeviceRow.tsx`. For browser
checks in demo mode, see README (`?backend=demo`, headless Chromium scripts).

## What never to commit

- `tsconfig.tsbuildinfo` — TypeScript incremental build cache. It is currently tracked in git
  and shows modified after every typecheck; do not include it in commits. Do not "fix" it by
  checking in a new copy.
- `tools/tests/.guardrail.mjs`, `tools/tests/.devices.mjs` — generated by the test scripts from
  `src/`. Untracked, not in `.gitignore` yet, so stage explicitly (never `git add -A`); do not
  commit them.
- `dist/`, `node_modules/`, `dist-lib-*`, `dist-enc*` — build output and dependencies.
- `.env`, `.env.*` — local env files with any secrets overrides.
- `CLAUDE.local.md`, `AGENT_CONTEXT.md`, `ORCH_LOG.md` — local-only agent notes (symlinked here,
  never tracked).

Stage files by path (`git add src/... README.md CONTRIBUTING.md`), not `git add .`.

## Branch, commit, and PR workflow

- `main` is protected: never commit or push directly to it. Branch from an up-to-date `main`
  (current work branch: `feat/ai-guardrail`).
- Keep commits small and self-describing; state what changed and why in the subject, matching
  the repo's existing commit style.
- Before opening a PR: `npm run typecheck`, `node tools/tests/guardrail.mjs`,
  `node tools/tests/devices.mjs`, and both builds (OSV + `VITE_THEME=belfry`) must pass. Confirm
  `git status` has no `tsconfig.tsbuildinfo`, `.guardrail.mjs`, `.devices.mjs`, `dist/`, or env
  files staged.
- Do not rename stored/published `osv` identifiers (IndexedDB `osv-village`, client tag
  `osv-village`, OAuth client id `osv-village-app`, label namespace `osv/member-label`, to-do list
  id `sha256("osv-village:" + group)`, localStorage keys `osv-*`) — they are persisted or
  published values and must not change without a migration. See README.md.
- PR description: what changed, which routes/files, how you tested (commands above), and any
  server-side (`/api/v1/guardrail/*`, guardd) contract assumptions.
