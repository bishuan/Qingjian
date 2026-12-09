// Serves the pinned foliate-js submodule at /foliate/ in dev and copies it
// into the build output. foliate-js is loaded unbundled at runtime because it
// resolves its own assets (pdf.js worker, cmaps, fonts) relative to
// import.meta.url; bundling would break those URLs. Scripts stay same-origin,
// so the strict CSP (script-src 'self') still holds.
import { cpSync, existsSync, readFileSync, statSync } from 'node:fs'
import { dirname, extname, join, normalize, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

export const FOLIATE_DIR = normalize(join(dirname(fileURLToPath(import.meta.url)), '../../vendor/foliate-js'))
const SKIP = new Set([
  '.gitattributes',
  '.gitignore',
  'tests',
  'rollup',
  '.git',
  'node_modules',
  'reader.html',
  'reader.js',
  'rollup.config.js',
  'eslint.config.js',
  'package-lock.json',
])
const TYPES = {
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.bcmap': 'application/octet-stream',
  '.pfb': 'application/octet-stream',
  '.ttf': 'font/ttf',
  '.wasm': 'application/wasm',
  '.map': 'application/json',
}

/** @returns {import('vite').Plugin} */
export function foliate({ base = '/foliate/' } = {}) {
  let outDir = 'dist'
  return {
    name: 'qingjian-foliate',
    configResolved(cfg) {
      outDir = join(cfg.root, cfg.build.outDir)
      if (!existsSync(join(FOLIATE_DIR, 'view.js'))) {
        throw new Error('vendor/foliate-js is empty: run `git submodule update --init`')
      }
    },
    configureServer(server) {
      server.middlewares.use(base, (req, res, next) => {
        const rel = decodeURIComponent((req.url ?? '/').split('?')[0])
        const file = normalize(join(FOLIATE_DIR, rel))
        if (!file.startsWith(FOLIATE_DIR + sep) || !existsSync(file) || !statSync(file).isFile())
          return next()
        res.setHeader('Content-Type', TYPES[extname(file)] ?? 'application/octet-stream')
        res.end(readFileSync(file))
      })
    },
    closeBundle() {
      cpSync(FOLIATE_DIR, join(outDir, base), {
        recursive: true,
        filter: (src) => {
          const name = src.slice(FOLIATE_DIR.length + 1).split(sep)[0]
          return !SKIP.has(name) && !src.endsWith('.map')
        },
      })
    },
  }
}
