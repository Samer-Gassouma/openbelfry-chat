// The living town (Branding canvas v18–v20, "The living town": branding/town-still(-dark), -packet;
// Xavier 15 Dec, WEB-34): the openbelfry.org pencil belfry drawn as ONE picture for the window's width.
// The row of eleven houses repeats left of the tower, each copy ending between two houses; the tower
// once, beside Today's widgets; its two right-hand houses, then the row again. The drawing's own
// network is cut off at the street: below it the app draws one (a Delaunay mesh on jittered points,
// fixed seed, every top node a house's door or the tower's foot), so no line ever ends in the air.
// The houses nearest the tower on its left belong to the 30 days' most active authors (most active
// nearest); an owner active in the last hour has a lit house. When an owner sends, their face rises
// over their house for ~4 s and a packet runs from their door along the network to the tower's foot,
// then up the tower to the cross (~1.2 s), where a ring shows. Reduced motion: the face only.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { all, useVersion } from '../core/store'
import { me } from '../core/sync'
import { displayName, group, groups, tasklist } from '../core/model'
import { isBelfryAdmin } from '../core/people'
import { ADMIN, MEMBER, roleById, roleOf } from '../core/roles'
import { Avatar, go } from './common'
import { preview } from './Mentions'
import { MessageIcon } from './icons'

// ---- the whole town (WEB-37, branding/town-full(-dark), town-profile(-dark)) ------------------
// ‹ on the main column (the first column) slides the columns away to the left (~250 ms) and the town
// fills the stage with a face over every owned house; a pill at the top left brings the column back.
let full: { title: string } | null = null
const fullSubs = new Set<() => void>()
export function setTownFull(on: boolean, title = '') { full = on ? { title } : null; for (const f of fullSubs) f() }
export const useTownFull = () => useSyncExternalStore((f) => { fullSubs.add(f); return () => { fullSubs.delete(f) } }, () => full)

/** On a wide screen (XL): ‹ in the main column's header, when it is the first column, shows the whole town. */
export function useTownBack(xl: boolean, routeKey: string) {
  useEffect(() => { setTownFull(false) }, [routeKey])
  useEffect(() => {
    if (!xl) return
    const on = (e: MouseEvent) => {
      const b = (e.target as Element | null)?.closest?.('button[aria-label="Back"]')
      const col = b?.closest('.col-main')
      if (!b || !col || !b.closest('.topbar') || col.parentElement?.querySelector(':scope > .col-list') || col.closest('dialog')) return
      e.preventDefault(); e.stopPropagation()
      setTownFull(true, (col.querySelector('.topbar h1')?.textContent || '').trim())
    }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape' && full) setTownFull(false) }
    document.addEventListener('click', on, true)
    document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('click', on, true); document.removeEventListener('keydown', esc) }
  }, [xl])
}

const ago = (s: number) => { const m = Math.max(1, Math.round((Date.now() / 1000 - s) / 60)); return m < 60 ? `${m} min ago` : `${Math.round(m / 60)} h ago` }
const day = (s: number) => { const d = new Date(s * 1000); return d.toDateString() === new Date().toDateString() ? d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : d.toLocaleDateString([], { weekday: 'short' }) }

