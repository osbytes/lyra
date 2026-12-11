import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { readSettings, type Settings } from '../shared/settings'
import { corruptCopyPath, readSettingsFile, retentionUnread, settingsForDisk } from './settingsFile'

const dir = (): string => mkdtempSync(join(tmpdir(), 'lyra-settings-'))

describe('readSettingsFile', () => {
  it('tells a missing file apart from a bad one', () => {
    expect(readSettingsFile(join(dir(), 'settings.json'))).toEqual({ kind: 'missing' })
  })

  it('copies an unparseable file aside before defaults replace it', () => {
    const root = dir()
    const path = join(root, 'settings.json')
    writeFileSync(path, '{"hotkey": ')
    const read = readSettingsFile(path)
    expect(read.kind).toBe('corrupt')
    if (read.kind !== 'corrupt' || !read.aside) throw new Error('expected a copy')
    expect(readFileSync(read.aside, 'utf8')).toBe('{"hotkey": ')
    expect(readdirSync(root).some((name) => /^settings\.corrupt-.+\.json$/.test(name))).toBe(true)
    expect(existsSync(path)).toBe(true)
  })

  it('treats a non-object as corrupt', () => {
    const path = join(dir(), 'settings.json')
    writeFileSync(path, '[1, 2]')
    expect(readSettingsFile(path).kind).toBe('corrupt')
  })

  it('names the copy settings.corrupt-<time>.json', () => {
    expect(corruptCopyPath('/u/settings.json', new Date('2026-11-25T01:02:03.004Z'))).toBe(
      join('/u', 'settings.corrupt-2026-11-25T01-02-03-004Z.json')
    )
  })
})

describe('settingsForDisk', () => {
  it('keeps keys this build does not know, under the ones it does', () => {
    const stored = { hotkey: 'old', fromTheFuture: { on: true } }
    expect(settingsForDisk(stored, { hotkey: 'new' })).toEqual({ hotkey: 'new', fromTheFuture: { on: true } })
  })
})

describe('retentionUnread', () => {
  // What main's defaults hold: 30 days, which the sweep would act on at startup.
  const defaults: Settings = {
    notesDir: '/tmp/notes',
    fileFormat: 'txt',
    micDeviceId: null,
    hotkey: 'Alt+Space',
    launchAtLogin: false,
    updates: 'auto',
    micPrompt: { enabled: false, ignoredApps: [] },
    meetingPrompt: true,
    audioRetentionDays: 30,
    captureSystemAudio: true,
    transcriptionLanguage: 'auto',
    vocabulary: [],
    notesEngine: 'off',
    cloudProvider: 'anthropic',
    cloudModel: null,
    cloudBaseUrl: null,
    meetingNoticeSeen: false,
    semanticSearch: false,
    largerSpeakerModel: false,
    sendToParts: [],
    sidebar: true,
    sidebarWidth: 260
  }

  const read = (text: string) => {
    const path = join(dir(), 'settings.json')
    writeFileSync(path, text)
    const file = readSettingsFile(path)
    const { settings, rejected } = readSettings(file.kind === 'ok' ? file.raw : {}, defaults)
    return { settings, why: retentionUnread(file, rejected) }
  }

  it('does not trust the default when the file is corrupt', () => {
    const { settings, why } = read('{"audioRetentionDays": null, ')
    expect(settings.audioRetentionDays).toBe(30)
    expect(why).toBe('file')
  })

  it('does not trust the default when only the retention value is unusable', () => {
    for (const value of ['"forever"', '-1', '99999']) {
      const { settings, why } = read(`{"audioRetentionDays": ${value}, "hotkey": "Alt+K"}`)
      expect(settings.audioRetentionDays).toBe(30)
      expect(settings.hotkey).toBe('Alt+K')
      expect(why).toBe('field')
    }
  })

  it('trusts a value that was read, and a default for a field never written', () => {
    expect(read('{"audioRetentionDays": null}')).toMatchObject({ settings: { audioRetentionDays: null }, why: null })
    expect(read('{"audioRetentionDays": 7}').why).toBeNull()
    expect(read('{"hotkey": "Alt+K"}').why).toBeNull()
    expect(retentionUnread({ kind: 'missing' }, [])).toBeNull()
  })

  it('does not blame retention for another field that fell back', () => {
    expect(read('{"audioRetentionDays": 7, "fileFormat": "docx"}').why).toBeNull()
  })
})
