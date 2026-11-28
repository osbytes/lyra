import { describe, expect, it } from 'vitest'
import { keyName, shortcutButtonLabel } from './keys'

describe('keyName', () => {
  it('uses symbols on macOS', () => {
    expect(keyName('Enter', true)).toBe('↩')
    expect(keyName('Shift+Enter', true)).toBe('⇧↩')
    expect(keyName('Delete', true)).toBe('⌘⌫')
  })

  it('spells keys out elsewhere', () => {
    expect(keyName('Enter', false)).toBe('Enter')
    expect(keyName('Shift+Enter', false)).toBe('Shift+Enter')
    expect(keyName('Delete', false)).toBe('Del')
    expect(keyName('Esc', false)).toBe('Esc')
  })
})

describe('shortcutButtonLabel', () => {
  it('names the setting and holds the shortcut it shows', () => {
    const name = shortcutButtonLabel('Session shortcut', 'Ctrl+Shift+Space', false)
    expect(name).toContain('Session shortcut')
    expect(name).toContain('Ctrl+Shift+Space')
  })

  it('says how to finish or back out while it listens', () => {
    const name = shortcutButtonLabel('Session shortcut', 'Ctrl+Shift+Space', true)
    // The visible text then is "Press a shortcut…"; the name contains it (WCAG 2.5.3).
    expect(name.toLowerCase()).toContain('press a shortcut')
    expect(name).toContain('Esc to cancel')
  })
})