/** The mini profile over a face: name, role, how active; their latest to-dos and activity; Message. */
function TownProfile({ pk, count, last, at, onClose }: { pk: string; count: number; last: number; at: { x: number; y: number }; onClose: () => void }) {
  const role = roleById(roleOf(pk) ?? (isBelfryAdmin(pk) ? ADMIN : MEMBER))?.label ?? 'Member'
  const active = Date.now() / 1000 - last < LIT_S
  const todos = groups().flatMap((g) => tasklist(g.id).tasks.filter((t) => !t.done && (t.assignee === pk || (!t.assignee && t.author === pk))).map((t) => ({ t, g }))).sort((a, b) => b.t.at - a.t.at).slice(0, 2)
  const acts = all(me()).filter((e) => e.pubkey === pk && e.kind === 9 && e.tags.some((t) => t[0] === 'h')).sort((a, b) => b.created_at - a.created_at).slice(0, 2)
  const W = 320
  const ref = useRef<HTMLDivElement>(null)
  const [h, setH] = useState(300)
  useLayoutEffect(() => { if (ref.current) setH(ref.current.offsetHeight) }, [pk])
  const left = Math.max(12, Math.min(at.x - W + 40, window.innerWidth - W - 12))
  const top = Math.max(12, at.y - h - 14)
  return (
    <div ref={ref} className="town-pop" role="dialog" aria-label={displayName(pk)} style={{ left, top, width: W }} onMouseLeave={onClose}>
      <div className="hd"><Avatar pubkey={pk} size={44} /><span><b>{displayName(pk)}</b>
        <small>{active && <i className="on" aria-hidden="true" />}{[active ? `Active ${ago(last)}` : '', role].filter(Boolean).join(' · ')}</small>
        <small>{count === 1 ? '1 message' : `${count} messages`} this month</small></span></div>
      {todos.length > 0 && <><h4>Latest to-dos</h4>{todos.map(({ t, g }) => <button key={t.id} type="button" className="ln" onClick={() => go(`c/${encodeURIComponent(g.id)}/todo/${encodeURIComponent(t.id)}`)}><i className="ring" />{t.title}<span className="t">{day(t.at)}</span></button>)}</>}
      {acts.length > 0 && <><h4>Latest activity</h4>{acts.map((e) => { const g = group(e.tags.find((t) => t[0] === 'h')![1]); return (
        <button key={e.id} type="button" className="ln" onClick={() => g && go('c/' + encodeURIComponent(g.id))}><MessageIcon /><span className="x">In {g ? (g.isPod || g.closed ? g.name : '#' + (g.name || g.id)) : 'a channel'}: “{preview(e.content)}”</span><span className="t">{day(e.created_at)}</span></button>) })}</>}
      {pk !== me() && <button type="button" className="mb" onClick={() => { onClose(); go('dm/' + encodeURIComponent('n:' + pk)) }}><MessageIcon />Message</button>}
    </div>
  )
}

/** Where the tower stands: its right edge this far from the stage's right (the widgets' 330 + 32 and air). */
export const TOWER_RIGHT = 378

// the image (public/belfry-pencil.webp, 1054 × 1492) at the boards' scale
const K = 1240 / 1492
const IW = 1054, IH = 1492
const STREET_I = 1168 // the street line in the image
const ROW = { x0: 8, x1: 698, y0: 1030 } // the row of 11 houses left of the tower (cut between two houses)
const ROW_C = [41, 106, 170, 237, 305, 370, 433, 497, 562, 624, 678] // their centres (image x)
const TWR = { x0: 697, x1: 938, y0: 200 } // the tower
const RGT = { x0: 938, x1: 1054 }; const RGT_C = [963, 1019] // its two right-hand houses
const OWNERS = 9
const DAY = 86400

// ---- the mesh ---------------------------------------------------------------------------------
type P = [number, number]
const rng = (seed: number) => () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
const dist = (a: P, b: P) => Math.hypot(a[0] - b[0], a[1] - b[1])

/** Bowyer–Watson: the edges of the Delaunay triangulation of PTS (a hundred-odd points). */
function delaunay(pts: P[]): [number, number][] {
  const n = pts.length
  const all = [...pts, [-1e5, -1e5], [1e5, -1e5], [0, 1e5]] as P[]
  const circ = (t: number[]) => {
    const [[ax, ay], [bx, by], [cx, cy]] = t.map((i) => all[i])
    const d = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by))
    if (Math.abs(d) < 1e-9) return [0, 0, 1e18]
    const ux = ((ax * ax + ay * ay) * (by - cy) + (bx * bx + by * by) * (cy - ay) + (cx * cx + cy * cy) * (ay - by)) / d
    const uy = ((ax * ax + ay * ay) * (cx - bx) + (bx * bx + by * by) * (ax - cx) + (cx * cx + cy * cy) * (bx - ax)) / d
    return [ux, uy, (ax - ux) ** 2 + (ay - uy) ** 2]
  }
  let tris: { v: number[]; c: number[] }[] = [{ v: [n, n + 1, n + 2], c: circ([n, n + 1, n + 2]) }]
  for (let i = 0; i < n; i++) {
    const [px, py] = all[i]
    const bad = tris.filter((t) => (px - t.c[0]) ** 2 + (py - t.c[1]) ** 2 < t.c[2])
    const edges = new Map<string, number>()
    for (const t of bad) for (const [a, b] of [[t.v[0], t.v[1]], [t.v[1], t.v[2]], [t.v[2], t.v[0]]]) { const k = a < b ? a + ',' + b : b + ',' + a; edges.set(k, (edges.get(k) ?? 0) + 1) }
    tris = tris.filter((t) => !bad.includes(t))
    for (const [k, c] of edges) if (c === 1) { const [a, b] = k.split(',').map(Number); const v = [a, b, i]; tris.push({ v, c: circ(v) }) }
  }
  const out = new Map<string, [number, number]>()
  for (const t of tris) {
    if (Math.max(...t.v) >= n) continue
    for (const [a, b] of [[t.v[0], t.v[1]], [t.v[1], t.v[2]], [t.v[2], t.v[0]]]) out.set(a < b ? a + ',' + b : b + ',' + a, a < b ? [a, b] : [b, a])
  }
  return [...out.values()]
}

