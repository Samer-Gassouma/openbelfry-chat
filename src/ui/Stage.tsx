// The wide screen's stage (Branding canvas, branding/wide-a, -split, -today-0…3, -today-dark; Xavier,
// 15 Dec): from 1100 px the columns sit left against the sidebar, each at its own width (a list 380,
// the item 720, its thread 420), on the openbelfry.org pencil belfry. The drawing never moves: the
// street of houses repeats across the whole width, the tower stands at the right (next to Today's
// widgets when they show); columns simply cover it. A community can turn it off (branding.background
// "none": the plain page).
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'

// the drawing itself: Town.tsx (the living town, WEB-34)
export { Backdrop, TOWER_RIGHT } from './Town'

// ---- columns ----------------------------------------------------------------------------------
// Finder-like (branding/wide-split): what you open from a list (Calendar, Groups, Messages, Mentions,
// To-dos, Events) opens to its right and the list stays as a 380 column. What you open from the
// sidebar or Today's widgets starts again from the left. ‹ goes back as before (the list is the
// item's way back).

/** A list place: shown alone as the main column, as the 380 column once something opens from it. */
export function isListRoute(r: string[]): boolean {
  const [s = '', a] = r
  return (s === 'calendar' || s === 'groups' || s === 'todos' || s === 'mentions' || s === 'members' || s === 'requests') || (s === 'dm' && !a) || (s === 'events' && !a)
}
/** Something a list opens: a channel or group, an event, a conversation, a person, a to-do. */
export function isItemRoute(r: string[]): boolean {
  const [s = '', a] = r
  if (s === 'belfry') return true // All messages sent to the Belfry: opened from Messages, which stays as the list
  return !!a && (s === 'c' || s === 'events' || s === 'cal' || s === 'u' || s === 'request' || (s === 'dm' && a !== 'requests' && a !== 'unlock'))
}

type Region = 'side' | 'list' | 'main' | 'pane' | 'widgets' | ''
let region: Region = ''
/** Where the last tap was: a region's onPointerDownCapture / onClickCapture / onKeyDownCapture (a keyboard's Enter, a click
 *  without a pointer). */
export const tapIn = (r: Region) => () => { region = r }
const KEY = 'belfry-list-col'
let listRoute: string = (() => { try { return sessionStorage.getItem(KEY) ?? '' } catch { return '' } })()
const keep = (v: string) => { listRoute = v; try { if (v) sessionStorage.setItem(KEY, v); else sessionStorage.removeItem(KEY) } catch { /* private mode */ } }

/** The list column for ROUTE ('' none), kept from the place the item was opened from. */
export function useListColumn(route: string[]): string {
  const prev = useRef<string[] | null>(null)
  const key = route.join('/')
  const [, redraw] = useState(0)
  useEffect(() => {
    const was = prev.current
    prev.current = route
    if (!was) return
    const from = region
    region = ''
    if (!isItemRoute(route)) { if (listRoute) { keep(''); redraw((n) => n + 1) } return } // a list itself, Today, Me…: no list column
    if (from === 'side' || from === 'widgets') keep('')
    else if (isListRoute(was) && (from === 'main' || from === '')) keep(was.join('/'))
    redraw((n) => n + 1)
  }, [key]) // eslint-disable-line react-hooks/exhaustive-deps
  return isItemRoute(route) ? listRoute : ''
}

/** Keep the newest column in view: past the screen's width the leftmost slide out to the left. */
export function useScrollToEnd(ref: RefObject<HTMLElement | null>, key: string) {
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const end = () => { el.scrollLeft = el.scrollWidth }
    end()
    const ro = new ResizeObserver(end)
    for (const c of el.children) ro.observe(c)
    // a column that mounts later (a lazy screen, the list column): watch it too, and go to the end again
    const mo = new MutationObserver(() => { for (const c of el.children) ro.observe(c); end() })
    mo.observe(el, { childList: true })
    return () => { ro.disconnect(); mo.disconnect() }
  }, [key]) // eslint-disable-line react-hooks/exhaustive-deps
}

