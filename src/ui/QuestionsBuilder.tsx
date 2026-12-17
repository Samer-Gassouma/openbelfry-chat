// The hosts' questions builder (D; Events canvas events/questions-builder, -empty, -reorder,
// questions-edit, questions-builder-laptop; collective-belfry docs/event-applications.md §11):
// the tickets' own questions first (fixed: edited in Tickets), then the hosts' questions. A row
// opens Edit question (a pushed sheet on a phone, in place on a wide screen); ≡ drags to reorder;
// Add a question at the end. Save publishes the whole form (kind 30168) and, when a question was
// added, tells every thread "New question from the hosts".
import { useRef, useState, type KeyboardEvent as RKeyboardEvent, type PointerEvent as RPointerEvent } from 'react'
import { eventForm, newFieldId, saveQuestions } from '../core/applications'
import { eventLinkOf, tickets } from '../core/events'
import { PROMPT, type Field, type Render } from '../core/forms'
import type { CalEvent } from '../core/model'
import { plainError } from '../core/net'
import { useVersion } from '../core/store'
import { ConfirmSheet, Form, Sheet, useWide } from './common'
import { ChevronRightIcon, GripIcon, PlusIcon } from './icons'

const MAX_LABEL = 500, MAX_CHOICES = 50, MAX_FIELDS = 50
const TYPES: { r: Render; name: string; hint: string }[] = [
  { r: 'shortText', name: 'Short answer', hint: 'One line' },
  { r: 'paragraph', name: 'Paragraph', hint: 'A few lines' },
  { r: 'radioButton', name: 'One choice', hint: 'Pick one' },
  { r: 'checkboxes', name: 'Several choices', hint: 'Pick any' },
]
const isChoice = (r: Render) => r === 'radioButton' || r === 'checkboxes'
const typeName = (r: Render) => TYPES.find((t) => t.r === r)?.name ?? ''

function TypeIcon({ r }: { r: Render }) {
  const p = { width: 20, height: 20, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.75, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, 'aria-hidden': true, className: 'ico' }
  if (r === 'shortText') return <svg {...p}><path d="M4 12h16" /></svg>
  if (r === 'paragraph') return <svg {...p}><path d="M4 7h16M4 12h16M4 17h10" /></svg>
  if (r === 'radioButton') return <svg {...p}><circle cx="12" cy="12" r="8" /><circle cx="12" cy="12" r="3" fill="currentColor" /></svg>
  return <svg {...p}><rect x="4" y="4" width="16" height="16" rx="3" /><path d="m8 12 3 3 5-6" /></svg>
}

/** "One choice · 3 choices · Required" */
function rowSub(f: Field): string {
  return [typeName(f.render), isChoice(f.render) ? `${f.options.length} ${f.options.length === 1 ? 'choice' : 'choices'}` : '', f.required ? 'Required' : 'Optional'].filter(Boolean).join(' · ')
}
/** what keeps a question from being saved, or '' */
function problem(f: Field): string {
  if (!f.label.trim()) return 'Write the question'
  if (isChoice(f.render)) {
    const ls = f.options.map((o) => o.label.trim())
    if (ls.filter(Boolean).length < 2) return 'Give at least two choices'
    if (ls.some((l) => !l)) return 'Fill in or remove the empty choice'
    if (new Set(ls.map((l) => l.toLowerCase())).size !== ls.length) return 'Two choices are the same'
  }
  return ''
}
const clean = (f: Field): Field => ({ ...f, label: f.label.trim(), options: isChoice(f.render) ? f.options.map((o) => ({ ...o, label: o.label.trim() })) : [] })

