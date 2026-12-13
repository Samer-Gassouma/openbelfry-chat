import { useEffect, useState } from 'react'

import type qrcode from 'qrcode-generator'
type QrFn = typeof qrcode
let mod: QrFn | null = null
let pending: Promise<QrFn> | null = null

function loadQr(): Promise<QrFn> {
  return pending ??= import('qrcode-generator').then((m) => {
    const fn = ((m as unknown as { default?: QrFn }).default ?? m) as unknown as QrFn
    return (mod = fn)
  })
}

function makeSvg(fn: QrFn, value: string, cellSize: number): string {
  const q = fn(0, 'M')
  q.addData(value)
  q.make()
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(q.createSvgTag({ cellSize, margin: 2, scalable: true }))
}

/** Lazily loads `qrcode-generator` on first render so it stays out of the initial bundle. */
export function useQrSvg(value: string, cellSize = 6): string {
  const [src, setSrc] = useState(() => (value && mod ? makeSvg(mod, value, cellSize) : ''))
  useEffect(() => {
    if (!value) { setSrc(''); return }
    if (mod) { setSrc(makeSvg(mod, value, cellSize)); return }
    let live = true
    void loadQr().then((fn) => { if (live) setSrc(makeSvg(fn, value, cellSize)) })
    return () => { live = false }
  }, [value, cellSize])
  return src
}

export function QrImg({ value, alt, className, cellSize = 6 }: { value: string; alt: string; className?: string; cellSize?: number }) {
  const src = useQrSvg(value, cellSize)
  if (!src) return <div className={className} role="img" aria-label={alt} />
  return <img src={src} alt={alt} className={className} />
}
