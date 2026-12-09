// Regenerates src/schema.d.ts from openapi.json.
// With --from-server, first re-exports openapi.json from the Go server
// (`go run ./cmd/qingjian openapi` in server/), so the TS types always match the
// handlers. CI runs this and fails if the committed files differ.
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import openapiTS, { astToString } from 'openapi-typescript'

const pkg = join(dirname(fileURLToPath(import.meta.url)), '..')
const specPath = join(pkg, 'openapi.json')

if (process.argv.includes('--from-server')) {
  const server = join(pkg, '../../server')
  const spec = execFileSync('go', ['run', './cmd/qingjian', 'openapi'], {
    cwd: server,
    maxBuffer: 32 << 20,
  })
  writeFileSync(specPath, spec)
  console.log('api: exported openapi.json from the Go server')
}

const spec = JSON.parse(readFileSync(specPath, 'utf8'))
const ast = await openapiTS(spec, { alphabetize: true })
const header = '// Generated from openapi.json by scripts/generate.mjs — do not edit.\n'
writeFileSync(join(pkg, 'src/schema.d.ts'), header + astToString(ast))
console.log('api: wrote src/schema.d.ts')
