/** Keys whose names differ between macOS and Windows/Linux. */
export type NamedKey = 'Enter' | 'Shift+Enter' | 'Esc' | 'Delete'

/**
 * How a key is written on this platform: macOS uses symbols (and deletes with ⌘⌫, since its
 * Delete key is a backspace), Windows and Linux spell names out.
 */
export function keyName(key: NamedKey, mac: boolean): string {
  switch (key) {
    case 'Enter':
      return mac ? '↩' : 'Enter'
    case 'Shift+Enter':
      return mac ? '⇧↩' : 'Shift+Enter'
    case 'Esc':
      return 'Esc'
    case 'Delete':
      return mac ? '⌘⌫' : 'Del'
  }
}

/**
 * The shortcut button's accessible name: what it sets and its current shortcut (the visible
 * text, so voice control can say it), or, while it listens, how to finish or back out.
 */
export function shortcutButtonLabel(setting: string, shortcut: string, listening: boolean): string {
  return listening ? `${setting}: press a shortcut, or Esc to cancel` : `${setting}: ${shortcut}. Change`
}
