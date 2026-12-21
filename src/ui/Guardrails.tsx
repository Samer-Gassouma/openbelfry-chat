// Guardrails control panel — #/guardrails
// Four tabs: Agents & Permissions, JIT Elevation Queue, Audit Log, Cross-Module Handoffs

import { useEffect, useState, useCallback, useMemo, useRef } from 'react'
import {
  getStatus,
  getAgents,
  getAgentPermissions,
  updateAgentRole,
  revokeAgent,
  getJITRequests,
  requestJIT,
  decideJIT,
  getHandoffs,
  createHandoff,
  getAudit,
  checkPermission,
  resetApiBase,
  getGuardrailMe,
  syncSessionToGuardd,
  hasGuardrailSession,
  clearGuarddSession,
  GuardrailHttpError,
  GuardrailAuthError,
  isRetryableGuardrailError,
  isGuestGuardrailRole,
  retryDelayMs,
  BRIDGE_UNREACHABLE_MESSAGE,
  NOT_LOGGED_IN_MESSAGE,
  type AgentRecord,
  type PermissionsResponse,
  type JITGrant,
  type Handoff,
  type AuditEntry,
  type CheckRequest,
  type CheckResponse,
  type StatusResponse,
  type GuardrailMeResponse,
  type SyncSessionResponse,
} from '../core/guardrail'
import { useVersion } from '../core/store'
import { ShieldIcon, BotIcon, KeyIcon, ClockIcon, ChevronRightIcon, CheckCircleIcon, PlusIcon, GearIcon, ExternalIcon, ChevronDownIcon, SearchIcon, MoreIcon } from './icons'
import { Avatar, Btn, Form, Sheet, Topbar, back, go, useWide, SwitchRow, fmtDay, fmtTime, ConfirmSheet } from './common'
import { displayName } from '../core/model'

const ROLES = ['frontend_agent', 'backend_agent', 'security_reviewer', 'orchestrator'] as const
type Role = (typeof ROLES)[number]

const ACTIONS = ['file_read', 'file_write', 'shell_exec', 'git_commit', 'git_push', 'secret_access'] as const
type Action = (typeof ACTIONS)[number]

const JIT_STATES = ['pending', 'approved', 'denied', 'expired', 'all'] as const
type JITState = (typeof JIT_STATES)[number]

const AUDIT_FILTERS = ['all', 'denied', 'injection'] as const
type AuditFilter = (typeof AUDIT_FILTERS)[number]

// ==== Agents & Permissions Tab ====

function AgentsTab() {
  useVersion()
  const [agents, setAgents] = useState<AgentRecord[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [expandedPubkey, setExpandedPubkey] = useState<string | null>(null)
  const [permissions, setPermissions] = useState<Map<string, PermissionsResponse>>(new Map())
  const [saving, setSaving] = useState<string | null>(null)
  const [revoking, setRevoking] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await getAgents()
      setAgents(res.agents)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load agents')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { load() }, [load])

  const loadPermissions = useCallback(async (pubkey: string) => {
    try {
      const perms = await getAgentPermissions(pubkey)
      setPermissions(prev => new Map(prev).set(pubkey, perms))
    } catch (e) {
      console.error('Failed to load permissions:', e)
    }
  }, [])

  const handleRoleChange = async (pubkey: string, role: string, agent: AgentRecord) => {
    setSaving(pubkey)
    try {
      await updateAgentRole(pubkey, { role, agent_id: agent.agent_id, owner_pubkey: agent.owner_pubkey ?? undefined, active: agent.active })
      await load()
    } catch (e) {
      alert(e instanceof Error ? e.message : 'Failed to update role')
    } finally {
      setSaving(null)
    }
  }

  const handleRevoke = async (pubkey: string, agent: AgentRecord) => {
    if (!confirm(`Revoke agent "${agent.agent_id}" (${pubkey.slice(0, 12)}…)? This is immediate and cancels all JIT grants.`)) return
    setRevoking(pubkey)
    try {
      await revokeAgent(pubkey, 'Revoked from Guardrails panel')
      await load()
    } catch (e) {
      alert(e instanceof Error ? e.message : 'Failed to revoke agent')
    } finally {
      setRevoking(null)
    }
  }

  const toggleExpand = (pubkey: string) => {
    setExpandedPubkey(prev => prev === pubkey ? null : pubkey)
    if (pubkey !== expandedPubkey && !permissions.has(pubkey)) {
      loadPermissions(pubkey)
    }
  }

  if (loading) return <div className="pad"><p className="hint">Loading agents…</p></div>
  if (error) return <div className="pad"><p className="error">{error}</p><button className="btn ghost" onClick={load}>Retry</button></div>

  return (
    <div className="scroll pad">
      <div className="card" style={{ marginBottom: 16 }}>
        <div style={{ fontWeight: 600, marginBottom: 8 }}>Bound Agents</div>
        <div className="hint" style={{ fontSize: 13, marginBottom: 12 }}>
          Role determines allowed paths & actions. Deny wins over allow. Protected paths (secrets, signer) are never overridable.
        </div>
        {agents.length === 0 ? (
          <div className="hint">No agents registered yet.</div>
        ) : (
          agents.map(agent => {
            const perms = permissions.get(agent.pubkey)
            const isExpanded = expandedPubkey === agent.pubkey
            const activeJIT = perms?.active_jit_grants?.length ?? 0
            return (
              <div key={agent.pubkey} className="card" style={{ marginBottom: 8 }}>
                <button
                  className="row"
                  style={{ width: '100%', justifyContent: 'space-between', textAlign: 'left', background: 'none', border: 0, padding: 8, cursor: 'pointer' }}
                  onClick={() => toggleExpand(agent.pubkey)}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, flex: 1, minWidth: 0 }}>
                    <BotIcon />
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {agent.agent_id} <span className="hint" style={{ fontWeight: 400, fontSize: 13 }}>{agent.pubkey.slice(0, 16)}…</span>
                      </div>
                      <div className="hint" style={{ fontSize: 12, display: 'flex', gap: 12, flexWrap: 'wrap' }}>
                        <span>Owner: {agent.owner_pubkey ? `${displayName(agent.owner_pubkey)} (${agent.owner_pubkey.slice(0, 12)}…)` : '—'}</span>
                        <span className={agent.active ? 'badge lime' : 'badge'}> {agent.active ? 'Active' : 'Revoked'}</span>
                        {activeJIT > 0 && <span className="badge orange">{activeJIT} active JIT</span>}
                        {agent.belfry && (
                          <>
                            <span className={agent.belfry.registered ? '' : 'badge'}>Belfry: {agent.belfry.registered ? 'Registered' : 'Unknown'}</span>
                            <span className={agent.belfry.owner_active ? '' : 'badge'}>Owner: {agent.belfry.owner_active ? 'Active' : 'Inactive'}</span>
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <select
                      value={agent.role}
                      onChange={e => handleRoleChange(agent.pubkey, e.target.value, agent)}
                      disabled={saving === agent.pubkey || !agent.active}
                      className="input"
                      style={{ width: 'auto', minWidth: 160, padding: '6px 10px', fontSize: 13 }}
                    >
                      {ROLES.map(r => <option key={r} value={r}>{r}</option>)}
                    </select>
                    {agent.active && (
                      <button
                        className="btn danger small"
                        onClick={e => { e.stopPropagation(); handleRevoke(agent.pubkey, agent) }}
                        disabled={revoking === agent.pubkey}
                      >
                        {revoking === agent.pubkey ? '…' : 'Revoke'}
                      </button>
                    )}
                    <span style={{ color: 'var(--muted)' }}><ChevronDownIcon /></span>
                  </div>
                </button>
                {isExpanded && (
                  <div style={{ borderTop: '1px solid var(--line)', marginTop: 8, paddingTop: 12 }}>
                    {perms ? (
                      <>
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12, marginBottom: 12 }}>
                          <div>
                            <div className="hint" style={{ fontSize: 11, textTransform: 'uppercase', marginBottom: 4 }}>Allowed Paths</div>
                            <div style={{ fontSize: 12, fontFamily: 'ui-monospace, monospace', maxHeight: 120, overflow: 'auto' }}>
                              {perms.allowed_paths.length ? perms.allowed_paths.map(p => <div key={p}>{p}</div>) : <span className="hint">(none)</span>}
                            </div>
                          </div>
                          <div>
                            <div className="hint" style={{ fontSize: 11, textTransform: 'uppercase', marginBottom: 4 }}>Denied Paths</div>
                            <div style={{ fontSize: 12, fontFamily: 'ui-monospace, monospace', maxHeight: 120, overflow: 'auto' }}>
                              {perms.denied_paths.length ? perms.denied_paths.map(p => <div key={p}>{p}</div>) : <span className="hint">(none)</span>}
                            </div>
                          </div>
                          <div>
                            <div className="hint" style={{ fontSize: 11, textTransform: 'uppercase', marginBottom: 4 }}>Allowed Actions</div>
                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                              {perms.allowed_actions.map(a => <span key={a} className="chip">{a}</span>)}
                            </div>
                          </div>
                          <div>
                            <div className="hint" style={{ fontSize: 11, textTransform: 'uppercase', marginBottom: 4 }}>Allowed Commands</div>
                            <div style={{ fontSize: 12, fontFamily: 'ui-monospace, monospace', maxHeight: 120, overflow: 'auto' }}>
                              {perms.allowed_commands.length ? perms.allowed_commands.map(c => <div key={c}>{c}</div>) : <span className="hint">(none)</span>}
                            </div>
                          </div>
                        </div>
                        {perms.active_jit_grants.length > 0 && (
                          <div>
                            <div className="hint" style={{ fontSize: 11, textTransform: 'uppercase', marginBottom: 8 }}>Active JIT Grants</div>
                            {perms.active_jit_grants.map(grant => (
                              <div key={grant.id} className="card" style={{ marginBottom: 6, padding: 8 }}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13 }}>
                                  <span><b>{grant.action}</b> on <code>{grant.target}</code></span>
                                  <span className="badge lime">Expires {grant.expires_at ? fmtTime(Math.floor(new Date(grant.expires_at).getTime() / 1000)) : 'never'}</span>
                                </div>
                                <div className="hint" style={{ fontSize: 11 }}>{grant.reason}</div>
                              </div>
                            ))}
                          </div>
                        )}
                      </>
                    ) : (
                      <button className="btn ghost small" onClick={() => loadPermissions(agent.pubkey)} disabled={saving === agent.pubkey}>
                        {saving === agent.pubkey ? 'Loading…' : 'Load permissions & JIT grants'}
                      </button>
                    )}
                  </div>
                )}
              </div>
            )
          })
        )}
      </div>
    </div>
  )
}

