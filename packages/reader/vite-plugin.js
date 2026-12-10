// Serves the pinned foliate-js submodule at /foliate/ in dev and copies it
// into the build output. foliate-js is loaded unbundled at runtime because it
// resolves its own assets (pdf.js worker, cmaps, fonts) relative to
// import.meta.url; bundling would break those URLs. Scripts stay same-origin,
// so the strict CSP (script-src 'self') still holds.
//
// foliate-js vendors pdf.js without its WebAssembly decoders, so scanned PDFs
// (JPEG 2000 / JBIG2 images) and CMYK colour profiles would not render. The
// matching pdfjs-dist release supplies them at <base>vendor/pdfjs/{wasm,iccs}/.
import { cpSync, existsSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, extname, join, normalize, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
export const FOLIATE_DIR = normalize(join(HERE, 'vendor/foliate-js'))
const PDFJS_DIST = dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json'))
/** Extra pdf.js assets: URL path under the foliate base → directory on disk. */
const PDFJS_EXTRAS = {
  'vendor/pdfjs/wasm': join(PDFJS_DIST, 'wasm'),
  'vendor/pdfjs/iccs': join(PDFJS_DIST, 'iccs'),
  // For engines without Promise.withResolvers / Map#getOrInsertComputed (see pdf.ts).
  'vendor/pdfjs-legacy': join(PDFJS_DIST, 'legacy/build'),
}

/**
 * Local fixes to the pinned foliate-js, applied when its files are served or
 * copied (the submodule itself stays pristine). Each entry is an exact
 * find → replace; a find that no longer matches fails loudly, so bumping the
 * pin forces a review of every patch.
 */
export const FOLIATE_PATCHES = {
  'paginator.js': [
    // A new View replaces the old one before its iframe has loaded. A resize of
    // the paginator in that window (e.g. the reader relayout when switching
    // books) calls render(), which styles doc.documentElement / doc.body of a
    // document still being parsed: "Cannot destructure property 'style' of
    // 'el' as it is null". Rendering before load is pointless anyway; the load
    // handler renders with the real layout.
    [
      '    #layout = {}\n    constructor({ container, onExpand }) {',
      '    #layout = {}\n    #loaded = false\n    constructor({ container, onExpand }) {',
    ],
    [
      "                this.#iframe.style.display = 'block'\n                this.render(layout)",
      "                this.#iframe.style.display = 'block'\n                this.#loaded = true\n                this.render(layout)",
    ],
    [
      '    render(layout) {\n        if (!layout) return',
      '    render(layout) {\n        if (!layout || !this.#loaded) return',
    ],
    [
      '    expand() {\n        const { documentElement } = this.document',
      '    expand() {\n        if (!this.#loaded) return\n        const { documentElement } = this.document',
    ],
    [
      '    get document() {\n        return this.#iframe.contentDocument\n    }\n    async load(',
      '    get document() {\n        return this.#iframe.contentDocument\n    }\n    get loaded() {\n        return this.#loaded\n    }\n    async load(',
    ],
    // The same window hits the Paginator itself: render() → #scrollToAnchor →
    // #afterScroll walks doc.body ("createTreeWalker … parameter 1 is not of
    // type 'Node'"), and getBackground() reads doc.body's computed style. All of
    // these run again once the new View has loaded (#display scrolls to the
    // anchor, setStyles re-reads the background), so skipping them is safe.
    [
      '    render() {\n        if (!this.#view) return',
      '    render() {\n        if (!this.#view?.loaded) return',
    ],
    [
      '    #afterScroll(reason) {\n        const range',
      '    #afterScroll(reason) {\n        if (!this.#view?.loaded) return\n        const range',
    ],
    ['const getBackground = doc => {\n', "const getBackground = doc => {\n    if (!doc?.body) return ''\n"],
    [
      '            if (!this.#view) return\n            this.#background.style.background = getBackground(this.#view.document)',
      '            if (!this.#view?.loaded) return\n            this.#background.style.background = getBackground(this.#view.document)',
    ],
    [
      '        requestAnimationFrame(() =>\n            this.#background.style.background = getBackground(this.#view.document))',
      '        requestAnimationFrame(() => {\n            if (this.#view?.loaded) this.#background.style.background = getBackground(this.#view.document)\n        })',
    ],
    // An embedder can take over loading a section into its iframe: the
    // Android App's reading page does when the blob: frames of its file://
    // page turn out cross-origin (apps/mobile/reader-web/frames.ts).
    [
      '            }, { once: true })\n            this.#iframe.src = src\n',
      '            }, { once: true })\n            if (globalThis.__foliateLoadFrame) globalThis.__foliateLoadFrame(this.#iframe, src)\n            else this.#iframe.src = src\n',
    ],
  ],
  'fixed-layout.js': [
    [
      '            }, { once: true })\n            iframe.src = src\n',
      '            }, { once: true })\n            if (globalThis.__foliateLoadFrame) globalThis.__foliateLoadFrame(iframe, src)\n            else iframe.src = src\n',
    ],
  ],
}

/** Applies FOLIATE_PATCHES[rel] to `source`; throws if a patch does not apply. */
export function patchFoliate(rel, source) {
  let out = source
  for (const [find, replace] of FOLIATE_PATCHES[rel] ?? []) {
    if (out.split(find).length !== 2) throw new Error(`foliate-js patch no longer applies to ${rel}: ${find}`)
    out = out.replace(find, () => replace)
  }
  return out
}

/** Fails the build when pdfjs-dist does not match the pdf.js inside foliate-js. */
function checkPDFJSVersion() {
  const vendored = /pdfjsVersion = ([\d.]+)/.exec(
    readFileSync(join(FOLIATE_DIR, 'vendor/pdfjs/pdf.mjs'), 'utf8'),
  )?.[1]
  const dist = JSON.parse(readFileSync(join(PDFJS_DIST, 'package.json'), 'utf8')).version
  if (vendored !== dist) {
    throw new Error(
      `pdfjs-dist ${dist} does not match the pdf.js ${vendored} vendored by foliate-js; pin pdfjs-dist@${vendored}`,
    )
  }
}

/** Maps a URL path under the foliate base to a file on disk, or null. */
function resolveAsset(rel) {
  for (const [prefix, dir] of Object.entries(PDFJS_EXTRAS)) {
    if (rel.startsWith(`/${prefix}/`)) {
      const file = normalize(join(dir, rel.slice(prefix.length + 2)))
      return file.startsWith(dir + sep) ? file : null
    }
  }
  const file = normalize(join(FOLIATE_DIR, rel))
  return file.startsWith(FOLIATE_DIR + sep) ? file : null
}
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
  '.icc': 'application/vnd.iccprofile',
  '.map': 'application/json',
}

