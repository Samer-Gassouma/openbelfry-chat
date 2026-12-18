// The community's name (belfry.json "name"), asked once and kept on the device, so every place
// shows the same name from the first paint; FALLBACK only until it was ever known.
import { useEffect, useState } from 'react'
import { setMailFrom } from '../core/mailfrom'
import { wellKnown } from '../core/wellknown'
import { BELFRY, THEME, setDomains } from '../config'

const KEY = 'belfry-community-name'
let communityName = (() => { try { return localStorage.getItem(KEY) ?? '' } catch { return '' } })()
let asked = false
const listeners = new Set<() => void>()
export function useCommunityName(fallback: string) {
  const [, bump] = useState(0)
  useEffect(() => {
    const l = () => bump((n) => n + 1)
    listeners.add(l)
    askBelfry()
    return () => { listeners.delete(l) }
  }, [])
  return communityName || fallback
}

/** belfry.json once per page (also at start, signed out: the belfry's names for the start screen). */
export function askBelfry() {
    if (!asked && THEME === 'belfry') {
      asked = true
      wellKnown(BELFRY.domain, 'belfry.json').then((r) => r.json()).then((j) => {
        if (j?.relays) setMailFrom(j.mail) // UI-91: where the codes come from
        setDomains(j?.domains) // the belfry's names, read here too: the start screen (signed out) shows the primary
        if (typeof j?.name !== 'string' || !j.name.trim()) { listeners.forEach((f) => f()); return }
        communityName = j.name.trim().slice(0, 60)
        try { localStorage.setItem(KEY, communityName) } catch { /* private mode */ }
        listeners.forEach((f) => f()) // every component showing it, not only the one that asked
      }).catch(() => {})
    }
}