/** The town for a stage W wide whose street line is at G: the picture's pieces, the houses, the mesh. */
export function layout(w: number, G: number) {
  const Y = (iy: number) => G - (STREET_I - iy) * K
  const tr = w - TOWER_RIGHT, tl = tr - (TWR.x1 - TWR.x0) * K
  const rowW = (ROW.x1 - ROW.x0) * K
  const pieces: { x: number; y: number; w: number; h: number; vb: string }[] = []
  const left: P[] = [] // house doors left of the tower, nearest first: owners take them in order
  const right: P[] = []
  const rowH = (STREET_I - ROW.y0) * K
  for (let x1 = tl; x1 > -rowW; x1 -= rowW) {
    const x0 = x1 - rowW
    pieces.push({ x: x0, y: Y(ROW.y0), w: rowW, h: rowH, vb: `${ROW.x0} ${ROW.y0} ${ROW.x1 - ROW.x0} ${STREET_I - ROW.y0}` })
    for (const c of [...ROW_C].reverse()) { const cx = x0 + (c - ROW.x0) * K; if (cx > 10) left.push([cx, G]) }
  }
  const rw = (RGT.x1 - RGT.x0) * K
  pieces.push({ x: tr, y: Y(ROW.y0), w: rw, h: rowH, vb: `${RGT.x0} ${ROW.y0} ${RGT.x1 - RGT.x0} ${STREET_I - ROW.y0}` })
  for (const c of RGT_C) right.push([tr + (c - RGT.x0) * K, G])
  for (let x0 = tr + rw; x0 < w; x0 += rowW) {
    pieces.push({ x: x0, y: Y(ROW.y0), w: rowW, h: rowH, vb: `${ROW.x0} ${ROW.y0} ${ROW.x1 - ROW.x0} ${STREET_I - ROW.y0}` })
    for (const c of ROW_C) { const cx = x0 + (c - ROW.x0) * K; if (cx < w - 10) right.push([cx, G]) }
  }
  pieces.push({ x: tl, y: Y(TWR.y0), w: tr - tl, h: (STREET_I - TWR.y0) * K, vb: `${TWR.x0} ${TWR.y0} ${TWR.x1 - TWR.x0} ${STREET_I - TWR.y0}` })
  // the mesh: doors and five points on the tower's foot on top, jittered points in a band 22–92 px below
  const foot: P[] = [0, 1, 2, 3, 4].map((i) => [tl + 4 + (i * (tr - tl - 8)) / 4, G])
  const doors = [...left, ...right]
  const pts: P[] = [...doors, ...foot]
  const top = pts.length
  const r = rng(11)
  for (let x = -30; x < w + 40;) {
    x += 48 + r() * 44
    pts.push([x, G + 22 + r() * 30])
    if (r() < 0.8) pts.push([x + (r() * 48 - 24), G + 60 + r() * 32])
  }
  const edges = delaunay(pts).filter(([a, b]) => !(a < top && b < top) && dist(pts[a], pts[b]) < 150)
  const goal = doors.length + 2 // the tower's middle foot node
  const cx = (tl + tr) / 2
  /** A packet's way from door I: the shortest path to the tower's foot, then straight up to the cross. */
  const path = (i: number): P[] => {
    const adj = new Map<number, [number, number][]>()
    for (const [a, b] of edges) { const d = dist(pts[a], pts[b]); (adj.get(a) ?? adj.set(a, []).get(a)!).push([b, d]); (adj.get(b) ?? adj.set(b, []).get(b)!).push([a, d]) }
    const dd = new Map<number, number>([[i, 0]]), prev = new Map<number, number>(), open = new Set([i]), done = new Set<number>()
    while (open.size) {
      let u = -1, best = Infinity
      for (const o of open) if ((dd.get(o) ?? Infinity) < best) { best = dd.get(o)!; u = o }
      open.delete(u); done.add(u)
      if (u === goal) break
      for (const [v, w2] of adj.get(u) ?? []) if (!done.has(v) && best + w2 < (dd.get(v) ?? Infinity)) { dd.set(v, best + w2); prev.set(v, u); open.add(v) }
    }
    if (!prev.has(goal)) return [pts[i], [cx, G], [cx, Y(250)]]
    const seq = [goal]
    while (seq[seq.length - 1] !== i) seq.push(prev.get(seq[seq.length - 1])!)
    return [...seq.reverse().map((k) => pts[k]), [cx, Y(900)], [cx, Y(560)], [cx, Y(300)], [cx, Y(250)]]
  }
  return { pieces, left, pts, edges, path, roof: Y(1074), houseTop: Y(1040), cross: [cx, Y(250)] as P, tl, tr }
}

