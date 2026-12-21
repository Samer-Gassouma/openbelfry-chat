// My agent's profile, "Only you see this" (boards home/agent-prompt, -empty, -edit, -empty-edit, -saving,
// -error, -long, -discard, -laptop, -laptop-edit, -laptop-empty, -laptop-error; Home canvas; server
// docs/belfry-agents.md §12): its Name (Rename) and, for an agent this belfry runs, its Prompt. On a
// phone the Prompt row (its first 4 lines) pushes #/u/<npub>/prompt; on a laptop it is edited in place
// (Cancel · Save once something changed). Only the owner sees any of it.
import { useEffect, useState } from 'react'
import { nip19 } from 'nostr-tools'
import { BELFRY } from '../config'
import { signedFetch } from '../core/sync'
import { addTrace } from '../core/conn'
import { displayName } from '../core/model'
import { agentGivenName } from '../core/access'
import { nameMyAgent } from '../core/invite'
import { Btn, ConfirmSheet, Form, Sheet, back, go, useWide } from './common'
import { agentOwner } from '../core/access'
import { setMyAgent } from '../core/invite'
import { plainError } from '../core/net'
import { encOn } from '../core/enc/runtime'
import { me } from '../core/sync'
import { useVersion } from '../core/store'
import { AgentAccess } from './WhoCanRead'
import { ChevronRightIcon } from './icons'

export const PROMPT_MAX = 4000
type PromptState = { prompt: string; max: number } | 'none' | 'elsewhere' | 'error' | null // none: not mine (server's word); elsewhere: not run here
const cache = new Map<string, { prompt: string; max: number }>()

class PromptFailed extends Error {}
const WORDS: Record<string, string> = {
  not_owner: 'Only its owner can change its prompt.',
  invalid: `A prompt of up to ${PROMPT_MAX.toLocaleString('en')} characters.`,
}
async function promptCall(pk: string, prompt?: string): Promise<{ prompt: string; max: number } | 'none' | 'elsewhere'> {
  let res: Response
  try { res = await signedFetch(`${BELFRY.api}/agents/${pk}/prompt`, prompt === undefined ? 'GET' : 'POST', prompt === undefined ? undefined : { prompt }) } catch { throw new PromptFailed('') }
  const j = (await res.json().catch(() => ({}))) as { prompt?: unknown; max?: unknown; error?: string }
  if (res.status === 403 && prompt === undefined) { addTrace({ at: Date.now(), what: 'agent prompt', steps: [], ms: 0, result: 'not_owner', tries: 1 }); return 'none' } // our owner data disagrees with the server: hide, note the code only
  if (res.status === 404) return 'elsewhere' // an agent run elsewhere: its instructions live where it runs
  if (!res.ok) throw new PromptFailed(WORDS[j.error ?? ''] ?? '')
  const out = { prompt: typeof j.prompt === 'string' ? j.prompt : '', max: typeof j.max === 'number' && j.max > 0 ? j.max : PROMPT_MAX }
  cache.set(pk, out)
  return out
}
const SAVE_FAILED = 'Couldn’t save. Your text is still here. Check the connection and try Save again.'
const failWords = (e: unknown) => (e instanceof PromptFailed && e.message ? e.message : SAVE_FAILED)

/** Its prompt: asked once per profile view, kept for this page's life (never stored). */
export function useAgentPrompt(pk: string): [PromptState, (s: PromptState) => void] {
  const [st, setSt] = useState<PromptState>(cache.get(pk) ?? null)
  useEffect(() => { if (!pk) return; let on = true; promptCall(pk).then((r) => { if (on) setSt(r) }, () => { if (on && !cache.has(pk)) setSt('error') }); return () => { on = false } }, [pk])
  return [st, setSt]
}

const count = (n: number, max: number) => `${n.toLocaleString('en')} / ${max.toLocaleString('en')}`
const nameOf = (pk: string) => agentGivenName(pk) || displayName(pk)

/** The counter line: "Lou follows it from its next answer. Only you see it. 321 / 4,000", or over the max. */
function PromptFoot({ pk, text, max, err }: { pk: string; text: string; max: number; err?: string }) {
  const over = text.trim().length - max
  return (
    <>
      {err && <p className="error" role="alert">{err}</p>}
      <p className={'hint ap-foot' + (over > 0 ? ' over' : '')}>
        {over > 0 ? <span className="error">{over.toLocaleString('en')} {over === 1 ? 'character' : 'characters'} too many.</span> : <span>{nameOf(pk)} follows it from its next answer. Only you see it.</span>}
        <span className="ap-count">{count(text.trim().length, max)}</span>
      </p>
    </>
  )
}

