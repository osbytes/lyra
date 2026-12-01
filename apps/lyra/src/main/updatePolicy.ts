import type { UpdateMode } from '../shared/settings'
import type { UpdateStatus } from '../shared/types'

/**
 * Whether an update downloads as soon as one is found. Only in `auto`, and only where it can be
 * installed in place: an unsigned Mac build can't replace itself, so its person is sent to the
 * releases page instead, and downloading first would only waste the bandwidth.
 */
export function autoDownloads(mode: UpdateMode, canInstallInPlace: boolean): boolean {
  return mode === 'auto' && canInstallInPlace
}

/** Whether Lyra looks for updates on a timer, not only when asked. */
export function checksOnItsOwn(mode: UpdateMode): boolean {
  return mode !== 'off'
}

/**
 * Whether a new check may start now. Not while one is running, a download is under way or an
 * update waits to be installed (checking again would only find the same release), nor in a
 * development build.
 */
export function checkMayStart(state: UpdateStatus['state']): boolean {
  switch (state) {
    case 'idle':
    case 'latest':
    case 'available':
    case 'error':
      return true
    case 'unavailable':
    case 'checking':
    case 'downloading':
    case 'ready':
      return false
  }
}

/**
 * Whether Activity lists this status. A download Lyra started on its own stays out of sight until
 * it's ready to install (docs/STATES.md: automatic work you didn't ask for shows nothing while it
 * works); one the person started shows its progress.
 */
export function shownInActivity(state: UpdateStatus['state'], background: boolean): boolean {
  switch (state) {
    case 'available':
    case 'downloading':
      return !background
    case 'ready':
    case 'error':
      return true
    case 'unavailable':
    case 'idle':
    case 'checking':
    case 'latest':
      return false
  }
}
