import { app, BrowserWindow, ipcMain, shell } from 'electron'
import { execFile } from 'node:child_process'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { autoUpdater } from 'electron-updater'
import type { UpdateMode } from '../shared/settings'
import type { UpdateStatus } from '../shared/types'
import { clear, end, onActivityAction, report, waiting } from './activity'
import { log } from './log'
import { getSettings, onSettingsChanged } from './settings'
import { autoDownloads, checkMayStart, checksOnItsOwn, shownInActivity } from './updatePolicy'

const RELEASES_URL = 'https://github.com/osbytes/lyra/releases'
const CHECK_EVERY_MS = 4 * 60 * 60 * 1000

const execFileAsync = promisify(execFile)

let current: UpdateStatus = { state: 'unavailable' }
let checkTimer: ReturnType<typeof setInterval> | null = null
/** The person asked for this check or download, so its progress and failures are shown. */
let userInitiated = false
/** The newest release found, so a failed background download can still be offered. */
let foundVersion: string | null = null
/** Off for task runs (smoke tests, screenshots); set by registerUpdater. */
let allowed = true
/** Tells the app it is really quitting, so closing the window doesn't just hide it. */
let beforeInstall = (): void => undefined
let inPlace: Promise<boolean> | null = null

/** Read fresh after an await, when an updater event may have moved it on. */
function state(): UpdateStatus['state'] {
  return current.state
}

