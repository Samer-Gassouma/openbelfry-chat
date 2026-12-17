import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { ConfirmSheet } from './common'
import { useColGrip } from './Stage'

/** Forms as columns on wide screens (Branding canvas v14, branding/wide-form-*, note n-wide-form), from 1100 px:
 *  - 'main' (new event, edit event): the form takes the item column's place, 720 (wide-form-edit: it replaces the
 *    event, never two copies side by side); opened over a list (Calendar alone), the list narrows to 380 and the form
 *    opens to its right (wide-form-new-event). Header: Cancel · title · Create / Save (the form's own submit).
 *  - 'side' (invite, channel / group settings): a 420 column right of the conversation, like a thread; ✕ or Done.
 *  - a tap elsewhere (list, sidebar, another column) with something typed asks "Discard …?" (Keep editing ·
 *    Discard); after Discard the tapped thing opens. Nothing typed: the form just closes (wide-form-leave).
 *  Pickers and confirmations stay dialogs. The slots are in App's .cols (#form-slot-main, #form-slot-side). */
export function FormColumn({ kind, title, onClose, children, action, discard, done = false }: {
  kind: 'main' | 'side'; title: string; onClose: () => void; children: ReactNode
  /** 'main': the header's primary button ("Create", "Save"): clicks the form's own submit */
  action?: string
  /** "Discard this new event?" / "Discard your changes?" */
  discard?: string
  /** 'side': Done in the header instead of ✕ (invite) */
  done?: boolean
}) {
  const [slot, setSlot] = useState<HTMLElement | null>(null)
  const box = useRef<HTMLElement>(null)
  // a column like the others (Stage.tsx: the column framework): its own width, a grip on its right edge
  const { w, grip } = useColGrip(kind === 'main' ? 'form-main' : 'form-side', box)
  const dirty = useRef(false)
  const [ask, setAsk] = useState<null | { then?: HTMLElement }>(null)
  const [sub, setSub] = useState<{ disabled: boolean; busy: boolean }>({ disabled: true, busy: false })
  const closeRef = useRef(onClose)
  closeRef.current = onClose
  useLayoutEffect(() => { setSlot(document.getElementById(kind === 'main' ? 'form-slot-main' : 'form-slot-side')) }, [kind])

  // the form's own submit: mirrored in the header (disabled until there is a title, locked while it runs)
  const submit = () => box.current?.querySelector<HTMLButtonElement>('form button.btn:not([type=button])') ?? null
  useEffect(() => {
    const el = box.current
    if (!el || !action) return
    const read = () => { const b = submit(); const f = b?.form; setSub({ disabled: !b || b.disabled, busy: !!f?.getAttribute('aria-busy') }) }
    read()
    const mo = new MutationObserver(read)
    mo.observe(el, { subtree: true, attributes: true, attributeFilter: ['disabled', 'aria-busy'], childList: true })
    return () => mo.disconnect()
  }, [slot, action])

  // something typed or changed: leaving asks first
  useEffect(() => {
    const el = box.current
    if (!el) return
    const on = () => { dirty.current = true }
    el.addEventListener('input', on)
    el.addEventListener('change', on)
    return () => { el.removeEventListener('input', on); el.removeEventListener('change', on) }
  }, [slot])

  // a tap anywhere else (not a dialog, not this column)
  useEffect(() => {
    if (!slot) return
    const on = (e: MouseEvent) => {
      const t = e.target as Element | null
      if (!t || !t.isConnected || box.current?.contains(t) || t.closest('dialog, [role=dialog], .sheet, .popover')) return
      if (!t.closest('button, a, [role=button], [role=link], input, select, textarea, label, [tabindex]')) return // the stage, a gap: nothing to open
      if (!dirty.current) { closeRef.current(); return }
      e.preventDefault(); e.stopPropagation()
      setAsk({ then: (t.closest('button, a, [role=button], [role=link], label, [tabindex]') as HTMLElement | null) ?? undefined })
    }
    document.addEventListener('click', on, true)
    return () => document.removeEventListener('click', on, true)
  }, [slot])

  const leave = () => { if (dirty.current) setAsk({}); else onClose() }
  if (!slot) return null
  return createPortal(
    <section ref={box} className={'col col-form ' + kind + (w !== null ? ' sized' : '')} data-col={'form-' + kind} style={w !== null ? ({ '--col-w': w + 'px' } as React.CSSProperties) : undefined} role="region" aria-label={title}
      onKeyDown={(e) => { if (e.key === 'Escape' && !e.defaultPrevented && !(e.target as Element).closest('dialog')) { e.preventDefault(); leave() } }}>
      <header className="fc-head">
        {kind === 'main'
          ? <button type="button" className="fc-btn" onClick={leave}>Cancel</button>
          : <span className="fc-gap" />}
        <h2>{title}</h2>
        {kind === 'main' && action
          ? <button type="button" className="fc-btn pri" disabled={sub.disabled || sub.busy} aria-busy={sub.busy || undefined} onClick={() => submit()?.click()}>{action}</button>
          : kind === 'side' ? (done ? <button type="button" className="fc-btn" onClick={leave}>Done</button> : <button type="button" className="icon-btn fc-x" aria-label="Close" onClick={leave}>✕</button>)
          : <span className="fc-gap" />}
      </header>
      <div className="fc-body">{children}</div>
      {grip}
      {ask && (
        <ConfirmSheet title={discard ?? 'Discard your changes?'} cancelLabel="Keep editing" confirmLabel="Discard" danger onClose={() => setAsk(null)}
          onConfirm={() => { const then = ask.then; dirty.current = false; setAsk(null); closeRef.current(); if (then) setTimeout(() => { if (then.isConnected) then.click() }, 0) }} />
      )}
    </section>,
    slot,
  )
}
