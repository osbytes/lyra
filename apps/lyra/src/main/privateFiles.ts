import { chmodSync, mkdirSync } from 'node:fs'
import { chmod, lstat, mkdir } from 'node:fs/promises'

/**
 * Owner-only permissions for what Lyra keeps: transcripts, recordings of other people,
 * voiceprints, the search index and API keys. With the usual umask, files come out 0644 and
 * folders 0755, which on a shared machine with a traversable home folder lets every other
 * account read them. Folders are made 0700 and files 0600; the user's own tools still read them.
 * Windows has no POSIX modes (a folder's ACL comes from its parent), so this does nothing there.
 */

export const PRIVATE_DIR_MODE = 0o700
export const PRIVATE_FILE_MODE = 0o600

const posix = (platform: NodeJS.Platform): boolean => platform !== 'win32'

/**
 * `mkdir -p` with every folder it creates owner-only, and `path` itself made owner-only. Only for
 * Lyra's own folders: never the notes folder itself, which the person may have chosen and shared.
 */
export async function makePrivateDir(path: string, platform: NodeJS.Platform = process.platform): Promise<void> {
  await mkdir(path, { recursive: true, mode: PRIVATE_DIR_MODE })
  if (posix(platform)) await chmod(path, PRIVATE_DIR_MODE)
}

export function makePrivateDirSync(path: string, platform: NodeJS.Platform = process.platform): void {
  mkdirSync(path, { recursive: true, mode: PRIVATE_DIR_MODE })
  if (posix(platform)) chmodSync(path, PRIVATE_DIR_MODE)
}

type Stat = { isDirectory: () => boolean; uid: number; mode: number }

function shouldTighten(info: Stat, uid: number | undefined): boolean {
  // Never through a symlink (it could point anywhere), and only a folder this user owns.
  if (!info.isDirectory()) return false
  if (uid !== undefined && info.uid !== uid) return false
  return (info.mode & 0o077) !== 0
}

/**
 * Makes an existing folder of Lyra's owner-only, if others can reach it; true when it changed.
 * A missing folder, a symlink, or one another account owns is left alone. Only the folder: what's
 * inside can't be reached once it's 0700, and new files are written 0600 anyway.
 */
export async function tightenDir(path: string, platform: NodeJS.Platform = process.platform): Promise<boolean> {
  if (!posix(platform)) return false
  const info = await lstat(path).catch(() => null)
  if (!info || !shouldTighten(info, process.getuid?.())) return false
  await chmod(path, PRIVATE_DIR_MODE)
  return true
}
