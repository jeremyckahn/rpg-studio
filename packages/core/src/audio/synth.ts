/* eslint-disable functional/immutable-data --
   A synthesiser mixes into freshly allocated sample buffers; nothing is shared or
   observable until the sound is returned. */
import { z } from 'zod'

import { createRng } from '../math/rng.ts'
import { type Result, fail, ok } from '../result.ts'
import { type Drum, type NoteEvent, parseNotes } from './notation.ts'
import { encodeWav } from './wav.ts'

/**
 * A small chiptune synthesiser. Music and sound effects are written as data and become WAV
 * files, so a game can have a soundtrack without anyone recording or finding one.
 */

/** Enough for chiptunes, and half the size of CD quality. */
export const SAMPLE_RATE = 22_050
export const MAX_MUSIC_SECONDS = 120
export const MAX_SOUND_SECONDS = 5

export const WaveSchema = z
  .enum(['square', 'pulse', 'triangle', 'sawtooth', 'sine', 'noise'])
  .describe('pulse is a thin, nasal square; triangle and sine are soft; noise is for hits and wind')
export type Wave = z.infer<typeof WaveSchema>

export const MusicTrackSchema = z.strictObject({
  wave: WaveSchema.default('square').describe('The instrument; ignored by drum letters'),
  volume: z.number().min(0).max(1).default(0.5),
  notes: z
    .string()
    .min(1)
    .max(20_000)
    .describe(
      'Notes separated by spaces, each PITCH:BEATS: "C4 E4:0.5 G4:1.5 R:1 C4+E4+G4:2". R is a rest, + makes a chord, (C4 E4)x4 repeats, | may separate bars. Drums: K kick, S snare, H hi-hat, O open hat, T tom',
    ),
  decay: z
    .number()
    .min(0)
    .max(1)
    .default(0.3)
    .describe('0 holds each note like an organ, 1 plucks it like a harp'),
  vibrato: z.number().min(0).max(1).default(0),
  detune: z
    .number()
    .min(0)
    .max(1)
    .default(0)
    .describe('Doubles the note slightly off pitch: fuller'),
  staccato: z.boolean().default(false).describe('Leaves a gap after each note'),
})
export type MusicTrack = z.infer<typeof MusicTrackSchema>

export const MusicSchema = z.strictObject({
  tempo: z.number().min(30).max(300).default(120).describe('Beats per minute'),
  tracks: z.array(MusicTrackSchema).min(1).max(8),
  loop: z
    .boolean()
    .default(true)
    .describe('True for music that repeats: the end runs into the beginning without a gap'),
  echo: z.number().min(0).max(0.8).default(0.15),
})
export type Music = z.infer<typeof MusicSchema>

export const SoundLayerSchema = z.strictObject({
  wave: WaveSchema.default('square'),
  start: z.number().min(0).max(MAX_SOUND_SECONDS).default(0).describe('Seconds before it begins'),
  duration: z.number().min(0.01).max(MAX_SOUND_SECONDS).describe('Seconds'),
  from: z.number().min(20).max(10_000).default(440).describe('Pitch at the start, in Hz'),
  to: z.number().min(20).max(10_000).optional().describe('Pitch it slides to; omit to stay'),
  volume: z.number().min(0).max(1).default(0.6),
  attack: z.number().min(0).max(1).default(0).describe('Fraction of the duration spent fading in'),
  punch: z.number().min(0).max(1).default(0.7).describe('0 holds the sound, 1 dies away at once'),
  vibrato: z.number().min(0).max(1).default(0),
  arpeggio: z
    .array(z.number().min(-48).max(48))
    .max(16)
    .default([])
    .describe('Semitone steps played in turn over the duration, e.g. [0,4,7,12]'),
})
export type SoundLayer = z.infer<typeof SoundLayerSchema>

export const SoundSchema = z.strictObject({
  layers: z.array(SoundLayerSchema).min(1).max(8),
  echo: z.number().min(0).max(0.8).default(0),
})
export type Sound = z.infer<typeof SoundSchema>

const midiToHz = (midi: number): number => 440 * 2 ** ((midi - 69) / 12)