/** "Only you see this": Name (Rename) and Prompt, on my agent's profile. RUN: the prompt's state. */
export function AgentOwnerCard({ pk, st, setSt }: { pk: string; st: PromptState; setSt: (s: PromptState) => void }) {
  const wide = useWide()
  const [renaming, setRenaming] = useState(false)
  const [editing, setEditing] = useState(false)
  const [text, setText] = useState('')
  const [err, setErr] = useState('')
  const saved = typeof st === 'object' && st ? st : null
  const npub = nip19.npubEncode(pk)
  const changed = !!saved && text.trim() !== saved.prompt.trim()
  const fits = !!saved && text.trim().length <= saved.max
  return (
    <section className="card ap-card" aria-labelledby="ap-h">
      <h2 className="sr-only" id="ap-h">{nameOf(pk)}</h2>
      <div className="ap-row ap-name">
        {wide ? <><span className="t"><small>Name</small><b>{nameOf(pk)}</b></span><button type="button" className="link" onClick={() => setRenaming(true)}>Rename</button></>
          : <button type="button" className="ap-open" onClick={() => setRenaming(true)}><span className="t"><small>Name</small><b>{nameOf(pk)}</b></span><ChevronRightIcon /></button>}
      </div>
      {saved && (wide ? (
        <div className="ap-row ap-prompt">
          <span className="t"><small>Instructions</small></span>
          {!editing && !saved.prompt.trim()
            ? <button type="button" className="ap-write" onClick={() => { setText(''); setErr(''); setEditing(true) }}><b>Write instructions</b><small>Tell {nameOf(pk)} what to do and how.</small></button>
            : <Form className="ap-inplace" onSubmit={async () => {
                if (!changed || !fits) return
                setErr('')
                try { setSt(await promptCall(pk, text.trim()) as { prompt: string; max: number }); setEditing(false) } catch (e) { setErr(failWords(e)) }
              }}>{(busy) => <>
                <textarea className="input ap-text" aria-label="Instructions" rows={editing ? 8 : 5} readOnly={busy} value={editing ? text : saved.prompt}
                  placeholder={`What should ${nameOf(pk)} do, and how? For example: keep the garden rota and post a reminder the evening before each shift.`}
                  onFocus={() => { if (!editing) { setText(saved.prompt); setEditing(true) } }} onChange={(e) => { setText(e.target.value); setEditing(true) }} />
                <PromptFoot pk={pk} text={editing ? text : saved.prompt} max={saved.max} err={err} />
                {editing && (changed || !saved.prompt.trim()) && <div className="row ap-acts">
                  <button type="button" className="btn ghost small" disabled={busy} onClick={() => { setEditing(false); setErr('') }}>Cancel</button>
                  <button className="btn small" disabled={busy || !changed || !fits}>{busy ? 'Saving…' : 'Save'}</button>
                </div>}
              </>}</Form>}
        </div>
      ) : (
        <div className="ap-row ap-prompt">
          <button type="button" className="ap-open" onClick={() => go(`u/${npub}/prompt`)}>
            {saved.prompt.trim()
              ? <span className="t"><small>Instructions</small><span className="ap-4lines">{saved.prompt}</span></span>
              : <span className="t"><b>Write instructions</b><small>Tell {nameOf(pk)} what to do and how.</small></span>}
            <ChevronRightIcon />
          </button>
        </div>
      ))}
      {/* an agent run elsewhere keeps its instructions where it runs (no endpoint here: the lead, 21 Dec) */}
      {st === 'elsewhere' && <div className="ap-row ap-prompt ap-elsewhere"><span className="t"><small>Instructions</small><span>Set where {nameOf(pk)} runs: this belfry doesn’t run it.</span></span></div>}
      {renaming && <RenameSheet pk={pk} onClose={() => setRenaming(false)} />}
    </section>
  )
}

function RenameSheet({ pk, onClose }: { pk: string; onClose: () => void }) {
  const [name, setName] = useState(agentGivenName(pk) ?? '')
  const [err, setErr] = useState('')
  return (
    <Sheet title="Rename" onClose={onClose}>
      <Form onSubmit={async () => { setErr(''); try { await nameMyAgent(pk, name); onClose() } catch (e) { setErr(e instanceof Error ? e.message : 'Not saved. Try again.') } }}>{(busy) => <>
        <label className="field"><span>Name</span><input className="input" aria-label="Name" value={name} maxLength={60} autoFocus onChange={(e) => setName(e.target.value)} /></label>
        <p className="hint">It shows everywhere this agent appears. Leave it empty for the name it gave itself.</p>
        {err && <p className="error" role="alert">{err}</p>}
        <button className="btn" disabled={busy}>{busy ? 'Saving…' : 'Save the name'}</button>
      </>}</Form>
    </Sheet>
  )
}

