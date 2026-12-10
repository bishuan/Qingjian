/**
 * foliate-js uses Object.groupBy / Map.groupBy (Chrome 117, Safari 17.4).
 * Android System WebView on older devices and emulators lacks them, which
 * breaks EPUB metadata parsing. Side-effect module: import it before
 * foliate-js is loaded.
 */
type KeyFn<T, K> = (item: T, index: number) => K

const O = Object as unknown as {
  groupBy?: <T, K extends PropertyKey>(items: Iterable<T>, fn: KeyFn<T, K>) => Partial<Record<K, T[]>>
}
if (typeof O.groupBy !== 'function') {
  Object.defineProperty(Object, 'groupBy', {
    configurable: true,
    writable: true,
    value<T, K extends PropertyKey>(items: Iterable<T>, fn: KeyFn<T, K>) {
      const out = Object.create(null) as Record<K, T[]>
      let i = 0
      for (const item of items) {
        const k = fn(item, i++)
        ;(out[k] ??= []).push(item)
      }
      return out
    },
  })
}

const M = Map as unknown as {
  groupBy?: <T, K>(items: Iterable<T>, fn: KeyFn<T, K>) => Map<K, T[]>
}
if (typeof M.groupBy !== 'function') {
  Object.defineProperty(Map, 'groupBy', {
    configurable: true,
    writable: true,
    value<T, K>(items: Iterable<T>, fn: KeyFn<T, K>) {
      const out = new Map<K, T[]>()
      let i = 0
      for (const item of items) {
        const k = fn(item, i++)
        const list = out.get(k)
        if (list) list.push(item)
        else out.set(k, [item])
      }
      return out
    },
  })
}

export {}