const waveAt = (wave: Exclude<Wave, 'noise'>, phase: number): number => {
  const t = phase - Math.floor(phase)
  switch (wave) {
    case 'square':
      return t < 0.5 ? 0.6 : -0.6
    case 'pulse':
      return t < 0.2 ? 0.7 : -0.35
    case 'triangle':
      return 1 - 4 * Math.abs(t - 0.5)
    case 'sawtooth':
      return (2 * t - 1) * 0.6
    case 'sine':
      return Math.sin(2 * Math.PI * t)
  }
}

interface Voice {
  readonly wave: Wave
  /** Seconds. */
  readonly start: number
  readonly duration: number
  /** Pitch in Hz at `t` (0..1) of the way through. */
  readonly pitch: (t: number) => number
  /** Loudness at `t` (0..1) of the way through. */
  readonly level: (t: number) => number
  readonly vibrato: number
  readonly seed: number
}

/** Seconds of fade at both ends of every voice, so notes do not click. */
const EDGE_SECONDS = 0.004

/** Mixes one voice into `out`; past the end it wraps round (a loop) or is cut off. */
const mixVoice = (out: Float32Array, voice: Voice, wrap: boolean): void => {
  const first = Math.round(voice.start * SAMPLE_RATE)
  const count = Math.max(1, Math.round(voice.duration * SAMPLE_RATE))
  const edge = Math.min(count / 2, EDGE_SECONDS * SAMPLE_RATE)
  const rng = createRng(voice.seed)
  let phase = 0
  let held = 0
  let sinceNoise = 1
  for (let i = 0; i < count; i++) {
    const at = first + i
    if (at >= out.length && !wrap) return
    const t = i / count
    const wobble =
      voice.vibrato === 0
        ? 1
        : 1 + Math.sin((2 * Math.PI * 5.5 * i) / SAMPLE_RATE) * 0.03 * voice.vibrato
    const step = (voice.pitch(t) * wobble) / SAMPLE_RATE
    phase += step
    let sample: number
    if (voice.wave === 'noise') {
      // Noise with a pitch: a new random level a few times per cycle, as on old consoles.
      sinceNoise += step * 8
      if (sinceNoise >= 1) {
        sinceNoise = 0
        held = rng.next() * 2 - 1
      }
      sample = held
    } else {
      sample = waveAt(voice.wave, phase)
    }
    const fade = Math.min(1, (i + 1) / edge, (count - i) / edge)
    const index = at % out.length
    out[index] = (out[index] ?? 0) + sample * voice.level(t) * fade
  }
}

const DRUM_VOICES: Readonly<
  Record<Drum, readonly Pick<Voice, 'wave' | 'duration' | 'pitch' | 'level'>[]>
> = {
  K: [
    {
      wave: 'sine',
      duration: 0.18,
      pitch: (t) => 150 * (1 - t) ** 2 + 45,
      level: (t) => 1.3 * (1 - t),
    },
  ],
  S: [
    { wave: 'noise', duration: 0.14, pitch: () => 5_000, level: (t) => 0.7 * (1 - t) ** 2 },
    { wave: 'triangle', duration: 0.08, pitch: (t) => 220 - 80 * t, level: (t) => 0.6 * (1 - t) },
  ],
  H: [{ wave: 'noise', duration: 0.04, pitch: () => 9_000, level: (t) => 0.4 * (1 - t) ** 2 }],
  O: [{ wave: 'noise', duration: 0.2, pitch: () => 9_000, level: (t) => 0.35 * (1 - t) ** 2 }],
  T: [{ wave: 'sine', duration: 0.2, pitch: (t) => 220 - 110 * t, level: (t) => 0.9 * (1 - t) }],
}

const addEcho = (out: Float32Array, amount: number, seconds: number, wrap: boolean): void => {
  if (amount === 0) return
  const delay = Math.max(1, Math.round(seconds * SAMPLE_RATE))
  const dry = Float32Array.from(out)
  ;[1, 2, 3].forEach((repeat) => {
    const gain = amount ** repeat
    dry.forEach((sample, index) => {
      const at = index + delay * repeat
      if (at < out.length || wrap)
        out[at % out.length] = (out[at % out.length] ?? 0) + sample * gain
    })
  })
}

