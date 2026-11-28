/**
 * Saving one session's document (`doc.json`). Pure (no Electron), so the rules can be
 * unit-tested: a change stays unsaved until a write that holds it lands, a failed write is tried
 * again with backoff (a local write is free, so it keeps trying), and the store hears when saving
 * starts failing and when it works again, to tell the person (docs/STATES.md).
 */

/** Waits between tries after a failed write; the last one repeats until a write lands. */
export const SAVE_RETRY_MS: readonly number[] = [1000, 5000, 15_000, 60_000]

export type SaveState = {
  /** When the oldest change not yet saved was made; null when everything is saved. */
  unsavedSince: number | null
  /** Counts changes, so a write can tell whether it holds the latest one. */
  changes: number
  /** The save being written; saves run one after another, so the newest lands last. */
  saving: Promise<void>
  /** Writes that failed in a row; 0 once one lands. */
  failures: number
  retryTimer: ReturnType<typeof setTimeout> | null
}

export type SaveIo = {
  /** The document as it is now, as the file's text. */
  snapshot: () => string
  write: (text: string) => Promise<void>
  /** A write failed; `failures` counts them since the last one that landed. */
  failed: (error: unknown, failures: number) => void
  /** A write landed after one or more failed. */
  recovered: () => void
}

export function newSaveState(): SaveState {
  return { unsavedSince: null, changes: 0, saving: Promise.resolve(), failures: 0, retryTimer: null }
}

/** A change was made and needs saving. */
export function markUnsaved(state: SaveState, now: number): void {
  state.unsavedSince ??= now
  state.changes++
}

/** Whether the document has changes that aren't on disk, written or failed. */
export const hasUnsaved = (state: SaveState): boolean => state.unsavedSince !== null || state.failures > 0

export function retryDelay(failures: number): number {
  const index = Math.min(Math.max(failures, 1), SAVE_RETRY_MS.length) - 1
  return SAVE_RETRY_MS[index] ?? 1000
}

/**
 * Writes the document as it is now, if it has changes not saved yet, and resolves once every
 * save so far has been tried. Never rejects: a failed write leaves the document unsaved, tells
 * `io.failed` and tries again later; `hasUnsaved` says whether it's on disk.
 */
export function flushSave(state: SaveState, io: SaveIo): Promise<void> {
  if (state.retryTimer) clearTimeout(state.retryTimer)
  state.retryTimer = null
  const since = state.unsavedSince
  if (since === null) return state.saving
  state.unsavedSince = null
  const upTo = state.changes
  const text = io.snapshot()
  state.saving = state.saving.then(() =>
    io.write(text).then(
      () => {
        // This write holds every change so far: an earlier failure is covered by it.
        if (state.changes === upTo) {
          state.unsavedSince = null
          if (state.retryTimer) clearTimeout(state.retryTimer)
          state.retryTimer = null
        }
        if (state.failures === 0) return
        state.failures = 0
        io.recovered()
      },
      (error: unknown) => {
        // Still unsaved: the next write takes this change along with any made since.
        state.unsavedSince = Math.min(since, state.unsavedSince ?? since)
        state.failures++
        io.failed(error, state.failures)
        if (state.retryTimer) clearTimeout(state.retryTimer)
        state.retryTimer = setTimeout(() => void flushSave(state, io), retryDelay(state.failures))
      }
    )
  )
  return state.saving
}

/** Why a write failed, in plain words for the person, from the file system's error code. */
export function writeFailureReason(error: unknown): string {
  const code = error instanceof Error && 'code' in error ? error.code : null
  switch (code) {
    case 'ENOSPC':
    case 'EDQUOT':
      return 'the disk is full'
    case 'EACCES':
    case 'EPERM':
      return 'Lyra isn’t allowed to write to the notes folder'
    case 'EBUSY':
      return 'another app has the file open'
    case 'EROFS':
      return 'the drive is read-only'
    case 'ENOENT':
    case 'ENODEV':
    case 'ENXIO':
      return 'the notes folder can’t be found (was a drive removed?)'
    default:
      return 'the disk refused the write'
  }
}
