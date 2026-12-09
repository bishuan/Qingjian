import { StyleSheet, View } from 'react-native'
import Svg, { Defs, RadialGradient, Rect, Stop } from 'react-native-svg'
import { usePalette } from '../theme'

/**
 * The ambient colour fields behind the glass (DRD §4.1): soft radial blobs at
 * the corners and the middle of the screen. `tint` (a cover colour) replaces
 * the warm blob on the shelf.
 */
export function Ambient({ tint }: { tint?: string | null }) {
  const p = usePalette()
  const blobs: [string, number, number, number][] = [
    [p.amb[0], 0.08, 0.12, 0.75],
    [tint ?? p.amb[1], 0.95, 0.38, 0.6],
    [p.amb[2], 0.2, 0.92, 0.7],
  ]
  return (
    <View style={[StyleSheet.absoluteFill, { backgroundColor: p.bg }]} pointerEvents="none">
      <Svg width="100%" height="100%">
        <Defs>
          {blobs.map(([color], i) => (
            <RadialGradient key={i} id={`amb${i}`} cx="50%" cy="50%" r="50%">
              <Stop offset="0" stopColor={solid(color)} stopOpacity={alpha(color) * (p.dark ? 0.9 : 0.55)} />
              <Stop offset="1" stopColor={solid(color)} stopOpacity={0} />
            </RadialGradient>
          ))}
        </Defs>
        {blobs.map(([, x, y, r], i) => (
          <Rect
            key={i}
            x={`${(x - r) * 100}%`}
            y={`${(y - r * 0.6) * 100}%`}
            width={`${r * 200}%`}
            height={`${r * 120}%`}
            fill={`url(#amb${i})`}
          />
        ))}
      </Svg>
    </View>
  )
}

const RGBA = /^rgba?\(([^)]+)\)$/

/** rgba(…) → rgb(…); hex passes through. */
export function solid(color: string): string {
  const m = RGBA.exec(color.replace(/\s/g, ''))
  if (!m) return color
  const [r, g, b] = m[1]!.split(',')
  return `rgb(${r},${g},${b})`
}

/** The alpha of an rgba(…) colour (1 for anything else). */
export function alpha(color: string): number {
  const m = RGBA.exec(color.replace(/\s/g, ''))
  const a = m ? Number(m[1]!.split(',')[3]) : NaN
  return Number.isFinite(a) ? a : 1
}