/** Takes the harsh edge off and brings the loudest sample to a safe level. */
const master = (out: Float32Array): Float32Array => {
  let smooth = 0
  const softened = out.map((sample) => (smooth += (sample - smooth) * 0.6))
  const peak = softened.reduce((most, sample) => Math.max(most, Math.abs(sample)), 0)
  return peak <= 0.85 ? softened : softened.map((sample) => (sample / peak) * 0.85)
}

export interface Rendered {
  readonly wav: Uint8Array
  readonly seconds: number
}

const trackVoices = (track: MusicTrack, events: readonly NoteEvent[], beat: number): Voice[] =>
  events.flatMap((event, index) => {
    const start = event.start * beat
    const seed = index + 1
    if (event.drum) {
      return DRUM_VOICES[event.drum].map((voice) => ({
        ...voice,
        start,
        seed,
        vibrato: 0,
        level: (t: number) => voice.level(t) * track.volume,
      }))
    }
    const duration = event.beats * beat * (track.staccato ? 0.55 : 0.96)
    // Chords share the track's volume instead of shouting over the other tracks.
    const gain =
      track.volume / Math.sqrt(Math.max(1, event.pitches.length) * (track.detune ? 2 : 1))
    const level = (t: number): number => gain * Math.exp(-5 * track.decay * t)
    return event.pitches.flatMap((midi) => {
      const base = { wave: track.wave, start, duration, level, vibrato: track.vibrato, seed }
      const hz = midiToHz(midi)
      const plain: Voice = { ...base, pitch: () => hz }
      return track.detune === 0
        ? [plain]
        : [plain, { ...base, pitch: () => hz * (1 + 0.012 * track.detune) }]
    })
  })

/** Renders music to a WAV file. Refuses notes it cannot read and pieces that are too long. */
export const renderMusic = (music: Music): Result<Rendered> => {
  const beat = 60 / music.tempo
  const parsed = music.tracks.map((track) => parseNotes(track.notes))
  const bad = parsed.findIndex((track) => !track.success)
  const problem = parsed[bad]
  if (problem && !problem.success) return fail(`Track ${bad + 1}: ${problem.error}`)
  const tracks = parsed.flatMap((track) => (track.success ? [track.data] : []))
  const beats = Math.max(...tracks.map((track) => track.beats))
  if (tracks.every((track) => track.events.length === 0)) return fail('There are no notes')
  // Without looping, leave room for the last notes and the echo to die away.
  const seconds = beats * beat + (music.loop ? 0 : 0.6)
  if (seconds > MAX_MUSIC_SECONDS) {
    return fail(
      `That is ${Math.round(seconds)} seconds of music; the most is ${MAX_MUSIC_SECONDS}. Write a shorter loop`,
    )
  }
  const out = new Float32Array(Math.round(seconds * SAMPLE_RATE))
  tracks.forEach(({ events }, index) => {
    const track = music.tracks[index]
    if (!track) return
    trackVoices(track, events, beat).forEach((voice) => {
      mixVoice(out, voice, music.loop)
    })
  })
  addEcho(out, music.echo, beat * 0.75, music.loop)
  return ok({ wav: encodeWav(master(out), SAMPLE_RATE), seconds })
}

/** Renders a sound effect to a WAV file. */
export const renderSound = ({ layers, echo }: Sound): Rendered => {
  const tail = echo > 0 ? 0.4 : 0
  const seconds = Math.max(...layers.map((layer) => layer.start + layer.duration)) + tail
  const out = new Float32Array(Math.max(1, Math.round(seconds * SAMPLE_RATE)))
  layers.forEach((layer, index) => {
    const { from, to = from, attack, punch, volume, arpeggio } = layer
    mixVoice(
      out,
      {
        wave: layer.wave,
        start: layer.start,
        duration: layer.duration,
        seed: index + 1,
        vibrato: layer.vibrato,
        pitch: (t) => {
          const step = arpeggio[Math.floor(t * arpeggio.length)] ?? 0
          // Pitch is heard in ratios, so slide exponentially.
          return from * (to / from) ** t * 2 ** (step / 12)
        },
        level: (t) =>
          volume *
          (t < attack ? t / attack : Math.exp(-6 * punch * (t - attack))) *
          (1 - t * punch),
      },
      false,
    )
  })
  addEcho(out, echo, 0.1, false)
  return { wav: encodeWav(master(out), SAMPLE_RATE), seconds }
}
