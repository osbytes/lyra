/**
 * How every notes writer turns a transcript into notes, whatever its context size.
 *
 * A short meeting that fits is one call. A long one (or one too big for the model) is cut into
 * sections by topic (notesSections.ts) and read in order, one call per section, each with a
 * short recap of the sections before it: the recap keeps references across sections straight,
 * which plain map-reduce loses (Chang et al., "BooookScore", 2024, on incremental updating vs.
 * hierarchical merging). Action items get a call of their own on the same text: a small model
 * asked for everything at once files them as decisions or skips them. Decisions, action items
 * and open questions are combined in code, not by another model call, so a small model can't
 * drop them while merging. Only the meeting's summary is written from the sections' summaries,
 * which are short enough to fit even a 4k context; past that they are summarized in groups
 * first. Pure: the model is the `ask` callback.
 *
 * Every line of the notes is cited: a decision, question or action item at the line its quote
 * comes from, a sentence of the summary at the line (or, for a long meeting, the section) it
 * shares the most telling words with. The window links each one to that moment in the transcript.
 */
import { createHash } from 'node:crypto'
import type { z } from 'zod'
import {
  fitText,
  lineText,
  overviewPrompt,
  sectionLine,
  sectionPrompt,
  transcriptPrompt,
  type TokenCounter
} from './notesChunks'
import {
  ACTION_SYSTEM_PROMPT,
  ActionItemsFound,
  cleanTitle,
  type Cited,
  NOTES_SYSTEM_PROMPT,
  NotesDraft,
  OVERVIEW_SYSTEM_PROMPT,
  OverviewNotes,
  PROMPT_EXAMPLES,
  SECTION_SYSTEM_PROMPT,
  SectionNotes,
  tidyNotes,
  type ActionItem,
  type MeetingNotes,
  type NoteSection,
  type NotesLine,
  type WrittenNotes
} from './notesFormat'
import { splitSections } from './notesSections'

/**
 * One model call: the system prompt, the shape to answer in (a writer constrains decoding to
 * it, or asks for it as structured output), its name for providers that want one, the user
 * message, and whether it's the run's last call (a writer can unload its model after it).
 */
export type NotesCall = { system: string; schema: z.ZodObject; name: string; prompt: string; final: boolean }

/** Answers one call; the pipeline checks the answer against `call.schema` itself. */
export type NotesAsk = (call: NotesCall) => Promise<unknown>

/**
 * The answers an earlier try at the same notes already got (it was cut off by a quit, a crash or
 * a failed call part way through a long meeting), by `callKey`, and where to keep each new one.
 * A long meeting's notes are many calls; a retry then only asks what it doesn't have.
 */
export type NotesAnswers = {
  known: Readonly<Record<string, unknown>>
  save: (key: string, answer: unknown) => void
}

/** The same prompt under the same instructions asks the same thing, whichever run sends it. */
export function callKey(call: NotesCall): string {
  return createHash('sha256').update(`${call.name}\0${call.system}\0${call.prompt}`).digest('hex')
}

/**
 * `ask`, answered from `answers` where an earlier try asked the same and its answer still fits
 * the call's shape. Only answers that fit are kept: a bad one is asked again next time.
 */
export function rememberedAsk(ask: NotesAsk, answers: NotesAnswers | undefined): NotesAsk {
  if (!answers) return ask
  return async (call) => {
    const key = callKey(call)
    const known = answers.known[key]
    if (known !== undefined && call.schema.safeParse(known).success) return known
    const answer = await ask(call)
    if (call.schema.safeParse(answer).success) answers.save(key, answer)
    return answer
  }
}

/**
 * The pipeline's version, recorded with each session's notes (`NotesRun`). Bump it when a change
 * would make old notes worth rewriting (better items, a new part of the notes): Settings then
 * offers to rewrite the untouched notes made before it. History: 1, one call or map-reduce;
 * 2, topic sections with a recap, and action items in a call of their own; 3, decisions and
 * questions quoted (and checked) like action items, and every line cited to its moment.
 */
export const NOTES_PIPELINE = 3

/**
 * A meeting this long gets sections even when it fits one call: an hour of notes reads better
 * in chapters, and one call over an hour of talk misses things, most of all on a small model.
 */
export const SECTION_AFTER_SECONDS = 20 * 60
/** The recap of earlier sections stays small: it's context, not material for these notes. */
const RECAP_TOKENS = 300
/** Sections the recap goes back: enough to follow a thread, not the whole meeting again. */
const RECAP_SECTIONS = 3
/** Duplicate items share at least this much of their words (Jaccard), in any order. */
const SAME_ITEM = 0.8
/** An item whose quote shares less than this of its words with any few lines in a row was made up. */
const QUOTED = 0.6
/** A quote may run across this many lines in a row (a sentence split across a turn or a chunk). */
const QUOTE_LINES = 3

