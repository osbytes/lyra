import { describe, expect, it } from 'vitest'
import { estimateTokens } from './notesChunks'
import { ActionItemsFound, NotesDraft, OverviewNotes, SectionNotes, type NotesLine } from './notesFormat'
import {
  callKey,
  citeSentences,
  quoteAt,
  sameItem,
  uniqueItems,
  writeNotes,
  type NotesCall
} from './notesPipeline'

const TOPICS = [
  ['budget', 'spending', 'quarter', 'finance', 'invoice', 'forecast'],
  ['hiring', 'candidate', 'interview', 'recruiter', 'offer', 'onboarding'],
  ['release', 'installer', 'changelog', 'testing', 'version', 'rollback']
]

/** `minutes` of talk on each topic in turn, a line every ten seconds. */
function meeting(minutes: number): NotesLine[] {
  const lines: NotesLine[] = []
  for (const topic of TOPICS) {
    for (let i = 0; i < minutes * 6; i++) {
      const start = lines.length * 10
      const words = Array.from({ length: 10 }, (_, at) => topic[(i * 7 + at * 3) % topic.length] ?? '')
      lines.push({ speaker: i % 2 ? 'Ana' : 'Sam', text: `okay so ${words.join(' ')}`, start, end: start + 9 })
    }
  }
  return lines
}

/** `index` counts the earlier calls with the same schema: the second section call is 1. */
type Answer = (call: NotesCall, index: number) => unknown

/** Records every call and answers it in the shape it asks for. */
function recorder(answer: Answer = defaultAnswer): { calls: NotesCall[]; ask: (call: NotesCall) => Promise<unknown> } {
  const calls: NotesCall[] = []
  return {
    calls,
    ask: (call) => {
      const index = calls.filter((other) => other.schema === call.schema).length
      calls.push(call)
      return Promise.resolve(answer(call, index))
    }
  }
}

function defaultAnswer(call: NotesCall, index: number): unknown {
  if (call.schema === OverviewNotes) return { summary: ' The whole meeting. ' }
  if (call.schema === ActionItemsFound) return { actionItems: [] }
  const base = { decisions: [], openQuestions: [], summary: `Part summary ${String(index)}.` }
  return call.schema === SectionNotes ? { ...base, title: `Topic ${String(index)}` } : base
}

