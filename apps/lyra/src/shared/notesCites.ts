/**
 * Citations in generated notes: `renderNotes` (src/main/meeting/notesFormat.ts) ends a line, or a
 * sentence of the summary, with ` [12:40]`, the moment in the recording it comes from. The file
 * keeps them as plain text; the window turns each into a link to that moment in the transcript.
 */
import { parseClock } from './summarySections'

/** A citation: a clock time in square brackets, after a space. */
const CITE = /\s\[(\d+(?::[0-5]\d){1,2})\]/g

/** Text and the citations after it, in order: plain text, or a moment (seconds). */
export type CitedPart = { kind: 'text'; text: string } | { kind: 'cite'; at: number; label: string }

/** `text` split at its citations; text with none is one part. */
export function citedParts(text: string): CitedPart[] {
  const parts: CitedPart[] = []
  let from = 0
  for (const match of text.matchAll(CITE)) {
    const label = match[1] ?? ''
    const at = parseClock(label)
    if (at === null) continue
    if (match.index > from) parts.push({ kind: 'text', text: text.slice(from, match.index) })
    parts.push({ kind: 'cite', at, label })
    from = match.index + match[0].length
  }
  if (from < text.length) parts.push({ kind: 'text', text: text.slice(from) })
  return parts
}

/** `text` without its citations, for places that show or store just the words. */
export function withoutCites(text: string): string {
  return text.replace(CITE, '')
}
