// The 54 design-system icons (24×24, 1.5 stroke, currentColor) from the
// prototype asset pack, inlined at build time.
const raw = import.meta.glob<string>('../assets/icons/*.svg', {
  query: '?raw',
  import: 'default',
  eager: true,
})

const icons: Record<string, string> = {}
for (const [path, svg] of Object.entries(raw)) {
  const name = path.match(/ic_([a-z0-9]+)\.svg$/)?.[1]
  if (name) icons[name] = svg.replace(/\swidth="24" height="24"/, '')
}

export type IconName = string

export function Icon({
  name,
  size = 24,
  label,
}: {
  name: IconName
  size?: 16 | 18 | 20 | 24 | 28
  label?: string
}) {
  const svg = icons[name]
  return (
    <span
      className={`ic${size === 24 ? '' : ` s${size}`}`}
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      dangerouslySetInnerHTML={{ __html: svg ?? '' }}
    />
  )
}