describe('writeNotes', () => {
  it('reads a short meeting that fits whole: notes, then its action items', async () => {
    const { calls, ask } = recorder((call, index) =>
      call.schema === ActionItemsFound
        ? {
            actionItems: [
              { quote: 'I will send the deck', owner: 'Sam', task: ' Send the deck ' },
              { quote: 'Ana will buy everyone lunch', owner: 'Ana', task: 'Buy lunch' }
            ]
          }
        : defaultAnswer(call, index)
    )
    const lines: NotesLine[] = [{ speaker: 'Sam', text: 'We ship Friday. I will send the deck.', start: 0, end: 2 }]
    const notes = await writeNotes({ lines, budget: 1000, count: estimateTokens, ask })
    expect(calls.map((call) => [call.schema, call.final])).toEqual([
      [NotesDraft, false],
      [ActionItemsFound, true]
    ])
    expect(calls[1]?.prompt).toContain('Sam: We ship Friday. I will send the deck.')
    expect(notes.sections).toEqual([])
    expect(notes.summary).toEqual([{ text: 'Part summary 0.', at: null }])
    // Nobody said anything about lunch: an item the model can't quote is dropped.
    expect(notes.actionItems).toEqual([{ owner: 'Sam', task: 'Send the deck', at: 0 }])
  })

  it('keeps only decisions and questions it can quote, that settle something, each cited', async () => {
    const lines: NotesLine[] = [
      { speaker: 'Ana', text: 'Morning, how was the weekend?', start: 0, end: 4 },
      { speaker: 'Ben', text: 'Fine. So the logo, I think blue works better than red.', start: 5, end: 9 },
      { speaker: 'Ana', text: 'Agreed, we go with blue for the logo.', start: 10, end: 14 },
      { speaker: 'Ben', text: 'Who prints the posters, though? No idea yet.', start: 15, end: 19 }
    ]
    const { ask } = recorder((call, index) =>
      call.schema === NotesDraft
        ? {
            decisions: [
              { quote: 'we go with blue for the logo', decision: ' Use blue for the logo ' },
              { quote: "let's ship it Monday", decision: 'Ship it Monday' },
              { quote: 'I think blue works better than red', decision: 'Ana and Ben discussed the logo colour' },
              { quote: 'I think blue works better than red', decision: 'Ben suggested blue' },
              // The prompt's own example, beside a real quote.
              { quote: 'we go with blue for the logo', decision: 'Paint the shed green' },
              { quote: '', decision: 'Print in-house' }
            ],
            openQuestions: [
              { quote: 'Who prints the posters', question: 'Who prints the posters?' },
              { quote: 'how was the weekend', question: 'No open questions were raised.' }
            ],
            summary: 'Ana and Ben settled the logo. The posters have no printer yet.'
          }
        : defaultAnswer(call, index)
    )
    const notes = await writeNotes({ lines, budget: 1000, count: estimateTokens, ask })
    expect(notes.decisions).toEqual([{ text: 'Use blue for the logo', at: 10 }])
    expect(notes.actionItems).toEqual([])
    expect(notes.openQuestions).toEqual([{ text: 'Who prints the posters?', at: 15 }])
    expect(notes.summary).toEqual([
      { text: 'Ana and Ben settled the logo.', at: 5 },
      { text: 'The posters have no printer yet.', at: 15 }
    ])
  })

  it('reads a long meeting by sections, each with a recap of the ones before', async () => {
    const { calls, ask } = recorder()
    const progress: string[] = []
    const budget = 8000
    const notes = await writeNotes({
      lines: meeting(10),
      budget,
      count: estimateTokens,
      ask,
      onProgress: (done, total) => progress.push(`${String(done)}/${String(total)}`)
    })
    // Three topics: notes and action items for each section, then the summary, the only final call.
    const section = [SectionNotes, ActionItemsFound]
    expect(calls.map((call) => call.schema)).toEqual([...section, ...section, ...section, OverviewNotes])
    expect(calls.map((call) => call.final)).toEqual([false, false, false, false, false, false, true])
    expect(progress).toEqual(['1/7', '2/7', '3/7', '4/7', '5/7', '6/7', '7/7'])
    for (const call of calls) expect(estimateTokens(call.prompt)).toBeLessThanOrEqual(budget)
    const notesCalls = calls.filter((call) => call.schema !== ActionItemsFound)
    expect(notesCalls[0]?.prompt).not.toContain('<recap>')
    expect(notesCalls[1]?.prompt).toContain('[0:00] Topic 0: Part summary 0.')
    expect(notesCalls[2]?.prompt).toContain('[10:00] Topic 1: Part summary 1.')
    expect(notesCalls[3]?.prompt).toContain('[20:00] Topic 2: Part summary 2.')
    // The action-item call reads the same part, without the recap.
    expect(calls[1]?.prompt).not.toContain('<recap>')
    expect(calls[1]?.prompt).toContain('budget')
    expect(calls[1]?.prompt).not.toContain('hiring')
    expect(notes.summary).toEqual([{ text: 'The whole meeting.', at: null }])
    expect(notes.sections.map((part) => [part.start, part.end, part.title])).toEqual([
      [0, 599, 'Topic 0'],
      [600, 1199, 'Topic 1'],
      [1200, 1799, 'Topic 2']
    ])
  })

  it('keeps the first three open questions of an answer', async () => {
    const lines: NotesLine[] = [{ speaker: 'Ana', text: 'Who, what, when, where, why?', start: 0, end: 4 }]
    const questions = ['Who?', 'What?', 'When?', 'Where?', 'Why?']
    const { ask } = recorder((call, index) =>
      call.schema === NotesDraft
        ? {
            decisions: [],
            openQuestions: questions.map((question) => ({ quote: question, question })),
            summary: 'Questions.'
          }
        : defaultAnswer(call, index)
    )
    const notes = await writeNotes({ lines, budget: 1000, count: estimateTokens, ask })
    expect(notes.openQuestions.map((item) => item.text)).toEqual(['Who?', 'What?', 'When?'])
  })

  it("combines the sections' items in code, dropping restatements but not look-alikes", async () => {
    const quote = 'okay so'
    const { ask } = recorder((call, index) => {
      if (call.schema === OverviewNotes) return { summary: 'S' }
      if (call.schema === ActionItemsFound) {
        const found = [
          [{ quote, owner: 'Sam', task: 'Fix the installer' }],
          [
            { quote, owner: 'sam', task: 'Fix the installer.' },
            { quote, owner: 'Ana', task: 'Fix the installer' }
          ]
        ][index]
        return { actionItems: found ?? [] }
      }
      const decision = (text: string): { quote: string; decision: string } => ({ quote, decision: text })
      const question = (text: string): { quote: string; question: string } => ({ quote, question: text })
      const items = [
        { decisions: [decision('Ship on May 5')], openQuestions: [question('Who owns QA?')] },
        { decisions: [decision('ship on may 5.'), decision('Ship on May 6')], openQuestions: [] },
        { decisions: [], openQuestions: [question('  ')] }
      ][index] ?? { decisions: [], openQuestions: [] }
      return { ...items, summary: 'x', title: '' }
    })
    const notes = await writeNotes({ lines: meeting(10), budget: 8000, count: estimateTokens, ask })
    // Each is cited at the first line of its section that holds its quote.
    expect(notes.decisions).toEqual([
      { text: 'Ship on May 5', at: 0 },
      { text: 'Ship on May 6', at: 600 }
    ])
    expect(notes.actionItems).toEqual([
      { owner: 'Sam', task: 'Fix the installer', at: 0 },
      { owner: 'Ana', task: 'Fix the installer', at: 600 }
    ])
    expect(notes.openQuestions).toEqual([{ text: 'Who owns QA?', at: 0 }])
    // A section the model didn't name is numbered.
    expect(notes.sections.map((part) => part.title)).toEqual(['Part 1', 'Part 2', 'Part 3'])
  })

  it('cuts a short meeting into sections when it is too big for one call', async () => {
    const { calls, ask } = recorder()
    const lines = meeting(5)
    const budget = 1500
    const notes = await writeNotes({ lines, budget, count: estimateTokens, ask })
    expect(notes.sections.length).toBeGreaterThan(1)
    for (const call of calls) expect(estimateTokens(call.prompt)).toBeLessThanOrEqual(budget)
  })

  it('summarizes the sections in groups when even their summaries overflow', async () => {
    const long = 'word '.repeat(150)
    const { calls, ask } = recorder((call, index) =>
      call.schema === OverviewNotes
        ? { summary: `Group ${String(index)}` }
        : call.schema === ActionItemsFound
          ? { actionItems: [] }
          : { decisions: [], openQuestions: [], summary: long, title: 'T' }
    )
    const budget = 600
    await writeNotes({ lines: meeting(10), budget, count: estimateTokens, ask })
    const overviews = calls.filter((call) => call.schema === OverviewNotes)
    expect(overviews.length).toBeGreaterThan(1)
    expect(overviews.filter((call) => call.final)).toHaveLength(1)
    expect(calls.at(-1)?.final).toBe(true)
  })

  it('stops between calls once aborted', async () => {
    const controller = new AbortController()
    let calls = 0
    const run = writeNotes({
      lines: meeting(10),
      budget: 8000,
      count: estimateTokens,
      signal: controller.signal,
      ask: (call) => {
        calls += 1
        controller.abort(new Error('stop'))
        return Promise.resolve(defaultAnswer(call, 0))
      }
    })
    await expect(run).rejects.toThrow('stop')
    expect(calls).toBe(1)
  })

  it('refuses an empty transcript', async () => {
    const { ask } = recorder()
    await expect(writeNotes({ lines: [], budget: 100, count: estimateTokens, ask })).rejects.toThrow('no transcript')
  })
})