/**
 * @param {{ base?: string, copy?: boolean }} [opts] `copy: false` for builds
 *   that bundle foliate-js (patched by `transform`) instead of shipping it.
 * @returns {import('vite').Plugin}
 */
export function foliate({ base = '/foliate/', copy = true } = {}) {
  let outDir = 'dist'
  return {
    name: 'qingjian-foliate',
    configResolved(cfg) {
      outDir = join(cfg.root, cfg.build.outDir)
      if (!existsSync(join(FOLIATE_DIR, 'view.js'))) {
        throw new Error('packages/reader/vendor/foliate-js is empty: run `git submodule update --init`')
      }
      checkPDFJSVersion()
      for (const rel of Object.keys(FOLIATE_PATCHES))
        patchFoliate(rel, readFileSync(join(FOLIATE_DIR, rel), 'utf8'))
    },
    // A build that bundles foliate-js instead of loading it at runtime (the
    // App's standalone reader page) gets the same patches here.
    transform(code, id) {
      const file = normalize(id.split('?')[0])
      if (!file.startsWith(FOLIATE_DIR + sep)) return null
      const rel = file
        .slice(FOLIATE_DIR.length + 1)
        .split(sep)
        .join('/')
      return FOLIATE_PATCHES[rel] ? { code: patchFoliate(rel, code), map: null } : null
    },
    configureServer(server) {
      server.middlewares.use(base, (req, res, next) => {
        const rel = decodeURIComponent((req.url ?? '/').split('?')[0])
        const file = resolveAsset(rel)
        if (!file || !existsSync(file) || !statSync(file).isFile()) return next()
        res.setHeader('Content-Type', TYPES[extname(file)] ?? 'application/octet-stream')
        const patched =
          file.startsWith(FOLIATE_DIR + sep) && FOLIATE_PATCHES[file.slice(FOLIATE_DIR.length + 1)]
        res.end(
          patched
            ? patchFoliate(file.slice(FOLIATE_DIR.length + 1), readFileSync(file, 'utf8'))
            : readFileSync(file),
        )
      })
    },
    closeBundle() {
      if (!copy) return
      cpSync(FOLIATE_DIR, join(outDir, base), {
        recursive: true,
        filter: (src) => {
          const name = src.slice(FOLIATE_DIR.length + 1).split(sep)[0]
          return !SKIP.has(name) && !src.endsWith('.map')
        },
      })
      for (const rel of Object.keys(FOLIATE_PATCHES)) {
        const dest = join(outDir, base, rel)
        writeFileSync(dest, patchFoliate(rel, readFileSync(join(FOLIATE_DIR, rel), 'utf8')))
      }
      for (const [prefix, dir] of Object.entries(PDFJS_EXTRAS)) {
        cpSync(dir, join(outDir, base, prefix), {
          recursive: true,
          filter: (src) => !src.endsWith('.map') && !src.endsWith('.d.mts'),
        })
      }
    },
  }
}