/** Room right of the columns for Today's widgets (330 + 32 + air), else they step aside (-today-3). */
export function useRoomRight(stage: RefObject<HTMLElement | null>, cols: RefObject<HTMLElement | null>, key: string): boolean {
  const [room, setRoom] = useState(false)
  useLayoutEffect(() => {
    const s = stage.current, c = cols.current
    if (!s || !c) return
    // the columns, a form's column too (it sits in a display: contents slot, FormColumn.tsx)
    const colsNow = () => [...c.querySelectorAll<HTMLElement>(':scope > .col, :scope > .form-slot > .col')]
    const on = () => {
      const used = colsNow().reduce((n, x) => n + x.offsetWidth, 0)
      setRoom(s.clientWidth - used >= 330 + 32 + 32)
    }
    on()
    const ro = new ResizeObserver(on)
    ro.observe(s)
    for (const x of colsNow()) ro.observe(x)
    const mo = new MutationObserver(() => { for (const x of colsNow()) ro.observe(x); on() })
    mo.observe(c, { childList: true })
    for (const slot of c.querySelectorAll(':scope > .form-slot')) mo.observe(slot, { childList: true })
    return () => { ro.disconnect(); mo.disconnect() }
  }, [key]) // eslint-disable-line react-hooks/exhaustive-deps
  return room
}

/** The left bar folded to a 40 px rail of icons (WEB-36, branding/rail, rail-hover): « in its header folds it,
 *  » at its foot unfolds it; hovering the rail shows the whole bar over the page. Remembered on this device. */
const RAIL_KEY = 'belfry-rail'
export function useRail(): [boolean, (on: boolean) => void] {
  const [on, set] = useState(() => { try { return localStorage.getItem(RAIL_KEY) === '1' } catch { return false } })
  return [on, (v: boolean) => { try { localStorage.setItem(RAIL_KEY, v ? '1' : '0') } catch { /* private mode */ } set(v) }]
}

// ---- the column framework (Xavier, 18 Dec) -------------------------------------------------------
// Every column of the wide screen is a <Col>: the list a thing was opened from, the thing itself, what
// opens from it (a thread, a profile, a to-do, a detail). One rule for all of them:
//  - a column has a kind; the kind gives its default width (COL_WIDTH) and remembers the width the person
//    dragged it to (this device, localStorage "belfry-col-w:<kind>"); the grip on its right edge resizes it
//    (drag, ← → with the keyboard, double-click: back to the default);
//  - the page itself never scrolls: each column scrolls on its own, and the wheel scrolls the column under
//    the pointer wherever in it the pointer is (its header too): useColumnWheel on the row of columns;
//  - a detail opens as the next column to the right, on a click, never by itself (App.tsx: `pane`).
// A new screen with a list and a detail gives App.tsx the list as `view` and the detail as `pane`; it
// never splits a column itself.
export type ColKind = 'list' | 'main' | 'todo' | 'log' | 'pane' | 'profile' | 'form-main' | 'form-side'
export const COL_WIDTH: Record<ColKind, number> = { list: 380, main: 720, todo: 480, log: 480, pane: 420, profile: 420, 'form-main': 720, 'form-side': 420 }
const COL_MIN = 300, COL_MAX = 1200
const wKey = (k: ColKind) => 'belfry-col-w:' + k
const stored = (k: ColKind): number | null => { try { const n = Number(localStorage.getItem(wKey(k))); return n >= COL_MIN && n <= COL_MAX ? n : null } catch { return null } }
const clampW = (n: number) => Math.max(COL_MIN, Math.min(COL_MAX, Math.round(n)))