// ---- who lives there -------------------------------------------------------------------------
// what people send in channels and groups (messages, threads, comments, reactions, to-dos, events, polls)
const SENT = new Set([7, 9, 10, 11, 12, 1068, 1111, 2100, 2101, 2102, 2103, 8572, 31922, 31923])
const sent = (e: { kind: number; tags: string[][] }) => SENT.has(e.kind) && e.tags.some((t) => t[0] === 'h')

/** The 30 days' most active authors, most active first, with when each last sent. */
export function townOwners(now = Math.floor(Date.now() / 1000)): { pubkey: string; count: number; last: number }[] {
  const m = new Map<string, { pubkey: string; count: number; last: number }>()
  for (const e of all(me())) {
    if (e.created_at < now - 30 * DAY || !sent(e)) continue
    const o = m.get(e.pubkey) ?? m.set(e.pubkey, { pubkey: e.pubkey, count: 0, last: 0 }).get(e.pubkey)!
    o.count++; o.last = Math.max(o.last, e.created_at)
  }
  return [...m.values()].sort((a, b) => b.count - a.count || b.last - a.last).slice(0, OWNERS)
}

const media = (q: string) => typeof matchMedia === 'function' && matchMedia(q).matches
function useMedia(q: string) {
  const [on, set] = useState(() => media(q))
  useEffect(() => { if (typeof matchMedia !== 'function') return; const m = matchMedia(q); const f = () => set(m.matches); m.addEventListener('change', f); return () => m.removeEventListener('change', f) }, [q])
  return on
}

const PACKET_MS = 1200, RING_MS = 700, FACE_MS = 4000, LIT_S = 3600

/** Where a packet is at F (0…1) along PTS, and the points it has passed. */
function along(pts: P[], f: number): { at: P; trail: P[] } {
  const L = pts.slice(1).map((p, i) => dist(pts[i], p))
  let t = f * L.reduce((a, b) => a + b, 0)
  for (let i = 0; i < L.length; i++) {
    if (t <= L[i]) { const k = L[i] ? t / L[i] : 0; const a = pts[i], b = pts[i + 1]; return { at: [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k], trail: pts.slice(0, i + 1) } }
    t -= L[i]
  }
  return { at: pts[pts.length - 1], trail: pts }
}

/** The pencil town across the stage (FACES: 'all' on the full town, WEB-37; else only who just sent). */
/** FACES: Today alone (no column over the drawing) keeps a face over every owned house, as the whole
 *  town does (Xavier, 17 Dec: "I don't see anymore the avatars of active people on the backdrop"). */
