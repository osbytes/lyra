import { chmodSync, mkdirSync, mkdtempSync, statSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { makePrivateDir, makePrivateDirSync, tightenDir } from './privateFiles'

const dir = (): string => mkdtempSync(join(tmpdir(), 'lyra-private-'))
const modeOf = (path: string): number => statSync(path).mode & 0o777

// POSIX modes; on Windows these calls do nothing, which the last case checks.
describe.skipIf(process.platform === 'win32')('owner-only folders', () => {
  it('creates every missing folder 0700', async () => {
    const root = dir()
    await makePrivateDir(join(root, '.sessions', 'a.txt', 'audio'))
    makePrivateDirSync(join(root, 'keys'))
    expect(modeOf(join(root, '.sessions'))).toBe(0o700)
    expect(modeOf(join(root, '.sessions', 'a.txt'))).toBe(0o700)
    expect(modeOf(join(root, '.sessions', 'a.txt', 'audio'))).toBe(0o700)
    expect(modeOf(join(root, 'keys'))).toBe(0o700)
  })

  it('makes an existing folder others can read owner-only, once', async () => {
    const root = dir()
    const sessions = join(root, '.sessions')
    mkdirSync(sessions)
    chmodSync(sessions, 0o755)
    expect(await tightenDir(sessions)).toBe(true)
    expect(modeOf(sessions)).toBe(0o700)
    expect(await tightenDir(sessions)).toBe(false)
  })

  it('leaves a missing folder and a symlink alone', async () => {
    const root = dir()
    const target = join(root, 'elsewhere')
    mkdirSync(target)
    chmodSync(target, 0o755)
    symlinkSync(target, join(root, 'link'))
    expect(await tightenDir(join(root, 'link'))).toBe(false)
    expect(modeOf(target)).toBe(0o755)
    expect(await tightenDir(join(root, 'missing'))).toBe(false)
  })
})

describe('on Windows', () => {
  it('changes nothing', async () => {
    const root = dir()
    const folder = join(root, 'shared')
    mkdirSync(folder)
    const before = statSync(folder).mode
    expect(await tightenDir(folder, 'win32')).toBe(false)
    expect(statSync(folder).mode).toBe(before)
  })
})