/** #/u/<npub>/prompt (phone): the whole prompt in one big field, Save top right once changed. */
export function AgentPromptScreen({ id }: { id: string }) {
  const pk = (() => { try { const d = nip19.decode(id); return d.type === 'npub' ? d.data : /^[0-9a-f]{64}$/.test(id) ? id : '' } catch { return /^[0-9a-f]{64}$/.test(id) ? id : '' } })()
  const [st, setSt] = useAgentPrompt(pk)
  const [text, setText] = useState<string | null>(null)
  const [err, setErr] = useState('')
  const [saving, setSaving] = useState(false)
  const [asking, setAsking] = useState(false)
  const npub = nip19.npubEncode(pk)
  const saved = typeof st === 'object' && st ? st : null
  useEffect(() => { if (saved && text === null) setText(saved.prompt) }, [saved, text])
  const cur = text ?? ''
  const changed = !!saved && cur.trim() !== saved.prompt.trim()
  const fits = !!saved && cur.trim().length <= saved.max
  const leave = () => back(`u/${npub}/edit`)
  const save = async () => {
    if (!changed || !fits || saving) return
    setErr(''); setSaving(true)
    try { setSt(await promptCall(pk, cur.trim()) as { prompt: string; max: number }); leave() } catch (e) { setErr(failWords(e)); setSaving(false) }
  }
  return (
    <div className="screen ap-screen">
      <div className="topbar">
        <button className="icon-btn" aria-label="Back" onClick={() => (changed ? setAsking(true) : leave())}>‹</button>
        <h1>Instructions</h1>
        {saved && <button className="btn small ap-save" disabled={!changed || !fits || saving} onClick={() => void save()}>{saving ? 'Saving…' : 'Save'}</button>}
      </div>
      <div className="scroll pad">
        {st === null && <div className="spinner" aria-label="Loading" />}
        {(st === 'none' || st === 'elsewhere' || st === 'error') && <div className="empty">{st !== 'error' ? 'This agent has no prompt here.' : 'No connection to the belfry: the prompt opens as soon as it is back.'}</div>}
        {saved && <>
          <textarea className="input ap-text ap-full" aria-label="Instructions" autoFocus readOnly={saving} value={cur} onChange={(e) => setText(e.target.value)}
            placeholder={`What should ${nameOf(pk)} do, and how? For example: keep the garden rota and post a reminder the evening before each shift.`} />
          <PromptFoot pk={pk} text={cur} max={saved.max} err={err} />
        </>}
      </div>
      {asking && <ConfirmSheet title="Discard your changes?" onClose={() => setAsking(false)} confirmLabel="Discard changes" cancelLabel="Keep editing" danger onConfirm={() => { setAsking(false); leave() }}>
        <p>{nameOf(pk)} keeps its saved prompt.</p>
      </ConfirmSheet>}
    </div>
  )
}

const pkOf = (id: string) => { try { const d = nip19.decode(id); return d.type === 'npub' ? d.data : /^[0-9a-f]{64}$/.test(id) ? id : '' } catch { return /^[0-9a-f]{64}$/.test(id) ? id : '' } }

/** #/u/<npub>/edit (Xavier 21 Dec): my agent's edit page, opened by the pencil on its profile: Name and
 *  Instructions, the private-access switch, Remove. Only its owner sees it. */
export function AgentEditScreen({ id }: { id: string }) {
  useVersion()
  const pk = pkOf(id)
  const mineAgent = !!pk && agentOwner(pk) === me() && pk !== me()
  const [st, setSt] = useAgentPrompt(mineAgent ? pk : '')
  const [dropping, setDropping] = useState(false)
  const [err, setErr] = useState('')
  const npub = pk ? nip19.npubEncode(pk) : ''
  return (
    <div className="screen agent-edit">
      <div className="topbar">
        <button className="icon-btn" aria-label="Back" onClick={() => back(npub ? `u/${npub}` : '')}>‹</button>
        <h1>{pk ? `Edit ${nameOf(pk)}` : 'Edit'}</h1>
      </div>
      <div className="scroll pad">
        {!mineAgent ? <div className="empty">Only its owner can change this agent.</div> : <>
          <AgentOwnerCard pk={pk} st={st} setSt={setSt} />
          {encOn() && <section className="card ap-card"><AgentAccess agent={pk} /></section>}
          <section className="card ap-card">
            <b>Remove {nameOf(pk)}</b>
            <p className="hint" style={{ margin: '4px 0 10px' }}>A member for as long as you are one. Removing it takes it out of the belfry and every channel.</p>
            {dropping
              ? <div className="row" style={{ gap: 8 }}>
                  <Btn className="btn danger" onClick={async () => { setErr(''); try { await setMyAgent(pk, false); setDropping(false); back(`u/${npub}`) } catch (e) { setErr(plainError(e)) } }}>Remove {nameOf(pk)}</Btn>
                  <button className="btn ghost" onClick={() => setDropping(false)}>Keep</button>
                </div>
              : <button className="btn ghost" onClick={() => setDropping(true)}>Remove this agent…</button>}
            {err && <div className="error" style={{ marginTop: 8 }}>{err}</div>}
          </section>
        </>}
      </div>
    </div>
  )
}
