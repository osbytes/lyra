import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  flushSave,
  hasUnsaved,
  markUnsaved,
  newSaveState,
  retryDelay,
  writeFailureReason,
  type SaveIo
} from './docSave'

const diskFull = (): Error => Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' })

/** A document whose next `failNext` writes fail; `disk` is what landed last. */
function harness() {
  let doc = 'v0'
  const calls: { failed: number[]; recovered: number; writes: string[] } = { failed: [], recovered: 0, writes: [] }
  const io: SaveIo & { failNext: number; disk: string | null } = {
    failNext: 0,
    disk: null,
    snapshot: () => doc,
    write: (text: string): Promise<void> => {
      calls.writes.push(text)
      if (io.failNext > 0) {
        io.failNext--
        return Promise.reject(diskFull())
      }
      io.disk = text
      return Promise.resolve()
    },
    failed: (_error: unknown, failures: number) => {
      calls.failed.push(failures)
    },
    recovered: () => {
      calls.recovered++
    }
  }
  const state = newSaveState()
  const edit = (next: string): void => {
    doc = next
    markUnsaved(state, Date.now())
  }
  return { io, state, calls, edit }
}

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('flushSave', () => {
  it('saves a change and leaves nothing unsaved', async () => {
    const { io, state, edit } = harness()
    edit('v1')
    await flushSave(state, io)
    expect(io.disk).toBe('v1')
    expect(hasUnsaved(state)).toBe(false)
  })

  it('keeps a change unsaved when its write fails, and says so', async () => {
    const { io, state, calls, edit } = harness()
    io.failNext = Infinity
    edit('v1')
    await flushSave(state, io)
    expect(io.disk).toBeNull()
    expect(hasUnsaved(state)).toBe(true)
    expect(calls.failed).toEqual([1])
  })

  it('writes the change on the next flush once the disk takes it', async () => {
    const { io, state, calls, edit } = harness()
    io.failNext = Infinity
    edit('v1')
    await flushSave(state, io)
    io.failNext = 0
    // What a quit or an unload does: before the fix this was a no-op and v1 was lost.
    await flushSave(state, io)
    expect(io.disk).toBe('v1')
    expect(hasUnsaved(state)).toBe(false)
    expect(calls.recovered).toBe(1)
  })

  it('tries again on its own, backing off, until a write lands', async () => {
    const { io, state, calls, edit } = harness()
    io.failNext = Infinity
    edit('v1')
    await flushSave(state, io)
    await vi.advanceTimersByTimeAsync(retryDelay(1))
    expect(calls.failed).toEqual([1, 2])
    await vi.advanceTimersByTimeAsync(retryDelay(2))
    expect(calls.failed).toEqual([1, 2, 3])
    io.failNext = 0
    await vi.advanceTimersByTimeAsync(retryDelay(3))
    expect(io.disk).toBe('v1')
    expect(hasUnsaved(state)).toBe(false)
    expect(calls.recovered).toBe(1)
    // Nothing left to retry.
    const writes = calls.writes.length
    await vi.advanceTimersByTimeAsync(10 * 60_000)
    expect(calls.writes.length).toBe(writes)
  })

  it('a retry writes the latest document, with changes made while it was failing', async () => {
    const { io, state, edit } = harness()
    io.failNext = Infinity
    edit('v1')
    await flushSave(state, io)
    edit('v2')
    io.failNext = 0
    await vi.advanceTimersByTimeAsync(retryDelay(1))
    expect(io.disk).toBe('v2')
    expect(hasUnsaved(state)).toBe(false)
  })

  it('a later write that holds every change covers an earlier failure', async () => {
    const { io, state, calls, edit } = harness()
    io.failNext = 1
    edit('v1')
    const first = flushSave(state, io)
    edit('v2')
    // The first write fails, the second (queued behind it, with v2) lands.
    const second = flushSave(state, io)
    await Promise.all([first, second])
    expect(io.disk).toBe('v2')
    expect(hasUnsaved(state)).toBe(false)
    expect(calls.recovered).toBe(1)
  })

  it('does nothing when there is nothing to save', async () => {
    const { io, state, calls } = harness()
    await flushSave(state, io)
    expect(calls.writes).toEqual([])
  })
})

describe('retryDelay', () => {
  it('backs off, then repeats the longest wait', () => {
    expect([1, 2, 3, 4, 5, 50].map(retryDelay)).toEqual([1000, 5000, 15_000, 60_000, 60_000, 60_000])
  })
})

describe('writeFailureReason', () => {
  it('says why in plain words', () => {
    expect(writeFailureReason(diskFull())).toBe('the disk is full')
    expect(writeFailureReason(Object.assign(new Error('x'), { code: 'EACCES' }))).toBe(
      'Lyra isn’t allowed to write to the notes folder'
    )
    expect(writeFailureReason(new Error('odd'))).toBe('the disk refused the write')
    expect(writeFailureReason('not an error')).toBe('the disk refused the write')
  })
})