export type WriteNotesOptions = {
  lines: NotesLine[]
  /** Tokens the user message may take: the context minus the system prompt and the answer. */
  budget: number
  count: TokenCounter
  ask: NotesAsk
  signal?: AbortSignal | undefined
  /** Calls done of those planned, after each one (a long meeting takes many). */
  onProgress?: ((done: number, total: number) => void) | undefined
  /** What an earlier, unfinished try already asked; see `NotesAnswers`. */
  answers?: NotesAnswers | undefined
}

function durationOf(lines: NotesLine[]): number {
  const [first] = lines
  const last = lines.at(-1)
  return first && last ? last.end - first.start : 0
}

const segmenter = new Intl.Segmenter(undefined, { granularity: 'word' })

function wordSet(text: string): Set<string> {
  const words = new Set<string>()
  for (const part of segmenter.segment(text.toLowerCase())) if (part.isWordLike) words.add(part.segment)
  return words
}

/** Whether two items say the same thing: the same words, give or take a few (not a number). */
export function sameItem(a: string, b: string): boolean {
  const left = wordSet(a)
  const right = wordSet(b)
  if (!left.size || !right.size) return a.trim() === b.trim()
  let shared = 0
  for (const word of left) if (right.has(word)) shared++
  return shared / (left.size + right.size - shared) >= SAME_ITEM
}

/** The share of `words` that `said` holds. */
function coverage(words: Set<string>, said: Set<string>): number {
  if (!words.size) return 0
  let found = 0
  for (const word of words) if (said.has(word)) found++
  return found / words.size
}

/** A quote as models write it, sometimes with the speaker or a time in front: just the words. */
function quoteWords(quote: string): Set<string> {
  return wordSet(quote.replace(/^\s*(\[[\d:]+\]\s*)?([^:\n]{1,40}:\s)?/, ''))
}

/**
 * When `quote` was said: the start of the line, or of the few lines in a row, that hold the most
 * of its words (small models copy loosely, not freely), the earliest on a tie. Null when no few
 * lines hold enough of them: then the quote was made up, or pieced together from words said all
 * over the part, and so is the item it backs. An empty quote quotes nothing.
 */
export function quoteAt(quote: string, lines: NotesLine[]): number | null {
  const words = quoteWords(quote)
  if (!words.size) return null
  const said = lines.map((line) => wordSet(line.text))
  let best: { at: number; score: number } | null = null
  for (const [index, line] of lines.entries()) {
    const run = new Set<string>()
    for (let size = 1; size <= QUOTE_LINES; size++) {
      const next = said[index + size - 1]
      if (!next) break
      for (const word of next) run.add(word)
      // A longer run holds more words by chance: the shortest that holds the quote wins.
      const score = coverage(words, run) - (size - 1) * 0.02
      if (!best || score > best.score) best = { at: line.start, score }
    }
  }
  return best && best.score >= QUOTED ? best.at : null
}

/** A text to cite and when it starts: a transcript line, or a section of a long meeting. */
type Source = { at: number; text: string }

/**
 * The summary, a sentence at a time, each cited at the source it shares the most telling words
 * with. A word's weight is how rare it is among the sources (inverse document frequency), so
 * "Clerk" points somewhere and "the" doesn't. A sentence that shares nothing telling is uncited.
 */
export function citeSentences(summary: string, sources: Source[]): Cited[] {
  const sets = sources.map((source) => wordSet(source.text))
  const df = new Map<string, number>()
  for (const set of sets) for (const word of set) df.set(word, (df.get(word) ?? 0) + 1)
  const weight = (word: string): number => {
    const seen = df.get(word) ?? 0
    // Words in nearly every source tell nothing apart; words in none can't point anywhere.
    return seen ? Math.max(0, Math.log(sources.length / seen)) : 0
  }
  // A small model sometimes writes the summary as a list: each item is a sentence of it.
  const sentences = summary
    .split('\n')
    .map((line) => line.replace(/^\s*[-*•]\s+/, ''))
    .flatMap((line) => [...sentenceSegmenter.segment(line)].map((part) => part.segment.trim()))
    .filter(Boolean)
  return sentences.map((text) => {
    const words = [...wordSet(text)]
    let best: { at: number; score: number } | null = null
    for (const [index, set] of sets.entries()) {
      const source = sources[index]
      if (!source) continue
      let score = 0
      for (const word of words) if (set.has(word)) score += weight(word)
      if (score > (best?.score ?? 0)) best = { at: source.at, score }
    }
    return { text, at: best?.at ?? null }
  })
}

