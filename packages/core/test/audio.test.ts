import { describe, expect, it } from 'vitest'

import {
  MusicSchema,
  SAMPLE_RATE,
  SoundSchema,
  encodeWav,
  parseNotes,
  renderMusic,
  renderSound,
} from '../src'

const samplesOf = (wav: Uint8Array): Int16Array => new Int16Array(wav.slice(44).buffer)
const loudest = (samples: Int16Array): number =>
  samples.reduce((most, sample) => Math.max(most, Math.abs(sample)), 0)

describe('parseNotes', () => {
  it('reads pitches, lengths, rests, chords and drums and places them in time', () => {
    const parsed = parseNotes('C4 A4:0.5 R:1/2 | C4+Eb4+F#4:2 K:.25')
    expect(parsed).toEqual({
      success: true,
      data: {
        beats: 4.25,
        events: [
          { start: 0, beats: 1, pitches: [60] },
          { start: 1, beats: 0.5, pitches: [69] },
          { start: 1.5, beats: 0.5, pitches: [] },
          { start: 2, beats: 2, pitches: [60, 63, 66] },
          { start: 4, beats: 0.25, pitches: [], drum: 'K' },
        ],
      },
    })
  })

  it('repeats groups, nested ones too', () => {
    const parsed = parseNotes('(C4 (D4:0.5)x2)x3 E4')
    expect(parsed.success && parsed.data.events).toHaveLength(10)
    expect(parsed.success && parsed.data.beats).toBe(7)
  })

  it('says which note it cannot read', () => {
    const cases: readonly (readonly [string, RegExp])[] = [
      ['C4 H4', /"H4" is not a note/],
      ['C4:0', /"C4:0" has a bad length/],
      ['C4:1/0', /bad length/],
      ['(C4', /never closed/],
      ['C4)', /without a "\("/],
      ['((((C4)x99)x99)x99)x99', /at most/],
    ]
    cases.forEach(([text, problem]) => {
      const parsed = parseNotes(text)
      expect(parsed.success, text).toBe(false)
      expect(!parsed.success && parsed.error, text).toMatch(problem)
    })
  })
})

describe('renderMusic', () => {
  const tune = MusicSchema.parse({
    tempo: 120,
    tracks: [{ notes: 'C4 E4 G4 C5' }, { wave: 'noise', notes: '(K H S H)x1' }],
  })

  it('makes a WAV file exactly as long as its beats, audible but never clipped', () => {
    const rendered = renderMusic(tune)
    if (!rendered.success) throw new Error(rendered.error)
    const { wav, seconds } = rendered.data
    expect(seconds).toBe(2)
    expect(new TextDecoder().decode(wav.slice(0, 4))).toBe('RIFF')
    const samples = samplesOf(wav)
    expect(samples).toHaveLength(2 * SAMPLE_RATE)
    expect(loudest(samples)).toBeGreaterThan(3_000)
    expect(loudest(samples)).toBeLessThanOrEqual(Math.ceil(0.85 * 32_767))
  })

  it('is deterministic', () => {
    expect(renderMusic(tune)).toEqual(renderMusic(tune))
  })

  it('plays the pitch that was written', () => {
    const rendered = renderMusic(
      MusicSchema.parse({ tempo: 60, echo: 0, tracks: [{ wave: 'sine', decay: 0, notes: 'A4' }] }),
    )
    if (!rendered.success) throw new Error(rendered.error)
    const samples = [...samplesOf(rendered.data.wav)].slice(0, SAMPLE_RATE / 2)
    const rises = samples.filter((s, i) => i > 0 && s >= 0 && (samples[i - 1] ?? 0) < 0).length
    expect(rises).toBeGreaterThanOrEqual(218)
    expect(rises).toBeLessThanOrEqual(222)
  })

  it('refuses unreadable notes, silence and pieces that are too long, saying where', () => {
    const attempt = (...notes: readonly string[]) =>
      renderMusic(MusicSchema.parse({ tracks: notes.map((text) => ({ notes: text })) }))
    const problem = (...notes: readonly string[]) => {
      const result = attempt(...notes)
      return result.success ? '' : result.error
    }
    expect(problem('C4', 'X9')).toMatch(/^Track 2: "X9"/)
    expect(problem('|')).toBe('There are no notes')
    expect(problem('(C4:4)x90')).toMatch(/180 seconds/)
  })
})

describe('renderSound', () => {
  it('renders layers with slides, noise and echo', () => {
    const sound = SoundSchema.parse({
      layers: [
        { wave: 'square', duration: 0.2, from: 300, to: 1200 },
        { wave: 'noise', start: 0.1, duration: 0.2, volume: 0.3, attack: 0.5 },
      ],
      echo: 0.4,
    })
    const { wav, seconds } = renderSound(sound)
    expect(seconds).toBeCloseTo(0.7)
    expect(loudest(samplesOf(wav))).toBeGreaterThan(3_000)
  })
})

describe('encodeWav', () => {
  it('clips instead of wrapping round', () => {
    expect([...samplesOf(encodeWav(Float32Array.of(2, -2, 0), 8_000))]).toEqual([32767, -32767, 0])
  })
})