/** Edit question: the text, the four types, the choices, Required, Remove. */
function QuestionEdit({ f, onDone, onCancel, onRemove, inPlace }: { f: Field; onDone: (f: Field) => void; onCancel: () => void; onRemove: () => void; inPlace?: boolean }) {
  const [q, setQ] = useState<Field>(() => ({ ...f, options: f.options.length ? f.options : [] }))
  const [err, setErr] = useState('')
  const [removing, setRemoving] = useState(false)
  const setType = (r: Render) => setQ((x) => ({ ...x, render: r, options: isChoice(r) ? (x.options.length ? x.options : [{ id: 'a1', label: '' }, { id: 'a2', label: '' }]) : x.options }))
  const optId = (taken: string[]) => { let i = taken.length + 1; while (taken.includes('a' + i)) i++; return 'a' + i }
  const done = () => { const p = problem(q); if (p) { setErr(p); return } onDone(clean(q)) }
  const body = (
    <div className={'qb-edit' + (inPlace ? ' in-place' : '')}>
      <label className="field"><span>Question</span>
        <textarea className="input" rows={2} aria-label="Question" autoFocus maxLength={MAX_LABEL} value={q.label} placeholder="Anything about food we should know?" onChange={(e) => { setErr(''); setQ({ ...q, label: e.target.value }) }} /></label>
      <div className="field"><span>Answer</span></div>
      <div className={inPlace ? 'qb-chips' : 'act-group qb-types'} role="radiogroup" aria-label="Answer">
        {TYPES.map((t) => (
          <button key={t.r} type="button" role="radio" aria-checked={q.render === t.r} className={(inPlace ? 'chip' : 'act') + (q.render === t.r ? ' on' : '')} onClick={() => setType(t.r)}>
            <TypeIcon r={t.r} /><span>{t.name}{!inPlace && <small>{t.hint}</small>}</span>{!inPlace && q.render === t.r && <span aria-hidden="true">✓</span>}
          </button>))}
      </div>
      {isChoice(q.render) && <>
        <div className="field"><span>Choices</span></div>
        <div className="qb-choices">
          {q.options.map((o, i) => (
            <div key={o.id} className="qb-choice">
              <input className="input" aria-label={`Choice ${i + 1}`} value={o.label} maxLength={200} placeholder={`Choice ${i + 1}`} onChange={(e) => { setErr(''); setQ({ ...q, options: q.options.map((x) => (x.id === o.id ? { ...x, label: e.target.value } : x)) }) }} />
              <button type="button" className="icon-btn qb-minus" aria-label={`Remove choice ${i + 1}`} disabled={q.options.length <= 2} onClick={() => setQ({ ...q, options: q.options.filter((x) => x.id !== o.id) })}>−</button>
            </div>))}
          {q.options.length < MAX_CHOICES && <button type="button" className="link qb-addc" onClick={() => setQ({ ...q, options: [...q.options, { id: optId(q.options.map((x) => x.id)), label: '' }] })}><PlusIcon /> Add a choice</button>}
        </div>
      </>}
      <label className="toggle qb-req"><input type="checkbox" checked={q.required} onChange={(e) => setQ({ ...q, required: e.target.checked })} /><span>Required<small>{q.required ? 'People can’t send without it' : 'People may leave it empty'}</small></span></label>
      {err && <p className="error" role="alert">{err}</p>}
      {inPlace && <div className="row-btns two"><button type="button" className="btn" onClick={done}>Done</button><button type="button" className="btn ghost" onClick={onCancel}>Cancel</button></div>}
      <button type="button" className="link danger qb-remove" onClick={() => setRemoving(true)}>Remove this question</button>
      {removing && <ConfirmSheet title="Remove this question?" danger confirmLabel="Remove" onClose={() => setRemoving(false)} onConfirm={async () => { setRemoving(false); onRemove() }}>
        <p>Answers already given to it stay with the people who gave them.</p></ConfirmSheet>}
    </div>
  )
  if (inPlace) return body
  return (
    <Sheet title="Edit question" onClose={onCancel}>
      {body}
      <div className="row-btns two"><button type="button" className="btn" onClick={done}>Done</button><button type="button" className="btn ghost" onClick={onCancel}>Cancel</button></div>
    </Sheet>
  )
}