const sentenceSegmenter = new Intl.Segmenter(undefined, { granularity: 'sentence' })

/**
 * A decision that only says a topic came up or an idea was put forward ("Ana and Ben discussed
 * the logo", "Ben suggested blue") settles nothing; small models write these however they're
 * told not to.
 */
const NOT_SETTLED =
  /\b(discuss(?:es|ed|ing)?|talk(?:s|ed)? about|debat(?:es|ed|ing)|consider(?:s|ed|ing)|explor(?:es|ed|ing)|suggest(?:s|ed)?|propos(?:es|ed)|recommend(?:s|ed)?)\b/i
/** "None", "No open questions were raised": a model filling a list it should have left empty. */
const NOTHING = /^(none\b|no\s+(open\s+)?(questions?|decisions?)\b|n\/a\b)/i
/**
 * Open questions kept from one notes answer, the first ones: the prompt asks for at most this
 * many, and a model past it is listing every question anyone asked.
 */
const OPEN_QUESTIONS = 3
/**
 * A task that is only more talk or thought ("Discuss the launch", "Understand the changes")
 * commits nobody to anything; a small model lists them as action items anyway.
 */
const VAGUE_TASK = /^(discuss|consider|continue|understand|listen|reflect|think|talk)\b/i

/**
 * Decisions and open questions from one notes answer, each cited where its quote was said: only
 * those whose quote is in `lines`, and not ones that only name a topic, say there are none, or
 * repeat the prompt's own made-up examples.
 */
function listsOf(draft: NotesDraft, lines: NotesLine[]): Pick<MeetingNotes, 'decisions' | 'openQuestions'> {
  const cited = (items: { quote: string; text: string }[], keep: (text: string) => boolean): Cited[] =>
    items.flatMap((item) => {
      const text = item.text.trim()
      const at = quoteAt(item.quote, lines)
      return at !== null && !NOTHING.test(text) && keep(text) ? [{ text, at }] : []
    })
  return {
    decisions: cited(
      draft.decisions.map((item) => ({ quote: item.quote, text: item.decision })),
      (text) => !NOT_SETTLED.test(text) && !PROMPT_EXAMPLES.some((example) => sameItem(example, text))
    ),
    openQuestions: cited(
      draft.openQuestions.map((item) => ({ quote: item.quote, text: item.question })),
      () => true
    ).slice(0, OPEN_QUESTIONS)
  }
}

/** The action items in `lines` (one call), keeping only those it can quote, each cited. */
async function actionItemsOf(lines: NotesLine[], ask: NotesAsk, final: boolean): Promise<ActionItem[]> {
  const transcript = lines.map(lineText).join('\n')
  const answer = ActionItemsFound.parse(
    await ask({
      system: ACTION_SYSTEM_PROMPT,
      schema: ActionItemsFound,
      name: 'action_items',
      prompt: transcriptPrompt(transcript),
      final
    })
  )
  return answer.actionItems.flatMap((item) => {
    const task = item.task.trim()
    const at = quoteAt(item.quote, lines)
    return at !== null && task && !VAGUE_TASK.test(task) ? [{ owner: item.owner.trim() || 'Unassigned', task, at }] : []
  })
}

/** Items in order with later restatements dropped; `group` keeps apart items that only look alike. */
export function uniqueItems<T>(items: T[], text: (item: T) => string, group: (item: T) => string = () => ''): T[] {
  const kept: T[] = []
  for (const item of items) {
    if (!kept.some((other) => group(other) === group(item) && sameItem(text(other), text(item)))) kept.push(item)
  }
  return kept
}

/** The latest sections that fit `room`, oldest first; the latest alone is cut to fit. */
function recapOf(sections: NoteSection[], room: number, count: TokenCounter): string {
  const lines: string[] = []
  let used = 0
  for (const section of sections.slice(-RECAP_SECTIONS).reverse()) {
    const line = sectionLine(section)
    const size = count(line) + 1
    if (used + size > room) {
      if (!lines.length) lines.push(fitText(line, room, count))
      break
    }
    lines.unshift(line)
    used += size
  }
  return lines.join('\n')
}

/** Consecutive items whose overview prompt fits `budget`; at least two per group (unless one is left). */
function groupsToFit(items: NoteSection[], budget: number, count: TokenCounter): NoteSection[][] {
  const overhead = count(overviewPrompt([]))
  const groups: NoteSection[][] = []
  let group: NoteSection[] = []
  let used = overhead
  for (const item of items) {
    const size = count(sectionLine(item)) + 1
    if (group.length >= 2 && used + size > budget) {
      groups.push(group)
      group = []
      used = overhead
    }
    group.push(item)
    used += size
  }
  if (group.length) groups.push(group)
  return groups
}

