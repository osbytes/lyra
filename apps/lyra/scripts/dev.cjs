// `pnpm dev`: electron-vite dev, after building the macOS helpers that are missing or stale.
// On macOS Electron starts through build/helpers/devlaunch, so macOS asks for privacy
// permissions (System Audio Recording) for Electron.app rather than the terminal running this,
// which usually can't be asked at all (see native/mac/devlaunch.c).
const { execFileSync, spawn } = require('node:child_process')
const { existsSync } = require('node:fs')
const { dirname, join } = require('node:path')

const root = join(__dirname, '..')
execFileSync(process.execPath, [join(__dirname, 'build-mac-helpers.cjs'), '--if-stale'], {
  stdio: 'inherit'
})

const env = { ...process.env }
const devlaunch = join(root, 'build', 'helpers', 'devlaunch')
if (process.platform === 'darwin' && existsSync(devlaunch) && !env.ELECTRON_EXEC_PATH) {
  // Requiring the electron package from Node gives the path to its binary.
  env.DEVLAUNCH_TARGET = require('electron')
  env.ELECTRON_EXEC_PATH = devlaunch
}

const cli = join(dirname(require.resolve('electron-vite/package.json')), 'bin', 'electron-vite.js')
const child = spawn(process.execPath, [cli, 'dev', ...process.argv.slice(2)], {
  cwd: root,
  env,
  stdio: 'inherit'
})
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal))
child.on('exit', (code, signal) => {
  process.exit(code ?? (signal ? 1 : 0))
})
