import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { FOLIATE_DIR, foliate } from '@qingjian/reader/vite'

// The App bundles foliate-js into its reading page; the foliate() plugin's
// transform must give that bundle the same local fixes as the Web build.
describe('foliate-js patches in bundled builds', () => {
  const plugin = foliate({ copy: false }) as unknown as {
    transform(code: string, id: string): { code: string } | null
  }
  it('patches paginator.js when it is bundled', () => {
    const file = join(FOLIATE_DIR, 'paginator.js')
    const out = plugin.transform(readFileSync(file, 'utf8'), file)
    expect(out?.code).toContain('#loaded = false')
    expect(out?.code).toContain('if (!this.#view?.loaded) return')
  })
  it('leaves other foliate-js modules and our own code alone', () => {
    expect(plugin.transform('x', join(FOLIATE_DIR, 'view.js'))).toBeNull()
    expect(plugin.transform('x', '/elsewhere/paginator.js')).toBeNull()
  })
})
