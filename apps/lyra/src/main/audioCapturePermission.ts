import { z } from 'zod'
import type { PermissionState } from '../shared/types'

/** One line from `native/mac/audiocapture.swift`. */
const HelperReply = z.enum(['granted', 'denied', 'not-determined', 'unknown'])

/** The helper's answer; anything it shouldn't print reads as unknown, which flags nothing. */
export function parseAudioCaptureReply(stdout: string): PermissionState {
  const parsed = HelperReply.safeParse(stdout.trim())
  return parsed.success ? parsed.data : 'unknown'
}

/**
 * Whether to ask before capturing computer audio: only while macOS has never been asked.
 * Asking again after a refusal shows nothing; the user changes it in System Settings.
 */
export function shouldRequestAudioCapture(state: PermissionState): boolean {
  return state === 'not-determined'
}
