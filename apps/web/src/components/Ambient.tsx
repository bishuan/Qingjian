import { useEffect, useState } from 'react'
import { useUI } from '../lib/store'

/** Soft colour fields behind the glass chrome (see `.ambient` in base.css). */
export function Ambient() {
  const tint = useUI((u) => u.ambientTint)
  return (
    <div
      className="ambient"
      aria-hidden="true"
      style={tint ? ({ ['--amb-cover' as string]: tint } as React.CSSProperties) : undefined}
    />
  )
}

/**
 * Average colour of a cover image, lifted toward the paper background so it
 * only ever tints the ambient light. Same-origin covers only; returns null
 * until it is known (or if the image cannot be read).
 */
export function useCoverTint(src: string | null | undefined, fallback: string | null) {
  const [tint, setTint] = useState<string | null>(null)
  useEffect(() => {
    if (!src) return
    let alive = true
    const img = new Image()
    img.decoding = 'async'
    img.onload = () => {
      try {
        const c = document.createElement('canvas')
        c.width = c.height = 8
        const ctx = c.getContext('2d', { willReadFrequently: true })
        if (!ctx) return
        ctx.drawImage(img, 0, 0, 8, 8)
        const d = ctx.getImageData(0, 0, 8, 8).data
        let r = 0
        let g = 0
        let b = 0
        for (let i = 0; i < d.length; i += 4) {
          r += d[i]!
          g += d[i + 1]!
          b += d[i + 2]!
        }
        const n = d.length / 4
        if (alive) setTint(soften([r / n, g / n, b / n]))
      } catch {
        // tainted canvas: keep the fallback
      }
    }
    img.src = src
    return () => {
      alive = false
    }
  }, [src])
  if (src) return tint ?? (fallback ? soften(hex(fallback)) : null)
  return fallback ? soften(hex(fallback)) : null
}

function hex(h: string): [number, number, number] {
  const v = h.replace('#', '')
  return [0, 2, 4].map((i) => parseInt(v.slice(i, i + 2), 16)) as [number, number, number]
}

/**
 * Keep the cover's hue, but lift it into a calm pastel band (S ≥ 35%, L ≈ 74%)
 * so a dark or greyish cover never muddies the light behind the glass.
 */
export function soften([r, g, b]: [number, number, number]): string {
  const [h, sat] = toHsl(r, g, b)
  const s2 = Math.min(0.55, Math.max(0.35, sat))
  return `hsla(${Math.round(h)}, ${Math.round(s2 * 100)}%, 74%, 0.5)`
}

function toHsl(r: number, g: number, b: number): [number, number, number] {
  r /= 255
  g /= 255
  b /= 255
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const l = (max + min) / 2
  if (max === min) return [170, 0, l] // greys lean celadon
  const d = max - min
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
  let h: number
  if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) * 60
  else if (max === g) h = ((b - r) / d + 2) * 60
  else h = ((r - g) / d + 4) * 60
  return [h, s, l]
}