function updaterEnabled(): boolean {
  return allowed && app.isPackaged
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function macAppBundle(): string {
  return join(app.getPath('exe'), '../../..')
}

/** Only a Developer ID-signed Mac app can replace itself; elsewhere the installer does it. */
async function signedForInPlaceInstall(): Promise<boolean> {
  if (process.platform !== 'darwin') return true
  try {
    // codesign describes the signature on stderr, and fails on an unsigned bundle.
    const { stdout, stderr } = await execFileAsync('codesign', ['-dv', '--verbose=2', macAppBundle()], {
      encoding: 'utf8'
    })
    return (stdout + stderr).includes('Authority=Developer ID Application')
  } catch {
    return false
  }
}

/** The signature can't change while the app runs, so it is read once. */
function canInstallInPlace(): Promise<boolean> {
  inPlace ??= signedForInPlaceInstall()
  return inPlace
}

/** The update as an Activity row: the one place it shows, sidebar open or not. */
function reportActivity(status: UpdateStatus): void {
  const base = { id: 'update', kind: 'update' as const, origin: 'app' as const }
  const background = !userInitiated && autoUpdater.autoDownload
  if (!shownInActivity(status.state, background)) {
    clear(base.id)
    return
  }
  switch (status.state) {
    case 'unavailable':
    case 'idle':
    case 'checking':
    case 'latest':
      clear(base.id)
      return
    case 'available':
      waiting({ ...base, title: `Update to ${status.version}`, detail: 'Download and install the new version', actions: ['install'] })
      return
    case 'downloading':
      report({ ...base, title: 'Downloading the update', progress: status.percent > 0 ? status.percent / 100 : null })
      return
    case 'ready':
      waiting({ ...base, title: 'Restart to update', detail: `Version ${status.version} is ready`, actions: ['install'] })
      return
    case 'error':
      end({ ...base, title: "Couldn't update", detail: status.message, actions: ['retry'] }, 'failed')
      return
  }
}

onActivityAction('update', async (_item, action) => {
  if (action === 'install' && current.state === 'ready') await installUpdate()
  else if (action === 'install' || action === 'retry') await startUpdate()
})

function broadcast(status: UpdateStatus): void {
  current = status
  reportActivity(status)
  for (const win of BrowserWindow.getAllWindows()) {
    win.webContents.send('updater:status', status)
  }
}

async function openReleases(): Promise<void> {
  await shell.openExternal(RELEASES_URL)
}

/** Looks for a newer release; with `byUser`, says so while it looks and when there's none. */
export async function checkForUpdates(byUser: boolean): Promise<void> {
  if (!updaterEnabled() || !checkMayStart(current.state)) return
  userInitiated = byUser
  if (byUser) broadcast({ state: 'checking' })
  try {
    await autoUpdater.checkForUpdates()
  } catch {
    // The error event has logged it; this covers a failure that never reached it.
    if (state() === 'checking') broadcast({ state: 'error', message: "Couldn't check for updates." })
  }
}

export async function startUpdate(): Promise<void> {
  if (!updaterEnabled()) return
  userInitiated = true
  if (current.state === 'ready') {
    install()
    return
  }
  // A download Lyra started on its own: from now on it shows its progress.
  if (current.state === 'downloading') {
    broadcast(current)
    return
  }
  if (current.state === 'error' || !(await canInstallInPlace())) {
    await openReleases()
    return
  }
  try {
    await autoUpdater.downloadUpdate()
  } catch {
    if (state() !== 'error') broadcast({ state: 'error', message: "Couldn't download the update." })
  }
}

export async function installUpdate(): Promise<void> {
  if (!updaterEnabled()) return
  if (!(await canInstallInPlace()) || current.state !== 'ready') {
    await openReleases()
    return
  }
  install()
}

/**
 * quitAndInstall closes the windows before it quits; without the quitting flag set first, the
 * main window's close handler hides it instead and the install never happens (macOS).
 */
function install(): void {
  beforeInstall()
  autoUpdater.quitAndInstall()
}

/** Fetches an update already found, once updates are switched to automatic. */
function downloadInBackground(): void {
  autoUpdater.downloadUpdate().catch((error: unknown) => {
    log('updater', 'background download failed', { error: errorMessage(error) })
  })
}

async function applyMode(mode: UpdateMode): Promise<void> {
  autoUpdater.autoDownload = autoDownloads(mode, await canInstallInPlace())
  if (!checksOnItsOwn(mode)) {
    if (checkTimer) clearInterval(checkTimer)
    checkTimer = null
    return
  }
  if (checkTimer) return
  checkTimer = setInterval(() => void checkForUpdates(false), CHECK_EVERY_MS)
  checkTimer.unref()
}

function onError(error: unknown): void {
  log('updater', 'update failed', { state: current.state, error: errorMessage(error) })
  if (userInitiated) {
    const message = current.state === 'downloading' ? "Couldn't download the update." : "Couldn't check for updates."
    broadcast({ state: 'error', message })
    return
  }
  // Quietly back to where it was: the next check tries again, and it can still be installed.
  if (current.state === 'downloading' && foundVersion) broadcast({ state: 'available', version: foundVersion })
}

export function registerUpdater(options: { enabled: boolean; beforeInstall: () => void }): void {
  allowed = options.enabled
  beforeInstall = options.beforeInstall
  ipcMain.handle('updater:check', () => checkForUpdates(true))
  ipcMain.handle('updater:start', () => startUpdate())
  ipcMain.handle('updater:install', () => installUpdate())
  ipcMain.handle('updater:get', () => current)

  if (!updaterEnabled()) return
  current = { state: 'idle' }

  autoUpdater.autoDownload = false
  autoUpdater.autoInstallOnAppQuit = true
  autoUpdater.allowPrerelease = false

  autoUpdater.on('update-available', (info) => {
    foundVersion = info.version
    log('updater', 'update available', { version: info.version, download: autoUpdater.autoDownload })
    broadcast({ state: 'available', version: info.version })
  })
  autoUpdater.on('update-not-available', () => {
    foundVersion = null
    broadcast({ state: 'latest' })
  })
  autoUpdater.on('download-progress', (progress) => {
    broadcast({ state: 'downloading', percent: Math.round(progress.percent) })
  })
  autoUpdater.on('update-downloaded', (info) => {
    log('updater', 'update downloaded', { version: info.version })
    broadcast({ state: 'ready', version: info.version })
  })
  autoUpdater.on('error', onError)

  onSettingsChanged((next, prev) => {
    if (next.updates === prev.updates) return
    void applyMode(next.updates).then(() => {
      // Switched to automatic with an update already found: fetch it now, not at the next check.
      if (autoUpdater.autoDownload && current.state === 'available') downloadInBackground()
    })
  })

  const mode = getSettings().updates
  void applyMode(mode).then(() => {
    if (checksOnItsOwn(mode)) void checkForUpdates(false)
  })
}
