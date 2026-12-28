import { type Result, fail, ok } from '../result.ts'

/** Something to play: `pitches` are MIDI note numbers, or a drum. A rest has neither. */
export interface NoteEvent {
  /** In beats from the start of the track. */
  readonly start: number
  readonly beats: number
  readonly pitches: readonly number[]
  readonly drum?: Drum
}

export interface ParsedTrack {
  readonly events: readonly NoteEvent[]
  readonly beats: number
}

/** `K` kick, `S` snare, `H` hi-hat, `O` open hi-hat, `T` tom. */
export const DRUMS = ['K', 'S', 'H', 'O', 'T'] as const
export type Drum = (typeof DRUMS)[number]

/** Guards against `(((...)x99)x99)x99`. */
const MAX_NOTES = 8_000

const SEMITONES: Readonly<Record<string, number>> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }

const pitchOf = (text: string): number | undefined => {
  const match = /^([A-G])([#b]?)(-?\d)$/.exec(text)
  if (!match) return undefined
  const [, letter = '', accidental = '', octave = ''] = match
  const midi =
    (Number(octave) + 1) * 12 +
    (SEMITONES[letter] ?? 0) +
    (accidental === '#' ? 1 : accidental === 'b' ? -1 : 0)
  return midi >= 12 && midi <= 120 ? midi : undefined
}

const beatsOf = (text: string): number | undefined => {
  const match = /^(\d+(?:\.\d+)?|\.\d+)(?:\/(\d+))?$/.exec(text)
  if (!match) return undefined
  const beats = Number(match[1]) / Number(match[2] ?? 1)
  return Number.isFinite(beats) && beats > 0 && beats <= 64 ? beats : undefined
}

type Unplaced = Omit<NoteEvent, 'start'>

const readNote = (token: string): Result<Unplaced> => {
  const [what = '', length = '1', ...rest] = token.split(':')
  const beats = beatsOf(length)
  if (rest.length > 0 || beats === undefined) {
    return fail(`"${token}" has a bad length; write a number of beats like C4:0.5 or C4:1/2`)
  }
  if (what === 'R') return ok({ beats, pitches: [] })
  if ((DRUMS as readonly string[]).includes(what))
    return ok({ beats, pitches: [], drum: what as Drum })
  const pitches = what.split('+').map(pitchOf)
  const known = pitches.filter((pitch) => pitch !== undefined)
  return known.length === pitches.length
    ? ok({ beats, pitches: known })
    : fail(
        `"${token}" is not a note; write notes as C4, F#3 or Bb2, chords as C4+E4+G4, rests as R, drums as ${DRUMS.join(' ')}`,
      )
}

/**
 * Reads the note language of `compose_music`: notes separated by spaces, each `PITCH:BEATS`
 * (`C4`, `F#3:0.5`, `C4+E4+G4:2`), `R` for a rest, drum letters, and groups repeated with
 * `(C4 E4)x4`. `|` may be written between bars and means nothing.
 */
export const parseNotes = (text: string): Result<ParsedTrack> => {
  const tokens = text.match(/\(|\)(?:x\d+)?|[^\s()|]+/g) ?? []

  /** Reads until the group's closing bracket (or the end), returning its notes and the rest. */
  const readGroup = (
    from: number,
    nested: boolean,
  ): Result<{ readonly notes: readonly Unplaced[]; readonly next: number }> => {
    let notes: readonly Unplaced[] = []
    let index = from
    while (index < tokens.length) {
      const token = tokens[index] ?? ''
      if (token.startsWith(')')) {
        return nested ? ok({ notes, next: index }) : fail('There is a ")" without a "("')
      }
      if (token === '(') {
        const inner = readGroup(index + 1, true)
        if (!inner.success) return inner
        const times = Number(/x(\d+)/.exec(tokens[inner.data.next] ?? '')?.[1] ?? 1)
        const repeated = inner.data.notes.length * times
        if (times < 1 || notes.length + repeated > MAX_NOTES)
          return fail(`A track may have at most ${MAX_NOTES} notes`)
        notes = [...notes, ...Array.from({ length: times }, () => inner.data.notes).flat()]
        index = inner.data.next + 1
      } else {
        const note = readNote(token)
        if (!note.success) return note
        notes = [...notes, note.data]
        index += 1
      }
    }
    return nested ? fail('A "(" is never closed') : ok({ notes, next: index })
  }

  const parsed = readGroup(0, false)
  if (!parsed.success) return parsed
  let beats = 0
  const events = parsed.data.notes.map((note) => {
    const event = { ...note, start: beats }
    beats += note.beats
    return event
  })
  return ok({ events, beats })
}