// ==== JIT Elevation Queue Tab ====

function JITTab() {
  useVersion()
  const [requests, setRequests] = useState<JITGrant[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [filter, setFilter] = useState<JITState>('pending')
  const [deciding, setDeciding] = useState<string | null>(null)
  const [testModal, setTestModal] = useState<{ open: boolean }>({ open: false })
  const [testResult, setTestResult] = useState<CheckResponse | null>(null)
  const [testLoading, setTestLoading] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await getJITRequests(filter === 'all' ? undefined : filter, undefined, 200)
      setRequests(res.jit_requests)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load JIT requests')
    } finally {
      setLoading(false)
    }
  }, [filter])

  useEffect(() => { load() }, [load])

  const handleDecide = async (id: string, decision: 'approve' | 'deny', ttl?: number) => {
    setDeciding(id)
    try {
      await decideJIT(id, decision, ttl)
      await load()
    } catch (e) {
      alert(e instanceof Error ? e.message : `Failed to ${decision}`)
    } finally {
      setDeciding(null)
    }
  }

  const handleTestCheck = async (req: CheckRequest) => {
    setTestLoading(true)
    try {
      const res = await checkPermission(req)
      setTestResult(res)
    } catch (e) {
      setTestResult({ decision: 'deny', reason: e instanceof Error ? e.message : 'Error', rule_id: 'error', matched_role: '', jit_grant_id: null, audit_id: '', timestamp: new Date().toISOString(), injection_detected: false })
    } finally {
      setTestLoading(false)
    }
  }

  const handleRequestJIT = async (data: { agent_id: string; action: Action; target: string; reason: string; ttl_seconds: number }) => {
    try {
      await requestJIT(data)
      await load()
      setTestModal({ open: false })
    } catch (e) {
      alert(e instanceof Error ? e.message : 'Failed to request JIT')
    }
  }

  const pendingCount = requests.filter(r => r.state === 'pending').length
  const activeCount = requests.filter(r => r.state === 'approved').length

  return (
    <div>
      <div className="seg" style={{ margin: '10px 12px' }}>
        {JIT_STATES.map(s => (
          <button key={s} className={filter === s ? 'on' : ''} onClick={() => setFilter(s)}>
            {s === 'all' ? 'All' : s.charAt(0).toUpperCase() + s.slice(1)}
            {s === 'pending' && pendingCount > 0 && <span className="badge lime" style={{ marginLeft: 6 }}>{pendingCount}</span>}
            {s === 'approved' && activeCount > 0 && <span className="badge" style={{ marginLeft: 6, background: 'var(--accent)', color: 'var(--on-accent)' }}>{activeCount}</span>}
          </button>
        ))}
      </div>
      {loading ? (
        <div className="pad"><p className="hint">Loading JIT queue…</p></div>
      ) : error ? (
        <div className="pad"><p className="error">{error}</p><button className="btn ghost" onClick={load}>Retry</button></div>
      ) : requests.length === 0 ? (
        <div className="empty"><p>No JIT requests.</p></div>
      ) : (
        <div className="scroll">
          {requests.map(req => (
            <div key={req.id} className="card" style={{ margin: '8px 12px', borderLeft: `4px solid ${req.state === 'pending' ? 'var(--orange)' : req.state === 'approved' ? 'var(--accent)' : req.state === 'denied' ? 'var(--danger)' : 'var(--muted)'}` }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 4 }}>
                    <code style={{ fontSize: 13 }}>{req.agent_id}</code>
                    <span className={`badge ${req.state === 'pending' ? 'orange' : req.state === 'approved' ? 'lime' : req.state === 'denied' ? '' : ''}`}>{req.state}</span>
                    {req.injection_detected && <span className="badge" style={{ background: 'var(--danger)', color: '#fff' }}>Injection detected</span>}
                  </div>
                  <div className="hint" style={{ fontSize: 12, display: 'flex', gap: 12, flexWrap: 'wrap', marginBottom: 4 }}>
                    <span><b>Action:</b> {req.action}</span>
                    <span><b>Target:</b> <code>{req.target}</code></span>
                    <span><b>Role:</b> {req.role}</span>
                    <span><b>Requested:</b> {fmtDay(new Date(req.requested_at))} at {fmtTime(Math.floor(new Date(req.requested_at).getTime() / 1000))}</span>
                  </div>
                  <div style={{ fontSize: 13, overflowWrap: 'anywhere' }}><b>Reason:</b> {req.reason || '—'}</div>
                  {req.decided_at && (
                    <div className="hint" style={{ fontSize: 12, marginTop: 4 }}>
                      Decided by {req.approver} at {fmtTime(Math.floor(new Date(req.decided_at).getTime() / 1000))}
                      {req.decision_reason && <span style={{ marginLeft: 8 }}>: {req.decision_reason}</span>}
                    </div>
                  )}
                  {req.expires_at && req.state === 'approved' && (
                    <div className="hint" style={{ fontSize: 12, marginTop: 4 }}>
                      Expires: {fmtDay(new Date(req.expires_at))} at {fmtTime(Math.floor(new Date(req.expires_at).getTime() / 1000))}
                    </div>
                  )}
                </div>
                {req.state === 'pending' && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6, flex: 'none' }}>
                    <button
                      className="btn small"
                      onClick={() => handleDecide(req.id, 'approve', 300)}
                      disabled={deciding === req.id}
                    >
                      Approve 5m
                    </button>
                    <button
                      className="btn small"
                      style={{ background: 'var(--accent)', color: 'var(--on-accent)' }}
                      onClick={() => handleDecide(req.id, 'approve', 900)}
                      disabled={deciding === req.id}
                    >
                      Approve 15m
                    </button>
                    <button
                      className="btn ghost small danger"
                      onClick={() => handleDecide(req.id, 'deny')}
                      disabled={deciding === req.id}
                    >
                      Deny
                    </button>
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Test Check / Request JIT Sheet */}
      <Sheet
        title="Test Check / Request JIT"
        onClose={() => { setTestModal({ open: false }); setTestResult(null) }}
        hideTitle={false}
      >
        <TestJITForm
          onTest={handleTestCheck}
          onRequest={handleRequestJIT}
          loading={testLoading}
          result={testResult}
        />
      </Sheet>
    </div>
  )
}

// Separate component to load agents for the test form
function TestJITForm({
  onTest,
  onRequest,
  loading,
  result,
}: {
  onTest: (req: CheckRequest) => Promise<void>
  onRequest: (data: { agent_id: string; action: Action; target: string; reason: string; ttl_seconds: number }) => Promise<void>
  loading: boolean
  result: CheckResponse | null
}) {
  useVersion()
  const [agents, setAgents] = useState<AgentRecord[]>([])
  const [form, setForm] = useState({
    agent_id: '',
    action: 'file_write' as Action,
    target: '',
    reason: '',
    ttl_seconds: 300,
  })
  const [testAgentId, setTestAgentId] = useState('')

  useEffect(() => {
    getAgents(true).then(res => setAgents(res.agents)).catch(console.error)
  }, [])

  const handleTest = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!testAgentId) return
    await onTest({
      agent_id: testAgentId,
      pubkey: agents.find(a => a.agent_id === testAgentId)?.pubkey ?? null,
      role: agents.find(a => a.agent_id === testAgentId)?.role ?? null,
      action: form.action,
      target: form.target,
      command: (form.action === 'shell_exec' || form.action === 'git_push') ? form.target : undefined,
    })
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!form.agent_id || !form.target || !form.reason) return
    await onRequest({ ...form, agent_id: form.agent_id })
  }

  return (
    <>
      <Form onSubmit={handleTest}>
        <label className="field"><span>Test as Agent</span>
          <select className="input" value={testAgentId} onChange={e => setTestAgentId(e.target.value)} required>
            <option value="">Select agent…</option>
            {agents.filter(a => a.active).map(a => <option key={a.agent_id} value={a.agent_id}>{a.agent_id} ({a.role})</option>)}
          </select>
        </label>
        <label className="field"><span>Action</span>
          <select className="input" value={form.action} onChange={e => setForm(f => ({ ...f, action: e.target.value as Action }))}>
            {ACTIONS.map(a => <option key={a} value={a}>{a}</option>)}
          </select>
        </label>
        <label className="field"><span>Target (path or command)</span>
          <input className="input" value={form.target} onChange={e => setForm(f => ({ ...f, target: e.target.value }))} placeholder="chat/src/App.tsx or npm test" required />
        </label>
        <button className="btn" type="submit" disabled={loading || !testAgentId || !form.target}>
          {loading ? 'Testing…' : 'Test Check'}
        </button>
      </Form>

      {result && (
        <div className="card" style={{ marginTop: 16, borderLeft: `4px solid ${result.decision === 'allow' ? 'var(--accent)' : 'var(--danger)'}` }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
            <div style={{ fontWeight: 600, color: result.decision === 'allow' ? 'var(--accent)' : 'var(--danger)' }}>
              {result.decision === 'allow' ? '✓ Allowed' : '✗ Denied'}
            </div>
            {result.injection_detected && <span className="badge" style={{ background: 'var(--danger)', color: '#fff' }}>Prompt injection detected</span>}
          </div>
          <div className="hint" style={{ fontSize: 12, marginBottom: 4 }}><b>Rule:</b> {result.rule_id}</div>
          <div className="hint" style={{ fontSize: 12, marginBottom: 4 }}><b>Matched role:</b> {result.matched_role || '—'}</div>
          <div className="hint" style={{ fontSize: 12 }}><b>Reason:</b> {result.reason}</div>
          {result.jit_grant_id && <div className="hint" style={{ fontSize: 12, color: 'var(--accent)' }}><b>JIT Grant:</b> {result.jit_grant_id}</div>}
        </div>
      )}

      <hr style={{ margin: '16px 0', borderColor: 'var(--line)' }} />

      <Form onSubmit={handleSubmit}>
        <div style={{ fontWeight: 600, marginBottom: 8 }}>Request JIT Elevation</div>
        <label className="field"><span>Agent</span>
          <select className="input" value={form.agent_id} onChange={e => setForm(f => ({ ...f, agent_id: e.target.value }))} required>
            <option value="">Select agent…</option>
            {agents.filter(a => a.active).map(a => <option key={a.agent_id} value={a.agent_id}>{a.agent_id} ({a.role})</option>)}
          </select>
        </label>
        <label className="field"><span>Action</span>
          <select className="input" value={form.action} onChange={e => setForm(f => ({ ...f, action: e.target.value as Action }))} required>
            {ACTIONS.map(a => <option key={a} value={a}>{a}</option>)}
          </select>
        </label>
        <label className="field"><span>Target</span>
          <input className="input" value={form.target} onChange={e => setForm(f => ({ ...f, target: e.target.value }))} placeholder="chat/src/App.tsx" required />
        </label>
        <label className="field"><span>Reason (for audit log)</span>
          <textarea className="input" value={form.reason} onChange={e => setForm(f => ({ ...f, reason: e.target.value }))} rows={2} placeholder="Fix critical bug in production" required />
        </label>
        <label className="field"><span>TTL (seconds)</span>
          <input className="input" type="number" value={form.ttl_seconds} onChange={e => setForm(f => ({ ...f, ttl_seconds: Number(e.target.value) }))} min={60} max={3600} step={60} />
        </label>
        <button className="btn" type="submit" disabled={loading || !form.agent_id || !form.target || !form.reason}>
          {loading ? 'Requesting…' : 'Request JIT'}
        </button>
      </Form>
    </>
  )
}