/** A column's own width and its grip, for any element that is a column (Col below; a form's column, FormColumn.tsx). */
export function useColGrip(kind: ColKind, ref: RefObject<HTMLElement | null>): { w: number | null; grip: React.ReactNode } {
  const [w, setW] = useState<number | null>(() => stored(kind))
  useEffect(() => { setW(stored(kind)) }, [kind])
  const save = (n: number | null) => { setW(n); try { if (n === null) localStorage.removeItem(wKey(kind)); else localStorage.setItem(wKey(kind), String(n)) } catch { /* private mode */ } }
  const drag = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = ref.current
    if (!el || e.button !== 0) return
    e.preventDefault()
    const grip = e.currentTarget, x0 = e.clientX, w0 = el.offsetWidth
    grip.setPointerCapture(e.pointerId)
    let last = w0
    const move = (m: PointerEvent) => { last = clampW(w0 + m.clientX - x0); setW(last) }
    const up = () => { grip.removeEventListener('pointermove', move); grip.removeEventListener('pointerup', up); grip.removeEventListener('pointercancel', up); document.documentElement.classList.remove('col-resizing'); save(last) }
    grip.addEventListener('pointermove', move); grip.addEventListener('pointerup', up); grip.addEventListener('pointercancel', up)
    document.documentElement.classList.add('col-resizing')
  }
  const key = (e: React.KeyboardEvent) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
    e.preventDefault()
    save(clampW((w ?? ref.current?.offsetWidth ?? COL_WIDTH[kind]) + (e.key === 'ArrowRight' ? 16 : -16)))
  }
  const grip = <div className="col-grip" role="separator" aria-orientation="vertical" aria-label="Resize this column" title="Drag to resize · double-click to reset" tabIndex={0}
    aria-valuenow={w ?? COL_WIDTH[kind]} aria-valuemin={COL_MIN} aria-valuemax={COL_MAX} onPointerDown={drag} onKeyDown={key} onDoubleClick={() => save(null)} />
  return { w, grip }
}

/** One column. `sized`: the screen is wide enough for columns of their own width (from 1100 px); below, the
 *  stylesheet shares the width out and nothing is resized. */
export function Col({ kind, as: Tag = 'section', className = '', label, region, sized, children }: { kind: ColKind; as?: 'section' | 'main' | 'aside'; className?: string; label?: string; region: Region; sized: boolean; children: React.ReactNode }) {
  const ref = useRef<HTMLElement | null>(null)
  const { w, grip } = useColGrip(kind, ref)
  const tap = tapIn(region)
  const on = sized && w !== null
  return (
    <Tag ref={ref as never} className={`col col-k-${kind} ${className}${on ? ' sized' : ''}`} aria-label={label} data-col={kind} style={on ? ({ '--col-w': w + 'px' } as React.CSSProperties) : undefined}
      onPointerDownCapture={tap} onClickCapture={tap} onKeyDownCapture={tap}>
      {children}
      {sized && grip}
    </Tag>
  )
}

/** The wheel scrolls the column under the pointer: when the pointer is over a part of it that doesn't
 *  scroll (its header, its composer, a gap), the column's own scroller moves. The page never does. */
export function useColumnWheel() {
  useEffect(() => {
    const scrolls = (el: Element, dy: number) => {
      const s = getComputedStyle(el).overflowY
      if (s !== 'auto' && s !== 'scroll') return false
      const h = el as HTMLElement
      return dy < 0 ? h.scrollTop > 0 : h.scrollTop + h.clientHeight < h.scrollHeight - 1
    }
    const on = (e: WheelEvent) => {
      if (e.ctrlKey || Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return
      const col = (e.target as Element | null)?.closest?.('.col')
      if (!col || !col.closest('.layout.wide .cols')) return
      // something under the pointer scrolls by itself: leave it to the browser
      for (let el = e.target as Element | null; el && el !== col; el = el.parentElement) if (scrolls(el, e.deltaY)) return
      // else the column's main scroller: the tallest one that can still move this way
      const best = [...col.querySelectorAll<HTMLElement>('.scroll, [data-col-scroll]')].filter((x) => x.offsetParent !== null && scrolls(x, e.deltaY)).sort((a, b) => b.clientHeight - a.clientHeight)[0]
      if (best) best.scrollTop += e.deltaMode === 1 ? e.deltaY * 32 : e.deltaY
    }
    // on the window: the row of columns mounts after sign-in, and a lazy screen later still
    window.addEventListener('wheel', on, { passive: true })
    return () => window.removeEventListener('wheel', on)
  }, [])
}
