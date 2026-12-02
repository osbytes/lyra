import { describe, expect, it } from 'vitest'
import {
  MeetingNotes,
  TRANSCRIPT_DIVIDER,
  cleanTitle,
  renderNotes,
  splitNotes,
  tidyNotes
} from './notesFormat'

describe('cleanTitle', () => {
  it('drops quotes and a trailing period', () => {
    expect(cleanTitle('  "Q3 budget review."  ')).toBe('Q3 budget review')
  })

  it('reads a slug as words and capitalizes the first', () => {
    expect(cleanTitle('"meeting-planning."')).toBe('Meeting planning')
    expect(cleanTitle('garden_ideas')).toBe('Garden ideas')
  })

  it('collapses whitespace and newlines', () => {
    expect(cleanTitle('Ideas\n for   the garden')).toBe('Ideas for the garden')
  })

  it('cuts a long title at a word, under 80 characters', () => {
    // 20 × "word " is 100 characters; the first 80 end in a space after the 16th word
    const title = cleanTitle('word '.repeat(20))
    expect(title).toBe(`Word${' word'.repeat(15)}`)
    expect(title?.length).toBe(79)
  })

  it('returns null when nothing is left', () => {
    expect(cleanTitle('  ""  ')).toBeNull()
    expect(cleanTitle('...')).toBeNull()
  })
})

describe('tidyNotes', () => {
  it('trims entries, drops empty ones and gives an ownerless task to Unassigned', () => {
    const tidy = tidyNotes({
      summary: [{ text: ' What we covered. ', at: 0 }],
      decisions: [{ text: ' Ship Monday ', at: 4 }, { text: '', at: null }, { text: '  ', at: 5 }],
      actionItems: [
        { owner: '  ', task: ' Send the draft ', at: 9 },
        { owner: 'Bo', task: '   ', at: null }
      ],
      openQuestions: [{ text: '  ', at: null }]
    })
    expect(tidy).toEqual({
      summary: [{ text: 'What we covered.', at: 0 }],
      decisions: [{ text: 'Ship Monday', at: 4 }],
      actionItems: [{ owner: 'Unassigned', task: 'Send the draft', at: 9 }],
      openQuestions: []
    })
  })
})

describe('renderNotes', () => {
  it('writes every section, with "- None" for an empty one', () => {
    const text = renderNotes({
      summary: [{ text: 'We met.', at: null }],
      decisions: [],
      actionItems: [{ owner: 'Ana', task: 'Send it', at: null }],
      openQuestions: [{ text: 'When?', at: null }],
      sections: []
    })
    expect(text).toBe(
      [
        'Summary',
        'We met.',
        '',
        'Decisions',
        '- None',
        '',
        'Action items',
        '- [ ] Ana: Send it',
        '',
        'Open questions',
        '- When?'
      ].join('\n')
    )
  })

  it('cites each line where it comes from, and a sentence only where the moment changes', () => {
    const text = renderNotes({
      summary: [
        { text: 'Ana opened.', at: 5 },
        { text: 'Ana went on.', at: 5 },
        { text: 'Ben chose blue.', at: 3725 },
        { text: 'All agreed.', at: null }
      ],
      decisions: [{ text: 'Use blue', at: 3725 }],
      actionItems: [{ owner: 'Ben', task: 'Buy paint', at: 760 }],
      openQuestions: [{ text: 'How much?', at: null }],
      sections: [{ start: 0, end: 60, title: 'Colour', summary: 'Picked one.' }]
    })
    expect(text).toBe(
      [
        'Summary',
        'Ana opened. [0:05] Ana went on. Ben chose blue. [1:02:05] All agreed.',
        '',
        'Sections',
        '- 0:00 Colour: Picked one.',
        '',
        'Decisions',
        '- Use blue [1:02:05]',
        '',
        'Action items',
        '- [ ] Ben: Buy paint [12:40]',
        '',
        'Open questions',
        '- How much?'
      ].join('\n')
    )
  })
})

describe('splitNotes', () => {
  it('splits a 0.2 meeting body at the divider', () => {
    const body = `Summary\nWe met.\n\n${TRANSCRIPT_DIVIDER}\n\nAna: hello`
    expect(splitNotes(body)).toEqual({ notes: 'Summary\nWe met.', transcript: 'Ana: hello' })
  })

  it('reads a body without a divider as all transcript', () => {
    expect(splitNotes('Ana: hello')).toEqual({ notes: '', transcript: 'Ana: hello' })
  })

  it('round-trips rendered notes', () => {
    const notes = {
      summary: [{ text: 'S', at: null }],
      decisions: [{ text: 'D', at: 3 }],
      actionItems: [],
      openQuestions: [],
      sections: []
    }
    const body = `${renderNotes(notes)}\n\n${TRANSCRIPT_DIVIDER}\n\nAna: hi`
    expect(splitNotes(body).notes).toBe(renderNotes(notes))
  })
})

describe('MeetingNotes', () => {
  it('refuses a reply with fields it does not know or without one it needs', () => {
    const notes = { summary: [], decisions: [], actionItems: [], openQuestions: [] }
    expect(MeetingNotes.safeParse(notes).success).toBe(true)
    expect(MeetingNotes.safeParse({ ...notes, extra: 1 }).success).toBe(false)
    expect(MeetingNotes.safeParse({ summary: 'S' }).success).toBe(false)
    expect(
      MeetingNotes.safeParse({ ...notes, actionItems: [{ owner: 'A', task: 'B', at: null, due: 'C' }] }).success
    ).toBe(false)
  })
})
