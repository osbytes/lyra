import { describe, expect, it } from 'vitest'
import { autoDownloads, checkMayStart, checksOnItsOwn, shownInActivity } from './updatePolicy'

describe('autoDownloads', () => {
  it('downloads on its own only in auto mode, where the app can replace itself', () => {
    expect(autoDownloads('auto', true)).toBe(true)
    expect(autoDownloads('auto', false)).toBe(false)
    expect(autoDownloads('notify', true)).toBe(false)
    expect(autoDownloads('off', true)).toBe(false)
  })
})

describe('checksOnItsOwn', () => {
  it('checks on a timer unless updates are off', () => {
    expect(checksOnItsOwn('auto')).toBe(true)
    expect(checksOnItsOwn('notify')).toBe(true)
    expect(checksOnItsOwn('off')).toBe(false)
  })
})

describe('checkMayStart', () => {
  it('starts from a settled state', () => {
    expect(checkMayStart('idle')).toBe(true)
    expect(checkMayStart('latest')).toBe(true)
    expect(checkMayStart('available')).toBe(true)
    expect(checkMayStart('error')).toBe(true)
  })

  it('never interrupts a check, a download or an update waiting to install', () => {
    expect(checkMayStart('checking')).toBe(false)
    expect(checkMayStart('downloading')).toBe(false)
    expect(checkMayStart('ready')).toBe(false)
    expect(checkMayStart('unavailable')).toBe(false)
  })
})

describe('shownInActivity', () => {
  it('keeps a background download quiet until it is ready', () => {
    expect(shownInActivity('available', true)).toBe(false)
    expect(shownInActivity('downloading', true)).toBe(false)
    expect(shownInActivity('ready', true)).toBe(true)
  })

  it('shows the progress of a download the person started', () => {
    expect(shownInActivity('available', false)).toBe(true)
    expect(shownInActivity('downloading', false)).toBe(true)
  })

  it('always shows a failure and never a check or an up-to-date app', () => {
    expect(shownInActivity('error', true)).toBe(true)
    expect(shownInActivity('error', false)).toBe(true)
    expect(shownInActivity('checking', false)).toBe(false)
    expect(shownInActivity('latest', false)).toBe(false)
    expect(shownInActivity('idle', false)).toBe(false)
  })
})