// ==== Audit Log Tab ====

function AuditTab() {
  useVersion()
  const [entries, setEntries] = useState<AuditEntry[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [filter, setFilter] = useState<AuditFilter>('all')
  const [limit, setLimit] = useState(100)
  const [agentFilter, setAgentFilter] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const decision = filter === 'denied' ? 'deny' : undefined
      const res = await getAudit(limit, decision, agentFilter || undefined)
      let filtered = res.entries
      if (filter === 'injection') filtered = filtered.filter(e => e.injection_detected)
      setEntries(filtered)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load audit log')
    } finally {
      setLoading(false)
    }
  }, [filter, limit, agentFilter])

  useEffect(() => { load() }, [load])

  const formatEntry = (e: AuditEntry) => {
    const isDenied = e.decision === 'deny'
    const isInjection = e.injection_detected
    return (
      <div
        key={e.id}
        className={`card ${isDenied ? 'denied' : ''} ${isInjection ? 'injection' : ''}`}
        style={{
          margin: '6px 12px',
          borderLeft: `4px solid ${isInjection ? 'var(--danger)' : isDenied ? 'var(--orange)' : 'var(--accent)'}`,
          background: isInjection ? 'color-mix(in srgb, var(--danger) 8%, var(--bg))' : isDenied ? 'color-mix(in srgb, var(--orange) 6%, var(--bg))' : 'transparent',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 4 }}>
              <code style={{ fontSize: 12 }}>{e.agent_id || '—'}</code>
              {e.pubkey && <span className="hint" style={{ fontSize: 11 }}>{e.pubkey.slice(0, 16)}…</span>}
              <span className={`badge ${e.decision === 'allow' ? 'lime' : ''}`}>{e.decision}</span>
              {e.injection_detected && <span className="badge" style={{ background: 'var(--danger)', color: '#fff', fontSize: 10 }}>🛡 Injection</span>}
              <span className="hint" style={{ fontSize: 11 }}>{e.rule_id}</span>
              <span className="hint" style={{ fontSize: 11 }}>{fmtDay(new Date(e.timestamp))} {fmtTime(Math.floor(new Date(e.timestamp).getTime() / 1000))}</span>
            </div>
            <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', fontSize: 12, marginBottom: 4 }}>
              <span><b>Action:</b> {e.action}</span>
              <span><b>Target:</b> <code>{e.target || '—'}</code></span>
              {e.command && <span><b>Command:</b> <code>{e.command}</code></span>}
              <span><b>Role:</b> {e.matched_role || e.role || '—'}</span>
            </div>
            <div className="hint" style={{ fontSize: 12 }}>{e.reason}</div>
            {e.jit_grant_id && <div className="hint" style={{ fontSize: 11, color: 'var(--accent)' }}>JIT Grant: {e.jit_grant_id}</div>}
          </div>
          <div style={{ textAlign: 'right', fontSize: 11, color: 'var(--faint)' }}>
            {e.source}
            <br />
            {e.id.slice(0, 16)}…
          </div>
        </div>
      </div>
    )
  }

  if (loading) return <div className="pad"><p className="hint">Loading audit log…</p></div>
  if (error) return <div className="pad"><p className="error">{error}</p><button className="btn ghost" onClick={load}>Retry</button></div>

  return (
    <div>
      <div className="card" style={{ margin: '12px', padding: 12 }}>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 8 }}>
          <div className="seg" style={{ margin: 0 }}>
            {AUDIT_FILTERS.map(f => (
              <button key={f} className={filter === f ? 'on' : ''} onClick={() => setFilter(f)}>
                {f === 'all' ? 'All' : f === 'denied' ? 'Denied' : 'Prompt Injection'}
              </button>
            ))}
          </div>
          <input
            className="input"
            type="search"
            placeholder="Filter by agent_id…"
            value={agentFilter}
            onChange={e => setAgentFilter(e.target.value)}
            style={{ width: 'auto', minWidth: 200 }}
          />
          <select className="input" value={limit} onChange={e => setLimit(Number(e.target.value))} style={{ width: 'auto' }}>
            <option value={50}>50</option>
            <option value={100}>100</option>
            <option value={200}>200</option>
            <option value={500}>500</option>
          </select>
        </div>
        <div className="hint" style={{ fontSize: 12 }}>Showing {entries.length} entries (newest first)</div>
      </div>
      <div className="scroll">
        {entries.length === 0 ? <div className="empty"><p>No audit entries.</p></div> : entries.map(formatEntry)}
      </div>
    </div>
  )
}

