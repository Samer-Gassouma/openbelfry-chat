// The wide screen's stage (Branding canvas, branding/wide-a, -split, -today-0…3, -today-dark; Xavier,
// 15 Dec): from 1100 px the columns sit left against the sidebar, each at its own width (a list 380,
// the item 720, its thread 420), on the openbelfry.org pencil belfry. The drawing never moves: the
// street of houses repeats across the whole width, the tower stands at the right (next to Today's
// widgets when they show); columns simply cover it. A community can turn it off (branding.background
// "none": the plain page).
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'

// the drawing (public/belfry-pencil.webp, 1054 × 1492), drawn at the boards' scale: 876 × 1240
const IMG = { w: 876, h: 1240 }
// the street (houses and their network) to repeat: x 0…579.3, y 856…1080.4 of the drawn image
const STREET = { x: 0, y: 856, w: 579.3, h: 224.4 }
// the tower: x 579.3…779.6, y 166.2…1080.4
const TOWER = { x: 579.3, y: 166.2, w: 200.3, h: 914.2 }
/** Where the tower stands: its right edge this far from the stage's right (the boards: 378 px, the
 *  widgets' 330 + 32 and a little air). */
export const TOWER_RIGHT = 378

/** The pencil belfry across the stage: the street tiled, the tower placed on it (openbelfry.org's way). */
export function Backdrop() {
  const ref = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ w: 0, h: 0 })
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const on = () => setSize({ w: el.clientWidth, h: el.clientHeight })
    on()
    const ro = new ResizeObserver(on)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const { w, h } = size
  const base = h - 10 // the street's bottom, 10 px above the stage's bottom
  const sy = base - STREET.h // the street's top on the stage
  const tx = Math.max(0, w - TOWER_RIGHT - TOWER.w) // the tower's left on the stage
  const href = `${import.meta.env.BASE_URL}belfry-pencil.webp`
  return (
    <div className="backdrop" ref={ref} aria-hidden="true">
      {w > 0 && (
        <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`}>
          <defs>
            <filter id="bf-dark" colorInterpolationFilters="sRGB"><feComponentTransfer><feFuncR type="linear" slope="-0.839216" intercept="0.905882" /><feFuncG type="linear" slope="-0.835294" intercept="0.909804" /><feFuncB type="linear" slope="-0.843137" intercept="0.933333" /></feComponentTransfer></filter>
            <pattern id="bf-street" x={0} y={sy} width={STREET.w} height={STREET.h} patternUnits="userSpaceOnUse">
              <image href={href} x={-STREET.x} y={-STREET.y} width={IMG.w} height={IMG.h} />
            </pattern>
            <clipPath id="bf-tower"><rect x={tx} y={base - TOWER.h} width={TOWER.w} height={TOWER.h} /></clipPath>
          </defs>
          <rect x={0} y={sy} width={tx} height={STREET.h} fill="url(#bf-street)" />
          <rect x={tx + TOWER.w} y={sy} width={Math.max(0, w - tx - TOWER.w)} height={STREET.h} fill="url(#bf-street)" />
          <g clipPath="url(#bf-tower)"><image href={href} x={tx - TOWER.x} y={base - TOWER.h - TOWER.y} width={IMG.w} height={IMG.h} /></g>
        </svg>
      )}
    </div>
  )
}

// ---- columns ----------------------------------------------------------------------------------
// Finder-like (branding/wide-split): what you open from a list (Calendar, Groups, Messages, Mentions,
// To-dos, Events) opens to its right and the list stays as a 380 column. What you open from the
// sidebar or Today's widgets starts again from the left. ‹ goes back as before (the list is the
// item's way back).

/** A list place: shown alone as the main column, as the 380 column once something opens from it. */
export function isListRoute(r: string[]): boolean {
  const [s = '', a] = r
  return (s === 'calendar' || s === 'groups' || s === 'todos' || s === 'mentions') || (s === 'dm' && !a) || (s === 'events' && !a)
}
/** Something a list opens: a channel or group, an event, a conversation, a person, a to-do. */
export function isItemRoute(r: string[]): boolean {
  const [s = '', a] = r
  return !!a && (s === 'c' || s === 'events' || s === 'cal' || s === 'u' || (s === 'dm' && a !== 'requests' && a !== 'unlock'))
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
