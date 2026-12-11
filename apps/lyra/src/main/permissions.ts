import { app, shell, systemPreferences } from 'electron'
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { release } from 'node:os'
import { join } from 'node:path'
import type { PermissionKind, PermissionState, PermissionStatus } from '../shared/types'
import { parseAudioCaptureReply, shouldRequestAudioCapture } from './audioCapturePermission'
import { log } from './log'
import { permissionPane } from './permissionPanes'
import { usesAudioTap } from './systemAudioSource'

/**
 * Whether the OS lets Lyra use the microphone and record computer audio (macOS's System Audio
 * Recording, for the Core Audio tap that records it). Asked locally; nothing here prompts the
 * user except `ensureSystemAudioAsked`.
 */

function mediaStatus(media: 'microphone' | 'screen'): PermissionState {
  try {
    return systemPreferences.getMediaAccessStatus(media)
  } catch {
    return 'unknown'
  }
}

function audioCaptureHelperPath(): string {
  return app.isPackaged
    ? join(process.resourcesPath, 'audiocapture')
    : join(__dirname, '../../build/helpers/audiocapture')
}

/**
 * Runs the System Audio Recording helper. A missing helper or a failed run reads as unknown,
 * which flags nothing: Chromium's own failure still shows as "couldn't capture computer audio".
 */
function runAudioCaptureHelper(command: 'status' | 'request'): Promise<PermissionState> {
  const path = audioCaptureHelperPath()
  if (!existsSync(path)) {
    log('permissions', 'system audio helper missing', { path })
    return Promise.resolve('unknown')
  }
  // `request` waits for the user to answer the system prompt.
  const timeout = command === 'status' ? 5_000 : 120_000
  return new Promise((resolve) => {
    execFile(path, [command], { timeout }, (error, stdout) => {
      if (error) {
        log('permissions', 'system audio helper failed', { command, error: error.message })
        resolve('unknown')
        return
      }
      resolve(parseAudioCaptureReply(stdout))
    })
  })
}

export async function permissionStatus(): Promise<PermissionStatus> {
  if (process.platform === 'darwin') {
    // Before macOS 14.2 computer audio comes through ScreenCaptureKit, under Screen Recording.
    const systemAudio = usesAudioTap(process.platform, release())
      ? await runAudioCaptureHelper('status')
      : mediaStatus('screen')
    return { microphone: mediaStatus('microphone'), systemAudio }
  }
  // Windows has a microphone switch but no loopback permission; Linux asks for neither.
  const microphone = process.platform === 'win32' ? mediaStatus('microphone') : 'granted'
  return { microphone, systemAudio: 'granted' }
}

/**
 * Shows macOS's System Audio Recording prompt if it has never been asked. Chromium only checks
 * this permission, so without asking first the capture fails silently and Lyra is never listed
 * in System Settings to allow.
 */
export async function ensureSystemAudioAsked(): Promise<void> {
  if (!usesAudioTap(process.platform, release())) return
  const before = await runAudioCaptureHelper('status')
  if (!shouldRequestAudioCapture(before)) return
  log('permissions', 'asking for system audio recording')
  const after = await runAudioCaptureHelper('request')
  log('permissions', 'system audio recording answered', { state: after })
}

/** Opens the system settings page for `kind`; false when this platform has none. */
export async function openPermissionSettings(kind: PermissionKind): Promise<boolean> {
  const pane = permissionPane(process.platform, kind)
  if (pane === null) return false
  log('permissions', 'opening system settings', { kind })
  await shell.openExternal(pane)
  return true
}