export function Backdrop({ faces: facesOn = false }: { faces?: boolean } = {}) {
  const v = useVersion()
  const whole = useTownFull()
  const faces: 'sender' | 'all' = whole || facesOn ? 'all' : 'sender'
  const [pop, setPop] = useState<{ pk: string; at: { x: number; y: number } } | null>(null)
  useEffect(() => { if (!whole && !facesOn) setPop(null) }, [whole, facesOn])
  const onFace = (pk: string, at: { x: number; y: number }) => setPop({ pk, at })
  const hi = pop?.pk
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
  const G = h - 119 // the street line: the band of the network below it, as the boards
  const L = useMemo(() => (w > 0 ? layout(w, G) : null), [w, G])
  const dark = useMedia('(prefers-color-scheme: dark)')
  const still = useMedia('(prefers-reduced-motion: reduce)')
  // owners, counted again at most once a minute (or when the town is first drawn)
  const [minute, setMinute] = useState(() => Math.floor(Date.now() / 60000))
  useEffect(() => { const t = setInterval(() => setMinute(Math.floor(Date.now() / 60000)), 30_000); return () => clearInterval(t) }, [])
  const owners = useMemo(() => townOwners(), [minute, L !== null]) // eslint-disable-line react-hooks/exhaustive-deps
  // packets: what an owner sends from now on
  const since = useRef(Math.floor(Date.now() / 1000))
  const recount = useRef(-1)
  const shown = useRef(new Set<string>())
  const [sends, setSends] = useState<{ id: string; pubkey: string; t0: number }[]>([])
  useEffect(() => {
    const mine = new Set(owners.map((o) => o.pubkey))
    const all2 = all(me()).filter((e) => e.created_at >= since.current && !shown.current.has(e.id) && sent(e) && !e.pending)
    // someone not counted yet sent: count again first (a new neighbour may take a house)
    if (all2.some((e) => !mine.has(e.pubkey)) && recount.current !== v) { recount.current = v; setMinute((m) => m + 1e-6); return }
    const fresh = all2.filter((e) => mine.has(e.pubkey))
    for (const e of all2) shown.current.add(e.id)
    if (!fresh.length) return
    const t0 = performance.now()
    setSends((s) => [...s.filter((x) => t0 - x.t0 < FACE_MS), ...fresh.slice(0, 6).map((e, i) => ({ id: e.id, pubkey: e.pubkey, t0: t0 + i * 150 }))])
  }, [v, owners])
  const [now, setNow] = useState(() => performance.now())
  useEffect(() => {
    if (!sends.length) return
    let raf = 0
    const tick = () => {
      const t = performance.now()
      setNow(t)
      if (sends.some((s) => t - s.t0 < FACE_MS)) raf = requestAnimationFrame(tick)
      else setSends([])
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [sends])
  const href = `${import.meta.env.BASE_URL}belfry-pencil.webp`
  if (!L) return <div className="backdrop" ref={ref} aria-hidden="true" />
  const nowS = Math.floor(Date.now() / 1000)
  const rank = new Map(owners.map((o, i) => [o.pubkey, i]))
  const houseOf = (pk: string) => { const i = rank.get(pk); return i === undefined || i >= L.left.length ? undefined : L.left[i] }
  const lit = owners.filter((o) => nowS - o.last < LIT_S && houseOf(o.pubkey))
  const hw = 52 * K, hTop = L.houseTop, hH = G - hTop
  const live = sends.filter((s) => now - s.t0 < FACE_MS && now >= s.t0)
  const faceList = faces === 'all' ? owners.filter((o) => houseOf(o.pubkey)).map((o) => o.pubkey) : [...new Set(live.map((s) => s.pubkey))].filter((pk) => houseOf(pk)) // (someone who just wrote and has no house yet: a first message, or more people than houses. Without this the whole app went down: Firefox, votc, 19 Dec)
  const faceSize = (pk: string) => (faces === 'all' ? 40 - (rank.get(pk) ?? 0) * 2.2 : 36)
  const mesh = L.edges.map(([a, b]) => `M${L.pts[a][0].toFixed(1)} ${L.pts[a][1].toFixed(1)}L${L.pts[b][0].toFixed(1)} ${L.pts[b][1].toFixed(1)}`).join('')
  return (
    <div className={'backdrop town' + (whole ? ' full' : faces === 'all' ? ' faces' : '')} ref={ref} aria-hidden={faces === 'all' ? undefined : true}>
      <svg className="glow" width={w} height={h} viewBox={`0 0 ${w} ${h}`}>
        <defs>
          <radialGradient id="town-glow"><stop offset="0" stopColor={dark ? '#FFC861' : '#FFE29A'} stopOpacity={dark ? 0.55 : 0.75} /><stop offset="1" stopColor={dark ? '#FFC861' : '#FFE29A'} stopOpacity="0" /></radialGradient>
          {/* dark: the house's own body stays dark (its lines take the amber, .litover); the glow is around it */}
          {dark && <filter id="town-soft" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="7" /></filter>}
          {dark && <mask id="town-glow-cut"><rect width={w} height={h} fill="#fff" />{lit.map((o) => { const [x] = houseOf(o.pubkey)!; return <rect key={o.pubkey} x={x - hw / 2 + 3} y={hTop + hH * 0.34} width={hw - 6} height={hH * 0.66} rx={6} fill="#000" filter="url(#town-soft)" /> })}</mask>}
        </defs>
        {lit.map((o) => { const [x] = houseOf(o.pubkey)!; return <ellipse key={o.pubkey} cx={x} cy={G - hH * (dark ? 0.45 : 0.4)} rx={hw * (dark ? 1.5 : 1.3)} ry={hH * (dark ? 1.1 : 0.95)} fill="url(#town-glow)" mask={dark ? 'url(#town-glow-cut)' : undefined} /> })}
      </svg>
      <svg className="art" width={w} height={h} viewBox={`0 0 ${w} ${h}`}>
        <defs>
          <filter id="bf-dark" colorInterpolationFilters="sRGB"><feComponentTransfer><feFuncR type="linear" slope="-0.839216" intercept="0.905882" /><feFuncG type="linear" slope="-0.835294" intercept="0.909804" /><feFuncB type="linear" slope="-0.82745" intercept="0.917647" /></feComponentTransfer></filter>
        </defs>
        {L.pieces.map((p, i) => <svg key={i} x={p.x} y={p.y} width={p.w} height={p.h} viewBox={p.vb} overflow="hidden" preserveAspectRatio="none"><image href={href} width={IW} height={IH} /></svg>)}
      </svg>
      <svg className="litover" width={w} height={h} viewBox={`0 0 ${w} ${h}`}>
        <defs>
          <radialGradient id="town-win" cy=".6" r=".7"><stop offset="0" stopColor="#F5B841" stopOpacity=".55" /><stop offset=".75" stopColor="#F5B841" stopOpacity=".3" /><stop offset="1" stopColor="#F5B841" stopOpacity="0" /></radialGradient>
        </defs>
        {lit.map((o) => { const [x] = houseOf(o.pubkey)!; return <rect key={o.pubkey} className="lit" x={x - hw / 2} y={hTop + hH * 0.3} width={hw} height={hH * 0.66} rx={3} fill={dark ? '#FFC861' : 'url(#town-win)'} opacity={dark ? 0.95 : 1} /> })}
      </svg>
      <svg className="over" width={w} height={h} viewBox={`0 0 ${w} ${h}`}>
        <path className="mesh" d={mesh} />
        <g className="nodes">{L.pts.map((p, i) => <circle key={i} cx={p[0]} cy={p[1]} r={2.3} />)}</g>
        {!still && live.map((s) => {
          const at = houseOf(s.pubkey)
          if (!at) return null
          const f = (now - s.t0) / PACKET_MS
          const pts = L.path(L.left.indexOf(at))
          if (f >= 1) return now - s.t0 < PACKET_MS + RING_MS ? <g key={s.id} className="ring"><circle cx={L.cross[0]} cy={L.cross[1]} r={16} /><circle cx={L.cross[0]} cy={L.cross[1]} r={27} className="r2" /></g> : null
          const { at: [px, py], trail } = along(pts, f)
          return <g key={s.id} className="packet"><polyline points={[...trail, [px, py]].map((p) => p.join(',')).join(' ')} /><circle cx={px} cy={py} r={12} className="halo" /><rect x={px - 5} y={py - 5} width={10} height={10} rx={2} /></g>
        })}
        {faceList.map((pk) => { const [x] = houseOf(pk)!; const s = faceSize(pk); const cy = L.roof - s / 2 - 16; return <line key={pk} className="tie" x1={x} y1={cy + s / 2 + 2} x2={x} y2={L.roof + 4} /> })}
      </svg>
      {faceList.map((pk) => {
        const [x] = houseOf(pk)!
        const s = faceSize(pk)
        const cy = L.roof - s / 2 - 16
        const style = { left: x - s / 2 - 2, top: cy - s / 2 - 2 }
        return faces === 'all'
          ? <button key={pk} type="button" className={'town-face' + (hi === pk ? ' hi' : '')} style={style} aria-label={displayName(pk)} data-pk={pk}
              onMouseEnter={(e) => onFace?.(pk, { x: e.currentTarget.getBoundingClientRect().left + s / 2, y: e.currentTarget.getBoundingClientRect().top })}
              onClick={(e) => onFace?.(pk, { x: e.currentTarget.getBoundingClientRect().left + s / 2, y: e.currentTarget.getBoundingClientRect().top })}><Avatar pubkey={pk} size={s} /></button>
          : <span key={pk} className="town-face rise" style={style}><Avatar pubkey={pk} size={s} /></span>
      })}
      {whole && <button type="button" className="town-pill" onClick={() => setTownFull(false)}><span aria-hidden="true">‹</span>{whole.title || 'Back'}</button>}
      {pop && (() => { const o = owners.find((x) => x.pubkey === pop.pk); return o ? <TownProfile pk={o.pubkey} count={o.count} last={o.last} at={pop.at} onClose={() => setPop(null)} /> : null })()}
    </div>
  )
}