// ==== Cross-Module Handoffs Tab ====

function HandoffsTab() {
  useVersion()
  const [handoffs, setHandoffs] = useState<Handoff[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [agents, setAgents] = useState<AgentRecord[]>([])
  const [form, setForm] = useState({
    from_agent_id: '',
    to_agent_id: '',
    summary: '',
    files: '' as string,
    next_steps: '' as string,
  })
  const [submitting, setSubmitting] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const [hRes, aRes] = await Promise.all([getHandoffs(undefined, 100), getAgents(true)])
      setHandoffs(hRes.handoffs)
      setAgents(aRes.agents.filter(a => a.active))
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load handoffs')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { load() }, [load])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!form.from_agent_id || !form.to_agent_id || !form.summary) return
    setSubmitting(true)
    try {
      await createHandoff({
        from_agent_id: form.from_agent_id,
        to_agent_id: form.to_agent_id,
        summary: form.summary,
        files: form.files.split('\n').map(f => f.trim()).filter(Boolean),
        next_steps: form.next_steps.split('\n').map(s => s.trim()).filter(Boolean),
      })
      setForm({ from_agent_id: '', to_agent_id: '', summary: '', files: '', next_steps: '' })
      await load()
    } catch (e) {
      alert(e instanceof Error ? e.message : 'Failed to create handoff')
    } finally {
      setSubmitting(false)
    }
  }

  if (loading) return <div className="pad"><p className="hint">Loading handoffs…</p></div>
  if (error) return <div className="pad"><p className="error">{error}</p><button className="btn ghost" onClick={load}>Retry</button></div>

  return (
    <div className="scroll pad">
      <div className="card" style={{ marginBottom: 16 }}>
        <div style={{ fontWeight: 600, marginBottom: 12 }}>Create Handoff</div>
        <Form onSubmit={handleSubmit}>
          <label className="field"><span>From Agent</span>
            <select className="input" value={form.from_agent_id} onChange={e => setForm(f => ({ ...f, from_agent_id: e.target.value }))} required>
              <option value="">Select agent…</option>
              {agents.map(a => <option key={a.agent_id} value={a.agent_id}>{a.agent_id} ({a.role})</option>)}
            </select>
          </label>
          <label className="field"><span>To Agent</span>
            <select className="input" value={form.to_agent_id} onChange={e => setForm(f => ({ ...f, to_agent_id: e.target.value }))} required>
              <option value="">Select agent…</option>
              {agents.map(a => <option key={a.agent_id} value={a.agent_id}>{a.agent_id} ({a.role})</option>)}
            </select>
          </label>
          <label className="field"><span>Summary</span>
            <input className="input" value={form.summary} onChange={e => setForm(f => ({ ...f, summary: e.target.value }))} placeholder="API ready for frontend integration" required />
          </label>
          <label className="field"><span>Files (one per line)</span>
            <textarea className="input" value={form.files} onChange={e => setForm(f => ({ ...f, files: e.target.value }))} rows={3} placeholder="server/services/onboarding/guardrail.py&#10;chat/src/ui/Guardrails.tsx" style={{ fontFamily: 'ui-monospace, monospace', fontSize: 13 }} />
          </label>
          <label className="field"><span>Next Steps (one per line)</span>
            <textarea className="input" value={form.next_steps} onChange={e => setForm(f => ({ ...f, next_steps: e.target.value }))} rows={2} placeholder="Wire chat UI&#10;Add tests" style={{ fontFamily: 'ui-monospace, monospace', fontSize: 13 }} />
          </label>
          <button className="btn" type="submit" disabled={submitting || !form.from_agent_id || !form.to_agent_id || !form.summary}>
            {submitting ? 'Creating…' : 'Create Handoff'}
          </button>
        </Form>
      </div>

      <div style={{ fontWeight: 600, marginBottom: 8, padding: '0 12px' }}>Recent Handoffs</div>
      {handoffs.length === 0 ? (
        <div className="empty" style={{ marginTop: 24 }}><p>No handoffs yet.</p></div>
      ) : (
        handoffs.map(h => (
          <div key={h.id} className="card" style={{ margin: '8px 12px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, marginBottom: 8 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <BotIcon />
                <span style={{ color: 'var(--muted)' }}><ChevronRightIcon /></span>
                <BotIcon />
              </div>
              <div className="hint" style={{ fontSize: 11, whiteSpace: 'nowrap' }}>
                {fmtDay(new Date(h.created_at))} {fmtTime(Math.floor(new Date(h.created_at).getTime() / 1000))}
              </div>
            </div>
            <div style={{ fontWeight: 600, marginBottom: 4 }}>
              <code>{h.from_agent_id}</code> → <code>{h.to_agent_id}</code>
            </div>
            <div className="hint" style={{ fontSize: 13, marginBottom: 8 }}>{h.summary}</div>
            {h.files.length > 0 && (
              <div style={{ marginBottom: 4 }}>
                <div className="hint" style={{ fontSize: 11, textTransform: 'uppercase', marginBottom: 2 }}>Files</div>
                <div style={{ fontSize: 12, fontFamily: 'ui-monospace, monospace' }}>
                  {h.files.map(f => <div key={f}>{f}</div>)}
                </div>
              </div>
            )}
            {h.next_steps.length > 0 && (
              <div>
                <div className="hint" style={{ fontSize: 11, textTransform: 'uppercase', marginBottom: 2 }}>Next Steps</div>
                <div style={{ fontSize: 13 }}>
                  {h.next_steps.map((s, i) => <div key={i} style={{ display: 'flex', gap: 6, alignItems: 'flex-start' }}><span>•</span><span>{s}</span></div>)}
                </div>
              </div>
            )}
          </div>
        ))
      )}
    </div>
  )
}

// ==== Main Guardrails Component ====

type Tab = 'agents' | 'jit' | 'audit' | 'handoffs'

// ==== Zero-login sync state (initial sync + 20 s heartbeat) ====

const HEARTBEAT_MS = 20_000

type SyncPhase = 'idle' | 'checking' | 'loggedout' | 'syncing' | 'retrying' | 'live' | 'done' | 'stopped' | 'error'

interface SyncView {
  phase: SyncPhase
  me: GuardrailMeResponse | null
  res: SyncSessionResponse | null
  lastSynced: number | null
  error: string | null
  closeTried: boolean
  notice: string | null
  authFailure: boolean
}

function syncRoleOf(res: SyncSessionResponse | null, me: GuardrailMeResponse | null): string {
  return res?.guardrail_role ?? res?.role ?? me?.guardrail_role ?? 'session'
}

function liveStatusText(role: string): string {
  return `Live: synced as ${role} - keep this tab open to keep your local agent session alive (closing it ends the session within about a minute)`
}

/** Only ever show the first 6 chars of a session id (never the full id in page text or logs). */
function shortSid(id: string): string {
  return id.slice(0, 6)
}

function syncQuery(): { once: boolean; sid: string } {
  const hash = location.hash
  const qi = hash.indexOf('?')
  const parts = [qi >= 0 ? hash.slice(qi + 1) : '', location.search.replace(/^\?/, '')].filter(Boolean)
  const params = new URLSearchParams(parts.join('&'))
  return { once: params.get('once') === '1', sid: (params.get('sid') ?? '').trim() }
}

/**
 * Keeps the local guardd session alive: one sync, then a fresh NIP-98 proof POSTed to
 * /v1/session/sync every 20 s while the page stays open. A `sid` from `?sid=` is sent as
 * `session_id`; without one, the session_id returned by the first sync is reused.
 * Transient failures (offline, bridge/guardd unreachable, 5xx) keep the session and retry
 * automatically with a capped backoff (2s, 5s, 10s, 20s, 30s) and immediately on `online`;
 * the retry re-establishes the guardd session with the same session id if it expired.
 * Only a real 401/403/no-membership answer clears the guardd session and asks to log in.
 * A 429 backs off and retries instead of failing.
 */
function useGuarddSync(auto: boolean, once: boolean, sid?: string) {
  const [view, setView] = useState<SyncView>(() => ({
    phase: auto ? 'checking' : 'idle',
    me: null,
    res: null,
    lastSynced: null,
    error: null,
    closeTried: false,
    notice: null,
    authFailure: false,
  }))
  const timerRef = useRef<number | undefined>(undefined)
  const closeTimerRef = useRef<number | undefined>(undefined)
  const mountedRef = useRef(true)
  const busyRef = useRef(false)
  const liveRef = useRef(false)
  const watchingRef = useRef(false)
  const kickAfterRef = useRef(false)
  const backoffRef = useRef(0)
  const sessionIdRef = useRef<string | null>(sid || null)
  const generationRef = useRef(0)
  const startedRef = useRef(false)
  const beatRef = useRef<() => Promise<void>>(async () => {})

  const clearTimer = useCallback(() => {
    if (timerRef.current !== undefined) { window.clearTimeout(timerRef.current); timerRef.current = undefined }
  }, [])
  const clearCloseTimer = useCallback(() => {
    if (closeTimerRef.current !== undefined) { window.clearTimeout(closeTimerRef.current); closeTimerRef.current = undefined }
  }, [])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      liveRef.current = false
      watchingRef.current = false
      kickAfterRef.current = false
      clearTimer()
      clearCloseTimer()
    }
  }, [clearTimer, clearCloseTimer])

  const scheduleBeat = useCallback((delay: number) => {
    clearTimer()
    timerRef.current = window.setTimeout(() => { void beatRef.current() }, delay)
  }, [clearTimer])

  const fail = useCallback((message: string, authFailure: boolean) => {
    liveRef.current = false
    watchingRef.current = false
    kickAfterRef.current = false
    clearTimer()
    clearCloseTimer()
    void clearGuarddSession(sessionIdRef.current)
    if (mountedRef.current) setView(v => ({ ...v, phase: 'error', error: message, notice: null, authFailure }))
  }, [clearTimer, clearCloseTimer])

  const scheduleRetry = useCallback((e: unknown) => {
    if (!watchingRef.current) return
    const delay = retryDelayMs(backoffRef.current)
    backoffRef.current += 1
    scheduleBeat(delay)
    const message = e instanceof Error ? e.message : BRIDGE_UNREACHABLE_MESSAGE
    if (mountedRef.current) {
      setView(v => ({
        ...v,
        phase: v.phase === 'done' || v.phase === 'stopped' || v.phase === 'loggedout' ? v.phase : 'retrying',
        error: null,
        notice: message,
        authFailure: false,
      }))
    }
  }, [scheduleBeat])

  const beat = useCallback(async () => {
    if (busyRef.current) return
    busyRef.current = true
    const gen = generationRef.current
    try {
      const loggedIn = await hasGuardrailSession()
      if (gen !== generationRef.current) return
      if (!loggedIn) {
        liveRef.current = false
        watchingRef.current = false
        clearTimer()
        void clearGuarddSession(sessionIdRef.current)
        if (mountedRef.current) {
          setView(v => ({ ...v, phase: 'loggedout', error: NOT_LOGGED_IN_MESSAGE, notice: null, authFailure: true }))
        }
        return
      }
      const res = await syncSessionToGuardd({ sessionId: sid || sessionIdRef.current })
      if (gen !== generationRef.current) return
      if (res.session_id) sessionIdRef.current = res.session_id
      backoffRef.current = 0
      liveRef.current = true
      watchingRef.current = true
      scheduleBeat(HEARTBEAT_MS)
      if (mountedRef.current) {
        setView(v => ({
          ...v,
          phase: 'live',
          me: res.me ?? v.me,
          res,
          lastSynced: Date.now(),
          error: null,
          notice: null,
          authFailure: false,
        }))
      }
    } catch (e) {
      if (gen !== generationRef.current) return
      if (e instanceof GuardrailHttpError && e.status === 429) {
        const delay = e.retryAfterMs ?? Math.min(60_000 * 2 ** backoffRef.current, 5 * 60_000)
        backoffRef.current += 1
        scheduleBeat(delay)
        if (mountedRef.current) {
          setView(v => ({ ...v, notice: `guardd is rate limiting session sync — backing off for ${Math.ceil(delay / 1000)}s.` }))
        }
        return
      }
      if (isRetryableGuardrailError(e)) {
        scheduleRetry(e)
        return
      }
      fail(e instanceof Error ? e.message : 'Sync failed', e instanceof GuardrailAuthError)
    } finally {
      busyRef.current = false
      if (kickAfterRef.current && watchingRef.current) {
        kickAfterRef.current = false
        void beatRef.current()
      }
    }
  }, [clearTimer, fail, scheduleBeat, scheduleRetry, sid])

  beatRef.current = beat

  const start = useCallback(async () => {
    generationRef.current += 1
    const gen = generationRef.current
    liveRef.current = false
    watchingRef.current = true
    kickAfterRef.current = false
    backoffRef.current = 0
    clearTimer()
    clearCloseTimer()
    busyRef.current = true
    if (mountedRef.current) {
      setView(v => ({ ...v, phase: 'syncing', error: null, closeTried: false, notice: null, authFailure: false }))
    }
    try {
      if (!(await hasGuardrailSession())) {
        watchingRef.current = false
        void clearGuarddSession(sessionIdRef.current)
        if (gen === generationRef.current && mountedRef.current) {
          setView(v => ({ ...v, phase: 'loggedout', error: NOT_LOGGED_IN_MESSAGE, notice: null, authFailure: true }))
        }
        return
      }
      const res = await syncSessionToGuardd({ sessionId: sid || sessionIdRef.current })
      if (gen !== generationRef.current) return
      if (res.session_id) sessionIdRef.current = res.session_id
      backoffRef.current = 0
      const now = Date.now()
      if (once) {
        watchingRef.current = false
        if (!mountedRef.current) return
        setView(v => ({ ...v, phase: 'done', me: res.me ?? v.me, res, lastSynced: now, error: null, notice: null, authFailure: false }))
        closeTimerRef.current = window.setTimeout(() => {
          if (mountedRef.current) setView(v => ({ ...v, closeTried: true }))
          try { window.close() } catch { /* browsers may block closing a tab they did not open */ }
        }, 1200)
      } else {
        liveRef.current = true
        if (mountedRef.current) {
          setView(v => ({
            ...v,
            phase: 'live',
            me: res.me ?? v.me,
            res,
            lastSynced: now,
            error: null,
            notice: null,
            authFailure: false,
          }))
        }
        scheduleBeat(HEARTBEAT_MS)
      }
    } catch (e) {
      if (gen !== generationRef.current) return
      if (e instanceof GuardrailHttpError && e.status === 429) {
        const delay = e.retryAfterMs ?? Math.min(60_000 * 2 ** backoffRef.current, 5 * 60_000)
        backoffRef.current += 1
        scheduleBeat(delay)
        if (mountedRef.current) {
          setView(v => ({
            ...v,
            phase: 'syncing',
            error: null,
            notice: `guardd is rate limiting session sync — backing off for ${Math.ceil(delay / 1000)}s.`,
          }))
        }
        return
      }
      if (isRetryableGuardrailError(e)) {
        scheduleRetry(e)
        return
      }
      fail(e instanceof Error ? e.message : 'Sync failed', e instanceof GuardrailAuthError)
    } finally {
      busyRef.current = false
      if (kickAfterRef.current && watchingRef.current) {
        kickAfterRef.current = false
        void beatRef.current()
      }
    }
  }, [once, sid, clearTimer, clearCloseTimer, fail, scheduleBeat, scheduleRetry])

  const stop = useCallback(async () => {
    generationRef.current += 1
    liveRef.current = false
    watchingRef.current = false
    kickAfterRef.current = false
    backoffRef.current = 0
    clearTimer()
    clearCloseTimer()
    const sessionId = sessionIdRef.current
    sessionIdRef.current = sid || null
    if (mountedRef.current) {
      setView(v => ({ ...v, phase: 'stopped', error: null, closeTried: false, notice: null, authFailure: false }))
    }
    await clearGuarddSession(sessionId)
  }, [sid, clearTimer, clearCloseTimer])

  // While the sync tab stays open, retry right away when the browser comes back online.
  useEffect(() => {
    if (!auto) return
    const onOnline = () => {
      if (!watchingRef.current) return
      backoffRef.current = 0
      clearTimer()
      if (busyRef.current) {
        kickAfterRef.current = true
        return
      }
      void beatRef.current()
    }
    window.addEventListener('online', onOnline)
    return () => window.removeEventListener('online', onOnline)
  }, [auto, clearTimer])

  useEffect(() => {
    if (!auto || startedRef.current) return
    startedRef.current = true
    void start()
  }, [auto, start])

  return { view, start, stop }
}

