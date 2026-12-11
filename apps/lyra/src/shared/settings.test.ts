import { describe, expect, it } from 'vitest'
import { parseSettings, type Settings } from './settings'

const BASE: Settings = {
  notesDir: '/home/someone/.lyra',
  fileFormat: 'txt',
  micDeviceId: null,
  hotkey: 'CommandOrControl+Shift+Space',
  launchAtLogin: false,
  updates: 'auto',
  micPrompt: { enabled: false, ignoredApps: [] },
  meetingPrompt: true,
  audioRetentionDays: 30,
  captureSystemAudio: true,
  transcriptionLanguage: 'en',
  vocabulary: [],
  notesEngine: 'off',
  cloudProvider: 'anthropic',
  cloudModel: null,
  cloudBaseUrl: null,
  sidebar: true,
  sidebarWidth: 268,
  meetingNoticeSeen: false,
  semanticSearch: false,
  largerSpeakerModel: false,
  sendToParts: ['transcript']
}

describe('parseSettings: updates', () => {
  it('keeps a stored mode', () => {
    expect(parseSettings({ updates: 'notify' }, BASE).updates).toBe('notify')
    expect(parseSettings({ updates: 'off' }, BASE).updates).toBe('off')
  })

  it('gives a file from before the setting the default', () => {
    expect(parseSettings({ launchAtLogin: true }, BASE).updates).toBe('auto')
  })

  it('falls back on an unknown mode without touching other fields', () => {
    const parsed = parseSettings({ updates: 'sometimes', launchAtLogin: true }, BASE)
    expect(parsed.updates).toBe('auto')
    expect(parsed.launchAtLogin).toBe(true)
  })
})
