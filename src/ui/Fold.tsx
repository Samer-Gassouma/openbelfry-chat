// MSG-111: a message folded at its `---` line (lib/fold.ts). The caller draws the head, then (open) the thin rule
// and the rest, and puts `more` where "Show more" belongs: after the message's pictures.
import { useState, type ReactNode } from 'react'
import { foldAt } from '../lib/fold'

export function useFold(text: string): { head: string; rest: string; open: boolean; more: ReactNode } | null {
  const [open, setOpen] = useState(false)
  const f = foldAt(text)
  if (!f) return null
  return { ...f, open, more: <button type="button" className="fold-more" aria-expanded={open} onClick={(e) => { e.stopPropagation(); setOpen(!open) }}>{open ? 'Show less' : 'Show more'}</button> }
}
export const FoldRule = () => <hr className="fold-rule" />
