import { describe, expect, it } from 'vitest'
import { parseAudioCaptureReply, shouldRequestAudioCapture } from './audioCapturePermission'

describe('parseAudioCaptureReply', () => {
  it('reads each state the helper prints', () => {
    expect(parseAudioCaptureReply('granted\n')).toBe('granted')
    expect(parseAudioCaptureReply('denied\n')).toBe('denied')
    expect(parseAudioCaptureReply('not-determined\n')).toBe('not-determined')
    expect(parseAudioCaptureReply('unknown')).toBe('unknown')
  })

  it('reads anything else as unknown', () => {
    expect(parseAudioCaptureReply('')).toBe('unknown')
    expect(parseAudioCaptureReply('restricted')).toBe('unknown')
    expect(parseAudioCaptureReply('usage: audiocapture status|request')).toBe('unknown')
  })
})

describe('shouldRequestAudioCapture', () => {
  it('asks only when macOS has never asked', () => {
    expect(shouldRequestAudioCapture('not-determined')).toBe(true)
    expect(shouldRequestAudioCapture('granted')).toBe(false)
    expect(shouldRequestAudioCapture('denied')).toBe(false)
    expect(shouldRequestAudioCapture('unknown')).toBe(false)
  })
})
