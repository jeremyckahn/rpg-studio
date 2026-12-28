// @vitest-environment jsdom
/* eslint-disable functional/immutable-data --
   This file fakes @pixi/sound, which is a mutable singleton, so the fake mutates too. */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => {
  const added = new Map<string, { volume: number; options: Record<string, unknown> }>()
  const library = {
    context: { audioContext: { resume: vi.fn(() => Promise.resolve()) } },
    add: vi.fn((alias: string, options: Record<string, unknown>) => {
      const entry = { volume: options['volume'] as number, options }
      added.set(alias, entry)
      return entry
    }),
    exists: vi.fn((alias: string) => added.has(alias)),
    remove: vi.fn((alias: string) => added.delete(alias)),
    pauseAll: vi.fn(),
    resumeAll: vi.fn(),
  }
  return { added, library }
})

vi.mock('@pixi/sound', () => ({ sound: mocks.library }))

import { createPixiSoundBackend } from '../src/audio'

const request = (overrides: Record<string, unknown> = {}) => ({
  path: 'audio/se/coin.ogg',
  loop: false,
  volume: 0.8,
  speed: 1,
  stream: false,
  ...overrides,
})

describe('pixi sound backend', () => {
  beforeEach(() => {
    mocks.added.clear()
    vi.clearAllMocks()
  })

  const backend = createPixiSoundBackend({ urlFor: (path) => `/game/${path}` })

  it('plays through @pixi/sound with the requested options', () => {
    backend.play(request({ loop: true, volume: 0.5, speed: 1.2 }))
    expect(mocks.library.add).toHaveBeenCalledWith(
      expect.stringMatching(/^rpgstudio-/),
      expect.objectContaining({
        url: '/game/audio/se/coin.ogg',
        loop: true,
        volume: 0.5,
        speed: 1.2,
        autoPlay: true,
      }),
    )
  })

  it('stops by removing the sound and updates volume in place', () => {
    const playing = backend.play(request())
    playing.setVolume(0.3)
    expect([...mocks.added.values()][0]?.volume).toBe(0.3)
    playing.stop()
    expect(mocks.added.size).toBe(0)
    playing.stop() // stopping twice is harmless
  })

  it('reports completion and cleans up', () => {
    const onEnd = vi.fn()
    backend.play(request({ onEnd }))
    const options = [...mocks.added.values()][0]?.options as { complete: () => void }
    options.complete()
    expect(onEnd).toHaveBeenCalledOnce()
    expect(mocks.added.size).toBe(0)
  })

  it('pauses and resumes every sound through the library', () => {
    backend.pause()
    expect(mocks.library.pauseAll).toHaveBeenCalledOnce()
    expect(mocks.library.resumeAll).not.toHaveBeenCalled()
    backend.resume()
    expect(mocks.library.resumeAll).toHaveBeenCalledOnce()
  })

  it('unlocks by resuming the audio context', async () => {
    await backend.unlock()
    expect(mocks.library.context.audioContext.resume).toHaveBeenCalledOnce()
  })

  describe('streamed music', () => {
    /** jsdom has audio elements but cannot play them, so this keeps track of what would sound. */
    const state = { allowed: true, playing: [] as HTMLAudioElement[] }
    beforeEach(() => {
      state.allowed = true
      state.playing = []
      const { prototype } = HTMLMediaElement
      vi.spyOn(prototype, 'load').mockReturnValue(undefined)
      vi.spyOn(prototype, 'play').mockImplementation(function (this: HTMLAudioElement) {
        if (!state.allowed) return Promise.reject(new DOMException('', 'NotAllowedError'))
        state.playing = [...state.playing, this]
        return Promise.resolve()
      })
      vi.spyOn(prototype, 'pause').mockImplementation(function (this: HTMLAudioElement) {
        state.playing = state.playing.filter((element) => element !== this)
      })
      vi.spyOn(prototype, 'paused', 'get').mockImplementation(function (this: HTMLAudioElement) {
        return !state.playing.includes(this)
      })
    })
    const fresh = () => createPixiSoundBackend({ urlFor: (path) => `/game/${path}` })
    const music = { path: 'audio/bgm/town.ogg', loop: true, volume: 0.5, speed: 1.2, stream: true }

    it('plays in an audio element, beside the library', () => {
      const playing = fresh().play(request(music))
      const [element] = state.playing
      expect(element?.getAttribute('src')).toBe('/game/audio/bgm/town.ogg')
      expect(element).toMatchObject({ loop: true, volume: 0.5, playbackRate: 1.2 })
      expect(mocks.library.add).not.toHaveBeenCalled()
      playing.setVolume(0.1)
      expect(element?.volume).toBe(0.1)
      playing.stop()
      expect(state.playing).toEqual([])
    })

    it('starts at the first gesture when the browser refused it before', async () => {
      state.allowed = false
      const backend = fresh()
      backend.play(request(music))
      backend.play(request(music)).stop()
      expect(state.playing).toEqual([])
      state.allowed = true
      await backend.unlock()
      expect(state.playing).toHaveLength(1)
    })

    it('stays silent while paused, including music that starts then', async () => {
      const backend = fresh()
      backend.play(request(music))
      backend.pause()
      backend.play(request(music))
      await backend.unlock()
      expect(state.playing).toEqual([])
      backend.resume()
      expect(state.playing).toHaveLength(2)
    })

    it('reports the end of a track that does not loop', () => {
      const onEnd = vi.fn()
      fresh().play(request({ ...music, loop: false, onEnd }))
      state.playing[0]?.dispatchEvent(new Event('ended'))
      expect(onEnd).toHaveBeenCalledOnce()
      expect(state.playing).toEqual([])
    })
  })
})
