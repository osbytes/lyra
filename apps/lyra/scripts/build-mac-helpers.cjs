// Compiles the small native helpers Lyra ships on macOS (see native/mac).
// `--if-stale` (used by `pnpm dev`) builds only helpers older than their source, and warns
// instead of failing when a compiler is missing: the app runs without them, minus what they do.
const { execFileSync } = require('node:child_process')
const { existsSync, mkdirSync, statSync } = require('node:fs')
const { join } = require('node:path')

if (process.platform !== 'darwin') {
  console.log('build-mac-helpers: not on macOS, skipping')
  process.exit(0)
}

const ifStale = process.argv.includes('--if-stale')
const root = join(__dirname, '..')
const outDir = join(root, 'build', 'helpers')
mkdirSync(outDir, { recursive: true })

// devlaunch is for `pnpm dev` only (scripts/dev.cjs); electron-builder ships the other two.
const helpers = [
  { name: 'micwatch', file: 'micwatch.swift', compiler: 'swiftc', flags: ['-O'] },
  { name: 'audiocapture', file: 'audiocapture.swift', compiler: 'swiftc', flags: ['-O'] },
  { name: 'devlaunch', file: 'devlaunch.c', compiler: 'clang', flags: ['-O2', '-Wall'] }
]

for (const { name, file, compiler, flags } of helpers) {
  const source = join(root, 'native', 'mac', file)
  const out = join(outDir, name)
  if (ifStale && existsSync(out) && statSync(out).mtimeMs >= statSync(source).mtimeMs) continue
  try {
    execFileSync(compiler, [...flags, source, '-o', out], { stdio: 'inherit' })
  } catch (error) {
    if (!ifStale) throw error
    console.warn(`build-mac-helpers: could not build ${name} (${String(error)}); continuing without it`)
    continue
  }
  console.log(`build-mac-helpers: built ${out}`)
}
