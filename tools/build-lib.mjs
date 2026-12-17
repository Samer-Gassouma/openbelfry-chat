// Builds the websites' library and puts it in dist/lib/ as threads-<content hash>.js, with
// dist/lib/threads.json → {"current": "threads-<hash>.js", "version": <VERSION>}. Earlier files stay
// on the boxes (ships are additive), so a site that pinned one keeps working.
// Run after the app's build: node tools/build-lib.mjs [outDir] (vite.config.ts does, with its own outDir)
import { execSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs'

const OUT = process.argv[2] || 'dist'
const TMP = `dist-lib-${process.pid}` // its own folder: two builds at once (a test build, the ship) don't meet
execSync(`npx vite build -c vite.lib.config.ts --outDir ${TMP}`, { stdio: ['ignore', 'ignore', 'inherit'] })
const code = readFileSync(`${TMP}/threads.js`)
const name = `threads-${createHash('sha256').update(code).digest('hex').slice(0, 12)}.js`
mkdirSync(`${OUT}/lib`, { recursive: true })
writeFileSync(`${OUT}/lib/${name}`, code)
const m = /VERSION\s*=\s*(\d+)/.exec(readFileSync('src/lib/threads.ts', 'utf8'))
writeFileSync(`${OUT}/lib/threads.json`, JSON.stringify({ current: name, version: m ? Number(m[1]) : 1 }) + '\n')
rmSync(TMP, { recursive: true, force: true })
console.log(`${OUT}/lib/${name} (${code.length} bytes)`)
