import { SvgXml } from 'react-native-svg'
import { ICONS } from '../generated/icons'

/** A design-system line icon (24×24, 1.5 stroke) in `color`. */
export function Icon({ name, size = 24, color }: { name: string; size?: number; color: string }) {
  const xml = ICONS[name]
  if (!xml) return null
  return <SvgXml xml={xml} width={size} height={size} color={color} />
}