export function QuestionsBuilder({ e, onClose, onTickets }: { e: CalEvent; onClose: () => void; onTickets?: () => void }) {
  useVersion()
  const wide = useWide('(min-width: 1100px)')
  const [before] = useState<Field[]>(() => eventForm(e)?.fields.filter((f) => f.id !== PROMPT) ?? [])
  const [qs, setQs] = useState<Field[]>(before)
  const [open, setOpen] = useState<string | null>(null) // a field id, or 'new:<id>' for one being added
  const [adding, setAdding] = useState<Field | null>(null)
  const [err, setErr] = useState('')
  const [drag, setDrag] = useState<{ id: string; y: number; dy: number } | null>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const prompts = tickets(e).filter((t) => t.prompt?.trim())
  const changed = JSON.stringify(qs) !== JSON.stringify(before)

  const startAdd = () => { const f: Field = { id: newFieldId([...qs.map((x) => x.id), PROMPT]), render: 'shortText', label: '', options: [], required: false }; setAdding(f); setOpen('new:' + f.id) }
  const put = (f: Field) => { setQs((l) => (l.some((x) => x.id === f.id) ? l.map((x) => (x.id === f.id ? f : x)) : [...l, f])); setOpen(null); setAdding(null) }
  const remove = (id: string) => { setQs((l) => l.filter((x) => x.id !== id)); setOpen(null); setAdding(null) }

  // ≡: hold and drag; the row follows the pointer and the list makes room where it would land
  const onGrip = (id: string) => (ev: RPointerEvent<HTMLButtonElement>) => {
    ev.preventDefault()
    ;(ev.currentTarget as HTMLElement).setPointerCapture(ev.pointerId)
    setDrag({ id, y: ev.clientY, dy: 0 })
  }
  const onMove = (ev: RPointerEvent<HTMLButtonElement>) => {
    if (!drag || !listRef.current) return
    const rows = [...listRef.current.querySelectorAll<HTMLElement>('[data-q]')]
    const i = qs.findIndex((x) => x.id === drag.id)
    const y = ev.clientY
    let to = i
    rows.forEach((r, k) => { const b = r.getBoundingClientRect(), mid = b.top + b.height / 2; if (k < i && y < mid) to = Math.min(to, k); if (k > i && y > mid) to = Math.max(to, k) })
    if (to !== i) {
      const l = [...qs]; const [m] = l.splice(i, 1); l.splice(to, 0, m); setQs(l)
      const h = rows[i]?.getBoundingClientRect().height ?? 0
      setDrag({ id: drag.id, y: drag.y + (to - i) * h, dy: y - (drag.y + (to - i) * h) })
    } else setDrag({ ...drag, dy: y - drag.y })
  }
  const onUp = () => setDrag(null)
  // keyboard: Alt+↑ / Alt+↓ on the grip moves the question
  const onKey = (id: string) => (ev: RKeyboardEvent) => {
    if (!ev.altKey || (ev.key !== 'ArrowUp' && ev.key !== 'ArrowDown')) return
    ev.preventDefault()
    const i = qs.findIndex((x) => x.id === id), to = ev.key === 'ArrowUp' ? i - 1 : i + 1
    if (to < 0 || to >= qs.length) return
    const l = [...qs]; const [m] = l.splice(i, 1); l.splice(to, 0, m); setQs(l)
  }

  const row = (f: Field) => {
    if (wide && open === f.id) return <div key={f.id} data-q={f.id} className="qb-row editing"><QuestionEdit inPlace f={f} onDone={put} onCancel={() => setOpen(null)} onRemove={() => remove(f.id)} /></div>
    const d = drag?.id === f.id
    return (
      <div key={f.id} data-q={f.id} className={'qb-row' + (d ? ' lifted' : '')} style={d ? { transform: `translateY(${drag!.dy}px)` } : undefined}>
        <button type="button" className="qb-open" onClick={() => setOpen(f.id)} aria-label={`Edit “${f.label}”`}>
          <TypeIcon r={f.render} /><span className="t"><b>{f.label}</b><small>{rowSub(f)}</small></span><ChevronRightIcon />
        </button>
        <button type="button" className="icon-btn qb-grip" aria-label={`Move “${f.label}”: hold and drag, or Alt and an arrow key`}
          onPointerDown={onGrip(f.id)} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} onKeyDown={onKey(f.id)}><GripIcon /></button>
      </div>
    )
  }
  const editing = open && !wide ? (open.startsWith('new:') ? adding : qs.find((x) => x.id === open)) : null

  return (
    <Sheet title="Questions" onClose={onClose} column="main" action="Save" discard={changed ? 'Discard your changes to the questions?' : undefined}>
      <Form className="qb" onSubmit={async (x) => {
        x.preventDefault()
        if (!changed) { onClose(); return }
        setErr('')
        if (qs.length > MAX_FIELDS) { setErr(`At most ${MAX_FIELDS} questions`); return }
        try { await saveQuestions({ d: e.d, title: e.title, link: eventLinkOf(e) }, qs, before); onClose() } catch (y) { setErr(plainError(y)) }
      }}>
        <p className="hint">Everyone who gets a ticket answers them. Only the hosts read the answers: they’re encrypted end to end.</p>
        {prompts.length > 0 && <>
          <div className="pick-head">With the ticket</div>
          <div className="act-group qb-fixed">
            {prompts.map((t) => (
              <button key={t.d} type="button" className="act" onClick={onTickets} disabled={!onTickets}>
                <TypeIcon r="paragraph" /><span className="t"><b>{t.prompt}</b><small>{t.title} · set in Tickets</small></span>{onTickets && <ChevronRightIcon />}
              </button>))}
          </div>
        </>}
        <div className="pick-head">The hosts’ questions</div>
        {qs.length === 0 && !adding && <div className="qb-empty">
          <p><b>No questions yet</b></p>
          <p className="hint">Ask what you need to know before people come: a day, what they eat, what they’d like to bring.</p>
        </div>}
        <div className="act-group qb-list" ref={listRef}>
          {qs.map(row)}
          {wide && adding && open === 'new:' + adding.id && <div className="qb-row editing"><QuestionEdit key={adding.id} inPlace f={adding} onDone={put} onCancel={() => { setAdding(null); setOpen(null) }} onRemove={() => { setAdding(null); setOpen(null) }} /></div>}
        </div>
        {!(wide && adding) && qs.length < MAX_FIELDS && <button type="button" className={qs.length ? 'btn ghost qb-add' : 'btn qb-add'} onClick={startAdd}><PlusIcon /> Add a question</button>}
        {err && <p className="error" role="alert">{err}</p>}
        <button className="btn evf-bottom" disabled={!changed}>Save the questions</button>
        {changed && before.length > 0 && qs.some((f) => !before.some((b) => b.id === f.id)) && <p className="hint">People who already answered are told there is a new question.</p>}
      </Form>
      {editing && <QuestionEdit key={editing.id} f={editing} onDone={put} onCancel={() => { setOpen(null); setAdding(null) }} onRemove={() => remove(editing.id)} />}
    </Sheet>
  )
}
