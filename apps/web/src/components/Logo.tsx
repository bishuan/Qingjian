export function Logo({ size = 88 }: { size?: number }) {
  return (
    <div className="logo" style={{ width: size, height: size, borderRadius: size / 4 }}>
      <svg viewBox="0 0 52 52" aria-hidden="true">
        <rect x="11" y="9" width="8" height="34" rx="4" fill="#fff" />
        <rect x="22" y="9" width="8" height="34" rx="4" fill="#fff" fillOpacity=".82" />
        <rect x="33" y="9" width="8" height="34" rx="4" fill="#fff" fillOpacity=".64" />
        <path d="M8 20h36M8 32h36" stroke="#2C47B5" strokeWidth="1.6" />
      </svg>
    </div>
  )
}