/** The logged-in OpenBelfry identity resolved by the bridge, plus "Sync to local agent". */
function MySessionCard({ onMe }: { onMe?: (me: GuardrailMeResponse | null) => void }) {
  const [me, setMe] = useState<GuardrailMeResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [retrying, setRetrying] = useState(false)
  const sync = useGuarddSync(false, false)
  const { view: syncView } = sync
  const retryTimerRef = useRef<number | undefined>(undefined)
  const retryAttemptRef = useRef(0)
  const retryingRef = useRef(false)
  const mountedRef = useRef(true)
  const loadRef = useRef<() => Promise<void>>(async () => {})

  const clearRetryTimer = useCallback(() => {
    if (retryTimerRef.current !== undefined) { window.clearTimeout(retryTimerRef.current); retryTimerRef.current = undefined }
  }, [])

  const load = useCallback(async () => {
    clearRetryTimer()
    if (!retryingRef.current) setLoading(true)
    setError(null)
    try {
      const next = await getGuardrailMe()
      if (!mountedRef.current) return
      setMe(next)
      onMe?.(next)
      retryAttemptRef.current = 0
      retryingRef.current = false
      setRetrying(false)
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Failed to load your OpenBelfry identity'
      if (!mountedRef.current) return
      onMe?.(null)
      setError(message)
      if (isRetryableGuardrailError(e)) {
        const delay = retryDelayMs(retryAttemptRef.current)
        retryAttemptRef.current += 1
        retryingRef.current = true
        setRetrying(true)
        retryTimerRef.current = window.setTimeout(() => { if (mountedRef.current) void loadRef.current() }, delay)
      } else {
        retryingRef.current = false
        setRetrying(false)
      }
    } finally {
      if (mountedRef.current) setLoading(false)
    }
  }, [clearRetryTimer, onMe])

  loadRef.current = load

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      clearRetryTimer()
    }
  }, [clearRetryTimer])

  useEffect(() => { void load() }, [load])
  useEffect(() => {
    if (!syncView.me) return
    setMe(syncView.me)
    onMe?.(syncView.me)
  }, [syncView.me, onMe])

  useEffect(() => {
    const onOnline = () => {
      if (!retryingRef.current) return
      retryAttemptRef.current = 0
      void loadRef.current()
    }
    window.addEventListener('online', onOnline)
    return () => window.removeEventListener('online', onOnline)
  }, [])

  if (loading) {
    return (
      <div className="card" style={{ margin: '0 12px 10px', padding: 10 }}>
        <div className="hint" style={{ fontSize: 13 }}>Checking your OpenBelfry identity…</div>
      </div>
    )
  }

  if (error || !me) {
    return (
      <div className="card" style={{ margin: '0 12px 10px', padding: 10 }}>
        <div className="error" role={retrying ? 'status' : 'alert'} style={{ fontSize: 13, marginBottom: 6 }}>{error ?? 'No identity'}</div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <button className="btn ghost small" onClick={() => void load()}>Retry</button>
          {!retrying && <button className="link" onClick={() => go('')}>Log in to OpenBelfry</button>}
        </div>
      </div>
    )
  }

  const role = syncRoleOf(syncView.res, syncView.me ?? me)

  return (
    <div className="card" style={{ margin: '0 12px 10px', padding: 10 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 6 }}>
        <ShieldIcon />
        <span style={{ fontWeight: 600 }}>{me.name || 'Signed in'}</span>
        <span className="badge lime">{me.belfry_role}</span>
        <span className="badge">{me.guardrail_role}</span>
        {me.is_admin && <span className="badge orange">admin</span>}
        {!me.active && <span className="badge">inactive</span>}
        <span className="hint" style={{ fontSize: 11, fontFamily: 'ui-monospace, monospace' }}>{me.pubkey.slice(0, 14)}…</span>
      </div>
      <div className="hint" style={{ fontSize: 12, marginBottom: 6 }}>
        Data tier: <b>{me.policy.data_tier}</b>
        {me.policy.read_only_everywhere ? ' · read-only everywhere' : ''}
      </div>
      <div className="hint" style={{ fontSize: 12, marginBottom: 8, lineHeight: 1.7 }}>
        <span>Allowed paths: </span>
        {me.policy.allowed_paths.length
          ? me.policy.allowed_paths.map(p => (
            <code key={p} style={{ fontSize: 11, padding: '1px 5px', borderRadius: 4, background: 'var(--line)', marginRight: 4 }}>{p}</code>
          ))
          : <span>(none)</span>}
      </div>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        {syncView.phase === 'live' ? (
          <button className="btn small" onClick={() => void sync.stop()}>Stop syncing</button>
        ) : (
          <button className="btn small" onClick={() => void sync.start()} disabled={syncView.phase === 'syncing'}>
            {syncView.phase === 'syncing' ? 'Syncing…' : 'Sync to local agent'}
          </button>
        )}
        <button className="link" onClick={() => go('guardrails/sync')} style={{ fontSize: 13 }}>Open sync page</button>
      </div>
      {syncView.phase === 'live' && (
        <div role="status" style={{ fontSize: 12, marginTop: 8, color: 'var(--accent)' }}>
          {liveStatusText(role)}
          {syncView.lastSynced && (
            <div className="hint" style={{ fontSize: 11, marginTop: 2 }}>
              Last synced: {new Date(syncView.lastSynced).toLocaleTimeString()}
            </div>
          )}
        </div>
      )}
      {syncView.notice && (
        <div className="hint" role="status" style={{ fontSize: 12, marginTop: 8 }}>{syncView.notice}</div>
      )}
      {syncView.phase === 'retrying' && (
        <div className="hint" role="status" style={{ fontSize: 12, marginTop: 8 }}>
          {syncView.notice ?? BRIDGE_UNREACHABLE_MESSAGE}
        </div>
      )}
      {syncView.phase === 'error' && syncView.error && (
        <div className="error" role="alert" style={{ fontSize: 12, marginTop: 8 }}>{syncView.error}</div>
      )}
      {syncView.phase === 'loggedout' && (
        <div className="error" role="alert" style={{ fontSize: 12, marginTop: 8 }}>{syncView.error || NOT_LOGGED_IN_MESSAGE}</div>
      )}
      {syncView.phase === 'stopped' && (
        <div className="hint" role="status" style={{ fontSize: 12, marginTop: 8 }}>
          Stopped syncing. Your local agent session has ended.
        </div>
      )}
    </div>
  )
}