async function overviewOf(sections: NoteSection[], options: WriteNotesOptions): Promise<string> {
  const { budget, count, ask, signal } = options
  const summarize = async (items: NoteSection[], final: boolean): Promise<string> => {
    signal?.throwIfAborted()
    const prompt = overviewPrompt(items.map(sectionLine))
    const answer = await ask({ system: OVERVIEW_SYSTEM_PROMPT, schema: OverviewNotes, name: 'meeting_summary', prompt, final })
    return OverviewNotes.parse(answer).summary.trim()
  }
  let items = sections
  // Each round groups at least two items into one, so it ends.
  while (items.length > 1 && count(overviewPrompt(items.map(sectionLine))) > budget) {
    const next: NoteSection[] = []
    for (const group of groupsToFit(items, budget, count)) {
      const [first] = group
      const last = group.at(-1)
      if (!first || !last) continue
      if (group.length === 1) next.push(first)
      else {
        const title = group.map((item) => item.title).join('; ')
        next.push({ start: first.start, end: last.end, title, summary: await summarize(group, false) })
      }
    }
    items = next
  }
  return summarize(items, true)
}

/** Notes for a meeting: one call when it's short and fits, else by sections (see above). */
export async function writeNotes(input: WriteNotesOptions): Promise<WrittenNotes> {
  const options = { ...input, ask: rememberedAsk(input.ask, input.answers) }
  const { lines, budget, count, ask, signal, onProgress } = options
  if (!lines.length) throw new Error('This note has no transcript to summarize')
  const text = lines.map(lineText).join('\n')
  const whole = transcriptPrompt(text)
  const fits = count(whole) <= budget
  const single = async (): Promise<WrittenNotes> => {
    const draft = NotesDraft.parse(
      await ask({ system: NOTES_SYSTEM_PROMPT, schema: NotesDraft, name: 'meeting_notes', prompt: whole, final: false })
    )
    onProgress?.(1, 2)
    const actionItems = await actionItemsOf(lines, ask, true)
    onProgress?.(2, 2)
    const summary = citeSentences(draft.summary, lines.map((line) => ({ at: line.start, text: line.text })))
    return { ...tidyNotes({ ...listsOf(draft, lines), actionItems, summary }), sections: [] }
  }
  if (fits && durationOf(lines) < SECTION_AFTER_SECONDS) return single()

  const recapRoom = Math.min(RECAP_TOKENS, Math.floor(budget / 8))
  const room = Math.max(64, budget - count(sectionPrompt('', 99, 99, 'x')) - recapRoom)
  const parts = splitSections(lines, { room, count })
  if (parts.length < 2 && fits) return single()

  // Two calls per section (notes, then action items) and the overview.
  const total = parts.length * 2 + 1
  const sections: NoteSection[] = []
  const found: MeetingNotes[] = []
  for (const [index, part] of parts.entries()) {
    signal?.throwIfAborted()
    const [first] = part
    const last = part.at(-1)
    if (!first || !last) continue
    const transcript = part.map(lineText).join('\n')
    const prompt = sectionPrompt(transcript, index + 1, parts.length, recapOf(sections, recapRoom, count))
    const answer = SectionNotes.parse(
      await ask({ system: SECTION_SYSTEM_PROMPT, schema: SectionNotes, name: 'section_notes', prompt, final: false })
    )
    onProgress?.(index * 2 + 1, total)
    signal?.throwIfAborted()
    const actionItems = await actionItemsOf(part, ask, false)
    const notes = tidyNotes({ ...listsOf(answer, part), actionItems, summary: [] })
    onProgress?.(index * 2 + 2, total)
    found.push(notes)
    sections.push({
      start: first.start,
      end: last.end,
      title: cleanTitle(answer.title) ?? `Part ${String(index + 1)}`,
      summary: answer.summary.trim()
    })
  }
  const overview = await overviewOf(sections, options)
  onProgress?.(total, total)
  const owner = (item: ActionItem): string => item.owner.toLowerCase()
  const textOf = (item: Cited): string => item.text
  return {
    summary: citeSentences(
      overview,
      sections.map((section) => ({ at: section.start, text: `${section.title} ${section.summary}` }))
    ).filter((sentence) => sentence.text),
    decisions: uniqueItems(found.flatMap((notes) => notes.decisions), textOf),
    actionItems: uniqueItems(found.flatMap((notes) => notes.actionItems), (item) => item.task, owner),
    openQuestions: uniqueItems(found.flatMap((notes) => notes.openQuestions), textOf),
    sections
  }
}
