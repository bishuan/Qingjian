import { useId } from 'react'
import logoArt from '../assets/brand/logo-256.png'

/**
 * 青简 app icon. Above 40px it is the frosted-glass art (hand + brush over an
 * open book); at small sizes that detail turns to mush, so we draw the
 * simplified mark (assets/brand/mark.svg) on the celadon gradient instead.
 */
export function Logo({ size = 88 }: { size?: number }) {
  const id = useId()
  if (size > 40) {
    return (
      <span className="logo" style={{ width: size, height: size }}>
        <img src={logoArt} alt="" width={size} height={size} draggable={false} />
      </span>
    )
  }
  const g = `qj-logo-${id}`
  return (
    <span className="logo" style={{ width: size, height: size }}>
      <svg viewBox="0 0 64 64" aria-hidden="true">
        <defs>
          <linearGradient id={g} x1="0.12" y1="0" x2="0.88" y2="1">
            <stop offset="0" stopColor="#A8D8CC" />
            <stop offset="0.52" stopColor="#6DB0A5" />
            <stop offset="1" stopColor="#4A948B" />
          </linearGradient>
        </defs>
        <rect height="64" width="64" rx="14.5" fill={`url(#${g})`} />
        <path d="M8 38.6c7.4-2.9 15-2.5 22.7 1.4v10.6c-7.7-3.7-15.3-4-22.7-1.3z" fill="#fff" />
        <path
          d="M56 38.6c-7.4-2.9-15-2.5-22.7 1.4v10.6c7.7-3.7 15.3-4 22.7-1.3z"
          fill="#fff"
          fillOpacity=".8"
        />
        <path d="M46.6 9.2 38.6 22.8" stroke="#fff" strokeWidth="5" strokeLinecap="round" />
        <path
          d="M35.2 25.2a2.6 2.6 0 0 1 4.4 2.6c.6 4.4-4.6 10-12.1 13.2 2.9-4.9 3.3-11.3 7.7-15.8z"
          fill="#fff"
          stroke="#62A99E"
          strokeWidth="1.3"
          paintOrder="stroke"
        />
      </svg>
    </span>
  )
}