export function Guardrails({ sub }: { sub?: string }) {
  useVersion()
  const [tab, setTab] = useState<Tab>('agents')
  const [status, setStatus] = useState<StatusResponse | null>(null)
  const [statusError, setStatusError] = useState<string | null>(null)
  const [identity, setIdentity] = useState<GuardrailMeResponse | null>(null)
  const [identityChecked, setIdentityChecked] = useState(false)
  const wide = useWide()

  const onMe = useCallback((next: GuardrailMeResponse | null) => {
    setIdentity(next)
    setIdentityChecked(true)
  }, [])
  const guest = isGuestGuardrailRole(identity)

  const refreshStatus = useCallback(() => {
    if (guest) return
    resetApiBase()
    getStatus().then(setStatus).catch(e => setStatusError(e instanceof Error ? e.message : 'Failed'))
  }, [guest])

  useEffect(() => {
    if (!identityChecked || guest) return
    getStatus().then(setStatus).catch(e => setStatusError(e instanceof Error ? e.message : 'Failed to load status'))
  }, [identityChecked, guest])

  if ((sub ?? '').split('?')[0] === 'sync') return <GuardrailsSyncScreen />

  const tabs: [Tab, string][] = [
    ['agents', 'Agents & Permissions'],
    ['jit', 'JIT Elevation Queue'],
    ['audit', 'Audit Log'],
    ['handoffs', 'Cross-Module Handoffs'],
  ]

  return (
    <div className="screen">
      <Topbar title="Guardrails" onBack={() => back('home')} right={guest ? undefined : (
        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          {status && (
            <span className={`status ${status.guardd.reachable ? 'ok' : 'off'}`} style={{ fontSize: 12, marginRight: 8 }}>
              {status.guardd.reachable ? '● Guardd connected' : '● Guardd unreachable'}
            </span>
          )}
          {statusError && <span className="status off" style={{ fontSize: 12, marginRight: 8 }}>● {statusError}</span>}
          <button className="icon-btn" aria-label="Refresh status" onClick={refreshStatus} title="Refresh connection">
            <span aria-hidden="true">↻</span>
          </button>
        </div>
      )} />
      <button className="link" onClick={() => go('guardrails/docs')}>Guardrail Docs</button>
      <MySessionCard onMe={onMe} />
      {identityChecked && (guest ? (
        <div className="scroll pad">
          <div className="card" role="status" style={{ marginBottom: 12 }}>
            <p className="hint" style={{ fontSize: 13, marginBottom: 10 }}>
              Guests can see their own role here. Agents, permissions and the audit log are for members - apply to become a member to use them.
            </p>
            <button className="btn small" onClick={() => go('apply')}>Apply to become a member</button>
          </div>
        </div>
      ) : (
        <>
          <div className="seg" style={{ margin: '0 12px 12px', borderRadius: 10 }}>
            {tabs.map(([key, label]) => (
              <button key={key} className={tab === key ? 'on' : ''} onClick={() => setTab(key)}>{label}</button>
            ))}
          </div>
          <div className="scroll" style={{ flex: 1 }}>
            {tab === 'agents' && <AgentsTab />}
            {tab === 'jit' && <JITTab />}
            {tab === 'audit' && <AuditTab />}
            {tab === 'handoffs' && <HandoffsTab />}
          </div>
        </>
      ))}
    </div>
  )
}