describe('quoteAt', () => {
  const lines: NotesLine[] = [
    { speaker: 'Ana', text: 'Can you send the budget?', start: 3, end: 5 },
    { speaker: 'Sam', text: 'Sure, I will send the budget draft', start: 6, end: 8 },
    { speaker: 'Sam', text: 'to finance by Thursday.', start: 9, end: 11 }
  ]

  it('finds the line that holds the quote, or the lines it runs across', () => {
    expect(quoteAt('I will send the budget draft', lines)).toBe(6)
    expect(quoteAt('I will send the budget draft to finance by Thursday', lines)).toBe(6)
    expect(quoteAt('to finance by Thursday', lines)).toBe(9)
  })

  it('takes a loose copy, with the speaker or a time in front', () => {
    expect(quoteAt('I will send the budget draft over to finance', lines)).toBe(6)
    expect(quoteAt('Sam: I will send the budget draft', lines)).toBe(6)
    expect(quoteAt('[0:06] Sam: I will send the budget draft', lines)).toBe(6)
  })

  it('finds nothing for words nobody said, or said far apart', () => {
    expect(quoteAt('book the offsite venue', lines)).toBeNull()
    expect(quoteAt('', lines)).toBeNull()
    const apart: NotesLine[] = [
      { speaker: 'Ana', text: 'The budget is tight.', start: 0, end: 1 },
      { speaker: 'Sam', text: 'Lunch was good.', start: 2, end: 3 },
      { speaker: 'Ana', text: 'Weather is nice.', start: 4, end: 5 },
      { speaker: 'Sam', text: 'Coffee later?', start: 6, end: 7 },
      { speaker: 'Ana', text: 'Finance wants a draft.', start: 8, end: 9 }
    ]
    expect(quoteAt('finance budget draft tight', apart)).toBeNull()
  })
})

