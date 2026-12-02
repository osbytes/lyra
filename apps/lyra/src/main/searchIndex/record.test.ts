import { describe, expect, it } from 'vitest'
import { actionItemsOf } from './record'

describe('actionItemsOf', () => {
  it('reads owner, task and done from the notes, without the citation', () => {
    const summary = ['Action items', '- [ ] Ana: Send the deck [12:40]', '- [x] Book the room', '- Not a task'].join('\n')
    expect(actionItemsOf(summary)).toEqual([
      { owner: 'Ana', task: 'Send the deck', done: false },
      { owner: null, task: 'Book the room', done: true }
    ])
  })
})