// ==== Zero-login sync handoff (#/guardrails/sync) ====

/** Auto-syncs the logged-in OpenBelfry session to local guardd (no extra login form).
 *  Default: keeps the session alive with a 20 s heartbeat while this tab stays open.
 *  `#/guardrails/sync?once=1`: old one-shot behaviour (sync once, then close the tab). */
export function GuardrailsSyncScreen() {
  const { once, sid } = useMemo(syncQuery, [])
  const sync = useGuarddSync(true, once, sid)
  const { view } = sync

  const header = (
    <Topbar title="Sync to local guardrail" onBack={() => back('guardrails')} right={<button className="link" onClick={() => go('guardrails/docs')}>Docs</button>} />
  )

  if (view.phase === 'loggedout') {
    return (
      <div className="screen login" style={{ textAlign: 'center' }}>
        <ShieldIcon />
        <h2>Log in to OpenBelfry first</h2>
        <p>
          Your role and access level come from your OpenBelfry account — there is no separate
          guardrail password. Log in to OpenBelfry, then open <code>#/guardrails/sync</code> again.
        </p>
        <button className="btn" onClick={() => { location.hash = '' }}>Log in to OpenBelfry</button>
      </div>
    )
  }

  const me = view.me
  const res = view.res
  const role = syncRoleOf(res, me)
  const pubkey = me?.pubkey ?? res?.pubkey ?? ''
  const tier = me?.policy.data_tier ?? res?.data_tier ?? ''
  const paths = me?.policy.allowed_paths ?? res?.policy?.allowed_paths ?? []
  const shownSid = res?.session_id ?? sid

  const details = (
    <div className="hint" style={{ fontSize: 13, lineHeight: 1.8 }}>
      {me?.name && <div><b>User:</b> {me.name}</div>}
      {pubkey && <div><b>Pubkey:</b> <code style={{ fontSize: 12 }}>{pubkey}</code></div>}
      {shownSid && <div><b>Sync id:</b> <code style={{ fontSize: 12 }}>{shortSid(shownSid)}…</code></div>}
      <div><b>Role:</b> {role}{me?.belfry_role ? ` (belfry: ${me.belfry_role})` : ''}</div>
      {tier && <div><b>Data tier:</b> {tier}</div>}
      <div>
        <b>Allowed paths:</b>{' '}
        {paths.length
          ? paths.map(p => (
            <code key={p} style={{ fontSize: 11, padding: '1px 5px', borderRadius: 4, background: 'var(--line)', marginRight: 4 }}>{p}</code>
          ))
          : '(none)'}
      </div>
      {view.lastSynced && (
        <div><b>Last synced:</b> {new Date(view.lastSynced).toLocaleTimeString()}</div>
      )}
    </div>
  )

  return (
    <div className="screen">
      {header}
      <div className="pad">
        {view.phase === 'checking' && <p className="hint">Checking your OpenBelfry session…</p>}
        {view.phase === 'syncing' && (
          <>
            <p className="hint">Verifying your OpenBelfry identity and syncing to local guardd…</p>
            {view.notice && <p className="hint" role="status">{view.notice}</p>}
          </>
        )}
        {view.phase === 'retrying' && (
          <div className="card" role="status">
            <div className="error" role="alert" style={{ marginBottom: 10 }}>{view.notice ?? BRIDGE_UNREACHABLE_MESSAGE}</div>
            {details}
          </div>
        )}
        {view.phase === 'error' && (
          <div className="card">
            <div className="error" role="alert" style={{ marginBottom: 10 }}>{view.error ?? 'Sync failed'}</div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button className="btn small" onClick={() => void sync.start()}>Try again</button>
              {view.authFailure && <button className="btn ghost small" onClick={() => go('')}>Log in to OpenBelfry</button>}
            </div>
          </div>
        )}
        {view.phase === 'stopped' && (
          <div className="card" role="status">
            <div style={{ fontWeight: 650, marginBottom: 6 }}>Stopped syncing</div>
            <p className="hint" style={{ fontSize: 13 }}>Your local agent session has ended.</p>
            <button className="btn small" onClick={() => void sync.start()}>Sync again</button>
          </div>
        )}
        {view.phase === 'done' && (
          <div className="card" role="status">
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
              <CheckCircleIcon />
              <div style={{ fontWeight: 650 }}>Synced {role} to local guardrail</div>
            </div>
            {details}
            <p className="hint" style={{ fontSize: 12, marginTop: 12 }}>
              {view.closeTried ? 'You can close this tab.' : 'Closing this tab…'}
            </p>
          </div>
        )}
        {view.phase === 'live' && (
          <div className="card" role="status">
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
              <CheckCircleIcon />
              <div style={{ fontWeight: 650 }}>{liveStatusText(role)}</div>
            </div>
            {details}
            {view.notice && (
              <div className="hint" role="status" style={{ fontSize: 12, marginTop: 8 }}>{view.notice}</div>
            )}
            <div style={{ marginTop: 12, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button className="btn small" onClick={() => void sync.stop()}>Stop syncing</button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