describe('citeSentences', () => {
  it('cites each sentence at the source it shares the rarest words with', () => {
    const sources = [
      { at: 0, text: 'Hiring plan: the team will hire two engineers this quarter' },
      { at: 600, text: 'Budget: the team cut the travel budget by a third' },
      { at: 1200, text: 'Release: the team moves the release to June' }
    ]
    expect(citeSentences('The team will hire two engineers. Travel was cut. Nothing else.', sources)).toEqual([
      { text: 'The team will hire two engineers.', at: 0 },
      { text: 'Travel was cut.', at: 600 },
      { text: 'Nothing else.', at: null }
    ])
  })
})

describe('sameItem', () => {
  it('matches restatements, not a different number', () => {
    expect(sameItem('Send the budget to finance', 'send the budget to Finance.')).toBe(true)
    expect(sameItem('Ship on May 5', 'Ship on May 6')).toBe(false)
    expect(uniqueItems(['a b c d e', 'A B C D E', 'f'], String)).toEqual(['a b c d e', 'f'])
  })
})

describe('answers kept from an earlier try', () => {
  it('asks a retry only what the try it replaces had no answer to', async () => {
    const whole = recorder()
    const expected = await writeNotes({ lines: meeting(10), budget: 8000, count: estimateTokens, ask: whole.ask })
    // The first try gets five answers, then the app quits.
    const kept: Record<string, unknown> = {}
    const first = recorder()
    let answered = 0
    const failing = async (call: NotesCall): Promise<unknown> => {
      if (answered === 5) throw new Error('quit')
      answered++
      return first.ask(call)
    }
    const save = (key: string, answer: unknown): void => {
      kept[key] = answer
    }
    await expect(
      writeNotes({ lines: meeting(10), budget: 8000, count: estimateTokens, ask: failing, answers: { known: {}, save } })
    ).rejects.toThrow('quit')
    expect(Object.keys(kept)).toHaveLength(5)

    const retry = recorder()
    const notes = await writeNotes({
      lines: meeting(10),
      budget: 8000,
      count: estimateTokens,
      ask: retry.ask,
      answers: { known: kept, save }
    })
    expect(retry.calls).toHaveLength(whole.calls.length - 5)
    expect(retry.calls.map(callKey)).toEqual(whole.calls.slice(5).map(callKey))
    expect(notes).toEqual(expected)
  })

  it('asks again where a kept answer no longer fits its call', async () => {
    const lines: NotesLine[] = [{ speaker: 'Sam', text: 'We ship Friday.', start: 0, end: 2 }]
    const first = recorder()
    await writeNotes({ lines, budget: 1000, count: estimateTokens, ask: first.ask })
    const [draft] = first.calls
    if (!draft) throw new Error('expected a call')
    const saved: string[] = []
    const retry = recorder()
    await writeNotes({
      lines,
      budget: 1000,
      count: estimateTokens,
      ask: retry.ask,
      answers: { known: { [callKey(draft)]: { summary: 42 } }, save: (key) => saved.push(key) }
    })
    expect(retry.calls.map((call) => call.schema)).toEqual([NotesDraft, ActionItemsFound])
    expect(saved).toEqual(retry.calls.map(callKey))
  })
})
